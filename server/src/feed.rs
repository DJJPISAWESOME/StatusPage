//! RSS and Atom feeds: provider status feeds (Azure, IBM, Fastly) and news. The XML is read
//! into a small element tree; documents with a DOCTYPE or entity declarations are rejected
//! outright, and malformed XML is an error rather than an empty feed.

use crate::error::{Error, Result};
use crate::text::{https_link, text};
use crate::time::iso_from_str;
use quick_xml::Reader;
use quick_xml::events::Event;

/// One feed entry, reduced to plain text and an https link.
#[derive(Debug, Clone, PartialEq)]
pub struct FeedItem {
    pub title: String,
    pub body: String,
    pub at: Option<String>,
    pub link: Option<String>,
    pub categories: Vec<String>,
}

#[derive(Debug, Default)]
struct Node {
    name: String,
    attrs: Vec<(String, String)>,
    /// Direct text and CDATA, kept as written (entities are decoded later by `text`).
    text: String,
    children: Vec<Node>,
}

impl Node {
    fn child(&self, name: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.name == name)
    }
    fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |c| c.name == name)
    }
    fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }
    /// The browser's XML parser turned elements with attributes or children into objects.
    fn is_object(&self) -> bool {
        !self.attrs.is_empty() || !self.children.is_empty()
    }
    fn value(&self) -> &str {
        self.text.trim()
    }
}

fn parse_tree(raw: &str) -> Result<Node> {
    let invalid = || Error::invalid("Invalid feed");
    let lower = raw.to_ascii_lowercase();
    if lower.contains("<!doctype") || lower.contains("<!entity") {
        return Err(invalid());
    }
    let mut reader = Reader::from_str(raw);
    let config = reader.config_mut();
    config.check_end_names = true;
    config.allow_dangling_amp = true;
    let mut stack: Vec<Node> = vec![Node::default()];
    loop {
        match reader.read_event().map_err(|_| invalid())? {
            Event::Start(e) => stack.push(element(&e)?),
            Event::Empty(e) => {
                let node = element(&e)?;
                stack.last_mut().ok_or_else(invalid)?.children.push(node);
            }
            Event::End(_) => {
                let node = stack.pop().ok_or_else(invalid)?;
                stack.last_mut().ok_or_else(invalid)?.children.push(node);
            }
            Event::Text(t) => {
                stack.last_mut().ok_or_else(invalid)?.text.push_str(&t);
            }
            Event::GeneralRef(r) => {
                let name: &str = &r;
                let node = stack.last_mut().ok_or_else(invalid)?;
                node.text.push('&');
                node.text.push_str(name);
                node.text.push(';');
            }
            Event::CData(c) => {
                stack.last_mut().ok_or_else(invalid)?.text.push_str(&c);
            }
            Event::DocType(_) => return Err(invalid()),
            Event::Eof => break,
            _ => {}
        }
        if stack.is_empty() {
            return Err(invalid());
        }
    }
    // Every element must be closed, and there must be a document element.
    if stack.len() != 1 || stack[0].children.is_empty() {
        return Err(invalid());
    }
    Ok(stack.pop().expect("document"))
}

fn element(e: &quick_xml::events::BytesStart) -> Result<Node> {
    let invalid = || Error::invalid("Invalid feed");
    let name = e.name().as_ref().to_string();
    let mut attrs = Vec::new();
    for attr in e.attributes() {
        let attr = attr.map_err(|_| invalid())?;
        let key = attr.key.as_ref().to_string();
        let value = crate::text::decode_entities(&attr.value);
        attrs.push((key, value));
    }
    Ok(Node {
        name,
        attrs,
        ..Node::default()
    })
}

/// Atom entries may list several links; the article is the "alternate" one.
fn feed_link(item: &Node) -> Option<String> {
    let links: Vec<&Node> = item.all("link").collect();
    let pick = links
        .iter()
        .find(|l| l.is_object() && matches!(l.attr("rel"), None | Some("alternate")))
        .or(links.first())?;
    let href = if pick.is_object() {
        pick.attr("href")?
    } else {
        pick.value()
    };
    https_link(href, None)
}

