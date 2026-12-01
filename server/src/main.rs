//! `signal-server [--config path/to/signal.toml]`
//!
//! Without `--config`, `signal.toml` in the working directory is used when it exists, and
//! the built-in defaults otherwise. Secrets come from the environment (see the example).

use signal_server::config::{Config, Secrets};
use signal_server::{App, router};
use std::net::SocketAddr;
use std::path::PathBuf;
use tracing_subscriber::EnvFilter;

fn config_path() -> Result<Option<PathBuf>, String> {
    let mut args = std::env::args().skip(1);
    match (args.next().as_deref(), args.next()) {
        (None, _) => {
            let default = PathBuf::from("signal.toml");
            Ok(default.exists().then_some(default))
        }
        (Some("--config" | "-c"), Some(path)) => Ok(Some(PathBuf::from(path))),
        (Some("--help" | "-h"), _) => Err("usage: signal-server [--config signal.toml]".into()),
        _ => Err("usage: signal-server [--config signal.toml]".into()),
    }
}

async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
}

#[tokio::main]
async fn main() -> Result<(), String> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();
    let config = match config_path()? {
        Some(path) => Config::load(&path)?,
        None => {
            let mut config = Config::default();
            // Run from server/ without a config file, the browser app is one level up.
            let sibling = std::path::Path::new("../public");
            if !config.server.public_dir.exists() && sibling.join("index.html").exists() {
                config.server.public_dir = sibling.to_path_buf();
            }
            config
        }
    };
    let listen = config.server.listen;
    if !config.server.public_dir.join("index.html").exists() {
        tracing::warn!(dir = %config.server.public_dir.display(), "public_dir has no index.html");
    }
    let app = App::open(config, Secrets::from_env())?;
    app.start();
    let listener = tokio::net::TcpListener::bind(listen)
        .await
        .map_err(|e| format!("Cannot listen on {listen}: {e}"))?;
    tracing::info!(%listen, "Signal is running");
    axum::serve(
        listener,
        router(app).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown())
    .await
    .map_err(|e| e.to_string())
}
