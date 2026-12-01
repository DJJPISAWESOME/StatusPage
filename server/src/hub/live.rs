//! `/api/live`: a read-only WebSocket. Each connection gets the current snapshot at once and
//! every new one as it is published. "ping" is answered with "pong"; anything else closes
//! the connection, since browsers have nothing to say to the hub.

use super::Hub;
use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket};
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Arc, Mutex};
use tokio::sync::broadcast::error::RecvError;

/// Connection caps: a few boards per address is plenty, and this stops one client taking
/// every slot.
pub struct Connections {
    total: usize,
    per_ip: usize,
    open: Arc<Mutex<HashMap<IpAddr, usize>>>,
}

pub enum Refusal {
    Full,
    TooManyFromAddress,
}

/// Holds a connection slot until dropped.
pub struct Slot {
    ip: IpAddr,
    open: Arc<Mutex<HashMap<IpAddr, usize>>>,
}

impl Drop for Slot {
    fn drop(&mut self) {
        let mut open = self.open.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(count) = open.get_mut(&self.ip) {
            *count -= 1;
            if *count == 0 {
                open.remove(&self.ip);
            }
        }
    }
}

impl Connections {
    pub fn new(total: usize, per_ip: usize) -> Connections {
        Connections {
            total,
            per_ip,
            open: Arc::default(),
        }
    }

    pub fn reserve(&self, ip: IpAddr) -> Result<Slot, Refusal> {
        let mut open = self.open.lock().unwrap_or_else(|p| p.into_inner());
        if open.values().sum::<usize>() >= self.total {
            return Err(Refusal::Full);
        }
        let count = open.entry(ip).or_insert(0);
        if *count >= self.per_ip {
            return Err(Refusal::TooManyFromAddress);
        }
        *count += 1;
        Ok(Slot {
            ip,
            open: self.open.clone(),
        })
    }

    pub fn count(&self) -> usize {
        self.open
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .values()
            .sum()
    }
}

/// Serves one upgraded connection until either side closes it.
pub async fn serve(mut socket: WebSocket, hub: Arc<Hub>, _slot: Slot) {
    let mut updates = hub.subscribe();
    if socket
        .send(Message::Text(Utf8Bytes::from(hub.snapshot_text().as_ref())))
        .await
        .is_err()
    {
        return;
    }
    hub.ensure_collected();
    loop {
        tokio::select! {
            update = updates.recv() => match update {
                Ok(payload) => {
                    if socket.send(Message::Text(Utf8Bytes::from(payload.as_ref()))).await.is_err() {
                        return;
                    }
                }
                // A slow reader skips to the newest snapshot.
                Err(RecvError::Lagged(_)) => continue,
                Err(RecvError::Closed) => return,
            },
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(text))) if text.as_str() == "ping" => {
                    if socket.send(Message::Text("pong".into())).await.is_err() {
                        return;
                    }
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return,
                Some(Ok(_)) => {
                    let _ = socket
                        .send(Message::Close(Some(CloseFrame {
                            code: 1008,
                            reason: "Read-only connection".into(),
                        })))
                        .await;
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caps_per_address_and_in_total() {
        let connections = Connections::new(3, 2);
        let a: IpAddr = "192.0.2.1".parse().unwrap();
        let b: IpAddr = "192.0.2.2".parse().unwrap();
        let first = connections.reserve(a).ok().unwrap();
        let _second = connections.reserve(a).ok().unwrap();
        assert!(matches!(
            connections.reserve(a),
            Err(Refusal::TooManyFromAddress)
        ));
        let _third = connections.reserve(b).ok().unwrap();
        assert!(matches!(connections.reserve(b), Err(Refusal::Full)));
        drop(first);
        assert_eq!(connections.count(), 2);
        assert!(connections.reserve(a).is_ok());
    }
}
