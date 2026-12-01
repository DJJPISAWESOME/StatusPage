//! `tcp` checks: can we open a connection to host:port, and how long does it take. The
//! connection is closed straight away; nothing is sent.

use super::config::TcpProbe;
use super::http::millis;
use super::state::{Detail, Health, Outcome};
use std::time::{Duration, Instant};

/// Plain words for a connection error.
pub fn connect_failure(error: &std::io::Error) -> String {
    use std::io::ErrorKind::*;
    match error.kind() {
        ConnectionRefused => "The connection was refused.".into(),
        HostUnreachable | NetworkUnreachable => "The network path to it is down.".into(),
        NotFound => "Its name doesn't resolve.".into(),
        _ => format!("It can't be reached ({error})."),
    }
}

pub async fn run(name: &str, probe: &TcpProbe, timeout: Duration) -> Outcome {
    let down = format!("{name} is down from inside the district.");
    let started = Instant::now();
    match tokio::time::timeout(timeout, tokio::net::TcpStream::connect(&probe.address)).await {
        Err(_) => Outcome::new(
            Health::Problem,
            format!("No answer within {}.", millis(timeout.as_millis() as f64)),
        )
        .headline(down),
        Ok(Err(e)) => Outcome::new(Health::Problem, connect_failure(&e)).headline(down),
        Ok(Ok(stream)) => {
            drop(stream);
            let ms = started.elapsed().as_secs_f64() * 1000.0;
            let (health, headline) = if ms >= probe.latency.crit_ms as f64 {
                (
                    Health::Problem,
                    Some(format!("{name} is very slow from inside the district.")),
                )
            } else if ms >= probe.latency.warn_ms as f64 {
                (
                    Health::Attention,
                    Some(format!("{name} is slow from inside the district.")),
                )
            } else {
                (Health::Ok, None)
            };
            let mut outcome = Outcome::new(
                health,
                format!("Connected to {} in {}.", probe.address, millis(ms)),
            )
            .latency(ms);
            outcome.headline = headline;
            outcome.details.push(Detail::new("Connect", millis(ms)));
            outcome
        }
    }
}
