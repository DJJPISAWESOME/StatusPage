//! Status feeds (RSS/Atom): Azure, IBM Cloud and Fastly each publish differently.

use super::catalog::Service;
use super::home_link;
use super::model::{Incident, Notice, Parsed, Status, worst};
use crate::error::Result;
use crate::feed::{FeedItem, parse_feed};
use crate::pattern::js;
use crate::relevance::foreign_only;
use crate::text::truncate;
use crate::time::{DAY, HOUR, parse_date};
use regex::Regex;
use std::sync::LazyLock;

fn incident(item: &FeedItem, service: &Service, impact: Status, kind: &str) -> Incident {
    Incident {
        id: Some(String::new()),
        kind: Some(kind.into()),
        title: item.title.clone(),
        body: item.body.clone(),
        impact: Some(impact),
        started_at: item.at.clone(),
        updated_at: item.at.clone(),
        url: item.link.clone().or_else(|| home_link(service)),
        ..Incident::default()
    }
}

fn region_notice(item: &FeedItem) -> Notice {
    Notice::region(
        item.title.clone(),
        truncate(&item.body, 400),
        item.link.clone(),
    )
}

/// Splits feed items into US incidents and notices about other regions.
fn by_region(service: &Service, items: Vec<FeedItem>) -> Parsed {
    let (notices, incidents): (Vec<FeedItem>, Vec<FeedItem>) = items
        .into_iter()
        .partition(|x| foreign_only(&[&x.title, &x.body]));
    Parsed {
        status: if incidents.is_empty() {
            Status::Operational
        } else {
            Status::Degraded
        },
        incidents: incidents
            .iter()
            .take(8)
            .map(|x| incident(x, service, Status::Degraded, "incident"))
            .collect(),
        notices: notices.iter().take(6).map(region_notice).collect(),
        ..Parsed::default()
    }
}

/// Azure's feed lists only active incidents, so an empty feed means none.
pub fn azure(service: &Service, raw: &str) -> Result<Parsed> {
    Ok(by_region(service, parse_feed(raw)?))
}

static IBM_CLOSED_TITLE: LazyLock<Regex> =
    LazyLock::new(|| js(r"^(resolved|completed|closed)\b", true));
static IBM_CLOSED_BODY: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"^\s*-?\s*\d{4}-\d\d-\d\d \d\d:\d\d UTC - (resolved|completed)",
        true,
    )
});

/// IBM publishes incidents beside release notes and announcements; only incidents count.
pub fn ibm(service: &Service, raw: &str) -> Result<Parsed> {
    let open = parse_feed(raw)?
        .into_iter()
        .filter(|x| x.categories.iter().any(|c| c == "incident"))
        .filter(|x| !IBM_CLOSED_TITLE.is_match(&x.title) && !IBM_CLOSED_BODY.is_match(&x.body))
        .collect();
    Ok(by_region(service, open))
}

static FASTLY_MAINTENANCE: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"maintenance|capacity expansion|new data center|migration|upcoming change",
        true,
    )
});
static FASTLY_POP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\([A-Z]{3}\)").unwrap());
static FASTLY_CLOSED: LazyLock<Regex> =
    LazyLock::new(|| js(r"retrospective|resolved|completed|concluded", true));

/// Fastly posts each update as a new item with the same title. The newest item per title
/// decides whether that event is still open.
pub fn fastly(service: &Service, raw: &str, now: i64) -> Result<Parsed> {
    let time = |x: &FeedItem| x.at.as_deref().and_then(parse_date);
    let mut latest: Vec<FeedItem> = Vec::new();
    for item in parse_feed(raw)? {
        match latest.iter_mut().find(|x| x.title == item.title) {
            Some(prior) => {
                if let (Some(new), Some(old)) = (time(&item), time(prior))
                    && new > old
                {
                    *prior = item;
                }
            }
            None => latest.push(item),
        }
    }
    let mut incidents = Vec::new();
    let mut notices = Vec::new();
    let mut upcoming = Vec::new();
    for item in &latest {
        let maintenance = FASTLY_MAINTENANCE.is_match(&item.title);
        let pop = FASTLY_POP.is_match(&item.title) || foreign_only(&[&item.title]);
        let at = time(item);
        if at.is_some_and(|at| at > now) {
            if at.is_some_and(|at| at - now < 7 * DAY) && !pop {
                upcoming.push(incident(item, service, Status::Maintenance, "maintenance"));
            }
            continue;
        }
        let opening: String = item.body.chars().take(300).collect();
        if FASTLY_CLOSED.is_match(&format!("{} {opening}", item.title)) {
            continue;
        }
        // Old items are over; undated ones are kept, since nothing says they ended.
        let window = if maintenance { 6 } else { 24 } * HOUR;
        if at.is_some_and(|at| now - at > window) {
            continue;
        }
        if pop {
            notices.push(Notice {
                kind: "pop".into(),
                title: item.title.clone(),
                body: truncate(&item.body, 400),
                url: item.link.clone(),
            });
        } else if maintenance {
            incidents.push(incident(item, service, Status::Maintenance, "maintenance"));
        } else {
            incidents.push(incident(item, service, Status::Degraded, "incident"));
        }
    }
    Ok(Parsed {
        status: if incidents.is_empty() {
            Status::Operational
        } else {
            worst(incidents.iter().filter_map(|x| x.impact))
        },
        incidents: incidents.into_iter().take(8).collect(),
        notices: notices.into_iter().take(6).collect(),
        upcoming: upcoming.into_iter().take(5).collect(),
        ..Parsed::default()
    })
}

