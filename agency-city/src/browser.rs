use serde::Serialize;
use std::net::IpAddr;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserResponse {
    pub url: String,
    pub status: u16,
    pub content_type: String,
    pub body: String,
    pub truncated: bool,
    pub links: Vec<String>,
}

/// Every private IPv4 the machine can see, for the quick-link bar.
pub fn local_ips() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let push = |ip: String, out: &mut Vec<String>| {
        if !out.contains(&ip) {
            out.push(ip);
        }
    };
    if cfg!(windows) {
        if let Ok(txt) = std::process::Command::new("ipconfig").output() {
            let text = String::from_utf8_lossy(&txt.stdout).to_string();
            for line in text.lines() {
                for token in line.split_whitespace() {
                    let t = token.trim_matches(|c: char| !c.is_ascii_digit() && c != '.');
                    if let Ok(ip) = t.parse::<std::net::Ipv4Addr>() {
                        if ip.is_loopback() || ip.is_unspecified() || !is_private_v4(&ip) {
                            continue;
                        }
                        push(ip.to_string(), &mut out);
                    }
                }
            }
        }
    } else if let Ok(txt) = std::process::Command::new("hostname").arg("-I").output() {
        let text = String::from_utf8_lossy(&txt.stdout).to_string();
        for token in text.split_whitespace() {
            if let Ok(ip) = token.parse::<std::net::Ipv4Addr>() {
                if !ip.is_loopback() && is_private_v4(&ip) {
                    push(ip.to_string(), &mut out);
                }
            }
        }
    }
    out
}

/// Only loopback and private-range hosts are reachable from the preview.
fn is_allowed_host(host: &str) -> bool {
    let h = host
        .trim()
        .trim_matches(|c| c == '[' || c == ']')
        .to_lowercase();
    if h == "localhost" || h.ends_with(".localhost") {
        return true;
    }
    let Ok(ip) = h.parse::<IpAddr>() else {
        return false;
    };
    if ip.is_loopback() {
        return true;
    }
    let v4 = match ip {
        IpAddr::V4(v4) => v4,
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => v4,
            None => return false,
        },
    };
    let o = v4.octets();
    o[0] == 10 || (o[0] == 192 && o[1] == 168) || (o[0] == 172 && (16..=31).contains(&o[1]))
}

/// Only genuine private-range addresses count as "your local IP".
fn is_private_v4(ip: &std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 10 || (o[0] == 192 && o[1] == 168) || (o[0] == 172 && (16..=31).contains(&o[1]))
}

fn split_host_port(hostport: &str) -> Result<(String, u16), String> {
    let hp = hostport.trim();
    if hp.is_empty() {
        return Err("no host in url".into());
    }
    if let Some(rest) = hp.strip_prefix('[') {
        let (host, tail) = rest
            .split_once(']')
            .ok_or_else(|| "bad ipv6 host".to_string())?;
        let port = tail
            .strip_prefix(':')
            .and_then(|p| p.parse::<u16>().ok())
            .unwrap_or(80);
        return Ok((host.to_string(), port));
    }
    match hp.rsplit_once(':') {
        Some((host, port)) if port.chars().all(|c| c.is_ascii_digit()) && !port.is_empty() => {
            Ok((host.to_string(), port.parse::<u16>().unwrap_or(80)))
        }
        _ => Ok((hp.to_string(), 80)),
    }
}

fn decode_chunked(mut data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    loop {
        let Some(idx) = data.windows(2).position(|w| w == b"\r\n") else {
            break;
        };
        let size_line = String::from_utf8_lossy(&data[..idx]).to_string();
        let size_str = size_line.split(';').next().unwrap_or("").trim().to_string();
        let Ok(size) = usize::from_str_radix(&size_str, 16) else {
            break;
        };
        if size == 0 {
            break;
        }
        let start = idx + 2;
        let end = (start + size).min(data.len());
        out.extend_from_slice(&data[start..end]);
        if data.len() < end + 2 {
            break;
        }
        data = &data[end + 2..];
    }
    out
}

fn extract_links(html: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let lower = html.to_lowercase();
    let mut idx = 0usize;
    while let Some(pos) = lower[idx..].find("href=") {
        let abs = idx + pos + 5;
        let bytes = html.as_bytes();
        if abs >= bytes.len() {
            break;
        }
        let quote = bytes[abs];
        if quote != b'"' && quote != b'\'' {
            idx = abs;
            continue;
        }
        let start = abs + 1;
        let Some(end_rel) = html[start..].find(quote as char) else {
            break;
        };
        let href = html[start..start + end_rel].trim().to_string();
        if !href.is_empty() && !out.contains(&href) {
            out.push(href);
        }
        if out.len() >= 40 {
            break;
        }
        idx = start + end_rel;
    }
    out
}

/// Fetch a local page over plain http and hand back the HTML.
pub async fn fetch(url: &str) -> Result<BrowserResponse, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("no url".into());
    }
    if trimmed.starts_with("https://") {
        return Err(
            "the local preview speaks http:// only — point it at a local dev server".into(),
        );
    }
    let rest = trimmed.strip_prefix("http://").unwrap_or(trimmed);
    let rest = rest.split('#').next().unwrap_or(rest);
    let (hostport, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, "/"),
    };
    let (host, port) = split_host_port(hostport)?;
    if !is_allowed_host(&host) {
        return Err(format!(
            "{host} is not a local address — the preview only opens localhost and private IPs"
        ));
    }

    let addr = format!("{host}:{port}");
    let mut stream = tokio::time::timeout(Duration::from_secs(6), TcpStream::connect(&addr))
        .await
        .map_err(|_| format!("could not reach {addr} within 6s"))?
        .map_err(|e| format!("could not reach {addr}: {e}"))?;

    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: {hostport}\r\nUser-Agent: AgencyCityPreview/1.0\r\nAccept: text/html,application/xhtml+xml,*/*;q=0.8\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(request.as_bytes())
        .await
        .map_err(|e| e.to_string())?;

    let mut raw: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        match tokio::time::timeout(Duration::from_secs(6), stream.read(&mut chunk)).await {
            Ok(Ok(0)) => break,
            Ok(Ok(n)) => {
                raw.extend_from_slice(&chunk[..n]);
                if raw.len() > 2_500_000 {
                    break;
                }
            }
            Ok(Err(e)) => return Err(format!("read failed: {e}")),
            Err(_) => break,
        }
    }

    let Some(sep) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
        return Err("the server did not return an HTTP response".into());
    };
    let head = String::from_utf8_lossy(&raw[..sep]).to_string();
    let body_bytes = &raw[sep + 4..];
    let mut lines = head.lines();
    let status_line = lines.next().unwrap_or("");
    let status = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(0);
    let mut content_type = "text/html".to_string();
    let mut chunked = false;
    for l in lines {
        let lower = l.to_lowercase();
        if let Some(v) = lower.strip_prefix("content-type:") {
            content_type = v.trim().to_string();
        }
        if lower.starts_with("transfer-encoding:") && lower.contains("chunked") {
            chunked = true;
        }
    }
    let body = if chunked {
        decode_chunked(body_bytes)
    } else {
        body_bytes.to_vec()
    };
    let truncated = body.len() > 1_500_000;
    let slice = &body[..body.len().min(1_500_000)];
    let text = String::from_utf8_lossy(slice).to_string();
    let links = extract_links(&text);
    Ok(BrowserResponse {
        url: trimmed.to_string(),
        status,
        content_type,
        body: text,
        truncated,
        links,
    })
}
