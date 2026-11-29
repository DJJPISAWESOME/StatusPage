# Signal — StatusPage 2.1

A Cloudflare Workers rewrite of the original dashboard: 32 non-transit integrations, visitor-based local weather, ECMWF AIFS and NOAA AIGFS forecasts, NWS alerts, and five radio stations including **92.5 The River**. MBTA has been removed. Version 2.1 adds all eight requested improvements; see [release notes](docs/RELEASE-2.1.md).

## Run

Use Node.js 24 or later for the complete validation suite.

```sh
npm ci
npm run build
npm test
npm run dev
```

Local development has no real visitor GeoIP, so it explicitly defaults to Providence, RI. In production, the Worker uses the visitor's `request.cf` location. A saved manual city takes precedence; the location dialog lets you reset to IP location, choose a city, or request device location. Coordinates are validated and rounded to two decimal places.

For a clearly labeled synthetic design preview:

```sh
npm run preview
```

Open `http://127.0.0.1:4173`. Test fixtures are outside deployed assets.

## Configure the dashboard

Open the gear button for service visibility, exact component/region selection, panel ordering, density and notification preferences. All preferences stay in this browser. Notifications are disabled by default and work only while the app is open; no closed-browser push subscription is created.

Board view is a dedicated, full-screen TV rotation: services and incident context for five minutes, local weather for three minutes, a power outage map for two minutes when an official regional utility total reports outages or affected customers, and the network report for three minutes. The sequence repeats while Board view is open. Use **Next channel** or **Exit board** in the top bar. The normal dashboard layout does not rotate. The power screen uses Rhode Island Energy's affected-customer count for RI and National Grid's active-outage count for MA/NY; other locations, unavailable sources, and a confirmed zero total skip it. Utility totals are regional, not evidence that a particular address has lost power. The map is loaded from the utility only while its channel is on screen, and an official link remains visible if the utility blocks embedding. Outage checks are cached for five minutes; the browser refreshes them every five minutes in Board view.

Board view ("Mission Control") is built for desktops, large-format displays and projectors. It is designed at 1920×1080 and scales the whole layout up uniformly on larger screens (1440p, 4K). Every channel shares a header (channel tabs with progress, a status pill naming the services that need attention, Warren weather, clock) and a footer (radio, tech-news ticker, next-channel countdown). Channels rotate every three minutes: Services, Weather, Power (only while the utility reports outages), Network and Tech News.

