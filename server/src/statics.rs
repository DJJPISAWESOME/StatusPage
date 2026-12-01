//! The browser app: the built web app (`web/dist`) with the security headers in its `_headers`
//! file, and `/version.json`.

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderName, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tower::Service;
use tower_http::services::ServeDir;

/// A hash of the server's own sources, computed at build time (see build.rs).
pub const SOURCE_HASH: &str = env!("SIGNAL_SOURCE_HASH");

/// Header rules from a Cloudflare-style `_headers` file: a path pattern, then indented
/// `Name: value` lines.
#[derive(Debug, Clone, Default)]
pub struct HeaderRules {
    rules: Vec<(String, Vec<(HeaderName, HeaderValue)>)>,
}

impl HeaderRules {
    pub fn parse(text: &str) -> HeaderRules {
        let mut rules: Vec<(String, Vec<(HeaderName, HeaderValue)>)> = Vec::new();
        for line in text.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            if !line.starts_with([' ', '\t']) {
                rules.push((trimmed.to_string(), Vec::new()));
            } else if let (Some((name, value)), Some(rule)) =
                (trimmed.split_once(':'), rules.last_mut())
                && let (Ok(name), Ok(value)) = (
                    HeaderName::from_bytes(name.trim().as_bytes()),
                    HeaderValue::from_str(value.trim()),
                )
            {
                rule.1.push((name, value));
            }
        }
        HeaderRules { rules }
    }

    pub fn load(public_dir: &Path) -> HeaderRules {
        std::fs::read_to_string(public_dir.join("_headers"))
            .map(|t| HeaderRules::parse(&t))
            .unwrap_or_default()
    }

    fn matches(pattern: &str, path: &str) -> bool {
        match pattern.strip_suffix('*') {
            Some(prefix) => path.starts_with(prefix),
            None => pattern == path,
        }
    }

    pub fn apply(&self, path: &str, response: &mut Response) {
        for (pattern, headers) in &self.rules {
            if Self::matches(pattern, path) {
                for (name, value) in headers {
                    response.headers_mut().insert(name.clone(), value.clone());
                }
            }
        }
    }
}

/// `/version.json`: the version the web build wrote (`web/dist/version.json`, a hash of the built
/// files), so the server and Cloudflare report the same version for the same build. Without that
/// file, a hash of every served file plus the server's sources. Open pages poll it and update
/// themselves in place when it changes.
pub struct Version {
    public_dir: PathBuf,
    memo: Mutex<Option<(Instant, String)>>,
}

impl Version {
    pub fn new(public_dir: PathBuf) -> Version {
        Version {
            public_dir,
            memo: Mutex::new(None),
        }
    }

    /// Re-read at most every 10 seconds, so a rebuild of the app in place is picked up too.
    pub fn current(&self) -> String {
        let mut memo = self.memo.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((at, version)) = memo.as_ref()
            && at.elapsed() < Duration::from_secs(10)
        {
            return version.clone();
        }
        let version =
            built_version(&self.public_dir).unwrap_or_else(|| app_version(&self.public_dir));
        *memo = Some((Instant::now(), version.clone()));
        version
    }
}

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            files(&path, out);
        } else {
            out.push(path);
        }
    }
}

/// The version the web build wrote, if there is one.
pub fn built_version(public_dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(public_dir.join("version.json")).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    let version = value.get("version")?.as_str()?;
    let valid = !version.is_empty()
        && version.len() <= 64
        && version
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-');
    valid.then(|| version.to_string())
}

/// A hash of every served file plus the server's sources, for a directory without a build version.
pub fn app_version(public_dir: &Path) -> String {
    let mut all = Vec::new();
    files(public_dir, &mut all);
    all.sort();
    let mut hash = Sha256::new();
    for file in all {
        let relative = file.strip_prefix(public_dir).unwrap_or(&file);
        // A build's own version.json is not part of the content.
        if relative == Path::new("version.json") {
            continue;
        }
        hash.update(relative.to_string_lossy().as_bytes());
        if let Ok(bytes) = std::fs::read(&file) {
            hash.update(&bytes);
        }
    }
    hash.update(SOURCE_HASH.as_bytes());
    hex::encode(hash.finalize())[..16].to_string()
}

pub struct Statics {
    pub dir: PathBuf,
    pub headers: HeaderRules,
    pub version: Version,
}

impl Statics {
    pub fn new(dir: PathBuf) -> Statics {
        Statics {
            headers: HeaderRules::load(&dir),
            version: Version::new(dir.clone()),
            dir,
        }
    }
}

/// Everything outside `/api/`.
pub async fn serve(State(statics): State<Arc<Statics>>, request: Request) -> Response {
    let path = request.uri().path().to_string();
    let mut response = if path == "/version.json" {
        let body = format!("{{\n  \"version\": \"{}\"\n}}\n", statics.version.current());
        let mut r = (StatusCode::OK, body).into_response();
        r.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json; charset=utf-8"),
        );
        r.headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        r
    } else if path
        .split('/')
        .any(|s| s.starts_with('_') || s.starts_with('.'))
    {
        // Configuration files (_headers, _routes.json) and dotfiles are not served.
        StatusCode::NOT_FOUND.into_response()
    } else {
        let mut files = ServeDir::new(&statics.dir);
        match files.call(request).await {
            Ok(r) => {
                let mut r = r.map(Body::new);
                if r.status().is_success() && !r.headers().contains_key(header::CACHE_CONTROL) {
                    // Revalidate every time, so a new build reaches open pages promptly.
                    r.headers_mut().insert(
                        header::CACHE_CONTROL,
                        HeaderValue::from_static("public, max-age=0, must-revalidate"),
                    );
                }
                r
            }
            Err(never) => match never {},
        }
    };
    statics.headers.apply(&path, &mut response);
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_rules_follow_the_cloudflare_format() {
        let rules = HeaderRules::parse(
            "/*\n  X-Frame-Options: DENY\n  Content-Security-Policy: default-src 'self'\n# note\n/help.html\n  X-Extra: 1\n",
        );
        let mut response = Response::new(Body::empty());
        rules.apply("/app.js", &mut response);
        assert_eq!(response.headers()["x-frame-options"], "DENY");
        assert!(response.headers().get("x-extra").is_none());
        rules.apply("/help.html", &mut response);
        assert_eq!(response.headers()["x-extra"], "1");
    }

    #[test]
    fn the_version_changes_with_the_files() {
        let dir = std::env::temp_dir().join(format!("signal-version-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("app.js"), "one").unwrap();
        let first = app_version(&dir);
        std::fs::write(dir.join("version.json"), "{}").unwrap();
        assert_eq!(app_version(&dir), first, "version.json is not content");
        assert_eq!(
            built_version(&dir),
            None,
            "a version file without a version"
        );
        std::fs::write(dir.join("app.js"), "two").unwrap();
        assert_ne!(app_version(&dir), first);
        assert_eq!(first.len(), 16);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_build_version_wins_when_the_web_build_wrote_one() {
        let dir = std::env::temp_dir().join(format!("signal-built-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("index.html"), "<html>").unwrap();
        let version = Version::new(dir.clone());
        assert_eq!(
            version.current(),
            app_version(&dir),
            "computed without a build"
        );
        std::fs::write(
            dir.join("version.json"),
            r#"{ "version": "0123456789abcdef" }"#,
        )
        .unwrap();
        assert_eq!(built_version(&dir).as_deref(), Some("0123456789abcdef"));
        std::fs::write(dir.join("version.json"), r#"{ "version": "<script>" }"#).unwrap();
        assert_eq!(built_version(&dir), None, "only a plain token is served");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
