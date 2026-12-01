//! The browser app: files from `public/` with the security headers in `public/_headers`,
//! the hot-swap route `/v/<version>/<module>.js`, and `/version.json`.

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderName, HeaderValue, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use regex::Regex;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tower::Service;
use tower_http::services::ServeDir;

/// Hot swap (public/hot-swap.js): `/v/<version>/<module>.js` is the current `/<module>.js`,
/// so a page updating in place loads every module afresh.
static VERSIONED: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^/v/[0-9A-Za-z_.-]{1,40}/([a-z0-9-]+\.js)$").unwrap());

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

/// `/version.json`: a hash of every browser file plus the server's sources. Connected pages
/// fetch it every few minutes and reload themselves when it changes.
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

    /// Recomputed at most every 10 seconds, so editing public/ in place is picked up too.
    pub fn current(&self) -> String {
        let mut memo = self.memo.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((at, version)) = memo.as_ref()
            && at.elapsed() < Duration::from_secs(10)
        {
            return version.clone();
        }
        let version = app_version(&self.public_dir);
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

pub fn app_version(public_dir: &Path) -> String {
    let mut all = Vec::new();
    files(public_dir, &mut all);
    all.sort();
    let mut hash = Sha256::new();
    for file in all {
        let relative = file.strip_prefix(public_dir).unwrap_or(&file);
        // The Worker build writes its own version.json; it is not part of the content.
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
        let request = match VERSIONED.captures(&path) {
            Some(caps) => rewrite(request, &format!("/{}", &caps[1])),
            None => request,
        };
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

fn rewrite(request: Request, path: &str) -> Request {
    let (mut parts, body) = request.into_parts();
    parts.uri = path
        .parse::<Uri>()
        .unwrap_or_else(|_| Uri::from_static("/"));
    Request::from_parts(parts, body)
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
    fn versioned_paths_map_to_modules() {
        let caps = VERSIONED.captures("/v/abc123/app.js").unwrap();
        assert_eq!(&caps[1], "app.js");
        assert!(VERSIONED.captures("/v/abc/../secret.js").is_none());
        assert!(VERSIONED.captures("/v/abc/App.js").is_none());
    }

    #[test]
    fn the_version_changes_with_the_files() {
        let dir = std::env::temp_dir().join(format!("signal-version-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("app.js"), "one").unwrap();
        let first = app_version(&dir);
        std::fs::write(dir.join("version.json"), "{}").unwrap();
        assert_eq!(app_version(&dir), first, "version.json is not content");
        std::fs::write(dir.join("app.js"), "two").unwrap();
        assert_ne!(app_version(&dir), first);
        assert_eq!(first.len(), 16);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
