//! Traceroute without privileges: the technique `tracepath` uses. UDP probes go out with a
//! rising TTL (hop limit); the ICMP "time exceeded" each router sends back is delivered to the
//! sending socket's *error queue* (`IP_RECVERR` / `IPV6_RECVERR`), read with
//! `recvmsg(MSG_ERRQUEUE)`. No raw sockets, no capabilities and no external program, so it
//! runs as the unprivileged `signal` user under systemd. Linux only; elsewhere every trace
//! reports "not supported".
//!
//! A trace is a list of hops: the router's address and the round-trip time, or silence. The
//! path that matters is the ordered list of networks (ASNs) the hops belong to, which is
//! steadier than addresses (ECMP spreads packets over parallel routers); see `path.rs`.

use serde::{Deserialize, Serialize};
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

/// The first destination port, as traceroute uses (33434 + TTL).
pub const BASE_PORT: u16 = 33434;

/// One hop of a trace.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Hop {
    pub ttl: u8,
    /// The router that answered; None when nothing answered in time.
    pub address: Option<IpAddr>,
    pub rtt_ms: Option<f64>,
    /// The destination itself answered (port unreachable): the trace is complete.
    pub reached: bool,
    /// Another "unreachable" answer (no route, filtered): the trace stops here.
    pub unreachable: Option<String>,
    /// The router's reverse-DNS name, and the city it points to (or geolocation's).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub city: Option<String>,
    /// Filled in later from RIPEstat (public addresses only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asn: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub holder: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TraceOptions {
    pub max_hops: u8,
    /// How long to wait for each probe's answer.
    pub wait: Duration,
    /// Probes per TTL when the first gets no answer.
    pub attempts: u8,
    /// Stop after this many silent hops in a row (the rest of the path filters probes).
    pub silent_limit: u8,
}

impl Default for TraceOptions {
    fn default() -> Self {
        TraceOptions {
            max_hops: 24,
            wait: Duration::from_millis(900),
            attempts: 2,
            silent_limit: 5,
        }
    }
}

/// What an error-queue message says.
#[derive(Debug, Clone, PartialEq)]
pub struct ErrorReport {
    /// SO_EE_ORIGIN_*: 1 local, 2 ICMP, 3 ICMPv6.
    pub origin: u8,
    pub icmp_type: u8,
    pub icmp_code: u8,
    pub errno: u32,
    /// Who sent the ICMP message (SO_EE_OFFENDER).
    pub offender: Option<IpAddr>,
}

/// The kind of answer, from the report.
#[derive(Debug, Clone, PartialEq)]
pub enum Answer {
    /// A router on the way: TTL ran out there.
    TimeExceeded,
    /// The destination answered "port unreachable": reached.
    Reached,
    /// Unreachable for another reason (no route, filtered…).
    Unreachable(String),
    /// Something local (e.g. message too long); not an answer from the network.
    Local,
}

pub const SOL_IP: i32 = 0;
pub const IP_RECVERR: i32 = 11;
pub const SOL_IPV6: i32 = 41;
pub const IPV6_RECVERR: i32 = 25;
const AF_INET: u16 = 2;
const AF_INET6: u16 = 10;

/// Parses one control message from `recvmsg(MSG_ERRQUEUE)`: a `struct sock_extended_err`
/// (16 bytes, host byte order) followed by the offender's `sockaddr`. Anything else is None.
pub fn parse_error(level: i32, kind: i32, data: &[u8]) -> Option<ErrorReport> {
    let ours =
        (level == SOL_IP && kind == IP_RECVERR) || (level == SOL_IPV6 && kind == IPV6_RECVERR);
    if !ours || data.len() < 16 {
        return None;
    }
    let errno = u32::from_ne_bytes(data[0..4].try_into().ok()?);
    let (origin, icmp_type, icmp_code) = (data[4], data[5], data[6]);
    let addr = &data[16..];
    let offender = if addr.len() >= 2 {
        match u16::from_ne_bytes([addr[0], addr[1]]) {
            AF_INET if addr.len() >= 8 => {
                Some(IpAddr::from(<[u8; 4]>::try_from(&addr[4..8]).ok()?))
            }
            AF_INET6 if addr.len() >= 24 => {
                Some(IpAddr::from(<[u8; 16]>::try_from(&addr[8..24]).ok()?))
            }
            _ => None,
        }
    } else {
        None
    };
    Some(ErrorReport {
        origin,
        icmp_type,
        icmp_code,
        errno,
        offender,
    })
}

