// Notices when a new version of Signal has been deployed. The build writes /version.json; this
// fetches it every few minutes and whenever the page becomes visible. Static files are free on
// Cloudflare and do not count against the Workers request allowance. If the file is missing
// (local development), checks stop quietly.
export function createUpdateCheck({
  onUpdate,
  fetcher = (...args) => globalThis.fetch(...args),
  interval = 5 * 60000,
  doc = globalThis.document
} = {}) {
  let current = null,
    timer = null,
    stopped = false;
  async function check() {
    if (stopped) return;
    try {
      const response = await fetcher(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (response.status === 404) return stop();
      if (!response.ok) return;
      const { version } = await response.json();
      if (typeof version !== 'string') return;
      if (current === null) current = version;
      else if (version !== current) {
        stop();
        onUpdate(version);
      }
    } catch {}
  }
  const onVisible = () => {
    if (!doc?.hidden) void check();
  };
  function stop() {
    stopped = true;
    clearInterval(timer);
    doc?.removeEventListener?.('visibilitychange', onVisible);
  }
  return {
    start() {
      void check();
      timer = setInterval(check, interval);
      doc?.addEventListener?.('visibilitychange', onVisible);
    },
    check,
    stop
  };
}