/// Parses an RSS 2.0 or Atom document into its entries.
pub fn parse_feed(raw: &str) -> Result<Vec<FeedItem>> {
    let document = parse_tree(raw)?;
    let entries: Vec<&Node> =
        if let Some(channel) = document.child("rss").and_then(|r| r.child("channel")) {
            channel.all("item").collect()
        } else if let Some(feed) = document.child("feed") {
            feed.all("entry").collect()
        } else {
            return Err(Error::invalid("Feed schema changed"));
        };
    Ok(entries
        .into_iter()
        .map(|x| {
            let field = |name: &str| x.child(name).map(Node::value).unwrap_or("");
            let body = [field("description"), field("summary"), field("content")]
                .into_iter()
                .find(|v| !v.is_empty())
                .unwrap_or("");
            let date = ["pubDate", "published", "updated", "dc:date"]
                .into_iter()
                .map(field)
                .find(|v| !v.is_empty())
                .unwrap_or("");
            FeedItem {
                title: text(field("title"), 300),
                body: text(body, 1200),
                at: iso_from_str(date),
                link: feed_link(x),
                categories: x
                    .all("category")
                    .map(|c| c.value().to_lowercase())
                    .collect(),
            }
        })
        .collect())
}

/// Keeps a feed's first `count` entries before parsing, so a full-text feed costs little.
pub fn first_entries(raw: &str, count: usize) -> String {
    let lower = raw.to_ascii_lowercase();
    let mut seen = 0;
    let mut from = 0;
    while let Some(found) = next_close(&lower[from..]) {
        let (index, tag) = (from + found.0, found.1);
        let end = index + tag.len() + 3;
        seen += 1;
        if seen == count {
            let closing = if tag == "entry" {
                "</feed>"
            } else {
                "</channel></rss>"
            };
            return format!("{}{closing}", &raw[..end]);
        }
        from = end;
    }
    raw.to_string()
}

/// The next `</item>` or `</entry>`: its offset and tag name.
fn next_close(lower: &str) -> Option<(usize, &'static str)> {
    let item = lower.find("</item>").map(|i| (i, "item"));
    let entry = lower.find("</entry>").map(|i| (i, "entry"));
    match (item, entry) {
        (Some(a), Some(b)) => Some(if a.0 < b.0 { a } else { b }),
        (a, b) => a.or(b),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rss_items_are_plain_text_with_https_links() {
        let rss = r#"<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>
            <item><title><![CDATA[Fix &amp; <b>rollout</b>]]></title>
            <description>&lt;p&gt;Investigating elevated errors&lt;/p&gt;</description>
            <link>https://example.test/a</link><category>Incident</category>
            <pubDate>Sun, 29 Nov 2026 15:30:00 +0000</pubDate></item>
            <item><title>Bad link</title><link>javascript:alert(1)</link></item>
            </channel></rss>"#;
        let items = parse_feed(rss).unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].title, "Fix & rollout");
        assert_eq!(items[0].body, "Investigating elevated errors");
        assert_eq!(items[0].link.as_deref(), Some("https://example.test/a"));
        assert_eq!(items[0].categories, vec!["incident"]);
        assert_eq!(items[0].at.as_deref(), Some("2026-11-29T15:30:00.000Z"));
        assert_eq!(items[1].link, None);
    }

    #[test]
    fn atom_uses_the_alternate_link() {
        let atom = r#"<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Stable Channel Update</title><link rel="replies" href="https://example.test/comments"/><link rel="alternate" href="https://example.test/post"/><published>2026-11-29T10:00:00Z</published></entry></feed>"#;
        let items = parse_feed(atom).unwrap();
        assert_eq!(items[0].link.as_deref(), Some("https://example.test/post"));
        assert_eq!(items[0].at.as_deref(), Some("2026-11-29T10:00:00.000Z"));
    }

    #[test]
    fn hostile_or_broken_xml_is_rejected() {
        assert!(
            parse_feed(r#"<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/passwd">]><rss>&x;</rss>"#)
                .is_err()
        );
        assert!(parse_feed("<rss><item></rss>").is_err());
        assert!(parse_feed("<rss><channel>").is_err());
        assert!(parse_feed("<html><body>moved</body></html>").is_err());
        assert!(
            parse_feed("<rss><channel></channel></rss>")
                .unwrap()
                .is_empty()
        );
        assert!(parse_feed("not xml at all").is_err());
    }

    #[test]
    fn feeds_are_trimmed_to_their_first_entries() {
        let rss = format!(
            "<rss><channel>{}</channel></rss>",
            (0..30)
                .map(|i| format!("<item><title>{i}</title></item>"))
                .collect::<String>()
        );
        let trimmed = first_entries(&rss, 25);
        assert!(trimmed.ends_with("<title>24</title></item></channel></rss>"));
        assert_eq!(parse_feed(&trimmed).unwrap().len(), 25);
        assert_eq!(
            first_entries("<rss><channel></channel></rss>", 25).len(),
            30
        );
    }
}