The Services channel shows, side by side: what needs attention (a verdict plus an incident card per affected service: incident title, latest provider update, stage, start time, affected components), every service with its 7-day history bar from `/api/history`, and context (failed checks with the reason, scheduled maintenance, services that had problems this week, notices outside the US, and this display's network). Issue cards page when there are more than fit.

Tech News ("The Signal Desk") is a newspaper-style front page built by `/api/news` from public feeds: CISA advisories, BleepingComputer, The Hacker News, The Verge, Ars Technica, Chrome Releases and Apple Developer releases. Stories are sorted into AI, Security, Software updates and Industry; stories naming vendors behind the watched services are flagged in a watch list with the next Patch Tuesday. Feeds are fetched by the Worker, reduced to plain text and https links, and cached for 15 minutes; a failing feed is listed as unavailable without affecting the others. BREAKING items come only from these official and news sources (recent stories about outages, zero-days, actively exploited flaws or emergency updates), never from service status. When a breaking story names a vendor you use, the matching services' own status-page state is shown beneath it.

A new breaking story also plays an original synthesized sting over the radio, which is muted for the whole announcement and restored afterwards. On weekdays before and after school the sting is followed by the spoken headline; during class time only a soft chime plays; nights and weekends are silent (the story still shows on screen). Each story plays once, at most once every 15 minutes and three times an hour, and only within two hours of publication. Times are set in `SOUND_SCHEDULE` in `public/board-sound.js`; **Test breaking** in the Board controls plays a sample. The Board's sound toggle turns these off along with status alerts.

The Weather channel has five pages: local conditions (nine readings, rest of today, and a school-day outlook whose times are set in `SCHOOL_DAY` in `public/board-weather.js`), hour by hour, the AI temperature outlook with a daily-high agreement table, the week ahead with a "Watch for" panel, and alerts, coast & sky (NWS alerts, NOAA tides for the Providence station via `/api/tides`, Narragansett Bay waves, air quality, UV and sun times).

The Network channel's first page shows diagnostics measured by the display itself: latency to the dashboard every 5 seconds (median, 95th percentile, jitter, loss), DNS answer time over HTTPS for Cloudflare, Google and Quad9, reachability of Google, Cloudflare and Apple, clock drift, IPv4/IPv6, and problems seen since the Board started. Browsers expose only total time for other sites, and no download speed test is run.

Status is scoped to the United States. Components, incidents and regions that clearly name only places outside the US (for example a Quad9 notice for French users, Cloudflare data centers in India, or the AWS Middle East regions) are shown as notices and do not change a service's status. Individual rerouted CDN data centers are notices as well. Text that names no place always counts. AWS uses the AWS Health current-events feed; Azure, IBM Cloud and Fastly feeds are interpreted for active incidents instead of always being reported as unknown.

A failed check keeps the last confirmed status for up to 15 minutes, labeled as a failed check, before the service becomes Unconfirmed. Failure messages say what happened (timeout, HTTP status, redirect target, size limit, format change).

Integration health distinguishes collection failures from provider incidents. Observation history can be loaded for 24 hours, seven days or 30 days, filtered by provider/state, paginated and exported. History is provider-wide and begins with this version's deployment. Coverage and operational share are shown separately; missing observations never imply uptime.

The hourly weather table includes rain chances, amounts and gusts. Coastal data loads only on request. AI model availability, fetched time, provider-run time and disagreement are visible independently. An unavailable model is not silently replaced. Current conditions and daily outlook use separately labeled best-match forecasts.

## Cloudflare architecture

The existing `statuspage` Pages project serves the UI from `public/`. Its `/api/*` Pages Function forwards requests through the `STATUS_API` service binding to the `signal-status-dashboard` Worker. The Worker handles validated same-origin API requests; one SQLite Durable Object shares status collection, observation history, webhook receipts and pending invalidations. Cron runs every five minutes. Configured webhook sources reconcile hourly, with failures retried on the next scheduled cycle. Hibernating WebSockets distribute snapshots; disconnected visible clients fall back to one shared-snapshot request per minute. Hidden clients pause unless notifications are enabled and permitted.

Weather caches use coordinate-specific keys: models 30 minutes, current/hourly conditions 15 minutes, NWS five minutes, coastal forecasts 30 minutes; provider-run metadata is shared for ten minutes. These are per-data-center Cache API entries, not a globally coherent cache. Audio streams directly from broadcasters. Optional now-playing metadata is bounded and cached.

Free-tier-conscious choices include static-first routing, one shared collector, SQLite-backed Durable Objects, hibernation, Cron, Cache API, a native API rate-limiter binding, sampled logs and redacted query strings. There is no KV, D1, R2, paid AI inference or unnecessary polling per service per viewer. Cloudflare free allowances are finite; exceeding them can interrupt service. Monitor account usage, especially dynamic requests and SQL rows read/written. History stores intervals and extends current observations instead of inserting every unchanged sample. Closed intervals are pruned daily after 30 days.

## Deploy

This repository supports the existing Pages URL while running the stateful API in a Worker. Cloudflare Pages cannot create a Durable Object class or run the five-minute Cron itself, so both projects are required.

1. In the existing `statuspage` Pages project, set the production build command to `npm run build` and output directory to `public`. The `.node-version` file selects Node.js 24. Leave the Git repository and `main` branch connected.
2. Deploy the `signal-status-dashboard` Worker from this repository with `npm run deploy`, or connect the same repository as a Worker in Cloudflare Builds. Its `wrangler.jsonc` defines the SQLite Durable Object migration, Cron, rate limiter and static assets. No manual D1 or KV setup is needed.
3. In `statuspage` > Settings > Bindings, add a **Service binding** named `STATUS_API` pointing to `signal-status-dashboard`. Add it to both production and preview if preview URLs need a working API. Redeploy Pages after adding the binding.
4. Verify `https://statuspage-273.pages.dev/`, `/api/ping`, `/api/status`, `/api/location`, the WebSocket status feed, weather, and history. Check that the Worker Cron is enabled. Configure provider subscriptions and secrets using [WEBHOOKS.md](docs/WEBHOOKS.md); receiving endpoints alone do not subscribe to providers.

The Pages Function forwards the original request, preserving the Pages origin for same-origin checks and WebSocket upgrades. `public/_routes.json` limits Function invocations to `/api/*`; ordinary assets stay on the static Pages path. The Worker can also serve the UI directly on its own `workers.dev` URL. Existing 2.0 deployments retain the Durable Object name and migration tag. The SQL history table is created on initialization; history begins then.

Worker branch builds using `wrangler preview` use the explicit `previews` configuration. Its status hub receives isolated preview storage, and its rate-limit namespaces differ from production. The existing migration stays top-level; previews do not run the production Cron. No production secrets or webhook subscriptions are added by this configuration. Pages branch previews retain their existing service-binding behavior.

Open-Meteo's free endpoint is for non-commercial use. For commercial use, obtain an appropriate plan and set `OPEN_METEO_API_KEY` with `npx wrangler secret put OPEN_METEO_API_KEY`. Forecast and marine requests then use customer hosts. This does not enable a paid subscription automatically.

## Validate

```sh
npm run build
npm test
npm run test:runtime
npm audit --omit=dev
npx playwright install --with-deps chromium firefox webkit
SIGNAL_START_PREVIEW=1 BROWSER=chromium npm run test:ui
SIGNAL_START_PREVIEW=1 BROWSER=firefox npm run test:ui
SIGNAL_START_PREVIEW=1 BROWSER=webkit npm run test:ui
WEATHER_CONTACT=https://your-domain.example/contact npm run test:live
```

Browser checks include settings persistence, component preferences, history filtering, coastal data, desktop/mobile flows and automated axe WCAG checks. Runtime checks use real workerd and SQLite with controlled failing upstreams, including authenticated webhook replay across restart. Live checks independently probe provider responses, AI/weather/NWS/coastal APIs and audio response types. The live check intentionally exits nonzero for unavailable sources and writes `artifacts/live-check.json`.

GitHub workflows under `.github/workflows/` automate these gates after the project contents are placed at a repository root. See [validation](docs/VALIDATION.md) for the results actually observed for this release, and [the original audit](docs/AUDIT.md) for migration rationale.

## Source map

| Path | Purpose |
|---|---|
| `public/app.js`, `enhancements.js` | Main dashboard and settings/diagnostics/history/weather UI |
| `public/preferences.js`, `policy.js` | Validated preferences, scoping, notifications and coverage policy |
| `public/radio-player.js`, `radio-control.js`, `stations.js` | Stream recovery, radio volume/alert ducking and the station catalog |
| `public/sw.js` | Notification click handling; no asset cache or closed-browser push |
| `functions/api/[[path]].js`, `public/_routes.json` | Pages-to-Worker API forwarding and API-only Function routing |
| `src/worker.js`, `security.js` | Validated routes, visitor location, rate limiting, signatures and response bounds |
| `src/hub.js`, `history.js` | Shared collector, alarms, deduplication, WebSockets and SQL intervals |
| `src/providers.js`, `catalog.js` | Allowlisted provider adapters and endpoints |
| `src/weather.js`, `power.js`, `radio.js` | Cached forecasts/alerts/coastal data, regional utility outage checks and optional radio metadata |
| `public/tv.js` | Full-screen Board view channels and rotation |
| `test/`, `scripts/` | Deterministic tests, synthetic previews and runtime/browser/live gates |
| `docs/` | Release notes, audit, validation, webhook setup and synthetic screenshots |

Primary references: [Cloudflare Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/), [limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [Open-Meteo model updates](https://open-meteo.com/en/docs/model-updates), [weather API](https://open-meteo.com/en/docs), [marine API](https://open-meteo.com/en/docs/marine-weather-api).

### Board broadcast pages

Each channel runs for three minutes. Select a channel name to jump directly to it; selecting the current channel preserves its timer. Power appears when there are active local outages.

The three-minute weather channel cycles through local conditions, the next six hours, a 48-hour ECMWF AIFS / NOAA AIGFS temperature comparison, and a five-day outlook (45 seconds each). Buttons select a weather page without restarting the channel timer. Missing sources remain explicitly unavailable. Network reports include edge / ASN / region / HTTP / TLS details and a five-request dashboard response check (median, range, variation, and request failures). This is not a bandwidth or packet-loss test. Scene transitions and weather / chart animations respect reduced-motion preferences. Radio remains visible throughout.

## Board weather, audio, and network watch

Board weather is pinned to Warren, RI. Local Conditions uses current values with same-hour forecast fallbacks; missing values are never replaced with a future hour. Failed refreshes keep the last successful report and show a refresh warning. Weather backgrounds follow the condition code and day/night flag; reduced-motion preferences disable motion. Weather and network page controls fade after four seconds without input, while page rotation continues and the content expands into the freed space.

Board entry enables status tones and browser speech (subject to browser audio/voice support). Speech prefers available English voices labeled Natural, Neural, Premium, or Enhanced, then Google voices, with American English preferred within each tier. It checks available voices for each announcement and falls back to the existing browser voice when needed; actual voice availability depends on the device. The **Sound alerts** button toggles and saves this preference. **Test alert** in the Board controls cycles through labeled sample outage, degradation, maintenance, recovery, and unconfirmed popups, one per click, and plays the matching tone and voice when sound alerts are enabled, without changing live service status. Outages, degradation, maintenance, recovery, and unconfirmed status use different tones. Announcements say the service and old/new statuses; the radio is lowered during speech and restored afterward. Board popups use a wide status-colored top banner, a gently pulsing icon, staggered entrance animation, and an 18-second reading timer with a smooth dismissal. Reduced-motion preferences disable these animations. Initial snapshots are silent. Leaving Board or muting cancels queued speech. This is an in-page feature, not an OS notification permission or a background push service.

The network channel has four 45-second pages: Connection, Your ASNs, Upstream Watch, and North America. `/api/network-watch` tracks AS25710, AS32145, and AS402280. Public RIPE RIS observations show routing visibility and adjacent AS paths. Left-side neighbours are used as upstream candidates; this is an observed routing direction, not proof of a commercial customer relationship or an outage affecting your circuit. Uncertain collector-only peers are excluded. Empty observations leave upstreams unknown, including when no routes are visible; contractual providers cannot be established from RIS. No recursive transit coverage is claimed.

To enable Cloudflare Radar outage, route-leak, and high-confidence potential-hijack feeds:

1. Create a Cloudflare API token with Radar read access as described in [Cloudflare's Radar guide](https://developers.cloudflare.com/radar/get-started/first-request/).
2. Store it as the **encrypted Worker secret** `RADAR_API_TOKEN` on `signal-status-dashboard` (Settings → Variables and Secrets), or run `npx wrangler secret put RADAR_API_TOKEN`. Do not put it in Pages public variables or client code.
3. Deploy the updated Worker and Pages assets. Check `/api/network-watch`: `radarConfigured` should be true, and each feed should be available.

Radar data is cached for five minutes; RIPE data for fifteen. Board polls every five minutes. Feeds cover seven days and include ended events. Direct queries cover each watched ASN; upstream and North American reports match the global event feeds. North America includes Canada, the US, Mexico, Central America, and the Caribbean. Radar history starts with up to 100 events per source, then loads continuation batches of up to 200 using a fixed seven-day time window. The initial cold request stays within 48 shared fetch/cache operations; RIPE observations are cached together per ASN. Continuations load while Board is open, keeping each Worker request bounded. Failed continuations retain loaded results and show incomplete coverage; the next refresh retries them. The kiosk prioritizes current monitored-ASN reports, recent upstream actor/victim detections and regional outage context; transit-only associations and historical detections are counted separately. Direct ongoing reports are never capped; indirect context is capped at four upstream/six regional reports. Empty does not guarantee network health. See [relevance policy](docs/network-relevance.md). Report cards rotate every 15 seconds (four per page on a large display, two on shorter displays, phones, and upstream pages to leave room for source and path details), with previous/next controls and page numbers. Each report subpage remembers its position across channel rotations. ASN names come from Radar metadata and cached RIPE registry lookups; unavailable names are explicitly labeled. Source failures and absent credentials are shown as unavailable, never as healthy. Radar has incomplete ISP coverage and routing detections do not prove customer impact. The API token stays server-side; only normalized public event data is returned.

## Radio

The radio bar plays one of the stations in `public/stations.js` (92.5 The River by default) on the dashboard and, docked at the bottom, in Board view. Play/stop, station and volume are remembered in this browser. Streams reconnect up to three times with backoff, and a station's verified fallback stream is tried when the primary fails. A new stream starts silent and fades in.

Board status alerts lower the radio to 25% while a status change is spoken and restore it afterwards; alerts never change the saved volume. Track names come from the station's stream metadata through `/api/radio` when the station provides it.

Song requests (the `/requests.html` portal, shared queue, YouTube player and Board QR code) were removed. Existing request data left in the Durable Object storage is no longer read.