/// A generic update feed describes changes, not a complete health snapshot.
pub fn generic(raw: &str) -> Result<Parsed> {
    Ok(Parsed {
        status: Status::Unknown,
        note: Some("Update feed only; open the provider page for current health.".into()),
        incidents: parse_feed(raw)?
            .into_iter()
            .take(6)
            .map(|x| Incident {
                title: x.title,
                body: x.body,
                updated_at: x.at,
                ..Incident::default()
            })
            .collect(),
        ..Parsed::default()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::catalog::{Parser, service};
    use crate::providers::parse_provider;

    const NOW: i64 = 1_795_968_000_000; // 2026-11-29T16:00:00Z

    fn parse(id: &str, body: &str) -> Parsed {
        parse_provider(service(id).unwrap(), body, NOW).unwrap()
    }

    fn rss(items: &str) -> String {
        format!(r#"<rss version="2.0"><channel>{items}</channel></rss>"#)
    }

    #[test]
    fn azure_reports_health_from_active_items() {
        assert_eq!(
            parse("azure", &rss("<title>Azure Status</title>")).status,
            Status::Operational
        );
        assert_eq!(
            parse(
                "azure",
                &rss("<item><title>Virtual Machines - East US</title><description>Mitigating</description></item>")
            )
            .status,
            Status::Degraded
        );
    }

    #[test]
    fn ibm_counts_only_open_incidents() {
        assert_eq!(
            parse("ibm-cloud", &rss("<item><title>RESOLVED: Provisioning</title><category>incident</category><description>done</description></item><item><title>New feature</title><category>release_note</category></item>")).status,
            Status::Operational
        );
        assert_eq!(
            parse("ibm-cloud", &rss("<item><title>Users cannot log in</title><category>incident</category><description>2026-11-29 15:00 UTC - INVESTIGATING - Working</description></item>")).status,
            Status::Degraded
        );
    }

    #[test]
    fn fastly_newest_item_per_title_decides() {
        let open = rss(
            "<item><title>API Errors</title><description>&lt;p&gt;Investigating elevated errors&lt;/p&gt;</description><pubDate>Sun, 29 Nov 2026 15:30:00 +0000</pubDate></item>",
        );
        let result = parse("fastly", &open);
        assert_eq!(result.status, Status::Degraded);
        assert_eq!(result.incidents[0].body, "Investigating elevated errors");
        let closed = rss(
            "<item><title>API Errors</title><description>This incident has been resolved.</description><pubDate>Sun, 29 Nov 2026 15:50:00 +0000</pubDate></item><item><title>API Errors</title><description>Investigating</description><pubDate>Sun, 29 Nov 2026 15:30:00 +0000</pubDate></item>",
        );
        assert_eq!(parse("fastly", &closed).status, Status::Operational);
        let pop = parse(
            "fastly",
            &rss(
                "<item><title>Sofia (SOF) Degraded Performance</title><description>Investigating</description><pubDate>Sun, 29 Nov 2026 15:30:00 +0000</pubDate></item>",
            ),
        );
        assert_eq!(pop.status, Status::Operational);
        assert_eq!(pop.notices[0].kind, "pop");
    }

    #[test]
    fn generic_feeds_never_assert_health() {
        let svc = Service {
            parser: Parser::Rss,
            ..service("azure").unwrap().clone()
        };
        let d = parse_provider(
            &svc,
            "<rss><channel><item><title>Resolved issue</title><description>Fixed</description></item></channel></rss>",
            NOW,
        )
        .unwrap();
        assert_eq!(d.status, Status::Unknown);
        assert_eq!(d.incidents[0].title, "Resolved issue");
        assert!(parse_provider(&svc, "<rss><item></rss>", NOW).is_err());
    }
}
