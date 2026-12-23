//! Rate limits: token buckets, one per client address or one per seat, and
//! the client address itself.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use axum::extract::ConnectInfo;
use axum::http::{Extensions, HeaderMap, HeaderName};
use tokio::time::Instant;

/// Rate-limit buckets kept before idle ones are dropped.
const MAX_BUCKETS: usize = 4096;

/// How the server tells clients apart by address.
#[derive(Clone, Debug, Default)]
pub struct ClientAddresses {
    header: Option<HeaderName>,
}

impl ClientAddresses {
    /// `header` is set by a trusted reverse proxy (e.g. `X-Forwarded-For`);
    /// without one the peer address counts.
    pub(crate) fn new(header: Option<&str>) -> Result<ClientAddresses, String> {
        let header = header
            .map(HeaderName::try_from)
            .transpose()
            .map_err(|e| format!("bad client IP header name: {e}"))?;
        Ok(ClientAddresses { header })
    }

    /// The peer address, or with a configured header the last address in it.
    pub(crate) fn ip_of(&self, headers: &HeaderMap, extensions: &Extensions) -> IpAddr {
        if let Some(name) = &self.header
            && let Some(ip) = headers
                .get_all(name)
                .iter()
                .filter_map(|v| v.to_str().ok())
                .flat_map(|v| v.split(','))
                .filter_map(|s| {
                    let s = s.trim();
                    s.parse::<IpAddr>()
                        .ok()
                        .or_else(|| s.parse::<SocketAddr>().ok().map(|a| a.ip()))
                })
                .next_back()
        {
            return ip;
        }
        extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map_or(IpAddr::from([0, 0, 0, 0]), |c| c.0.ip())
    }
}

/// `burst` attempts, refilled one per `refill`. A burst of 0 is no limit.
#[derive(Clone, Copy, Debug)]
pub struct Rate {
    pub burst: u32,
    pub refill: Duration,
}

/// What is left of a [`Rate`] for one client or seat.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Bucket {
    tokens: f64,
    at: Instant,
}

impl Bucket {
    pub(crate) fn full(rate: Rate, now: Instant) -> Bucket {
        Bucket {
            tokens: f64::from(rate.burst),
            at: now,
        }
    }

    fn level(&self, rate: Rate, now: Instant) -> f64 {
        let burst = f64::from(rate.burst);
        if rate.refill.is_zero() {
            return burst;
        }
        let regained = now.duration_since(self.at).as_secs_f64() / rate.refill.as_secs_f64();
        (self.tokens + regained).min(burst)
    }

    /// Takes one attempt; when none is left, returns the seconds until the
    /// next one.
    pub(crate) fn take(&mut self, rate: Rate, now: Instant) -> Result<(), u64> {
        if rate.burst == 0 {
            return Ok(());
        }
        let tokens = self.level(rate, now);
        self.at = now;
        if tokens >= 1.0 {
            self.tokens = tokens - 1.0;
            Ok(())
        } else {
            self.tokens = tokens;
            let wait = (1.0 - tokens) * rate.refill.as_secs_f64();
            Err(wait.ceil().max(1.0) as u64)
        }
    }
}

/// One bucket per client address.
pub(crate) struct RateLimiter {
    rate: Rate,
    buckets: Mutex<HashMap<IpAddr, Bucket>>,
}

impl RateLimiter {
    pub(crate) fn new(rate: Rate) -> RateLimiter {
        RateLimiter {
            rate,
            buckets: Mutex::new(HashMap::new()),
        }
    }

    /// Takes one attempt for `ip`; when none is left, returns the seconds
    /// until the next one.
    pub(crate) fn take(&self, ip: IpAddr, now: Instant) -> Result<(), u64> {
        if self.rate.burst == 0 {
            return Ok(());
        }
        let key = bucket_key(ip);
        let mut map = self.buckets.lock().unwrap_or_else(PoisonError::into_inner);
        if map.len() >= MAX_BUCKETS && !map.contains_key(&key) {
            // Full buckets carry no information.
            map.retain(|_, b| b.level(self.rate, now) < f64::from(self.rate.burst));
            if map.len() >= 4 * MAX_BUCKETS {
                map.clear();
            }
        }
        map.entry(key)
            .or_insert_with(|| Bucket::full(self.rate, now))
            .take(self.rate, now)
    }
}

/// IPv4 addresses count individually; IPv6 per /64, which one subscriber
/// usually holds whole.
fn bucket_key(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V4(_) => ip,
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => {
                let s = v6.segments();
                IpAddr::V6(Ipv6Addr::new(s[0], s[1], s[2], s[3], 0, 0, 0, 0))
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn limiter(burst: u32, secs: u64) -> RateLimiter {
        RateLimiter::new(Rate {
            burst,
            refill: Duration::from_secs(secs),
        })
    }

    #[test]
    fn buckets_refill_over_time() {
        let limiter = limiter(3, 10);
        let ip: IpAddr = "203.0.113.7".parse().unwrap();
        let t0 = Instant::now();
        for _ in 0..3 {
            assert_eq!(limiter.take(ip, t0), Ok(()));
        }
        assert_eq!(limiter.take(ip, t0), Err(10));
        assert_eq!(limiter.take(ip, t0 + Duration::from_secs(4)), Err(6));
        assert_eq!(limiter.take(ip, t0 + Duration::from_secs(11)), Ok(()));
        // Other addresses are unaffected.
        assert_eq!(limiter.take("203.0.113.8".parse().unwrap(), t0), Ok(()));
    }

    #[test]
    fn ipv6_is_limited_per_slash_64() {
        let limiter = limiter(1, 60);
        let t0 = Instant::now();
        assert_eq!(limiter.take("2001:db8:1:2::1".parse().unwrap(), t0), Ok(()));
        assert!(
            limiter
                .take("2001:db8:1:2:ffff::9".parse().unwrap(), t0)
                .is_err()
        );
        assert_eq!(limiter.take("2001:db8:1:3::1".parse().unwrap(), t0), Ok(()));
        // IPv4-mapped addresses share the IPv4 bucket.
        assert_eq!(limiter.take("198.51.100.1".parse().unwrap(), t0), Ok(()));
        assert!(
            limiter
                .take("::ffff:198.51.100.1".parse().unwrap(), t0)
                .is_err()
        );
    }

    #[test]
    fn zero_burst_disables_limiting() {
        let limiter = limiter(0, 60);
        let t0 = Instant::now();
        for _ in 0..100 {
            assert_eq!(limiter.take(IpAddr::from([127, 0, 0, 1]), t0), Ok(()));
        }
    }
}
