//! Now-playing text for the radio: a bounded ICY metadata read from the station's stream,
//! only while a listener is playing. Audio itself never passes through this server.

use crate::cache::Cache;
use crate::config::RadioConfig;
use crate::error::{Error, Result};
use crate::http::Upstream;
use futures_util::StreamExt;
use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;
use std::time::Duration;

const READ_LIMIT: usize = 131_072;

static STREAM_TITLE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)StreamTitle='(.*?)';").unwrap());
static TRAILING_ATTRS: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?s)\s+[0-9A-Za-z_][0-9A-Za-z_-]*="[^"]*".*$"#).unwrap());
static APOSTROPHE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)&#0*39;|&apos;").unwrap());
static DASH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+[-–—]\s+").unwrap());

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Track {
    pub title: String,
    pub artist: Option<String>,
    pub song: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct NowPlaying {
    pub station: String,
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub song: Option<Option<String>>,
    pub available: bool,
}

/// The track from an ICY metadata block ("StreamTitle='Artist - Song';").
pub fn parse_radio_title(metadata: &str) -> Option<Track> {
    let raw = STREAM_TITLE.captures(metadata)?.get(1)?.as_str();
    let cleaned = TRAILING_ATTRS.replace(raw, "");
    let cleaned = cleaned.replace("&amp;", "&").replace("&AMP;", "&");
    let cleaned = APOSTROPHE.replace_all(&cleaned, "'");
    let cleaned = cleaned.replace("&quot;", "\"").replace("&QUOT;", "\"");
    let title = crate::text::truncate(
        &cleaned.split_whitespace().collect::<Vec<_>>().join(" "),
        200,
    );
    if title.is_empty() {
        return None;
    }
    let parts: Vec<&str> = DASH.split(&title).collect();
    if let [artist, song] = parts[..]
        && !artist.is_empty()
        && !song.is_empty()
    {
        return Some(Track {
            title: format!("{artist} — {song}"),
            artist: Some(artist.into()),
            song: Some(song.into()),
        });
    }
    Some(Track {
        title,
        artist: None,
        song: None,
    })
}

impl Track {
    /// Some stations send "Song - Artist"; swap the parts so the title reads "Artist — Song".
    pub fn song_first(self) -> Track {
        match (self.artist, self.song) {
            (Some(song), Some(artist)) => Track {
                title: format!("{artist} — {song}"),
                artist: Some(artist),
                song: Some(song),
            },
            (artist, song) => Track {
                artist,
                song,
                ..self
            },
        }
    }
}

/// Reads metadata blocks every `interval` bytes from the start of a stream.
pub fn scan_metadata(bytes: &[u8], interval: usize) -> Option<Track> {
    let mut offset = interval;
    while offset < bytes.len() {
        let end = offset + 1 + bytes[offset] as usize * 16;
        if end > bytes.len() {
            return None;
        }
        if let Some(track) = parse_radio_title(&String::from_utf8_lossy(&bytes[offset + 1..end])) {
            return Some(track);
        }
        offset = end + interval;
    }
    None
}

async fn read_track(http: &Upstream, config: &RadioConfig, start: &str) -> Result<Track> {
    let mut target = url::Url::parse(start).map_err(|_| Error::invalid("Bad stream URL"))?;
    let headers = [("Icy-MetaData", "1"), ("Range", "bytes=0-131071")];
    let mut response = http.open(target.as_str(), &headers).await?;
    for _ in 0..3 {
        if ![301, 302, 303, 307, 308].contains(&response.status().as_u16()) {
            break;
        }
        let location = response
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| Error::invalid("Redirect without location"))?;
        let next = target
            .join(location)
            .map_err(|_| Error::invalid("Bad redirect"))?;
        let host = next.host_str().unwrap_or_default();
        let trusted = config
            .redirect_hosts
            .iter()
            .any(|allowed| host == allowed || host.ends_with(&format!(".{allowed}")));
        if next.scheme() != "https" || !trusted {
            return Err(Error::invalid("Unexpected stream redirect"));
        }
        target = next;
        response = http.open(target.as_str(), &headers).await?;
    }
    if !response.status().is_success() {
        return Err(Error::invalid("Stream unavailable"));
    }
    let interval: usize = response
        .headers()
        .get("icy-metaint")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse().ok())
        .filter(|n| *n > 0 && *n <= 120_000)
        .ok_or_else(|| Error::invalid("No metadata"))?;
    let mut bytes = Vec::with_capacity(READ_LIMIT);
    let mut stream = response.bytes_stream();
    // Dropping the stream at return closes the connection.
    while bytes.len() < READ_LIMIT {
        let Some(chunk) = stream.next().await else {
            break;
        };
        let chunk = chunk.map_err(|_| Error::Connect(None))?;
        let keep = chunk.len().min(READ_LIMIT - bytes.len());
        bytes.extend_from_slice(&chunk[..keep]);
        if let Some(track) = scan_metadata(&bytes, interval) {
            return Ok(track);
        }
    }
    Err(Error::invalid("No title"))
}

