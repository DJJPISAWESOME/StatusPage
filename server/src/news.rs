//! News for the Board's News channel and the dashboard. Three desks:
//! - tech ("Vendor & security news"): official release notes, security advisories and news
//!   from the vendors whose services Signal watches, plus four security newsrooms. Stories
//!   are sorted into Security, Release notes and From your vendors and tagged with their
//!   vendor; outages and exploited flaws are breaking.
//! - national (ABC, CBS and NBC News) and local (WPRI 12, Rhode Island): top stories, with
//!   their own breaking rules.
//!
//! Feed text is untrusted; it is reduced to plain text and https links only.

use crate::error::Error;
use crate::feed::{FeedItem, first_entries, parse_feed};
use crate::http::{FEED_ACCEPT, Fetch, Upstream};
use crate::pattern::js;
use crate::text::text;
use crate::time::{DAY, HOUR, iso, now_ms, parse_date};
use chrono::{Datelike, NaiveDate, TimeZone, Utc};
use futures_util::future::join_all;
use regex::Regex;
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::sync::LazyLock;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Desk {
    Tech,
    National,
    Local,
}

pub struct NewsFeed {
    pub id: &'static str,
    pub name: &'static str,
    pub url: &'static str,
    pub desk: Desk,
    /// The tech section a feed's stories default to.
    pub category: Option<&'static str>,
    /// An official vendor feed: every story in it is tagged with this vendor.
    pub vendor: Option<&'static str>,
    /// Keeps only stories whose title matches (case-insensitive).
    pub only: Option<&'static str>,
}

const fn tech(
    id: &'static str,
    name: &'static str,
    url: &'static str,
    category: &'static str,
) -> NewsFeed {
    NewsFeed {
        id,
        name,
        url,
        desk: Desk::Tech,
        category: Some(category),
        vendor: None,
        only: None,
    }
}

const fn official(
    id: &'static str,
    name: &'static str,
    url: &'static str,
    category: &'static str,
    vendor: &'static str,
    only: Option<&'static str>,
) -> NewsFeed {
    NewsFeed {
        id,
        name,
        url,
        desk: Desk::Tech,
        category: Some(category),
        vendor: Some(vendor),
        only,
    }
}

const fn desk(id: &'static str, name: &'static str, url: &'static str, desk: Desk) -> NewsFeed {
    NewsFeed {
        id,
        name,
        url,
        desk,
        category: None,
        vendor: None,
        only: None,
    }
}

