//! Resolve IPs from hostnames.
//!
//! A records: OS resolver first (on Android that is netd, which honours
//! Private DNS/DoT and the carrier's own resolvers - the same path the Node
//! app takes, and the only path some networks answer truthfully), then DoH
//! (dns.google, cloudflare-dns.com, pinned to their well-known anycast IPs so
//! a network that poisons the resolver hostnames cannot break the bootstrap;
//! TLS still validates the certificate), then plain UDP via 1.1.1.1.
//!
//! SRV records: the OS resolver cannot answer SRV, so the chain is DoH then
//! UDP 1.1.1.1.
//!
//! `resolve_address_report` additionally returns which path answered and
//! human-readable notes, so the web UI console can show exactly what happened.

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use thiserror::Error;
use trust_dns_resolver::{
    config::{ResolverConfig, ResolverOpts},
    TokioAsyncResolver,
};

use crate::ServerAddress;

#[derive(Error, Debug)]
pub enum ResolverError {
    #[error("No SRV record found")]
    NoSrvRecord,
    #[error("No IP found")]
    NoIp,
}

/// How a lookup resolved, for the web UI console.
pub struct ResolveReport {
    pub addr: SocketAddr,
    /// Short label of the answering path, e.g. "system", "DoH dns.google" or
    /// "UDP 1.1.1.1".
    pub via: String,
    /// Human-readable lines describing the lookup (SRV redirects, fallbacks).
    pub notes: Vec<String>,
}

fn first_ip(answers: &[String]) -> Option<IpAddr> {
    answers.iter().find_map(|d| d.parse::<IpAddr>().ok())
}