/// Now playing for a configured station, cached for 30 seconds. Unknown stations are a 404;
/// a stream without metadata is simply "not available".
pub async fn radio_metadata(
    http: &Upstream,
    cache: &Cache,
    config: &RadioConfig,
    id: Option<&str>,
) -> Result<NowPlaying> {
    let station = config
        .stations
        .iter()
        .find(|s| Some(s.id.as_str()) == id)
        .ok_or_else(|| Error::http(404, "Unknown station"))?
        .clone();
    let http = http.clone();
    let config = config.clone();
    cache
        .get_or_try(
            &format!("radio-v2/{}", station.id),
            Duration::from_secs(30),
            move || async move {
                let start = station
                    .metadata_stream
                    .as_deref()
                    .unwrap_or(&station.stream);
                let read = tokio::time::timeout(
                    Duration::from_millis(6500),
                    read_track(&http, &config, start),
                )
                .await;
                Ok(match read {
                    Ok(Ok(track)) => {
                        let track = if station.song_first {
                            track.song_first()
                        } else {
                            track
                        };
                        NowPlaying {
                            station: station.id.clone(),
                            title: Some(track.title),
                            artist: Some(track.artist),
                            song: Some(track.song),
                            available: true,
                        }
                    }
                    // Metadata is optional; playback remains independent.
                    _ => NowPlaying {
                        station: station.id.clone(),
                        title: None,
                        artist: None,
                        song: None,
                        available: false,
                    },
                })
            },
        )
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_keep_apostrophes_and_join_artist_and_song() {
        assert_eq!(
            parse_radio_title("StreamTitle='Guns N’ Roses - Don't Cry';StreamUrl='';"),
            Some(Track {
                title: "Guns N’ Roses — Don't Cry".into(),
                artist: Some("Guns N’ Roses".into()),
                song: Some("Don't Cry".into()),
            })
        );
        assert_eq!(
            parse_radio_title("StreamTitle='Artist    -   Rock &amp; Roll';")
                .unwrap()
                .title,
            "Artist — Rock & Roll"
        );
        assert_eq!(
            parse_radio_title(r#"StreamTitle='Song text="x" more';"#)
                .unwrap()
                .title,
            "Song"
        );
        assert_eq!(parse_radio_title("StreamTitle='';"), None);
        // Cape Cod's X sends "Song - Artist".
        assert_eq!(
            parse_radio_title("StreamTitle='Santeria - Sublime';")
                .map(Track::song_first)
                .map(|t| t.title),
            Some("Sublime — Santeria".into())
        );
    }

    #[test]
    fn metadata_blocks_are_found_after_each_interval() {
        let meta = b"StreamTitle='Artist - Song';";
        let size = meta.len().div_ceil(16);
        let mut bytes = vec![0_u8; 16];
        bytes.push(size as u8);
        let mut block = meta.to_vec();
        block.resize(size * 16, 0);
        bytes.extend(block);
        assert_eq!(scan_metadata(&bytes, 16).unwrap().title, "Artist — Song");
        assert_eq!(scan_metadata(&bytes[..20], 16), None);
    }
}