pub static FEEDS: &[NewsFeed] = &[
    tech(
        "bleepingcomputer",
        "BleepingComputer",
        "https://www.bleepingcomputer.com/feed/",
        "security",
    ),
    tech(
        "thehackernews",
        "The Hacker News",
        "https://feeds.feedburner.com/TheHackersNews",
        "security",
    ),
    tech(
        "securityweek",
        "SecurityWeek",
        "https://www.securityweek.com/feed/",
        "security",
    ),
    tech(
        "krebs",
        "Krebs on Security",
        "https://krebsonsecurity.com/feed/",
        "security",
    ),
    official(
        "workspace",
        "Google Workspace Updates",
        "https://feeds.feedburner.com/GoogleAppsUpdates",
        "updates",
        "Google",
        None,
    ),
    official(
        "chrome",
        "Chrome Releases",
        "https://feeds.feedburner.com/GoogleChromeReleases",
        "updates",
        "Google",
        Some(r"\bStable Channel Update\b"),
    ),
    official(
        "apple",
        "Apple Developer",
        "https://developer.apple.com/news/releases/rss/releases.rss",
        "updates",
        "Apple",
        None,
    ),
    // Only the Cisco products a district like this one runs.
    official(
        "cisco",
        "Cisco Security Advisories",
        "https://sec.cloudapps.cisco.com/security/center/psirtrss20/CiscoSecurityAdvisory.xml",
        "security",
        "Cisco",
        Some(r"\b(?:Meraki|Duo|Webex|Secure Client|AnyConnect|Umbrella|Catalyst|IOS XE)\b"),
    ),
    official(
        "cloudflare",
        "Cloudflare One changelog",
        "https://developers.cloudflare.com/changelog/rss/cloudflare-one.xml",
        "updates",
        "Cloudflare",
        None,
    ),
    // Cloudflare's own write-ups of incidents, outages and new threats, as well as products.
    official(
        "cloudflare-blog",
        "Cloudflare Blog",
        "https://blog.cloudflare.com/rss/",
        "vendor",
        "Cloudflare",
        None,
    ),
    official(
        "tailscale",
        "Tailscale changelog",
        "https://tailscale.com/changelog/index.xml",
        "updates",
        "Tailscale",
        None,
    ),
    official(
        "tailscale-security",
        "Tailscale security bulletins",
        "https://tailscale.com/security-bulletins/index.xml",
        "security",
        "Tailscale",
        None,
    ),
    official(
        "jamf",
        "Jamf Blog",
        "https://www.jamf.com/blog/rss/",
        "vendor",
        "Jamf",
        None,
    ),
    desk(
        "abc",
        "ABC News",
        "https://abcnews.com/abcnews/topstories",
        Desk::National,
    ),
    desk(
        "cbs",
        "CBS News",
        "https://www.cbsnews.com/latest/rss/main",
        Desk::National,
    ),
    desk(
        "nbc",
        "NBC News",
        "https://feeds.nbcnews.com/nbcnews/public/news",
        Desk::National,
    ),
    desk(
        "wpri",
        "WPRI 12",
        "https://www.wpri.com/news/local-news/feed/",
        Desk::Local,
    ),
];

pub const CATEGORIES: [&str; 3] = ["security", "updates", "vendor"];

static SECURITY: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(?:vulnerabilit(?:y|ies)|exploit(?:ed|s)?|zero[- ]day|CVE-\d{4}-\d{3,7}|ransomware|breach(?:es|ed)?|malware|phishing|hack(?:ers?|ed)|backdoor|botnet|data leak|spyware|cyberattack)\b",
        true,
    )
});
// National and local stories count as breaking only while fresh (6 hours) and only for
// clearly urgent headlines, so ordinary politics, crime and crash coverage never shows.
static NATIONAL_BREAKING: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(?:breaking|live updates?|earthquake|tsunami|hurricane|tornado|explosion|mass shooting|active shooter|terror(?:ist)? attack|evacuat\w*|state of emergency|plane crash|derail\w*)\b",
        true,
    )
});
// Local breaking is limited to community safety and school disruption.
static LOCAL_BREAKING: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(?:schools? (?:closings?|closures?|closed|cancell?ed|delays?)|delayed opening|early dismissal|lockdown|shelter[- ]in[- ]place|evacuat\w*|boil[- ]water|snow emergency|state of emergency|amber alert)\b",
        true,
    )
});
static TECH_BREAKING: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(?:outages?|is down|went down|goes down|down for|offline|disruptions?|zero[- ]day|actively exploited|exploited in (?:the wild|attacks)|emergency (?:update|patch|fix)|critical (?:vulnerability|flaw))\b",
        true,
    )
});
// Vendors say so in the body: Chrome's "an exploit for CVE-… exists in the wild", Cisco's
// "Security Impact Rating: Critical".
static VENDOR_URGENT: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(?:exists in the wild|actively exploited|exploited in the wild|Security Impact Rating:\s*Critical)\b",
        true,
    )
});
// Rhode Island's 39 cities and towns. WPRI also covers southeastern Massachusetts, so local
// stories that name a Rhode Island place rank first, and the East Bay (home) ranks highest.
static HOME: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(?:Warren|Bristol|Barrington|East Providence|Seekonk|Swansea)\b",
        false,
    )
});
static RHODE_ISLAND: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"\b(?:Rhode Island|R\.I\.|RIDE|RIPTA|RIDOT|Providence|Warwick|Cranston|Pawtucket|Woonsocket|Newport|Middletown|Portsmouth|Tiverton|Little Compton|Jamestown|Narragansett|South Kingstown|North Kingstown|Westerly|Charlestown|Hopkinton|Richmond|Exeter|West Greenwich|East Greenwich|Coventry|West Warwick|Johnston|North Providence|Smithfield|North Smithfield|Lincoln|Cumberland|Central Falls|Burrillville|Glocester|Foster|Scituate|Block Island|New Shoreham)\b",
        false,
    )
});