impl ErrorReport {
    pub fn answer(&self) -> Answer {
        match (self.origin, self.icmp_type, self.icmp_code) {
            (2, 11, _) | (3, 3, _) => Answer::TimeExceeded,
            (2, 3, 3) | (3, 1, 4) => Answer::Reached,
            (2, 3, code) => Answer::Unreachable(
                match code {
                    0 => "network unreachable",
                    1 => "host unreachable",
                    9 | 10 | 13 => "administratively filtered",
                    _ => "unreachable",
                }
                .into(),
            ),
            (3, 1, code) => Answer::Unreachable(
                match code {
                    0 => "no route",
                    1 => "administratively filtered",
                    3 => "address unreachable",
                    _ => "unreachable",
                }
                .into(),
            ),
            _ => Answer::Local,
        }
    }
}

/// Whether this build can trace.
pub const SUPPORTED: bool = cfg!(target_os = "linux");

/// Traces the path to `target` (port numbers are chosen per TTL). Blocking: run it on a
/// blocking thread.
pub fn trace(target: IpAddr, options: TraceOptions) -> Result<Vec<Hop>, String> {
    imp::trace(target, options)
}

#[cfg(not(target_os = "linux"))]
mod imp {
    use super::*;
    pub fn trace(_: IpAddr, _: TraceOptions) -> Result<Vec<Hop>, String> {
        Err("Traceroute is supported only on Linux.".into())
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use super::*;
    use socket2::{Domain, Protocol, SockAddr, Socket, Type};
    use std::os::fd::AsRawFd;
    use std::time::Instant;

    fn set_int(fd: i32, level: i32, name: i32, value: i32) -> std::io::Result<()> {
        // SAFETY: a valid descriptor and a pointer to an int of the given size.
        let rc = unsafe {
            libc::setsockopt(
                fd,
                level,
                name,
                (&value as *const i32).cast(),
                std::mem::size_of::<i32>() as libc::socklen_t,
            )
        };
        if rc == 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    }

    /// Waits up to `wait` for the error queue (or a stray reply) to have something.
    fn ready(fd: i32, wait: Duration) -> bool {
        let mut pfd = libc::pollfd {
            fd,
            events: libc::POLLERR | libc::POLLIN,
            revents: 0,
        };
        let ms = wait.as_millis().min(i32::MAX as u128) as i32;
        // SAFETY: one valid pollfd.
        let rc = unsafe { libc::poll(&mut pfd, 1, ms) };
        rc > 0
    }

    /// One message from the error queue: the probe payload we sent, and the parsed report.
    fn read_error(fd: i32) -> Option<(Vec<u8>, Option<ErrorReport>)> {
        let mut data = [0u8; 256];
        let mut control = [0u64; 64];
        let mut name: libc::sockaddr_storage = unsafe { std::mem::zeroed() };
        let mut iov = libc::iovec {
            iov_base: data.as_mut_ptr().cast(),
            iov_len: data.len(),
        };
        // SAFETY: msghdr is plain data; every pointer refers to a live local buffer.
        let mut msg: libc::msghdr = unsafe { std::mem::zeroed() };
        msg.msg_name = (&mut name as *mut libc::sockaddr_storage).cast();
        msg.msg_namelen = std::mem::size_of::<libc::sockaddr_storage>() as libc::socklen_t;
        msg.msg_iov = &mut iov;
        msg.msg_iovlen = 1;
        msg.msg_control = control.as_mut_ptr().cast();
        msg.msg_controllen = std::mem::size_of_val(&control) as _;
        // SAFETY: as above.
        let n = unsafe { libc::recvmsg(fd, &mut msg, libc::MSG_ERRQUEUE | libc::MSG_DONTWAIT) };
        if n < 0 {
            return None;
        }
        let mut report = None;
        // SAFETY: walking the control buffer the kernel filled, with libc's own macros.
        unsafe {
            let mut cmsg = libc::CMSG_FIRSTHDR(&msg);
            while !cmsg.is_null() {
                let header = &*cmsg;
                let len = header.cmsg_len as usize - libc::CMSG_LEN(0) as usize;
                let bytes = std::slice::from_raw_parts(libc::CMSG_DATA(cmsg), len);
                if let Some(r) = parse_error(header.cmsg_level, header.cmsg_type, bytes) {
                    report = Some(r);
                }
                cmsg = libc::CMSG_NXTHDR(&msg, cmsg);
            }
        }
        Some((data[..n as usize].to_vec(), report))
    }

    /// Drops ordinary replies (a UDP service that answers our probe): it means "reached".
    fn read_reply(socket: &Socket) -> bool {
        let mut buf = [std::mem::MaybeUninit::<u8>::uninit(); 512];
        socket.recv(&mut buf).is_ok()
    }

    pub fn trace(target: IpAddr, options: TraceOptions) -> Result<Vec<Hop>, String> {
        let v6 = target.is_ipv6();
        let socket = Socket::new(
            if v6 { Domain::IPV6 } else { Domain::IPV4 },
            Type::DGRAM,
            Some(Protocol::UDP),
        )
        .map_err(|e| format!("Cannot open a UDP socket: {e}"))?;
        socket
            .set_nonblocking(true)
            .map_err(|e| format!("Socket setup failed: {e}"))?;
        let fd = socket.as_raw_fd();
        let (level, name) = if v6 {
            (SOL_IPV6, IPV6_RECVERR)
        } else {
            (SOL_IP, IP_RECVERR)
        };
        set_int(fd, level, name, 1).map_err(|e| format!("IP_RECVERR is not available: {e}"))?;
        let mut hops = Vec::new();
        let mut silent = 0;
        for ttl in 1..=options.max_hops {
            if v6 {
                socket.set_unicast_hops_v6(ttl as u32)
            } else {
                socket.set_ttl_v4(ttl as u32)
            }
            .map_err(|e| format!("Cannot set the TTL: {e}"))?;
            let mut hop = Hop {
                ttl,
                ..Hop::default()
            };
            'attempts: for attempt in 0..options.attempts.max(1) {
                let port = BASE_PORT + ttl as u16;
                let payload = [b'S', b'G', b'N', b'L', ttl, attempt, 0, 0];
                let started = Instant::now();
                let to = SockAddr::from(SocketAddr::new(target, port));
                if let Err(e) = socket.send_to(&payload, &to) {
                    // An earlier probe's error can surface here; it is read below.
                    if e.raw_os_error() == Some(libc::EMSGSIZE) {
                        return Err("The path's MTU refused the probe.".into());
                    }
                }
                let deadline = started + options.wait;
                loop {
                    let left = deadline.saturating_duration_since(Instant::now());
                    if left.is_zero() || !ready(fd, left) {
                        break;
                    }
                    while let Some((sent, report)) = read_error(fd) {
                        // Only the answer to this very probe counts.
                        if sent.len() < 6
                            || sent[..4] != *b"SGNL"
                            || sent[4] != ttl
                            || sent[5] != attempt
                        {
                            continue;
                        }
                        let Some(report) = report else { continue };
                        hop.address = report.offender;
                        hop.rtt_ms = Some(started.elapsed().as_secs_f64() * 1000.0);
                        match report.answer() {
                            Answer::TimeExceeded => {}
                            Answer::Reached => hop.reached = true,
                            Answer::Unreachable(why) => hop.unreachable = Some(why),
                            Answer::Local => {
                                hop.address = None;
                                hop.rtt_ms = None;
                                continue;
                            }
                        }
                        break 'attempts;
                    }
                    if read_reply(&socket) {
                        hop.address = Some(target);
                        hop.rtt_ms = Some(started.elapsed().as_secs_f64() * 1000.0);
                        hop.reached = true;
                        break 'attempts;
                    }
                }
            }
            let stop = hop.reached || hop.unreachable.is_some();
            silent = if hop.address.is_none() { silent + 1 } else { 0 };
            hops.push(hop);
            if stop || silent >= options.silent_limit {
                break;
            }
        }
        // Trailing silence says nothing about the path.
        while hops.last().is_some_and(|h| h.address.is_none()) && hops.len() > 1 {
            hops.pop();
        }
        Ok(hops)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A captured IPv4 "time exceeded" from 192.0.2.1 (errno EHOSTUNREACH, origin ICMP).
    fn v4_time_exceeded() -> Vec<u8> {
        let mut b = Vec::new();
        b.extend(113u32.to_ne_bytes()); // ee_errno = EHOSTUNREACH
        b.extend([2, 11, 0, 0]); // origin ICMP, type 11, code 0, pad
        b.extend(0u32.to_ne_bytes()); // ee_info
        b.extend(0u32.to_ne_bytes()); // ee_data
        b.extend(2u16.to_ne_bytes()); // AF_INET
        b.extend([0, 0]); // port
        b.extend([192, 0, 2, 1]);
        b.extend([0u8; 8]);
        b
    }

    /// A captured IPv6 "port unreachable" from 2001:db8::53.
    fn v6_port_unreachable() -> Vec<u8> {
        let mut b = Vec::new();
        b.extend(111u32.to_ne_bytes()); // ECONNREFUSED
        b.extend([3, 1, 4, 0]); // origin ICMPv6, type 1, code 4
        b.extend(0u32.to_ne_bytes());
        b.extend(0u32.to_ne_bytes());
        b.extend(10u16.to_ne_bytes()); // AF_INET6
        b.extend([0, 0]);
        b.extend(0u32.to_ne_bytes()); // flowinfo
        b.extend([
            0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x53,
        ]);
        b.extend(0u32.to_ne_bytes()); // scope id
        b
    }

    #[test]
    fn error_queue_messages_are_read_for_both_families() {
        let r = parse_error(SOL_IP, IP_RECVERR, &v4_time_exceeded()).unwrap();
        assert_eq!(r.offender, Some("192.0.2.1".parse().unwrap()));
        assert_eq!(r.answer(), Answer::TimeExceeded);
        let r = parse_error(SOL_IPV6, IPV6_RECVERR, &v6_port_unreachable()).unwrap();
        assert_eq!(r.offender, Some("2001:db8::53".parse().unwrap()));
        assert_eq!(r.answer(), Answer::Reached);
        assert_eq!(parse_error(SOL_IP, 99, &v4_time_exceeded()), None);
        assert_eq!(parse_error(SOL_IP, IP_RECVERR, &[0; 8]), None);
        let mut filtered = v4_time_exceeded();
        filtered[5] = 3;
        filtered[6] = 13;
        assert_eq!(
            parse_error(SOL_IP, IP_RECVERR, &filtered).unwrap().answer(),
            Answer::Unreachable("administratively filtered".into())
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn tracing_loopback_reaches_it_in_one_hop_without_privileges() {
        let hops = trace("127.0.0.1".parse().unwrap(), TraceOptions::default()).unwrap();
        assert_eq!(hops.len(), 1, "{hops:?}");
        assert!(hops[0].reached);
        assert_eq!(hops[0].address, Some("127.0.0.1".parse().unwrap()));
        assert!(hops[0].rtt_ms.unwrap() < 900.0);
    }
}
