//! Resolve IPs from hostnames.
//!
//! DoH-first (Google, then Cloudflare JSON API) because some ISPs intercept
//! UDP/53 and mis-resolve game hostnames (observed: a Minecraft server name
//! answering with the subscriber's own IP, and SRV queries silently dropped).
//! Falls back to the original trust-dns UDP path when DoH is unreachable.
//!
//! The DoH endpoints are pinned to their well-known anycast IPs
//! (dns.google -> 8.8.8.8/8.8.4.4, cloudflare-dns.com -> 1.1.1.1/1.0.0.1) so a
//! network that poisons the *resolver hostnames* cannot break the DoH
//! bootstrap itself; TLS still validates the certificate for the hostname.
//!
//! `resolve_address_report` additionally returns which path answered and
//! human-readable notes, so the web UI console can show exactly what happened.

use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use async_recursion::async_recursion;
use thiserror::Error;
use trust_dns_resolver::{
    config::{ResolverConfig, ResolverOpts},
    Name, TokioAsyncResolver,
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
    /// Short label of the answering path, e.g. "DoH dns.google" or
    /// "UDP 1.1.1.1 (DoH blocked)".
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
        Err(e) => return Doh::Failed(vec![format!("DoH https client: {e}")] ),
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

/// DoH resolution: SRV `_minecraft._tcp.<host>` first (a redirect carries the
/// real port, e.g. play.bananamc.fun -> podar.bananamc.fun:19138), then A.
///
/// Ok(Some) = resolved, Ok(None) = definitively no such host (no UDP
/// fallback: a tampered wildcard answer is worse than an error),
/// Err = DoH transport failed (caller may fall back to UDP).
#[async_recursion]
async fn resolve_doh(
    address: &ServerAddress,
    notes: &mut Vec<String>,
) -> Result<Option<(SocketAddr, String)>, ()> {
    if let Ok(ip) = address.host.parse::<IpAddr>() {
        return Ok(Some((SocketAddr::new(ip, address.port), "literal IP".to_string())));
    }
    match doh(&format!("_minecraft._tcp.{}", address.host), "SRV", 33).await {
        Doh::Answers(srv, via) if !srv.is_empty() => {
            // SRV data: "<priority> <weight> <port> <target.>"
            let parts: Vec<&str> = srv[0].split_whitespace().collect();
            if parts.len() == 4 {
                if let Ok(port) = parts[2].parse::<u16>() {
                    let target = parts[3].trim_end_matches('.').to_string();
                    notes.push(format!(
                        "SRV _minecraft._tcp.{} -> {target}:{port} (DoH {via})",
                        address.host
                    ));
                    if !target.eq_ignore_ascii_case(&address.host) {
                        return resolve_doh(&ServerAddress { host: target, port }, notes).await;
                    }
                    // Self-referential target: just take its A record.
                    return match doh(&target, "A", 1).await {
                        Doh::Answers(a, via2) => match first_ip(&a) {
                            Some(ip) => Ok(Some((SocketAddr::new(ip, port), format!("DoH {via2}")))),
                            None => Ok(None),
                        },
                        Doh::NoRecord => Ok(None),
                        Doh::Failed(errs) => {
                            notes.extend(errs);
                            Err(())
                        }
                    };
                }
            }
            notes.push(format!("SRV answer for {} not understood: {}", address.host, srv[0]));
        }
        Doh::Answers(_, _) | Doh::NoRecord => {
            notes.push(format!("no SRV record for _minecraft._tcp.{}", address.host));
        }
        Doh::Failed(errs) => {
            notes.extend(errs);
            return Err(());
        }
    }
    match doh(&address.host, "A", 1).await {
        Doh::Answers(a, via) => match first_ip(&a) {
            Some(ip) => Ok(Some((SocketAddr::new(ip, address.port), format!("DoH {via}")))),
            None => Ok(None),
        },
        Doh::NoRecord => Ok(None),
        Doh::Failed(errs) => {
            notes.extend(errs);
            Err(())
        }
    }
}

/// UDP resolution via Cloudflare 1.1.1.1 (the original azalea path).
#[async_recursion]
async fn resolve_udp(address: &ServerAddress) -> Result<SocketAddr, ResolverError> {
    let resolver = TokioAsyncResolver::tokio(ResolverConfig::cloudflare(), ResolverOpts::default());

    // first, we do a srv lookup for _minecraft._tcp.<host>
    let srv_redirect_result = resolver
        .srv_lookup(format!("_minecraft._tcp.{}", address.host).as_str())
        .await;

    // if it resolves that means it's a redirect so we call resolve_udp again
    // with the new host
    if let Ok(redirect_result) = srv_redirect_result {
        let redirect_srv = redirect_result
            .iter()
            .next()
            .ok_or(ResolverError::NoSrvRecord)?;
        let redirect_address = ServerAddress {
            host: redirect_srv.target().to_ascii(),
            port: redirect_srv.port(),
        };

        if redirect_address.host == address.host {
            let lookup_ip_result = resolver.lookup_ip(redirect_address.host).await;
            let lookup_ip = lookup_ip_result.map_err(|_| ResolverError::NoIp)?;
            return Ok(SocketAddr::new(
                lookup_ip.iter().next().unwrap(),
                redirect_address.port,
            ));
        }

        return resolve_udp(&redirect_address).await;
    }

    // there's no redirect, try to resolve this as an ip address
    let name = Name::from_ascii(&address.host).map_err(|_| ResolverError::NoIp)?;
    let lookup_ip_result = resolver.lookup_ip(name).await;
    let lookup_ip = lookup_ip_result.map_err(|_| ResolverError::NoIp)?;

    Ok(SocketAddr::new(
        lookup_ip.iter().next().unwrap(),
        address.port,
    ))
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
    match resolve_doh(address, &mut notes).await {
        Ok(Some((addr, via))) => return Ok(ResolveReport { addr, via, notes }),
        Ok(None) => {
            notes.push(format!("{}: no such host (NXDOMAIN/no A record)", address.host));
            return Err(ResolverError::NoIp);
        }
        Err(()) => {
            notes.push(
                "DoH unreachable from this network; falling back to UDP 1.1.1.1 (answers may be tampered)"
                    .to_string(),
            );
        }
    }
    let addr = resolve_udp(address).await?;
    notes.push("answered via UDP 1.1.1.1".to_string());
    Ok(ResolveReport {
        addr,
        via: "UDP 1.1.1.1 (DoH blocked)".to_string(),
        notes,
    })
}

/// Resolve a Minecraft server address into an IP address and port.
/// If it's already an IP address, it's returned as-is.
#[must_use]
pub async fn resolve_address(address: &ServerAddress) -> Result<SocketAddr, ResolverError> {
    resolve_address_report(address).await.map(|r| r.addr)
}