// Vendors behind the services on the Services channel. Brand names are matched
// case-sensitively so ordinary words ("clever", "duo") don't count.
static VENDORS: LazyLock<Vec<(&'static str, Regex)>> = LazyLock::new(|| {
    [
        ("Apple", r"\b(?:Apple|iOS|iPadOS|macOS|iPhones?|iPads?|Safari)\b"),
        ("Google", r"\b(?:Google|Chrome|ChromeOS|Chromebooks?|Android|Gmail|Gemini)\b"),
        (
            "Microsoft",
            r"\b(?:Microsoft|Windows|Azure|Microsoft 365|Office 365|Exchange Online|Outlook|Entra|Intune|Teams)\b",
        ),
        ("Cisco", r"\b(?:Cisco|Duo Security|Meraki|Webex)\b"),
        ("Amazon", r"\b(?:AWS|Amazon Web Services)\b"),
        ("Cloudflare", r"\bCloudflare\b"),
        ("OpenAI", r"\b(?:OpenAI|ChatGPT)\b"),
        ("Adobe", r"\bAdobe\b"),
        ("Akamai", r"\bAkamai\b"),
        ("Fastly", r"\bFastly\b"),
        ("Oracle", r"\bOracle\b"),
        ("IBM", r"\bIBM\b"),
        ("Jamf", r"\bJamf\b"),
        ("Tailscale", r"\bTailscale\b"),
        ("Mimecast", r"\bMimecast\b"),
        ("Quad9", r"\bQuad9\b"),
        ("Clever", r"\bClever(?: Inc\.?| SSO| Badges)\b"),
        ("PowerSchool", r"\bPowerSchool\b"),
        ("Follett", r"\bFollett\b"),
        ("HMH", r"\b(?:HMH|Houghton Mifflin)\b"),
        ("Curriculum Associates", r"\b(?:i-Ready|Curriculum Associates)\b"),
        ("Seesaw", r"\bSeesaw\b"),
        ("IncidentIQ", r"\b(?:IncidentIQ|Incident IQ)\b"),
        ("Finalsite", r"\bFinalsite\b"),
        ("DNSFilter", r"\bDNSFilter\b"),
        ("Imagine Learning", r"\bImagine Learning\b"),
    ]
    .into_iter()
    .map(|(name, pattern)| (name, js(pattern, false)))
    .collect()
});

static STOP: LazyLock<HashSet<&'static str>> = LazyLock::new(|| {
    "after about again against amid among area been before being from have into just more most news over said says than that their them then there these they this those through under were what when where which while with would your live updates update breaking watch video"
        .split(' ')
        .collect()
});
static NON_WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9 ]+").unwrap());
static NON_KEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^a-z0-9]+").unwrap());

pub fn vendors_in(value: &str) -> Vec<String> {
    VENDORS
        .iter()
        .filter(|(_, pattern)| pattern.is_match(value))
        .map(|(name, _)| name.to_string())
        .collect()
}

