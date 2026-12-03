//! Resolve IPs from hostnames.
//!
//! DoH-first (Google, then Cloudflare JSON API) because some ISPs intercept
//! UDP/53 and mis-resolve game hostnames (observed: a Minecraft server name
//! answering with the subscriber's own IP). Falls back to the original
//! trust-dns UDP path when DoH is unreachable.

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

/// One DoH query against dns.google, then cloudflare-dns.com. Returns the
/// `data` fields of all answers, Some(empty) for a valid NODATA/NXDOMAIN
/// response, and None only when both transports fail (caller falls back to
/// UDP DNS).
async fn doh(name: &str, qtype: &str) -> Option<Vec<String>> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .build()
        .ok()?;
    let urls = [
        format!("https://dns.google/resolve?name={name}&type={qtype}"),
        format!("https://cloudflare-dns.com/dns-query?name={name}&type={qtype}"),
    ];
    for url in urls {
        let Ok(resp) = client
            .get(&url)
            .header("accept", "application/dns-json")
            .send()
            .await
        else {
            continue;
        };
        let Ok(v) = resp.json::<serde_json::Value>().await else {
            continue;
        };
        let answers = v
            .get("Answer")
            .and_then(|a| a.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|a| a.get("data").and_then(|d| d.as_str()).map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        return Some(answers);
    }
    None
}

fn first_ip(answers: &[String]) -> Option<IpAddr> {
    answers.iter().find_map(|d| d.parse::<IpAddr>().ok())
}

/// DoH resolution: SRV `_minecraft._tcp.<host>` first (a redirect carries the
/// real port, e.g. play.bananamc.fun -> podar.bananamc.fun:19138), then A.
#[async_recursion]
async fn resolve_doh(address: &ServerAddress) -> Option<SocketAddr> {
    if let Ok(ip) = address.host.parse::<IpAddr>() {
        return Some(SocketAddr::new(ip, address.port));
    }
    let srv = doh(&format!("_minecraft._tcp.{}", address.host), "SRV").await?;
    if let Some(first) = srv.first() {
        // SRV data: "<priority> <weight> <port> <target.>"
        let parts: Vec<&str> = first.split_whitespace().collect();
        if parts.len() == 4 {
            let port: u16 = parts[2].parse().ok()?;
            let target = parts[3].trim_end_matches('.').to_string();
            if target.eq_ignore_ascii_case(&address.host) {
                let a = doh(&target, "A").await?;
                return Some(SocketAddr::new(first_ip(&a)?, port));
            }
            return resolve_doh(&ServerAddress { host: target, port }).await;
        }
    }
    let a = doh(&address.host, "A").await?;
    Some(SocketAddr::new(first_ip(&a)?, address.port))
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

/// Resolve a Minecraft server address into an IP address and port.
/// If it's already an IP address, it's returned as-is.
#[must_use]
pub async fn resolve_address(address: &ServerAddress) -> Result<SocketAddr, ResolverError> {
    if let Ok(ip) = address.host.parse::<IpAddr>() {
        return Ok(SocketAddr::new(ip, address.port));
    }
    if let Some(sock) = resolve_doh(address).await {
        return Ok(sock);
    }
    resolve_udp(address).await
}
