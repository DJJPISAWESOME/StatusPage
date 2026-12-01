//! School and organization closings and delays from the Rhode Island Broadcasters
//! Association: the list Rhode Island TV and radio stations read on air. The page is a plain
//! table with an "UPDATED ..." time, section rows (SCHOOLS, GOVERNMENT, ...) and one row per
//! closing: the town, then "Organization: status".

use crate::error::{Error, Result};
use crate::http::{Fetch, Upstream};
use crate::pattern::js;
use crate::text::truncate;
use crate::time::now_iso;
use regex::{Captures, Regex};
use serde::Serialize;
use std::sync::LazyLock;

pub const CLOSINGS_URL: &str = "https://www.ribroadcasters.com/news_and_events/closings_delays/";
pub const SOURCE: &str = "Rhode Island Broadcasters Association";
/// The East Bay is home: these towns are shown first and announced on the Board.
pub const HOME_TOWNS: [&str; 3] = ["Bristol", "Warren", "Barrington"];

static HOME_NAMES: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"Bristol[\s-]*Warren|\bBWRSD\b|Mt\.? Hope|Roger Williams University|Barrington",
        true,
    )
});
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^<>]*>").unwrap());
static ENTITY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)&(#\d+|#x[\da-f]+|\w+);").unwrap());
static UPDATED: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"UPDATED\s+([A-Z]+,\s+[A-Z]{3}\s+\d{1,2}\s+AT\s+\d{1,2}:\d{2}\s*[AP]M)",
        true,
    )
});
static TABLE: LazyLock<Regex> = LazyLock::new(|| js(r"<table\b", true));
static ROW_OPEN: LazyLock<Regex> = LazyLock::new(|| js(r"<tr\b[^>]*>", true));
static ROW_END: LazyLock<Regex> = LazyLock::new(|| js(r"<tr\b|</table>", true));
static CELL_OPEN: LazyLock<Regex> = LazyLock::new(|| js(r"<td\b([^>]*)>", true));
static CELL_END: LazyLock<Regex> = LazyLock::new(|| js(r"<td\b|</tr>", true));
static ORGNAME_ATTR: LazyLock<Regex> = LazyLock::new(|| js("orgname", true));
static ORGNAME: LazyLock<Regex> =
    LazyLock::new(|| js(r#"(?s)class="?orgname"?[^>]*>(.*?)</font>"#, true));
static STATUS: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r#"(?s):\s*<font\b[^>]*class="?status"?[^>]*>(.*?)</font>"#,
        true,
    )
});
static DELAY: LazyLock<Regex> = LazyLock::new(|| js(r"\bdelay", true));
static EARLY: LazyLock<Regex> = LazyLock::new(|| {
    js(
        r"early (release|dismissal)|dismiss(ing|al)? early|close[sd]? early",
        true,
    )
});
static CLOSED: LazyLock<Regex> = LazyLock::new(|| js(r"\bclos(ed|ing|ure)\b|\bcancel", true));
static SCHOOL: LazyLock<Regex> =
    LazyLock::new(|| js(r"school|college|universit|academy|day ?care|pre-?k", true));