/// The tech section for a story: a vendor's own security post counts as security even on a
/// release-notes feed.
pub fn categorize(title: &str, fallback: &str) -> String {
    if fallback == "security" || SECURITY.is_match(title) {
        "security".into()
    } else {
        fallback.into()
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Story {
    pub title: String,
    pub url: String,
    pub source: String,
    pub published_at: String,
    pub summary: String,
    pub desk: Desk,
    pub breaking: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vendors: Option<Vec<String>>,
    /// From the vendor's own feed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub official: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outlets: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub major: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home: Option<bool>,
}

impl Story {
    fn time(&self) -> i64 {
        parse_date(&self.published_at).unwrap_or(0)
    }
    fn has_vendors(&self) -> bool {
        self.vendors.as_ref().is_some_and(|v| !v.is_empty())
    }
}

fn key_words(title: &str) -> HashSet<String> {
    let lower = title.to_lowercase();
    NON_WORD
        .replace_all(&lower, " ")
        .split(' ')
        .filter(|w| w.len() >= 4 && !STOP.contains(w))
        .map(|w| w.strip_suffix('s').unwrap_or(w).to_string())
        .collect()
}

/// Two headlines share at least two key words and were published within three hours.
pub fn same_story(a: &Story, b: &Story) -> bool {
    if (a.time() - b.time()).abs() > 3 * HOUR {
        return false;
    }
    let mine = key_words(&a.title);
    key_words(&b.title)
        .iter()
        .filter(|w| mine.contains(*w))
        .count()
        >= 2
}

/// How many different outlets reported the same story within three hours.
pub fn outlets_reporting(index: usize, items: &[Story]) -> usize {
    let item = &items[index];
    let mut sources: HashSet<&str> = HashSet::from([item.source.as_str()]);
    for (i, other) in items.iter().enumerate() {
        if i != index && same_story(item, other) {
            sources.insert(&other.source);
        }
    }
    sources.len()
}

/// 0 for the East Bay (home), 1 for the rest of Rhode Island, 2 for elsewhere.
pub fn local_rank(item: &Story) -> u8 {
    let words = format!("{} {}", item.title, item.summary);
    if HOME.is_match(&words) {
        0
    } else if RHODE_ISLAND.is_match(&words) {
        1
    } else {
        2
    }
}

/// The first `count` stories of each source, in their original order.
pub fn cap_per_source(list: Vec<Story>, count: usize) -> Vec<Story> {
    let mut seen: BTreeMap<String, usize> = BTreeMap::new();
    list.into_iter()
        .filter(|item| {
            let n = seen.entry(item.source.clone()).or_default();
            *n += 1;
            *n <= count
        })
        .collect()
}

/// The newest stories, taken from each source in turn so one busy outlet can't fill the list.
pub fn interleave(list: Vec<Story>, count: usize) -> Vec<Story> {
    let mut queues: Vec<(String, std::collections::VecDeque<Story>)> = Vec::new();
    for item in list {
        match queues.iter_mut().find(|(s, _)| *s == item.source) {
            Some((_, q)) => q.push_back(item),
            None => queues.push((item.source.clone(), [item].into())),
        }
    }
    let mut out = Vec::new();
    while out.len() < count && queues.iter().any(|(_, q)| !q.is_empty()) {
        for (_, q) in queues.iter_mut() {
            if out.len() < count
                && let Some(item) = q.pop_front()
            {
                out.push(item);
            }
        }
    }
    out
}

/// The next Microsoft Patch Tuesday (second Tuesday of the month) on or after `now`.
pub fn next_patch_tuesday(now: i64) -> Option<String> {
    let today = Utc.timestamp_millis_opt(now).single()?.date_naive();
    for offset in 0..2 {
        let month0 = today.month0() + offset;
        let (year, month) = (today.year() + (month0 / 12) as i32, month0 % 12 + 1);
        let first = NaiveDate::from_ymd_opt(year, month, 1)?;
        let weekday = first.weekday().num_days_from_sunday() as i64;
        let day = 1 + (2 - weekday + 7) % 7 + 7;
        let date = NaiveDate::from_ymd_opt(year, month, day as u32)?;
        if date >= today {
            return Some(date.format("%Y-%m-%d").to_string());
        }
    }
    None
}

/// One feed's result: its entries, or why it failed.
pub struct FeedResult<'a> {
    pub feed: &'a NewsFeed,
    pub entries: Vec<FeedItem>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Front {
    pub lead: Option<Story>,
    pub breaking: Vec<Story>,
    pub sections: BTreeMap<&'static str, Vec<Story>>,
    pub national: Vec<Story>,
    pub local: Vec<Story>,
    pub patch_tuesday: Option<String>,
    pub total: usize,
}

fn title_key(title: &str) -> String {
    let lower = title.to_lowercase();
    let key = NON_KEY.replace_all(&lower, " ");
    crate::text::truncate(key.trim(), 80)
}

/// Normalizes feed results into the Signal Desk front page plus national and local stories.
pub fn build_desk(results: &[FeedResult], now: i64) -> Front {
    let mut seen = HashSet::new();
    let mut items: Vec<Story> = Vec::new();
    for result in results {
        let desk = result.feed.desk;
        let only = result.feed.only.map(|pattern| js(pattern, true));
        for entry in &result.entries {
            let title = text(&entry.title, 240);
            let Some(url) = entry.link.clone() else {
                continue;
            };
            if title.is_empty() || !seen.insert(title_key(&title)) {
                continue;
            }
            // Skip undated stories and anything dated in the future or older than two weeks.
            let Some(at) = entry.at.as_deref().and_then(parse_date) else {
                continue;
            };
            if at > now + HOUR || now - at > 14 * DAY {
                continue;
            }
            if only.as_ref().is_some_and(|only| !only.is_match(&title)) {
                continue;
            }
            let summary = text(&entry.body, 280);
            let (rule, fresh) = match desk {
                Desk::Tech => (&*TECH_BREAKING, 36 * HOUR),
                Desk::National => (&*NATIONAL_BREAKING, 6 * HOUR),
                Desk::Local => (&*LOCAL_BREAKING, 6 * HOUR),
            };
            let vendor = result.feed.vendor;
            let breaking = now - at < fresh
                && (rule.is_match(&title)
                    || (vendor.is_some() && VENDOR_URGENT.is_match(&text(&entry.body, 1200))));
            let (category, vendors) = if desk == Desk::Tech {
                let mut vendors: Vec<String> = vendor.map(String::from).into_iter().collect();
                for name in vendors_in(&format!("{title} {summary}")) {
                    if !vendors.contains(&name) {
                        vendors.push(name);
                    }
                }
                (
                    Some(categorize(&title, result.feed.category.unwrap_or("vendor"))),
                    Some(vendors),
                )
            } else {
                (None, None)
            };
            items.push(Story {
                title,
                url,
                source: result.feed.name.into(),
                published_at: iso(at),
                summary,
                desk,
                breaking,
                category,
                vendors,
                official: vendor.map(|_| true),
                outlets: None,
                major: None,
                home: None,
            });
        }
    }
    items.sort_by_key(|item| std::cmp::Reverse(item.time()));
    for index in 0..items.len() {
        if !items[index].breaking {
            continue;
        }
        let outlets = outlets_reporting(index, &items);
        let item = &items[index];
        let major = match item.desk {
            Desk::Local => local_rank(item) <= 1,
            Desk::National => outlets >= 2,
            Desk::Tech => item.has_vendors() && (item.official == Some(true) || outlets >= 2),
        };
        let item = &mut items[index];
        item.outlets = Some(outlets);
        item.major = Some(major);
    }
    let on = |desk: Desk| items.iter().filter(move |i| i.desk == desk);
    let tech: Vec<&Story> = on(Desk::Tech).collect();
    let mut tech_breaking: Vec<&Story> = tech.iter().copied().filter(|i| i.breaking).collect();
    tech_breaking.sort_by(|a, b| {
        b.has_vendors()
            .cmp(&a.has_vendors())
            .then(b.time().cmp(&a.time()))
    });
    // Local first, then national, then tech: the closer to home, the more it matters now.
    let mut local_breaking: Vec<&Story> = on(Desk::Local).filter(|i| i.breaking).collect();
    local_breaking.sort_by(|a, b| {
        local_rank(a)
            .cmp(&local_rank(b))
            .then(b.time().cmp(&a.time()))
    });
    let breaking: Vec<Story> = local_breaking
        .into_iter()
        .chain(on(Desk::National).filter(|i| i.breaking))
        .chain(tech_breaking.iter().copied())
        .take(4)
        .cloned()
        .collect();
    let security: Vec<&Story> = tech
        .iter()
        .copied()
        .filter(|i| i.category.as_deref() == Some("security"))
        .collect();
    let lead = tech_breaking
        .iter()
        .find(|i| i.has_vendors())
        .or_else(|| {
            security
                .iter()
                .find(|i| i.has_vendors() && now - i.time() < 72 * HOUR)
        })
        .or(tech_breaking.first())
        .or(security.first())
        .or(tech.first())
        .map(|s| (*s).clone());
    let used = lead.as_ref().map(|l| l.url.clone());
    let sections = CATEGORIES
        .iter()
        .map(|category| {
            // At most two stories per source, so one busy vendor can't fill a section.
            let stories = tech
                .iter()
                .filter(|i| {
                    i.category.as_deref() == Some(*category) && Some(&i.url) != used.as_ref()
                })
                .map(|s| (*s).clone())
                .collect();
            (*category, interleave(cap_per_source(stories, 2), 5))
        })
        .collect();
    let national = interleave(
        on(Desk::National)
            .filter(|i| now - i.time() < 36 * HOUR)
            .cloned()
            .collect(),
        6,
    );
    // Rhode Island first (East Bay highest), then everything else, newest first in each tier.
    let recent: Vec<Story> = on(Desk::Local)
        .filter(|i| now - i.time() < 72 * HOUR)
        .cloned()
        .collect();
    let local = (0..=2)
        .flat_map(|tier| {
            interleave(
                recent
                    .iter()
                    .filter(|i| local_rank(i) == tier)
                    .cloned()
                    .collect(),
                6,
            )
        })
        .take(6)
        .map(|mut i| {
            i.home = Some(local_rank(&i) == 0);
            i
        })
        .collect();
    Front {
        lead,
        breaking,
        sections,
        national,
        local,
        patch_tuesday: next_patch_tuesday(now),
        total: items.len(),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SourceReport {
    pub name: &'static str,
    pub id: &'static str,
    pub desk: Desk,
    pub ok: bool,
    pub count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TechNews {
    #[serde(flatten)]
    pub front: Front,
    pub sources: Vec<SourceReport>,
}

fn feed_error(error: &Error) -> String {
    match error {
        Error::Timeout => "timeout".into(),
        Error::UpstreamStatus { status, .. } => format!("HTTP {status}"),
        _ => "unavailable".into(),
    }
}

/// Fetches every feed (a failing feed is reported, never fatal) and builds the desk.
pub async fn tech_news(http: &Upstream) -> TechNews {
    let feeds = join_all(FEEDS.iter().map(|feed| async move {
        let fetch = Fetch::default()
            .timeout_ms(8000)
            .limit(3 * 1024 * 1024)
            .accept(FEED_ACCEPT);
        let parsed = match http.text(feed.url, fetch).await {
            Ok(raw) => parse_feed(&first_entries(&raw, 25)),
            Err(e) => Err(e),
        };
        match parsed {
            Ok(entries) => FeedResult {
                feed,
                entries: entries.into_iter().take(25).collect(),
                error: None,
            },
            Err(e) => FeedResult {
                feed,
                entries: Vec::new(),
                error: Some(feed_error(&e)),
            },
        }
    }));
    let results = feeds.await;
    TechNews {
        front: build_desk(&results, now_ms()),
        sources: results
            .iter()
            .map(|r| SourceReport {
                name: r.feed.name,
                id: r.feed.id,
                desk: r.feed.desk,
                ok: r.error.is_none(),
                count: r.entries.len(),
                error: r.error.clone(),
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_795_968_000_000; // 2026-11-29T16:00:00Z

    fn feed(name: &'static str, desk: Desk, category: &'static str) -> NewsFeed {
        NewsFeed {
            id: name,
            name,
            url: "https://example.test/feed",
            desk,
            category: Some(category),
            vendor: None,
            only: None,
        }
    }

    fn entry(title: &str, hours_ago: f64) -> FeedItem {
        FeedItem {
            title: title.into(),
            body: String::new(),
            at: Some(iso(NOW - (hours_ago * HOUR as f64) as i64)),
            link: Some(format!("https://example.test/{}", title.replace(' ', "-"))),
            categories: Vec::new(),
        }
    }

    #[test]
    fn stories_are_sorted_into_sections() {
        assert_eq!(categorize("Hackers exploit VPN flaw", "vendor"), "security");
        assert_eq!(categorize("iOS 26.2 is rolling out", "updates"), "updates");
        assert_eq!(categorize("Jamf at the summit", "vendor"), "vendor");
        assert_eq!(categorize("Anything", "security"), "security");
    }

    #[test]
    fn official_feeds_tag_their_vendor_filter_titles_and_cap_per_source() {
        let chrome = NewsFeed {
            vendor: Some("Google"),
            only: Some(r"\bStable Channel Update\b"),
            ..feed("Chrome Releases", Desk::Tech, "updates")
        };
        let jamf = NewsFeed {
            vendor: Some("Jamf"),
            ..feed("Jamf Blog", Desk::Tech, "vendor")
        };
        let mut stable = entry("Stable Channel Update for Desktop", 1.0);
        stable.body =
            "Google is aware that an exploit for CVE-2026-1234 exists in the wild.".into();
        let results = [
            FeedResult {
                feed: &chrome,
                entries: vec![
                    stable,
                    entry("Beta Channel Update for Desktop", 2.0),
                    entry("Stable Channel Update for ChromeOS", 3.0),
                ],
                error: None,
            },
            FeedResult {
                feed: &jamf,
                entries: (1..=4)
                    .map(|n| entry(&format!("Jamf post {n}"), n as f64))
                    .collect(),
                error: None,
            },
        ];
        let desk = build_desk(&results, NOW);
        let first = &desk.breaking[0];
        assert_eq!(first.title, "Stable Channel Update for Desktop");
        assert_eq!(first.major, Some(true));
        assert_eq!(first.vendors.as_deref(), Some(&["Google".to_string()][..]));
        assert!(
            !desk.sections["updates"]
                .iter()
                .any(|s| s.title.contains("Beta"))
        );
        assert_eq!(desk.sections["vendor"].len(), 2);
        assert!(
            desk.sections["vendor"]
                .iter()
                .all(|s| s.official == Some(true))
        );
    }

    #[test]
    fn vendors_are_brand_names_not_ordinary_words() {
        assert_eq!(
            vendors_in("Cisco patches Meraki and Duo Security flaws"),
            ["Cisco"]
        );
        assert!(vendors_in("A clever duo of researchers").is_empty());
        assert_eq!(
            vendors_in("Chrome emergency update for Chromebooks"),
            ["Google"]
        );
    }

    #[test]
    fn the_desk_picks_a_breaking_lead_and_skips_stale_future_or_undated_stories() {
        let a = feed("a", Desk::Tech, "security");
        let b = feed("b", Desk::Tech, "updates");
        let mut undated = entry("No date", 1.0);
        undated.at = None;
        let results = [
            FeedResult {
                feed: &a,
                entries: vec![
                    entry("Chrome zero-day exploited in attacks", 3.0),
                    entry("Old ransomware story", 24.0 * 20.0),
                    entry("Future story", -5.0),
                    undated,
                ],
                error: None,
            },
            FeedResult {
                feed: &b,
                entries: vec![
                    entry("Chrome zero-day exploited in attacks", 2.0),
                    entry("Gemini for Workspace adds classroom tools", 5.0),
                    entry("Jamf ships a new release", 8.0),
                ],
                error: None,
            },
        ];
        let desk = build_desk(&results, NOW);
        let lead = desk.lead.unwrap();
        assert_eq!(lead.title, "Chrome zero-day exploited in attacks");
        assert_eq!(lead.vendors.as_deref(), Some(&["Google".to_string()][..]));
        assert_eq!(desk.breaking.len(), 1);
        assert_eq!(desk.total, 3);
        assert_eq!(
            desk.sections["updates"][0].title,
            "Gemini for Workspace adds classroom tools"
        );
        assert!(
            desk.sections["security"].is_empty(),
            "the lead is not repeated"
        );
        assert_eq!(
            desk.sections.keys().copied().collect::<Vec<_>>(),
            ["security", "updates", "vendor"]
        );
    }

    #[test]
    fn national_breaking_needs_two_networks_to_be_major() {
        let feeds: Vec<NewsFeed> = ["NBC News", "CBS News", "ABC News"]
            .into_iter()
            .map(|n| feed(n, Desk::National, "industry"))
            .collect();
        let results: Vec<FeedResult> = feeds
            .iter()
            .enumerate()
            .map(|(i, f)| FeedResult {
                feed: f,
                entries: vec![entry(
                    &format!("Earthquake shakes California coast {i}"),
                    1.0 + i as f64 * 0.1,
                )],
                error: None,
            })
            .collect();
        let desk = build_desk(&results, NOW);
        assert_eq!(desk.breaking.len(), 3);
        assert!(
            desk.breaking
                .iter()
                .all(|s| s.major == Some(true) && s.outlets == Some(3))
        );
        let two = build_desk(&results[..2], NOW);
        assert!(two.breaking.iter().all(|s| s.major == Some(true)));
        let alone = build_desk(&results[..1], NOW);
        assert_eq!(alone.breaking[0].major, Some(false));
        // National breaking expires after six hours.
        let stale = build_desk(&results[..1], NOW + 6 * HOUR);
        assert!(stale.breaking.is_empty());
    }

    #[test]
    fn local_stories_rank_home_first() {
        let wpri = feed("WPRI 12", Desk::Local, "industry");
        let results = [FeedResult {
            feed: &wpri,
            entries: vec![
                entry("Fall River council meets", 1.0),
                entry("Cranston road work begins", 2.0),
                entry("Warren schools closed for snow", 3.0),
            ],
            error: None,
        }];
        let desk = build_desk(&results, NOW);
        let titles: Vec<&str> = desk.local.iter().map(|s| s.title.as_str()).collect();
        assert_eq!(
            titles,
            [
                "Warren schools closed for snow",
                "Cranston road work begins",
                "Fall River council meets"
            ]
        );
        assert_eq!(desk.local[0].home, Some(true));
        assert_eq!(desk.breaking[0].major, Some(true));
    }

    #[test]
    fn same_story_needs_two_key_words_within_three_hours() {
        let story = |title: &str, hours: i64| Story {
            title: title.into(),
            url: String::new(),
            source: "x".into(),
            published_at: iso(NOW - hours * HOUR),
            summary: String::new(),
            desk: Desk::National,
            breaking: false,
            category: None,
            vendors: None,
            official: None,
            outlets: None,
            major: None,
            home: None,
        };
        assert!(same_story(
            &story("Tornado hits Kansas town", 0),
            &story("Kansas tornado damage", 1)
        ));
        assert!(!same_story(
            &story("Tornado hits Kansas town", 0),
            &story("Kansas tornado damage", 4)
        ));
        assert!(!same_story(
            &story("Tornado hits Kansas", 0),
            &story("Kansas budget vote", 0)
        ));
    }

    #[test]
    fn next_patch_tuesday_is_the_second_tuesday() {
        assert_eq!(next_patch_tuesday(NOW).as_deref(), Some("2026-12-08"));
        let dec8 = parse_date("2026-12-08T12:00:00Z").unwrap();
        assert_eq!(next_patch_tuesday(dec8).as_deref(), Some("2026-12-08"));
        let dec9 = parse_date("2026-12-09T00:00:00Z").unwrap();
        assert_eq!(next_patch_tuesday(dec9).as_deref(), Some("2027-01-12"));
    }
}
