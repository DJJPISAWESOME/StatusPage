//! The in-process cache. It replaces both of the Worker's caches (the Cache API in each
//! data center and the Jobs Durable Object's memory) with one layer:
//!
//! - Each answer is kept for its time to live, then fetched again. Failures are not kept.
//! - Callers asking for the same key at the same time share one fetch (single flight), so an
//!   upstream sees at most one request per time to live however many browsers ask.
//! - The fetch runs in its own task, so a browser that disconnects does not cancel it.

use crate::error::{Error, Result};
use futures_util::FutureExt;
use futures_util::future::{BoxFuture, Shared};
use std::any::Any;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type Stored = Arc<dyn Any + Send + Sync>;
type Flight = Shared<BoxFuture<'static, Result<Stored>>>;

struct Entry {
    value: Stored,
    expires: Instant,
    order: u64,
}

#[derive(Default)]
struct Inner {
    entries: HashMap<String, Entry>,
    inflight: HashMap<String, Flight>,
    counter: u64,
}

#[derive(Clone)]
pub struct Cache {
    inner: Arc<Mutex<Inner>>,
    capacity: usize,
}

impl Default for Cache {
    fn default() -> Self {
        Cache::new(2000)
    }
}

impl Cache {
    pub fn new(capacity: usize) -> Cache {
        Cache {
            inner: Arc::default(),
            capacity: capacity.max(1),
        }
    }

    /// Returns the cached value for `key`, or runs `make` (once, however many callers wait).
    pub async fn get_or_try<T, F, Fut>(&self, key: &str, ttl: Duration, make: F) -> Result<T>
    where
        T: Clone + Send + Sync + 'static,
        F: FnOnce() -> Fut,
        Fut: Future<Output = Result<T>> + Send + 'static,
    {
        let flight = {
            let mut inner = self.inner.lock().expect("cache lock");
            if let Some(entry) = inner.entries.get(key)
                && entry.expires > Instant::now()
                && let Some(value) = entry.value.downcast_ref::<T>()
            {
                return Ok(value.clone());
            }
            match inner.inflight.get(key) {
                Some(flight) => flight.clone(),
                None => {
                    let flight = self.start(key.to_string(), ttl, make());
                    inner.inflight.insert(key.to_string(), flight.clone());
                    flight
                }
            }
        };
        let stored = flight.await?;
        stored
            .downcast_ref::<T>()
            .cloned()
            .ok_or_else(|| Error::invalid("cache type mismatch"))
    }

    fn start<T, Fut>(&self, key: String, ttl: Duration, work: Fut) -> Flight
    where
        T: Clone + Send + Sync + 'static,
        Fut: Future<Output = Result<T>> + Send + 'static,
    {
        let inner = self.inner.clone();
        let capacity = self.capacity;
        let task = tokio::spawn(async move {
            let result = work.await.map(|value| Arc::new(value) as Stored);
            let mut guard = inner.lock().expect("cache lock");
            guard.inflight.remove(&key);
            if let Ok(value) = &result {
                guard.counter += 1;
                let order = guard.counter;
                guard.entries.insert(
                    key,
                    Entry {
                        value: value.clone(),
                        expires: Instant::now() + ttl,
                        order,
                    },
                );
                evict(&mut guard, capacity);
            }
            result
        });
        async move {
            task.await
                .unwrap_or_else(|_| Err(Error::invalid("background fetch failed")))
        }
        .boxed()
        .shared()
    }

    /// A fresh cached value, without fetching.
    pub fn get<T: Clone + Send + Sync + 'static>(&self, key: &str) -> Option<T> {
        let inner = self.inner.lock().expect("cache lock");
        let entry = inner.entries.get(key)?;
        (entry.expires > Instant::now())
            .then(|| entry.value.downcast_ref::<T>().cloned())
            .flatten()
    }

    /// Stores a value for `ttl`.
    pub fn insert<T: Send + Sync + 'static>(&self, key: &str, value: T, ttl: Duration) {
        let mut inner = self.inner.lock().expect("cache lock");
        inner.counter += 1;
        let order = inner.counter;
        inner.entries.insert(
            key.to_string(),
            Entry {
                value: Arc::new(value),
                expires: Instant::now() + ttl,
                order,
            },
        );
        evict(&mut inner, self.capacity);
    }

    /// Forgets everything (tests).
    pub fn clear(&self) {
        self.inner.lock().expect("cache lock").entries.clear();
    }

    pub fn len(&self) -> usize {
        self.inner.lock().expect("cache lock").entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Drops expired entries, then the oldest, once the cache holds more than `capacity`.
fn evict(inner: &mut Inner, capacity: usize) {
    if inner.entries.len() <= capacity {
        return;
    }
    let now = Instant::now();
    inner.entries.retain(|_, entry| entry.expires > now);
    while inner.entries.len() > capacity {
        let Some(oldest) = inner
            .entries
            .iter()
            .min_by_key(|(_, entry)| entry.order)
            .map(|(key, _)| key.clone())
        else {
            break;
        };
        inner.entries.remove(&oldest);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn simultaneous_callers_share_one_fetch() {
        let cache = Cache::default();
        let calls = Arc::new(AtomicUsize::new(0));
        let ask = || {
            let calls = calls.clone();
            let cache = cache.clone();
            async move {
                cache
                    .get_or_try("k", Duration::from_secs(60), move || async move {
                        calls.fetch_add(1, Ordering::SeqCst);
                        tokio::time::sleep(Duration::from_millis(30)).await;
                        Ok::<_, Error>(7_u32)
                    })
                    .await
            }
        };
        let (a, b, c) = tokio::join!(ask(), ask(), ask());
        assert_eq!((a.unwrap(), b.unwrap(), c.unwrap()), (7, 7, 7));
        assert_eq!(ask().await.unwrap(), 7);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn failures_are_not_kept_and_entries_expire() {
        let cache = Cache::default();
        let failed: Result<u32> = cache
            .get_or_try("k", Duration::from_secs(60), || async {
                Err(Error::Timeout)
            })
            .await;
        assert!(failed.is_err());
        let ok = cache
            .get_or_try("k", Duration::from_millis(10), || async { Ok(1_u32) })
            .await;
        assert_eq!(ok.unwrap(), 1);
        tokio::time::sleep(Duration::from_millis(20)).await;
        let fresh = cache
            .get_or_try("k", Duration::from_secs(1), || async { Ok(2_u32) })
            .await;
        assert_eq!(fresh.unwrap(), 2);
    }

    #[tokio::test]
    async fn capacity_evicts_the_oldest() {
        let cache = Cache::new(2);
        for (i, key) in ["a", "b", "c"].into_iter().enumerate() {
            cache
                .get_or_try(key, Duration::from_secs(60), move || async move { Ok(i) })
                .await
                .unwrap();
        }
        assert_eq!(cache.len(), 2);
        let refetched = cache
            .get_or_try("a", Duration::from_secs(60), || async { Ok(99_usize) })
            .await;
        assert_eq!(refetched.unwrap(), 99);
    }
}