/// Outcome of one DoH qname/qtype query.
enum Doh {
    /// NOERROR; answers filtered to the requested record type (may be empty).
    Answers(Vec<String>, &'static str),
    /// NXDOMAIN: the name definitively does not exist.
    NoRecord,
    /// Both providers failed at transport level; error notes attached.
    Failed(Vec<String>),
}

/// One DoH query against dns.google, then cloudflare-dns.com, both reached by
/// pinned IP so poisoned bootstrap DNS cannot break them.
async fn doh(name: &str, qtype: &str, type_id: u64) -> Doh {
    let google: [SocketAddr; 2] = [
        "8.8.8.8:443".parse().unwrap(),
        "8.8.4.4:443".parse().unwrap(),
    ];
    let cloudflare: [SocketAddr; 2] = [
        "1.1.1.1:443".parse().unwrap(),
        "1.0.0.1:443".parse().unwrap(),
    ];
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .resolve_to_addrs("dns.google", &google)
        .resolve_to_addrs("cloudflare-dns.com", &cloudflare)
        .build()
    {
        Ok(c) => c,
        Err(e) => return Doh::Failed(vec![format!("DoH https client: {e}")]),
    };
    let providers = [
        ("dns.google", format!("https://dns.google/resolve?name={name}&type={qtype}")),
        ("cloudflare", format!("https://cloudflare-dns.com/dns-query?name={name}&type={qtype}")),
    ];
    let mut errs = Vec::new();
    for (pname, url) in providers {
        let resp = match client
            .get(&url)
            .header("accept", "application/dns-json")
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                errs.push(format!("DoH {pname}: {e}"));
                continue;
            }
        };
        let Ok(v) = resp.json::<serde_json::Value>().await else {
            errs.push(format!("DoH {pname}: bad json"));
            continue;
        };
        let status = v.get("Status").and_then(|s| s.as_i64()).unwrap_or(-1);
        if status == 3 {
            return Doh::NoRecord;
        }
        if status != 0 {
            errs.push(format!("DoH {pname}: dns status {status}"));
            continue;
        }
        let answers = v
            .get("Answer")
            .and_then(|a| a.as_array())
            .map(|arr| {
                arr.iter()
                    .filter(|a| a.get("type").and_then(|t| t.as_u64()) == Some(type_id))
                    .filter_map(|a| a.get("data").and_then(|d| d.as_str()).map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        return Doh::Answers(answers, pname);
    }
    Doh::Failed(errs)
}

fn udp_resolver() -> TokioAsyncResolver {
    TokioAsyncResolver::tokio(ResolverConfig::cloudflare(), ResolverOpts::default())
}

/// SRV lookup `_minecraft._tcp.<host>`: DoH first, then UDP 1.1.1.1 (the OS
/// resolver cannot answer SRV). Ok(Some) = redirect target; Ok(None) = no
/// usable SRV record (proceed to A); never fails the whole resolution - an
/// SRV transport failure just means "try A".
async fn resolve_srv(host: &str, notes: &mut Vec<String>) -> Option<(String, u16)> {
    match doh(&format!("_minecraft._tcp.{host}"), "SRV", 33).await {
        Doh::Answers(srv, via) if !srv.is_empty() => {
            // SRV data: "<priority> <weight> <port> <target.>"
            let parts: Vec<&str> = srv[0].split_whitespace().collect();
            if parts.len() == 4 {
                if let Ok(port) = parts[2].parse::<u16>() {
                    let target = parts[3].trim_end_matches('.').to_string();
                    notes.push(format!(
                        "SRV _minecraft._tcp.{host} -> {target}:{port} (DoH {via})"
                    ));
                    return Some((target, port));
                }
            }
            notes.push(format!("SRV answer for {host} not understood: {}", srv[0]));
            None
        }
        Doh::Answers(_, _) | Doh::NoRecord => {
            notes.push(format!("no SRV record for _minecraft._tcp.{host} (DoH)"));
            None
        }
        Doh::Failed(errs) => {
            notes.extend(errs);
            match udp_resolver()
                .srv_lookup(format!("_minecraft._tcp.{host}").as_str())
                .await
            {
                Ok(res) => match res.iter().next() {
                    Some(r) => {
                        let target = r.target().to_ascii().trim_end_matches('.').to_string();
                        let port = r.port();
                        notes.push(format!(
                            "SRV _minecraft._tcp.{host} -> {target}:{port} (UDP 1.1.1.1)"
                        ));
                        Some((target, port))
                    }
                    None => None,
                },
                Err(e) => {
                    notes.push(format!("no SRV for _minecraft._tcp.{host} via UDP either ({e})"));
                    None
                }
            }
        }
    }
}

/// A record: OS resolver first, then DoH, then UDP 1.1.1.1.
/// Ok(Some) = (addr, path label); Ok(None) = definitively no A record;
/// Err = every path failed at transport level.
async fn resolve_host_a(
    host: &str,
    port: u16,
    notes: &mut Vec<String>,
) -> Result<Option<(SocketAddr, String)>, ()> {
    // 1. OS resolver (Android netd / Private DNS).
    match tokio::net::lookup_host((host, port)).await {
        Ok(iter) => {
            let v: Vec<SocketAddr> = iter.collect();
            let pick = v.iter().find(|a| a.is_ipv4()).or_else(|| v.first());
            match pick {
                Some(sa) => return Ok(Some((*sa, "system".to_string()))),
                None => notes.push(format!("system resolver: empty answer for {host}")),
            }
        }
        Err(e) => notes.push(format!("system resolver: {e}")),
    }
    // 2. DoH (pinned IPs).
    match doh(host, "A", 1).await {
        Doh::Answers(a, via) => {
            return match first_ip(&a) {
                Some(ip) => Ok(Some((SocketAddr::new(ip, port), format!("DoH {via}")))),
                None => {
                    notes.push(format!("no A record for {host} (DoH {via})"));
                    Ok(None)
                }
            };
        }
        Doh::NoRecord => {
            notes.push(format!("{host}: no such name (DoH NXDOMAIN)"));
            return Ok(None);
        }
        Doh::Failed(errs) => notes.extend(errs),
    }
    // 3. UDP 1.1.1.1.
    match udp_resolver().lookup_ip(host).await {
        Ok(ips) => match ips.iter().next() {
            Some(ip) => Ok(Some((
                SocketAddr::new(ip, port),
                "UDP 1.1.1.1 (system+DoH failed)".to_string(),
            ))),
            None => {
                notes.push(format!("no A record for {host} (UDP 1.1.1.1)"));
                Ok(None)
            }
        },
        Err(e) => {
            notes.push(format!("UDP 1.1.1.1: {e}"));
            Err(())
        }
    }
}

/// Resolve a Minecraft server address and report how it was answered.
#[must_use]
pub async fn resolve_address_report(
    address: &ServerAddress,
) -> Result<ResolveReport, ResolverError> {
    let mut notes = Vec::new();
    if let Ok(ip) = address.host.parse::<IpAddr>() {
        return Ok(ResolveReport {
            addr: SocketAddr::new(ip, address.port),
            via: "literal IP".to_string(),
            notes,
        });
    }
    // Vanilla semantics: SRV only for the default port. The UI stores a
    // bare host as host:25565, so 25565 must keep doing SRV (SRV-only
    // servers like play.eventmc.xyz have no A record); an explicitly typed
    // non-default port means "this exact port", so skip SRV there.
    if address.port != 25565 {
        notes.push(format!(
            "port {} given explicitly, skipping SRV",
            address.port
        ));
    }
    let srv = if address.port == 25565 {
        resolve_srv(&address.host, &mut notes).await
    } else {
        None
    };
    if let Some((target, port)) = srv {
        return match resolve_host_a(&target, port, &mut notes).await {
            Ok(Some((addr, via))) => Ok(ResolveReport { addr, via, notes }),
            Ok(None) => {
                notes.push(format!("{target}: no A record for the SRV target"));
                Err(ResolverError::NoIp)
            }
            Err(()) => {
                notes.push(format!("{target}: every resolver path failed"));
                Err(ResolverError::NoIp)
            }
        };
    }
    match resolve_host_a(&address.host, address.port, &mut notes).await {
        Ok(Some((addr, via))) => Ok(ResolveReport { addr, via, notes }),
        Ok(None) => {
            notes.push(format!("{}: no such host", address.host));
            Err(ResolverError::NoIp)
        }
        Err(()) => {
            notes.push(format!("{}: every resolver path failed", address.host));
            Err(ResolverError::NoIp)
        }
    }
}

/// Resolve a Minecraft server address into an IP address and port.
/// If it's already an IP address, it's returned as-is.
#[must_use]
pub async fn resolve_address(address: &ServerAddress) -> Result<SocketAddr, ResolverError> {
    resolve_address_report(address).await.map(|r| r.addr)
}