fn text(html: &str) -> String {
    let stripped = TAG.replace_all(html, " ");
    let decoded = ENTITY.replace_all(&stripped, |caps: &Captures| {
        let code = &caps[1];
        if let Some(number) = code.strip_prefix('#') {
            let n = match number.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok(),
                None => number.parse().ok(),
            };
            return n
                .and_then(char::from_u32)
                .map(String::from)
                .unwrap_or_default();
        }
        match code.to_lowercase().as_str() {
            "amp" => "&".into(),
            "lt" => "<".into(),
            "gt" => ">".into(),
            "quot" => "\"".into(),
            "apos" => "'".into(),
            "nbsp" => " ".into(),
            _ => caps[0].to_string(),
        }
    });
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// closed, delayed, early (dismissal) or notice, from the status text.
pub fn closing_kind(status: &str) -> &'static str {
    if DELAY.is_match(status) {
        "delayed"
    } else if EARLY.is_match(status) {
        "early"
    } else if CLOSED.is_match(status) {
        "closed"
    } else {
        "notice"
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Entry {
    pub section: String,
    pub town: String,
    pub name: String,
    pub status: String,
    pub kind: &'static str,
    pub home: bool,
}

/// Each `<tr>` up to the next row or the end of the table.
fn rows(html: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(open) = ROW_OPEN.find_at(html, from) {
        let Some(end) = ROW_END.find_at(html, open.end()) else {
            break;
        };
        out.push(&html[open.end()..end.start()]);
        from = end.start();
    }
    out
}

/// Each `<td>` of a row: its attributes and content.
fn cells(row: &str) -> Vec<(&str, &str)> {
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(caps) = CELL_OPEN.captures_at(row, from) {
        let whole = caps.get(0).expect("match");
        let end = CELL_END
            .find_at(row, whole.end())
            .map_or(row.len(), |m| m.start());
        out.push((
            caps.get(1).map_or("", |m| m.as_str()),
            &row[whole.end()..end],
        ));
        from = end;
    }
    out
}

pub fn parse_closings(html: &str) -> Result<(String, Vec<Entry>)> {
    let updated = UPDATED.captures(&text(html)).map(|c| c[1].to_string());
    // Fail closed: a redesigned page must read as unavailable, never as "no closings".
    let (Some(updated), true) = (updated, TABLE.is_match(html)) else {
        return Err(Error::invalid("Unexpected closings page"));
    };
    let mut entries = Vec::new();
    let mut section = String::new();
    for row in rows(html) {
        let cells = cells(row);
        if cells.len() == 1 && ORGNAME_ATTR.is_match(cells[0].0) && !text(cells[0].1).is_empty() {
            section = text(cells[0].1);
        }
        if cells.len() != 2 {
            continue;
        }
        let town = text(cells[0].1);
        let body = cells[1].1;
        let plain = text(body);
        let mut parts = plain.split(": ");
        let first = parts.next().unwrap_or_default().to_string();
        let rest = parts.collect::<Vec<_>>().join(": ");
        let name = ORGNAME
            .captures(body)
            .map(|c| text(&c[1]))
            .filter(|n| !n.is_empty())
            .unwrap_or(first);
        let status = STATUS
            .captures(body)
            .map(|c| text(&c[1]))
            .filter(|s| !s.is_empty())
            .unwrap_or(rest);
        if name.is_empty() || status.is_empty() {
            continue;
        }
        let home =
            HOME_TOWNS.iter().any(|t| t.eq_ignore_ascii_case(&town)) || HOME_NAMES.is_match(&name);
        entries.push(Entry {
            section: section.clone(),
            town,
            name: truncate(&name, 160),
            kind: closing_kind(&status),
            status: truncate(&status, 240),
            home,
        });
    }
    let updated = updated.split_whitespace().collect::<Vec<_>>().join(" ");
    Ok((updated, entries))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Closings {
    pub available: bool,
    pub source: &'static str,
    pub url: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub school_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub home: Vec<Entry>,
    pub entries: Vec<Entry>,
    pub checked_at: String,
    pub fetched_at: String,
}

pub fn summarize(page: Result<String>) -> Closings {
    let checked_at = now_iso();
    match page.and_then(|html| parse_closings(&html)) {
        Ok((updated, entries)) => {
            let schools = entries
                .iter()
                .filter(|e| SCHOOL.is_match(&format!("{} {}", e.section, e.name)))
                .count();
            Closings {
                available: true,
                source: SOURCE,
                url: CLOSINGS_URL,
                updated: Some(updated),
                count: Some(entries.len()),
                school_count: Some(schools),
                reason: None,
                home: entries.iter().filter(|e| e.home).cloned().collect(),
                entries: entries.into_iter().take(300).collect(),
                checked_at: checked_at.clone(),
                fetched_at: checked_at,
            }
        }
        Err(error) => Closings {
            available: false,
            source: SOURCE,
            url: CLOSINGS_URL,
            updated: None,
            count: None,
            school_count: None,
            reason: Some(truncate(&error.to_string(), 120))
                .filter(|r| !r.is_empty())
                .or(Some("Closings unavailable".into())),
            home: Vec::new(),
            entries: Vec::new(),
            checked_at: checked_at.clone(),
            fetched_at: checked_at,
        },
    }
}

pub async fn closings(http: &Upstream) -> Closings {
    let fetch = Fetch::default().accept("text/html").limit(2 * 1024 * 1024);
    summarize(http.text(CLOSINGS_URL, fetch).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    // The page's real layout (November 2026), with entries added for the tests.
    const PAGE: &str = r##"<HTML><BODY><P><TABLE BORDER=0 CELLPADDING=2 CELLSPACING=1>
<TR><TD COLSPAN=2 CLASS="timestamp" ALIGN=RIGHT>UPDATED MONDAY, NOV 30 AT  6:09 PM</TD></TR><TR><TD>&nbsp;</TD></TR>
<TR><TD CLASS="orgname" BGCOLOR="#D5E4FB" COLSPAN=2><B><A NAME="8">GOVERNMENT</A></B></TD></TR>
<TR><TD BGCOLOR="#EEEEEE"><FONT CLASS="status">Westerly</FONT></TD><TD BGCOLOR="#EEEEEE"><FONT CLASS="orgname">Westerly Senior Citizens Center</FONT>: <FONT CLASS="status">No bingo Wednesday </FONT></TD></TR>
<TR><TD CLASS="orgname" BGCOLOR="#D5E4FB" COLSPAN=2><B><A NAME="1">SCHOOLS - PUBLIC</A></B></TD></TR>
<TR><TD><FONT CLASS="status">Bristol</FONT></TD><TD><FONT CLASS="orgname">Bristol Warren Regional Schools</FONT>: <FONT CLASS="status">2 Hour Delay</FONT></TD></TR>
<TR><TD><FONT CLASS="status">Cranston</FONT></TD><TD><FONT CLASS="orgname">Cranston Public Schools</FONT>: <FONT CLASS="status">Closed</FONT></TD></TR>
</TABLE></BODY></HTML>"##;

    #[test]
    fn closings_are_read_with_the_east_bay_marked_home() {
        let (updated, entries) = parse_closings(PAGE).unwrap();
        assert_eq!(updated, "MONDAY, NOV 30 AT 6:09 PM");
        let rows: Vec<_> = entries
            .iter()
            .map(|e| {
                (
                    e.section.as_str(),
                    e.town.as_str(),
                    e.name.as_str(),
                    e.status.as_str(),
                    e.kind,
                    e.home,
                )
            })
            .collect();
        assert_eq!(
            rows,
            [
                (
                    "GOVERNMENT",
                    "Westerly",
                    "Westerly Senior Citizens Center",
                    "No bingo Wednesday",
                    "notice",
                    false
                ),
                (
                    "SCHOOLS - PUBLIC",
                    "Bristol",
                    "Bristol Warren Regional Schools",
                    "2 Hour Delay",
                    "delayed",
                    true
                ),
                (
                    "SCHOOLS - PUBLIC",
                    "Cranston",
                    "Cranston Public Schools",
                    "Closed",
                    "closed",
                    false
                ),
            ]
        );
    }

    #[test]
    fn empty_is_no_closings_but_a_changed_page_is_unavailable() {
        let start = PAGE.find(r#"<TR><TD CLASS="orgname""#).unwrap();
        let end = PAGE.find("</TABLE>").unwrap();
        let empty = format!("{}{}", &PAGE[..start], &PAGE[end..]);
        assert!(parse_closings(&empty).unwrap().1.is_empty());
        assert!(parse_closings("<html><body>We moved!</body></html>").is_err());
        assert!(!summarize(Ok("<html>moved</html>".into())).available);
        let ok = summarize(Ok(PAGE.into()));
        assert!(ok.available);
        assert_eq!(ok.school_count, Some(2));
        assert_eq!(ok.home.len(), 1);
    }

    #[test]
    fn status_text_is_sorted_into_kinds() {
        assert_eq!(closing_kind("Closed"), "closed");
        assert_eq!(closing_kind("2 Hour Delay"), "delayed");
        assert_eq!(closing_kind("Early Dismissal 11:30"), "early");
        assert_eq!(closing_kind("Evening activities cancelled"), "closed");
        assert_eq!(closing_kind("No bingo Wednesday"), "notice");
    }
}
