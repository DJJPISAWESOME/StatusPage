# Signal

Signal is a status dashboard and a full-screen display board for a Rhode Island school district's IT team. It follows 34 services, shows local weather and power outages, checks the network, and runs a vendor and security news front page. A radio plays in the background. It runs on Cloudflare (a Pages site and a Worker with SQLite Durable Objects) or on any machine as one Rust server.

The UI is one app (`web/`, Svelte 5) with two views in the "Ambient" design: every view leads with one plain sentence ("Google Workspace is down.") on a field whose colour is the state (green: calm, amber: attention, red: problem; the weather pages paint the sky), with soft cards for the facts.

- **Dashboard:** the everyday page for one person at a desk: service status with incident detail, history, weather and the AI models, news, network checks and the radio. Light and dark themes.
- **Board:** a rotating, full-screen display for desktop monitors, large-format displays and projectors, always in the light design. It is not designed for phones.

## Contents

- [What it monitors](#what-it-monitors)
- [Dashboard](#dashboard)
- [Board view](#board-view)
- [Radio](#radio)
- [Architecture](#architecture)
- [Updates after a deploy](#updates-after-a-deploy)
- [Free plan budget](#free-plan-budget)
- [Data sources](#data-sources)
- [API](#api)
- [Run locally](#run-locally)
- [Deploy](#deploy)
- [Running on a local server](#running-on-a-local-server)
- [Configuration and secrets](#configuration-and-secrets)
- [Working on the code](#working-on-the-code)
- [Testing](#testing)
- [Source map](#source-map)

## What it monitors

There are 34 services, each read from its provider's public status source (`src/catalog.js`, parsed in `src/providers.js`):

- **Education:** i-Ready, HMH, Follett, IncidentIQ, Clever, Seesaw, Imagine Learning, FinalSite.
- **Device, identity and productivity:** Microsoft 365, Webex, Jamf, Duo, Adobe CC, Google Workspace, Apple Services, Apple Developer, OpenAI, Dexcom.
- **Network and DNS:** Cloudflare, Tailscale, Quad9, DNSFilter, Meraki.
- **Cloud infrastructure and email:** AWS, Azure, Google Cloud, Oracle Cloud, IBM Cloud, Akamai, Fastly, Bunny.net, CacheFly, Mimecast, Wasabi.

Status sources include Atlassian Statuspage, Google, Apple, Better Stack, the Status.io API (i-Ready and Mimecast), the AWS Health feed, Microsoft, and RSS/Atom feeds from Azure, IBM, Fastly, Webex and Adobe. Every check runs on the server. The browser never contacts a provider directly.

- **Apple, school parts only.** Apple's status feeds list every consumer service. Apple Services counts only Apple School Manager, Schoolwork, Volume Purchase Program, Apple Account and Managed Apple Account, iCloud Account & Sign In, iCloud Drive, iCloud Backup, iCloud.com and iOS Device Activation. Apple Developer counts only push notifications (APNS, which carries every MDM command) and the Device Enrollment Program (`onlyComponents` in `src/catalog.js`).
- **Microsoft 365** (Exchange Online, Teams, SharePoint, OneDrive, Intune, Entra). Without credentials Signal reads Microsoft's public status post for enterprise customers (`status.cloud.microsoft/api/posts/mac`), which Microsoft updates when a widespread incident keeps admins from reaching Service health. With an app registration it reads **your tenant's own service health** from Microsoft Graph instead (see [Microsoft 365 tenant health](#microsoft-365-tenant-health)).
- **Webex** reads `status.webex.com/incidents.rss`, which lists only open incidents and maintenance. Webex Calling (the phone system) is listed first; incidents only in other regions are notices. The status page itself is a web app whose JSON API (`service-status.webex.com`) requires a sign-in token, so the public feed is used.

**Where apps run, and possible causes.** For SaaS vendors that publicly say which cloud they run on, the catalog records it with its source (`runsOn` and `runsOnSource` in `src/catalog.js`): Clever, Seesaw, Jamf, Duo and HMH on AWS; Finalsite on Cloudflare; Dexcom on Google Cloud; OpenAI and Microsoft 365 on Azure. The rest are unknown and get no hint. When an app is degraded or down **and** one of its clouds has an active incident on its status page, or Cloudflare Radar sees that cloud's network disrupted (`/api/cloud-health`), Signal shows "Possible cause: <provider> · <incident>" in the Board spotlight, the ticker and the dashboard's service dialog. It is a hint, never a diagnosis.

**US scope.** Status is scoped to the United States. A component, incident or region that names only places outside the US becomes a _notice_ and does not change the service's state. Examples are a Quad9 notice for French users, Cloudflare data centers in India, or the AWS Middle East regions. Rerouted CDN points of presence are also notices. Text that names no place always counts.

**Honest failures.** A failed check keeps the last confirmed status for up to 15 minutes, labeled as a failed check. After that the service shows as _Unconfirmed_, never as operational. The failure message says what went wrong, such as a timeout, an HTTP status, an unexpected redirect, a size limit or a changed format.

## Dashboard

The top band, in the colour of the current state, holds the navigation, the radio, the location, theme and settings buttons, and the sentence of the moment with the next useful actions. The sections below appear in the order you choose:

- **On our network** (only on the Rust server, when it has [local checks](#local-monitoring)). Right after Today: one sentence for the root cause ("The Bristol building is on battery power."), then each group (Core, Building, Apps…) with every check's state, reason and one value. A check whose parent is down reads "Unreachable because <parent> is down."
- **Today.** Notices (such as a network launch), the breaking-news banner, then cards for the rest of the day: services, schools (closings and delays), weather and air quality, the network, security and the news, and any NWS alerts. Breaking stories (Rhode Island, national or vendor/security) link to their source; a vendor story shows that vendor's status-page state beneath it. The dashboard never plays sound for news.
- **Services.** Every followed service with its state. Search, filter, mark favorites, and open a service for its incidents (title, latest update, stage, affected components), scheduled maintenance, notices outside the US, a possible cause and whether coverage is tenant or public.
- **Forecast.** The two AI models (ECMWF AIFS and NOAA AIGFS) side by side as a chart with exact values, the **AI model outlook** in plain words ("AI models agree: 1–3 in. of snow Thursday", "AI models split on Saturday rain") with each model's high, low, rain and snow for up to 15 days, the 7-day outlook, the next 12 hours, model run details, and **Sky & air** (sunrise, sunset, daylight, UV and rain). Location comes from the visitor's IP, a saved city or the device location. Coordinates are rounded to two decimals.
- **News.** The Signal Desk: closings and delays first, then what your vendors announced (grouped by vendor with each vendor's live status), exploited flaws in software you run (CISA KEV) with the next Patch Tuesday, then security, national and Rhode Island news. Every headline links to its source. It refreshes every 2 minutes while the page is open.
- **Connection.** Edge location, ASN, HTTP/TLS details, an on-demand latency check, and recent status changes.
- **Network watch.** **Live diagnostics** while the panel is on screen: latency every 10 seconds (median, p95, jitter, loss and a chart), clock drift, DNS over HTTPS for Cloudflare, Google and Quad9, reachability of Google, Cloudflare and Apple, and the version this display runs. It pauses when scrolled away or hidden, to stay within the per-IP rate limit. Then this browser's route and upstream in BGP and each monitored network: its launch state, its upstreams (from BGP after launch), any planned upstream missing from BGP, and its 7-day incident count. The Board has the full reports.
- **Integration health.** How each source's collection is doing, separate from the provider's status.
- **History.** Observation history for 24 hours, 7 days or 30 days. Filter it by provider or state, page through it and export it. Coverage is shown separately from uptime; missing observations never count as uptime.
- **Settings (gear).** Density, section order and visibility, notifications, and which services and exact components or regions to follow. Settings are stored only in this browser. Notifications work only while the page is open; there is no background push.

## Board view

Press **Board view** on the dashboard to open it. The board is designed at 1920×1080 and scales up uniformly for 1440p and 4K. Every page is one sentence on its state colour with cards for the facts, inside the same frame:

- **Header:** Signal and the site, a pill naming the services that need attention, the date and the clock.
- **Rail (bottom):** the channel lineup, each with progress segments for its pages (select a channel or a segment to jump there), the radio, a news ticker and a countdown to the next channel.

Channels rotate every three minutes. **Sound alerts**, **Test power**, **Test alert**, **Test breaking**, **Next channel** and **Exit board** sit in a control bar that fades out when the mouse is idle. Reduced-motion settings turn off the animations.

| Channel      | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Services** | An overview sentence ("Google Workspace is down.") with cards for the rest of the day: schools, weather, the network and security, and the queue of open issues. On the Rust server with [local checks](#local-monitoring), **On our network** follows: the root cause in one sentence, then a card per group with each check's state and one value. Then one page per issue: what is wrong, the provider's latest update, since when, what it affects and a possible cause when its cloud is in trouble. Last, **Uptime · 7 days**: every service in layer order with one cell per day, coloured by the worst state seen and labelled with the operational share of confirmed time. Unknown time never counts as uptime.                                                                                                                                                                                                              |
| **Weather**  | Five pages for Warren, RI, each on the colour of the sky ("41° and snowing."). **Local conditions**, **Hour by hour**, **AI weather outlook** (what the AI models say in plain words, then up to 15 days from ECMWF AIFS and NOAA AIGFS: each model's daily high and low as lines, rain and snow as bars, and whether they agree), **The week ahead** and **Alerts & sky** (NWS alerts, air quality, UV, sunrise, sunset and daylight).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Power**    | Appears only while Rhode Island Energy reports outages in Warren or Bristol. It shows the official affected-customer count by town and a local map with outage markers. A town total is not proof that a particular address has lost power.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Network**  | **At a glance:** one verdict, then this display (latency, loss, reachability, DNS over HTTPS, Cloudflare edge), our networks (AS25710, AS32145, AS402280), upstreams and the region, and the version this display runs and how it last updated. It never says healthy while any source is still unknown. **The path:** this display → our network → upstreams in BGP (with each one's share of collector paths) → Cloudflare edge → the internet. **Routing timeline:** seven days of Cloudflare Radar outages, route leaks and possible hijacks as lanes, with the reports beneath. **Launch control:** a checklist for AS402280 that ticks itself from RIPE RIS data; it leaves the rotation once the network is announced. When the verdict stays bad for three minutes, the board plays the outage tone and says so once, and says once when it recovers. There is no speed test. Routing detections do not prove customer impact. |
| **News**     | Two pages. **Tech front page** (_The Signal Desk_): one headline (an exploited flaw in software you run, else a breaking story, else the newest vendor announcement), then what your vendors announced with each one's status, security news and the next Patch Tuesday. **National & Rhode Island**: top stories from ABC, CBS and NBC News, rotated so one network can't fill the list, and Rhode Island stories with the East Bay first. The ticker carries breaking news, closings, possible causes, exploited flaws in software you run, vendor and security, national and Rhode Island headlines.                                                                                                                                                                                                                                                                                                                                |

### News sources

News comes from 16 public feeds in three desks (`FEEDS` in `src/news.js`). The server refreshes them every 3 minutes and the board checks every 2, so a breaking story reaches the screen within about five minutes of publication.

- **Vendor & security:** official feeds from the vendors Signal watches, tagged with their vendor so the page can show that vendor's status alongside:
  - Google Workspace Updates and Chrome Releases (chromereleases.googleblog.com, read through its FeedBurner feed: Stable for Desktop and ChromeOS, Extended Stable and ChromeOS Long-Term Support; not Early Stable, Beta, Dev or mobile),
  - Apple Developer releases,
  - Cisco Security Advisories (only Meraki, Duo, Webex, Secure Client/AnyConnect, Umbrella, Catalyst and IOS XE),
  - the Cloudflare Blog (incident write-ups and threat analysis),
  - Tailscale's changelog and security bulletins,
  - the Jamf blog;

  plus four security newsrooms: BleepingComputer, The Hacker News, SecurityWeek and Krebs on Security. Vendors without a public feed (Clever, Follett, IncidentIQ, Finalsite, Mimecast, DNSFilter, Adobe, Seesaw, HMH, Imagine Learning, Curriculum Associates, Duo's own release notes) are not included; AWS What's New and Microsoft's message center are too noisy. A section shows at most two stories from one source.

- **National:** ABC News, CBS News and NBC News.
- **Rhode Island:** WPRI 12 local news. Stories naming a Rhode Island city or town rank first, and the East Bay (Warren, Bristol, Barrington, East Providence) ranks highest.

Large full-text feeds are trimmed to their 25 newest entries before parsing to keep server CPU time low.

**Exploited flaws (CISA KEV).** `/api/kev` reads CISA's [Known Exploited Vulnerabilities catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) (about 2 MB of JSON, so it runs in the Jobs Durable Object, cached an hour). It returns the entries added in the last 30 days, newest first, at most 40, each marked `ours` when its vendor and product are in the district's stack: Google Chrome/Chromium, Apple, Microsoft Windows and Edge, Cisco (Meraki included), Fortinet, Mozilla, Adobe, Ivanti, SonicWall, VMware, Zyxel and Jamf. Change it with `KEV_STACK` (Worker variable, comma-separated `Vendor` or `Vendor:product`) or `[kev] stack` in `signal.toml`. Only `ours` entries are shown: at the top of the Security column ("Exploited flaws in software you run") and in the Board ticker, as "Google Chromium V8 · CVE-2026-1234 · fix by Dec 15". CISA's dates are federal deadlines, a sensible target for a district too. Cloudflare Radar's Zero Wire CVE pages are not in the Radar API, so KEV is the only vulnerability source.

### Breaking news

Breaking stories come **only from official and news sources**, never from service status.

- **Vendor & security:** within 36 hours, an outage, zero-day, actively exploited flaw, emergency update or critical vulnerability in the headline, or a vendor's own post saying a flaw is exploited in the wild ("an exploit … exists in the wild") or rated Critical. When it names a vendor behind a watched service, that service's own status-page state is shown beneath it.
- **National:** within 6 hours, an urgent headline: breaking or live updates, an earthquake, tsunami, hurricane, tornado, explosion, mass shooting, active shooter, terror attack, evacuation, state of emergency, plane crash or derailment.
- **Rhode Island:** within 6 hours, community safety and school disruption only: school closings, closures or delays, delayed openings, early dismissals, lockdowns, shelter-in-place orders, evacuations, boil-water orders, snow emergencies, states of emergency and Amber alerts.

Breaking stories appear on screen in this order: Rhode Island, national, then vendor & security.

**Only major stories make sound.** A story is major when:

- **National:** at least two of ABC, CBS and NBC report the same story (two shared key words) within three hours.
- **Vendor & security:** it names a watched vendor and either comes from that vendor's own feed (the vendor itself says it is exploited, critical or down) or at least two newsrooms report it.
- **Rhode Island:** it is in Rhode Island, not Massachusetts.

Ordinary news, a single network's headline, and everyday crashes, fires and politics never sound.

A major story plays an original synthesized sounder and reads the headline aloud ("Breaking local news", "Breaking news" or "Breaking from the Signal Desk"). **The radio is muted for the whole announcement** and then restored. The sounder is an original news theme of about 8 seconds. It opens with the **Signal motif**: three notes, D–A–E (a falling fourth, then a rising fifth, short-short-long), on a bright chime with a muted trumpet over a quiet open fifth, heard alone. Then comes a trumpet fanfare rising in fourths over driving staccato strings, a French-horn countermelody, and a D–G–A progression with timpani and a snare backbeat. A roll, snare fill and reverse cymbal lead into a final chord that lands suspended and resolves to D major, with the Signal motif ringing once more on top. It is synthesized in the browser in stereo with a hall reverb, and runs through a compressor and limiter at about broadcast loudness (−13 LUFS). `MOTIF` in `shared/board-alerts.js` holds the three notes.

- **When:** weekdays from 7 AM to 6 PM Eastern. At other times and on weekends the story only appears on screen.
- **Limits:** each story plays once, at most once every 15 minutes and three times an hour, and only within two hours of publication.
- **Settings:** the schedule is `SOUND_SCHEDULE` in `shared/board-sound.js`. The **Sound alerts** button turns off all board sound.

### Network launch

AS402280 is configured as a network that is being launched (`NETWORKS` in `src/network-watch.js`).

- **Before launch:** while RIPE RIS route collectors see no routes from it, the Network channel and the dashboard show it as **Launch pending**. It is not reported as a monitoring gap, so the timeline keeps full coverage for AS25710 and AS32145.
- **At launch:** the first refresh in which RIPE sees its routes switches it to live.
  - AS25710 and AS32145 (its `replaces` list) leave the watch, and their incident feeds are no longer fetched.
  - The board shows a **Network launch** popup, plays the recovery tone and speaks the news. The dashboard shows a notice. Each happens once per display, even across reloads.
- **Upstreams come from BGP.** After launch, the Worker reads the prefixes AS402280 announces (RIPE `announced-prefixes`) and the live AS paths to them from RIS route collectors (RIPE `looking-glass`).
  - The AS just before AS402280 in each path is an upstream, counted by the number of collector paths that use it.
  - Prepends are collapsed. AS-sets and single-path outliers are ignored.
  - If BGP data is unavailable, RIPE's neighbour summary is used instead.
  - Nothing needs to be configured. Optionally, list expected providers in `upstreams`, for example `upstreams: [7018, 174]`. Before launch, incident reports naming them are shown; after launch, any that BGP does not show are flagged.
- **This display's upstream:** `/api/network-route` looks up the route to the browser's own address block in BGP and returns its origin AS, its prefix and the upstreams in front of it. Only the /24 (IPv4) or /48 (IPv6) block is sent to RIPE, never the full address. The board's Path page and the dashboard's Network watch panel show it as **This display**.

### Closings and delays

School and organization closings come from the [Rhode Island Broadcasters Association list](https://www.ribroadcasters.com/news_and_events/closings_delays/), the one Rhode Island TV and radio stations read on air. It is checked every 5 minutes (`src/closings.js`).

- Entries in Bristol, Warren and Barrington, and the Bristol Warren schools, count as home.
- **Board:** the ticker shows a CLOSINGS section, with home entries first and then a statewide count. A new home closing pops up and is spoken once a day; it's spoken again if its status changes.
- **Dashboard:** a strip above the news lists up to six entries, home first, with a link to the full list.
- If the page changes layout, closings show as unavailable, never as "no closings".

### Routing security at launch

Launch control also checks routing security for AS402280 from RIPEstat (`src/routing-security.js`):

- **Route authorizations (RPKI):** whether ROAs are published for the AS, and for which prefixes.
- **Routing registry (IRR):** whether every authorized prefix has a route object with AS402280 as origin. Many providers filter routes on these objects.
- **After launch:** whether each announced prefix is RPKI-valid.

As of November 30, 2026, AS402280 is registered with ARIN (2026-03-11) and has ROAs and ARIN route objects for 204.29.171.0/24 and 2602:f42b::/36.

### Train

Type `train` (or `choo`) anywhere outside a text field, on the dashboard or the board, or click the Signal logo five times. A small steam train crosses the bottom of the screen with a quiet synthesized whistle. Its freight cars carry the services in an outage or degraded state, or read "All systems on time" when everything is fine. On the board the whistle follows the **Sound alerts** button. With reduced motion the train pulls in and parks briefly instead of crossing. The code is in `shared/easter-train.js` (the rules) and `web/src/components/Train.svelte` (the drawing).

### Status alerts

When a service changes state, the board shows a popup and plays a tone for that kind of change. It also speaks the service name with its old and new states, and lowers the radio during the speech. The first snapshot after opening the board is silent. **Test alert** cycles through sample outage, degraded, maintenance, recovery and unconfirmed alerts without changing live status.

## Radio

The stations are listed in `shared/stations.js`:

- 92.5 The River (the default)
- 105.7 WROR
- Cape Cod's X 102.3 (back with live audio since late November 2026; it sends "Song – Artist", which Signal reverses)
- 94HJY

Ocean 104.7 (WOCN) is not listed: its stream answers only inside the station's own web player.

The station, play state and volume are remembered in this browser. If a stream drops, it reconnects up to three times with backoff, then tries the station's fallback stream. Each new stream fades in. Now-playing text comes from the stream's metadata through `/api/radio` when the station provides it. Audio streams directly from the broadcaster.

## Architecture

```
Browser ──► Pages (statuspage) ──► functions/api/[[path]].js ──STATUS_API──► Worker (signal-status-dashboard)
            the built app, web/dist                                           ├─ StatusHub Durable Object (SQLite)
                                                                              ├─ Jobs Durable Object (heavy fetching and parsing)
                                                                              ├─ Cron every 5 minutes
                                                                              └─ Cache API, rate limiter
```

The repository has five parts:

- **`web/`: the UI.** Svelte 5 (runes), Vite, TypeScript and Apache ECharts, with its own `package.json`. It builds to `web/dist`: hashed JS and CSS, `version.json`, and the static files in `web/public/` (`_headers`, `_routes.json`, `icon.svg`, `sw.js`, `help.html`).
- **`shared/`: plain logic modules** used by the app (through the `$shared` alias), by the Worker and by the unit tests in `test/`: board summaries, weather helpers, network reports and verdicts, sound and speech, closings, preferences and policy, radio recovery, stations, the update check and more.
- **`src/`: the Cloudflare Worker** and its Durable Objects.
- **`functions/`: the Pages Function** `api/[[path]].js`, which forwards `/api/*` to the Worker.
- **`server/`: the Rust server**, which replaces all of Cloudflare on one machine (see [Running on a local server](#running-on-a-local-server)).

On Cloudflare:

- **Pages** serves `web/dist`. Its `_routes.json` sends only `/api/*` to Pages Functions, which forwards the original request to the Worker through the `STATUS_API` service binding. The Worker can also serve the app by itself on `workers.dev` (`assets.directory` is `./web/dist`, and `run_worker_first` sends only `/api/*` to the Worker code).
- **The Worker** (`src/worker.js`) validates same-origin API requests, rate-limits them and routes them.
- **StatusHub** (`src/hub.js`) is one shared collector. It stores the latest snapshot, observation history as SQL intervals (closed intervals are pruned after 30 days) and webhook receipts. It pushes snapshots to browsers over hibernating WebSockets, with a cap of 10 connections per IP and 200 in total. Browsers fall back to polling once a minute.
- **Jobs** (`src/jobs.js`) is a second Durable Object for routes that fetch and parse large upstream responses: news, the CISA KEV catalog, cloud network health, network watch, the BGP route lookup, power, closings and weather. A Worker request gets 10 ms of CPU on the Free plan; a Durable Object request gets 30 seconds. One Jobs instance per job keeps each answer in memory for its time to live and shares one in-flight fetch between simultaneous callers.
- **Cron** runs every 5 minutes. Webhooks can trigger refreshes sooner.
- **Caching:** the Worker caches each job's answer with the Cache API in each data center, and the Jobs object holds it once for all data centers. Times to live: news 3 minutes; weather, power, closings and network watch 5 minutes; the BGP route and cloud health 10 minutes; KEV and routing security 1 hour.
- **Upstream safety:** `upstream()` in `src/security.js` fetches only allowlisted hosts. It handles redirects manually, limits response size and decodes UTF-16. Provider text is reduced to plain text, and links must be https.
- **Free-tier conscious:** there is no KV, D1, R2 or paid AI. One collector serves every viewer.

## Updates after a deploy

The web build writes `web/dist/version.json`, a hash of the built files, and gives every built JS and CSS file a content-hashed name. Every open dashboard and board checks `/version.json` every 5 minutes and whenever the tab becomes visible again. Static files are free and don't count against the Workers request allowance. When the version changes:

- **A hidden tab** updates at once.
- **A visible page** shows "A new version of Signal is ready" and updates 30 seconds later, longer while the Board plays an alert or the breaking-news sounder.
- **While the radio is on**, the page is not reloaded. It is updated in place (`web/src/lib/hot-swap.ts`) and the music keeps playing. The `<audio id="audio">` element sits in `web/index.html`, outside the app's root, so the app can be replaced without touching the stream:
  1. The new `index.html` is fetched and its hashed stylesheet and entry script are read. Changed files have new names, so the browser loads the new code fresh.
  2. The new stylesheet loads beside the old one, and the entry script is preloaded.
  3. The old copy is retired (`web/src/lib/lifetime.ts`: its API calls stop settling) and unmounted. Its radio lets go of the element without pausing it.
  4. The new entry is imported and mounted with a handoff: radio on, station, Board mode and the new version. Its radio adopts the playing stream.

  If a step before the old copy is retired fails, the page reloads instead and resumes the radio and the Board from `sessionStorage`.

- **A board** that reloads comes back in board mode. Fullscreen needs a click, so a kiosk browser that is already fullscreen is best. If the browser blocks playback without a click, it shows "Press play to resume the radio".

There is no `/v/<version>/` route any more: it served the earlier vanilla-JS UI's in-place updates. A page still running that UI asks for `/v/<version>/app.js` at its next update, gets a 404 and falls back to a normal reload, which loads the current app.

## Free plan budget

Signal is designed to run on the [Cloudflare Workers Free plan](https://developers.cloudflare.com/workers/platform/limits/), with [SQLite-backed Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/). Measured and estimated usage:

| Limit (Free plan)                            | Signal's usage                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10 ms CPU per Worker request                 | Worker routes only validate, check the cache and pass small JSON along. Parsing runs in Durable Objects: for example, news takes about 100 ms, the CISA KEV catalog (1.9 MB) about 15 ms and the IBM Cloud feed about 70 ms.                                                                                                                                                                                                                                                                |
| 30 s CPU per Durable Object request          | The largest jobs take well under a second.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 50 subrequests per invocation                | Status collection is budgeted at 48: 34 services, plus one for Adobe and one for Microsoft 365 with Graph, leave about 12 for retries. News uses 16, KEV 1, cloud health 2, weather 6 (one request for both AI models), a cold network-watch run at most 48, the BGP route at most 5. Upstream redirects are not followed.                                                                                                                                                                  |
| 100,000 Worker requests a day                | About 3,400 per board and 2,900 per open dashboard a day: news every 2 minutes; network watch, route and power every 5; weather every 15; radio now-playing every minute while playing. Diagnostics time a static file, which is free and not counted. Status arrives over a WebSocket. **Through the Pages proxy each API call counts twice** (the Pages Function and the Worker); serving from the Worker's own URL halves it. Roughly 14 boards fit through Pages, or about 29 directly. |
| 100,000 Durable Object requests a day        | Cron refreshes (288), WebSocket connections and Jobs cache misses: about 1,600 a day per active Cloudflare data center. Usually under 10,000 in total.                                                                                                                                                                                                                                                                                                                                      |
| 13,000 GB-s of Durable Object duration a day | WebSockets hibernate. Collection and jobs keep objects awake for a few seconds at a time: under 2,000 GB-s a day.                                                                                                                                                                                                                                                                                                                                                                           |
| 100,000 rows written a day                   | The snapshot, changed history intervals and alarms: under 12,000 a day.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 5 Cron Triggers per account                  | One.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

If you add a feature that fetches or parses something large, make it a job (see [Working on the code](#working-on-the-code)) rather than doing the work in the Worker.

## Data sources

Every upstream host Signal contacts, all from the server (the Worker or the Rust server), never from the browser, except the radio streams, the map tiles and the dashboard's own connection checks:

| Host                                                                                                     | Why                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Status pages of the 34 services (`src/catalog.js`)                                                       | Service status. `api.status.io` (i-Ready, Mimecast), `status.cloud.microsoft`, `status.webex.com`, `www.apple.com`, Statuspage hosts … |
| `login.microsoftonline.com`, `graph.microsoft.com`                                                       | Optional: the tenant's Microsoft 365 service health (only with `M365_*` secrets)                                                       |
| `api.cloudflare.com`                                                                                     | Cloudflare Radar: routing timeline (Network channel) and cloud network health (possible causes). Optional, needs `RADAR_API_TOKEN`     |
| `www.cisa.gov`                                                                                           | Known Exploited Vulnerabilities catalog                                                                                                |
| `www.bleepingcomputer.com`, `feeds.feedburner.com`, `www.securityweek.com`, `krebsonsecurity.com`        | Security news (feedburner also serves The Hacker News, Google Workspace Updates and Chrome Releases)                                   |
| `developer.apple.com`, `sec.cloudapps.cisco.com`, `blog.cloudflare.com`, `tailscale.com`, `www.jamf.com` | Vendor release notes, advisories and news                                                                                              |
| `abcnews.com`, `www.cbsnews.com`, `feeds.nbcnews.com`, `www.wpri.com`                                    | National and Rhode Island news                                                                                                         |
| `api.open-meteo.com`, `air-quality-api.open-meteo.com`, `geocoding-api.open-meteo.com`                   | Forecast, AI models, air quality, place search                                                                                         |
| `api.weather.gov`                                                                                        | NWS alerts                                                                                                                             |
| `outagemap.rienergy.com`                                                                                 | Rhode Island Energy outages in Warren and Bristol                                                                                      |
| `www.ribroadcasters.com`                                                                                 | School closings and delays                                                                                                             |
| `stat.ripe.net`                                                                                          | Network watch, BGP upstreams, routing security                                                                                         |
| Radio metadata hosts (`[radio]` in the config, `shared/stations.js`)                                     | Now-playing text                                                                                                                       |

No longer contacted: `feeds.megaphone.fm` (ABC newscast), `marine-api.open-meteo.com`, `api.tidesandcurrents.noaa.gov`, `kubra.io` (National Grid MA/NY), `www.rienergy.com`, `i-ready.status.io` (now its status.io API), `www.cisa.gov/cybersecurity-advisories` (now 403), `feeds.npr.org`, `www.pbs.org`, `rhodeislandcurrent.com`, `www.theverge.com`, `feeds.arstechnica.com`, `techcrunch.com`, `api.theregister.com`, `www.edsurge.com` and `chromereleases.googleblog.com` (now via feedburner).

## API

All routes are `GET` unless noted, and all are same-origin.

| Route                                                             | Purpose                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/status`, `/api/live` (WebSocket)                            | Current snapshot; live updates                                                                                                                                                                                                           |
| `/api/history?days=1\|7\|30`                                      | Observation intervals                                                                                                                                                                                                                    |
| `/api/ping`, `/api/network`, `/api/location`                      | Latency and server time; edge/ASN/IP version; visitor location                                                                                                                                                                           |
| `/api/weather`, `/api/places`                                     | Forecasts, the AI models (up to 16 days, one request) and alerts; place search                                                                                                                                                           |
| `/api/power`                                                      | Rhode Island Energy outage totals for Warren and Bristol (`region` may only be `RI`)                                                                                                                                                     |
| `/api/kev`                                                        | CISA Known Exploited Vulnerabilities added in the last 30 days, `ours` marking the district's stack (cached an hour)                                                                                                                     |
| `/api/cloud-health`                                               | Cloudflare Radar outages and traffic anomalies of the last 48 hours on the major clouds' networks, for possible causes                                                                                                                   |
| `/api/closings`                                                   | School and organization closings and delays (Rhode Island Broadcasters Association), East Bay entries marked                                                                                                                             |
| `/api/routing-security?asn=`                                      | For a watched network: registration, RPKI route authorizations, routing-registry (IRR) route objects and RPKI validity of announced prefixes (RIPEstat, cached an hour)                                                                  |
| `/api/network-watch`, `/api/network-watch-page`, `/api/asn-names` | RIPE/Radar watch data (with BGP upstreams for a launched network) and continuations                                                                                                                                                      |
| `/api/network-route`                                              | This browser's address block in BGP: origin AS, prefix and upstreams                                                                                                                                                                     |
| `/api/news`                                                       | News: vendor & security front page (lead, sections, watch list), national and Rhode Island top stories, breaking stories with major flags                                                                                                |
| `/api/radio`                                                      | Now-playing metadata                                                                                                                                                                                                                     |
| `/api/local`                                                      | Rust server only: [local checks](#local-monitoring) by group, with state, reason, latency, since, certificate days, cause and root causes; `{"configured": false}` without checks. The Worker answers 404, which the app treats the same |
| `POST /api/webhooks/<service>`                                    | Signed provider webhooks (see [docs/WEBHOOKS.md](docs/WEBHOOKS.md))                                                                                                                                                                      |

## Run locally

Use Node.js 24 or later.

```bash
npm ci
npm run build
```

`npm run build` installs and builds the app into `web/dist` and checks the Worker, the shared modules and the build output.

```bash
npm run dev
```

`npm run dev` runs the Worker with Wrangler and serves `web/dist` beside it. Local development has no GeoIP data, so the location defaults to Providence, RI. Rebuild (`npm run build:web`) to see UI changes there.

To preview the built app with synthetic data and no network calls, run:

```bash
npm run preview
```

Then open `http://127.0.0.1:4173`. It serves `web/dist` with the deployed headers and answers every `/api/*` route from the fixtures in `test/fixtures.mjs`, which are never deployed. The preview has no WebSocket, so the app falls back to polling.

To work on the UI with hot module reloading, run the fixture API on the port the dev server proxies to, then the dev server:

```bash
PORT=4183 npm run preview
```

```bash
cd web && npm run dev
```

Then open `http://localhost:5183`.

## Deploy

Both projects are required, because Pages cannot host a Durable Object or a Cron trigger.

> **Pages settings changed with this UI.** In the Cloudflare dashboard, open the `statuspage` Pages project, go to **Settings > Build** (Build configuration) and set:
>
> - **Build command:** `npm run build`
> - **Build output directory:** `web/dist` (it was `public`, which no longer exists)
>
> These are dashboard settings; the repository can't set them. (A `pages_build_output_dir` in a Wrangler file would, but the root `wrangler.jsonc` belongs to the Worker, and a Pages configuration cannot hold its Durable Objects, Cron and `main`.) Until they change, Pages builds fail because `public/` is gone.
>
> If the Worker deploys through Cloudflare Builds, its build command must also be `npm run build`: `wrangler deploy` uploads `web/dist` and fails if it hasn't been built.

1. **Worker:** run `npm run deploy`, or connect the repository as a Worker in Cloudflare Builds with the build command `npm run build` and the deploy command `npx wrangler deploy`. `wrangler.jsonc` defines the SQLite Durable Object migrations, the Cron trigger, the rate limiter and the static assets (`./web/dist`).
2. **Pages:** in the `statuspage` project, set the build command to `npm run build` and the output directory to `web/dist` (see above). `.node-version` selects Node 24.
3. **Binding:** in Pages, go to Settings > Bindings and add a service binding named `STATUS_API` that points to `signal-status-dashboard`. Add it to preview as well if previews need the API. Then redeploy Pages.
4. **Verify:** open the site, `/version.json`, `/api/ping`, `/api/status`, weather and history, and confirm that the Worker Cron is enabled.

Worker preview builds get isolated Durable Object storage and their own rate-limit namespace, and do not run the production Cron.

To move off Cloudflare, see [Running on a local server](#running-on-a-local-server).

## Running on a local server

`server/` is a standalone Rust server (`signal-server`) that replaces the Worker, the Durable Objects and Pages with one process and no Cloudflare dependency. It serves the built app (`web/dist`) unchanged, with the same API paths, parameters, status codes and JSON shapes.

- **One process:** the API, `/api/live` WebSockets, the 5-minute status collection (aligned to the clock, like the cron), the webhook re-check queue and the static files.
- **One cache:** an in-process cache with the same time-to-live values as the Worker, and one shared fetch for simultaneous requests. It replaces the Cache API and the Jobs object.
- **SQLite:** history and the latest snapshot are kept in `signal.sqlite3` in the data directory, so a restart resumes where it left off.
- **Code layout:** `server/src/` has a module per domain: `providers/` (catalog and status-page parsers), `news`, `weather`, `power`, `closings`, `radio`, `network/` (RIPE, BGP, Radar, report, routing security), `hub/` (collection and live updates), `history`, `jobs` and `cache`, `http/` (outbound client and request security), `config`, `routes` and `statics`. Each data source is a `Job` in `server/src/jobs.rs`, so a new source is a module plus a `Job`.

### Build

Install Rust (stable, edition 2024; `rustup` is the easiest way) and Node.js 24, then build the app and the server:

```bash
npm ci
npm run build
```

```bash
cd server
cargo build --release
```

The binary is `server/target/release/signal-server`. The app it serves is `web/dist`.

### Configure

Copy `server/signal.example.toml` to `server/signal.toml` and edit it. Every setting is optional and documented in the example:

- `[server]`: listen address, `public_dir` (the built app, default `../web/dist`), `data_dir`, `public_origin`, whether to trust reverse-proxy headers, the per-address rate limit and live-connection caps.
- `[location]`: the place `/api/location` answers with (Cloudflare used each visitor's IP address).
- `[status]`: refresh period, webhook-mode services, fetch concurrency.
- `[network]`: watched networks (AS402280's launch entry included), the edge label and the site's public address.
- `[radio]`: stations and the hosts their streams may redirect to. Keep them in step with `shared/stations.js`.
- `[kev]`: the district's software stack for CISA KEV (`stack`, as `Vendor` or `Vendor:product`).
- `[http]`: User-Agent and an optional extra CA bundle. `HTTPS_PROXY` and `NO_PROXY` are honored.
- `[[checks]]`: [local monitoring](#local-monitoring), commented out in the example.

Secrets are read only from the environment, never from the file (local checks name their own variables, such as `SIGNAL_SNMP_AUTH`): `WEBHOOK_SECRETS`, `STATUSPAGE_TOKENS`, `RADAR_API_TOKEN` (optional), `M365_TENANT_ID`, `M365_CLIENT_ID` and `M365_CLIENT_SECRET` (optional) and `OPEN_METEO_API_KEY` (only for commercial use). Their formats are the same as for the Worker.

### Run

```bash
cd server
WEBHOOK_SECRETS='{"cloudflare":"…"}' ./target/release/signal-server --config signal.toml
```

Then open `http://127.0.0.1:8787`. Without `--config`, `signal.toml` in the working directory is used if it exists, and the defaults otherwise. `RUST_LOG=debug` gives more detail.

For a permanent install, `server/deploy/signal.service` is a hardened systemd unit. Its header lists the install steps: a `signal` system user, the binary in `/usr/local/bin`, the built app (`web/dist`) in `/opt/signal/web`, the config in `/etc/signal/signal.toml`, secrets in `/etc/signal/signal.env` (mode 0600) and the database in `/var/lib/signal`.

### Reverse proxy and TLS

The server speaks plain HTTP and should listen on `127.0.0.1`. Put a TLS-terminating reverse proxy (Caddy, nginx) in front of it and:

- set `public_origin` to the address browsers use, for example `https://signal.example.org`, so same-origin checks and WebSockets match;
- set `trust_proxy_headers = true` so rate limits and connection caps apply per visitor (from `X-Forwarded-For`), not to the proxy;
- forward WebSocket upgrades for `/api/live`;
- optionally pass `X-Forwarded-HTTP-Version` and `X-Forwarded-TLS-Version` (for nginx, `$server_protocol` and `$ssl_protocol`) to fill in the Connection panel.

Caddy does all of this with `reverse_proxy 127.0.0.1:8787` plus `header_up` lines for the two optional headers.

### Backups

All state is in `signal.sqlite3` (WAL mode) in the data directory. Back it up while the server runs with `sqlite3 /var/lib/signal/signal.sqlite3 ".backup /backups/signal-$(date +%F).sqlite3"`, or stop the service and copy the file together with any `-wal` and `-shm` files. Losing it loses only history; the dashboard refills within one refresh.

### Differences from the Cloudflare deployment

- **Visitor location:** `/api/location` answers with the configured `[location]`, with `source: "configured"`, instead of each visitor's IP location.
- **Connection panel (`/api/network`):** there is no Cloudflare edge, so `colo` is the optional `edge_label` (otherwise null) and `region` is null. ASN, organization and country come from RIPEstat for the visitor's /24 or /48 block. Browsers on the local network have private addresses, so the site's public address stands in (from `public_address`, or RIPEstat's `whats-my-ip`, cached an hour). `protocol` is the HTTP version of the connection to this server, and `tls` is filled in only when a trusted reverse proxy passes it on.
- **This display's route (`/api/network-route`):** uses the same RIPEstat lookup instead of `request.cf`. As before, only the address block is ever sent to RIPE.
- **Cloudflare Radar** stays optional through `RADAR_API_TOKEN`. Without it, Radar feeds and cloud health report "Radar feed not configured", as before.
- **Caching:** one in-memory cache per server instead of one per Cloudflare location. It is empty after a restart. The status snapshot and history are persisted.
- **Collection:** no free-plan subrequest budget, so a round never skips retries for budget reasons. Concurrency (default 4) and the single retry of transient failures are kept.
- **Rate limit:** a fixed 60-second window per address (`rate_limit_per_minute`, default 60), counted in this process.
- **Static files:** headers from `web/dist/_headers` are applied to every static response, and files starting with `_` or `.` are not served. Responses carry `Cache-Control: public, max-age=0, must-revalidate`. The app uses no client-side routes, so there is no single-page fallback.
- **`/version.json`** is the one the web build wrote, so the server and Cloudflare report the same version for the same build. If `public_dir` has none, the server computes one from the served files and its own sources. Either way it is re-read at most every 10 seconds, so rebuilding the app in place reaches open pages.
- **Radio stations** are read from the config file, not from `shared/stations.js`.

### Local monitoring

On the district's own server, Signal can also watch what is only reachable, or only meaningful, from inside the network. It is not a network management system: each check says what it found in a sentence, and the app leads with the one root cause. The Cloudflare Worker has none of this.

Add `[[checks]]` to `signal.toml` (`server/signal.example.toml` has a commented example of every kind, with documentation names and addresses). Every check has a `name`, a `kind`, a `group` ("Building", "Core", "Apps"…), an optional `depends_on` (another check's name), an `interval` (default 60 seconds) and a `timeout` (default 10 seconds). Checks use no proxy.

| Kind      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `http`    | Fetches `url` without following redirects. The status must be in `expect_status` (default any 2xx or 3xx) and the page must contain `body_contains` if set. Latency past `warn_ms`/`crit_ms` (1000/3000) is attention/problem. Over https it reads the certificate's end date: attention at `cert_warn_days` (14), problem at `cert_crit_days` (2); an untrusted, expired or mismatched certificate is a problem. `ca_file` adds an internal CA. For SaaS with no status page (a student information system's login page) and internal web apps.                                                                                                                                                                                                      |
| `tcp`     | Connects to `address` (host:port) and closes again; connect time against `warn_ms`/`crit_ms` (200/1000).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `dns`     | Sends one real query for `query` (`record`, default A) to the resolver `server`, over UDP or DNS over TLS (`transport = "tls"`, port 853, `tls_name`, optional `ca_file`). `expect` decides what proves health: `answer` (records come back), `nxdomain` (a blocklisted name must not exist), `blocked` (NXDOMAIN, REFUSED or a 0.0.0.0 sinkhole) or `servfail` (a deliberately DNSSEC-broken canary must fail, so validation is on). Latency against `warn_ms`/`crit_ms` (150/1000).                                                                                                                                                                                                                                                                 |
| `dnsdist` | Reads dnsdist's built-in web server (`url`, its Prometheus `/metrics`; the API key from the variable named in `api_key_env`, sent as `X-API-Key`). It says which upstreams are up (`dnsdist_server_status`), with latency and drops, and which are actually answering ("Quad9 is down; Cloudflare is answering for us"; `upstreams` maps dnsdist server names to the names people know), the SERVFAIL share of answers and its trend (`servfail_warn`/`servfail_crit`, 2%/10%), the cache hit ratio (attention below `cache_warn`, 30%), queries per second, and rule or rate-limit drops (1% of queries or more) and send errors. Counters become rates between polls; a counter that goes down means dnsdist restarted. Missing series are skipped. |
| `ups`     | Reads the standard UPS-MIB (RFC 1628) over SNMPv3 authPriv: output source, battery status, charge, minutes left and output load. On battery is a problem: "The `place` is on battery power" (utility power is out there). Low battery (`low_minutes`, 10) or output off is a problem; bypass or a load at `load_warn` (80%) is attention. `user`, `auth_protocol` (SHA-1 to SHA-512), `priv_protocol` (AES-128/192/256); passphrases from the variables named in `auth_env` and `priv_env`.                                                                                                                                                                                                                                                           |

**How a state is reached.** A check turns bad only after `fail_after` bad polls in a row (default 2) and good again after `recover_after` good polls (default 2); a first bad poll is shown as being confirmed. A check that can't run (its credentials are not set) is unknown at once. While a check's `depends_on` parent is down, a check that is failing reports "Unreachable because <parent> is down." and the parent is the one root cause, listing what it affects. Changes of state are kept for 30 days in the `local_events` table of `signal.sqlite3`; the last five show per check.

**In the app.** The Board's Services channel gets an **On our network** page after the overview, the dashboard an **On our network** section after Today. Local root causes join the top sentence and field colour: a local problem leads over anything in the cloud ("The Bristol building is on battery power.", "Aspen is down from inside the district."); a local matter that needs attention leads over slow services but not over an outage, which then says "On our network, 2 things need a look." Without checks (or on Cloudflare, where `/api/local` is a 404) nothing changes and the app asks once per page load.

**SNMP.** SNMPv3 is done by the [`async-snmp`](https://crates.io/crates/async-snmp) crate with its default pure-Rust (RustCrypto) SHA and AES; Signal does no SNMP cryptography of its own and needs no OpenSSL. Only authPriv is supported. There is no ICMP check: it needs raw sockets; use `tcp`.

**Credentials.** Never in the config: `auth_env`, `priv_env` and `api_key_env` name environment variables (for systemd, in `/etc/signal/signal.env`).

**A resolver removed from dnsdist** (a backend that leaves its metrics) is a deliberate change, not a fault: the dnsdist check notes "Resolver B was removed from the resolvers." once in its history, and its traceroute target and baseline are retired quietly. Only a backend that is still configured but failing is a problem.

### Connectivity from inside

Status pages say what a provider sees; these say what the district sees. Both are off by default and run only on the Rust server (`[reach]` and `[paths]` in `server/signal.example.toml`).

**Reachability (`[reach]`).** For the services Signal follows, a few public hostnames each (a built-in list in `server/src/local/reach.rs`, such as `login.microsoftonline.com` and `outlook.office365.com` for Microsoft 365, or `hosts` in the config for a tenant's own) are timed step by step: DNS through the system resolver, TCP connect, the TLS handshake and the first byte of a `HEAD /`, on port 443. A step past its limit (DNS or connect 500 ms, TLS 1 s, first byte 2 s) is slow; a failed step fails. Each service is set beside its status page in a "From here" group: "Microsoft 365's status page is green, but it's slow from here (TLS 2.4 s).", "Cloudflare says it's down, but it works from here." It runs every `interval` (default 3 minutes, at least 2) with ±20% jitter, at most `concurrency` (2) services at a time and three hostnames per service, nothing else: it never looks like a scan.

**Routes (`[paths]`).** Every `interval` (default 15 minutes, at least 5, jittered) the server traces the route, one target at a time, to the first hostname of each service in `services` (default Microsoft 365 and Google Workspace), to every upstream the dnsdist checks report (`resolvers = true`; taken from dnsdist, never hard-coded) and to any `[[paths.targets]]`.

- **Without privileges.** Like `tracepath`, it sends UDP probes with a rising TTL (hop limit) and reads the routers' ICMP "time exceeded" answers from the socket's error queue (`IP_RECVERR` / `IPV6_RECVERR`, `recvmsg(MSG_ERRQUEUE)`), so it runs as the unprivileged `signal` user: no raw sockets, no capabilities, no external program. Linux only (elsewhere the page says it is not supported); IPv6 with `ipv6 = true`. Up to `max_hops` (24), two probes per hop, stopping after five silent hops.
- **What each hop is.** The router's reverse-DNS name gives a city when it carries an airport or CLLI code (`jfk02`, `nwrknj03`, `chi-core1`; a small table in `server/src/local/path.rs`), else RIPEstat's public geolocation does. The network (ASN and holder) comes from RIPEstat `network-info` and `as-overview`. Lookups are cached a day and limited to 8 (networks) and 4 (geolocation) new addresses per trace; private addresses are never sent.
- **The usual route.** Routes are compared by the ordered networks they cross (router addresses vary with ECMP) and by the first network outside ours (the ISP we leave by). After `min_samples` (3) traces of one route, the most common route over the last 7 days is the baseline, with its typical hop count, round trip and cities.
- **What counts as a change.** Other networks ("changed route: now … instead of …"), a new first upstream ("now leaves our network through Cogent instead of …"), a hop count beyond `hop_tolerance` (±2), a detour through a city the usual route doesn't pass ("is taking the long way: through Chicago via … (+22 ms)") or a round trip that rose by `detour_ms` (15 ms) or `detour_ratio` (50%) with nothing else to explain it (fibre adds about 1 ms of round trip per 100 km, so "+22 ms" is "about 2,200 km out of the way"). A change must show in two traces in a row; two normal traces end it ("is back to the usual route through New York").
- **Where it shows.** Samples and changes are kept 30 days in `signal.sqlite3` (`route_samples`, `route_events`). `/api/local` reports each target's latest route, usual route, ongoing change and history under `paths`. The Board's Network channel gets a **Routes from here** page (the usual way beside today's, new stops marked), an ongoing change is listed on the Routing timeline and noted on The path, and a confirmed change pops up once ("ROUTE CHANGE", no sound). The dashboard's On our network section lists every route. An ongoing change joins the top sentence like other local matters, with its time ("…, since 9:42 AM").

### Checks

```bash
cd server
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

The tests cover every parser with fixtures and start the router in-process against a mocked upstream server. They never use the network. The local-monitoring tests (`server/tests/local.rs`) run real local servers: HTTP, HTTPS with a CA and certificate made in the test, TCP, a DNS stub over UDP and TLS, an SNMPv3 UPS agent and a dnsdist metrics page (`server/tests/fixtures/dnsdist-metrics.txt`). Route tests parse captured error-queue messages for both address families, trace loopback for real without privileges, and check baseline learning, the hop tolerance, city tokens, the round-trip rule, persistence, recovery and the quiet retirement of a removed resolver. CI runs them in the `rust` job.

## Configuration and secrets

| Name                                   | Type   | Purpose                                                                                                                                                  |
| -------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WEATHER_CONTACT`                      | var    | Contact URL sent to NWS in the User-Agent                                                                                                                |
| `WEBHOOK_SERVICES`                     | var    | Comma-separated service ids updated by webhook (a matching secret of 32+ characters is required). They are re-checked hourly instead of every 5 minutes. |
| `WEBHOOK_SECRETS`, `STATUSPAGE_TOKENS` | secret | Webhook HMAC secrets and Statuspage callback tokens ([docs/WEBHOOKS.md](docs/WEBHOOKS.md))                                                               |
| `RADAR_API_TOKEN`                      | secret | Cloudflare Radar read token for the Network channel; without it, Radar feeds show as unavailable                                                         |
| `OPEN_METEO_API_KEY`                   | secret | Only for commercial Open-Meteo use, since the free endpoint is non-commercial                                                                            |
| `M365_TENANT_ID`, `M365_CLIENT_ID`     | secret | Optional Microsoft Graph app registration for the tenant's Microsoft 365 service health (with `M365_CLIENT_SECRET`; see below)                           |
| `M365_CLIENT_SECRET`                   | secret | The app registration's client secret                                                                                                                     |
| `KEV_STACK`                            | var    | Optional: the district's stack for CISA KEV, comma-separated `Vendor` or `Vendor:product` (default in `src/kev.js`)                                      |

Set secrets with `npx wrangler secret put <NAME>`. Never put them in Pages variables or in client code.

### Microsoft 365 tenant health

Without credentials, Microsoft 365 shows Microsoft's public enterprise status post. To see your own tenant's health for Exchange Online, Teams, SharePoint, OneDrive, Intune ("Microsoft Intune"), Entra and the Microsoft 365 suite:

1. In the Microsoft Entra admin center, go to **App registrations > New registration**. Name it "Signal service health", single tenant, no redirect URI.
2. Under **API permissions**, add **Microsoft Graph > Application permissions > ServiceHealth.Read.All**, then **Grant admin consent**. Nothing else is needed; the app cannot read mail, files or users.
3. Under **Certificates & secrets**, create a client secret and note its expiry (renew it before then).
4. Store the three values as secrets: `npx wrangler secret put M365_TENANT_ID` (the Directory ID), `M365_CLIENT_ID` (the Application ID) and `M365_CLIENT_SECRET`. For the Rust server, put them in the environment (`/etc/signal/signal.env`).

Signal then gets a token with the client-credentials flow and reads `GET https://graph.microsoft.com/v1.0/admin/serviceAnnouncement/healthOverviews?$expand=issues` every 5 minutes: two requests per check. Open incidents set the state; advisories are notices. The service dialog says "Coverage: tenant" or "Coverage: public". Never commit these values.

The board's location is fixed to Warren, RI (`WARREN` in `shared/board-weather.js`). The watched ASNs, AS402280's launch entry, the networks it replaces and any expected upstreams are set in `NETWORKS` in `src/network-watch.js`. News feeds are configured in `src/news.js`, the KEV stack in `src/kev.js` and where vendors run in `src/catalog.js`.

## Working on the code

- **UI** (`web/`): state lives in stores (`web/src/lib/stores/`, `lib/signal.svelte.ts`). The Board's rotation is `lib/board/engine.svelte.ts` and its alerts `lib/board/alerts.svelte.ts`. What each page says comes from small, unit-tested modules in `lib/sentences/`. Pages in `web/src/board/pages/` and sections in `web/src/dashboard/` only draw.
- **Shared logic** (`shared/`): plain ES modules with no framework, typed for the app in `web/src/shared.d.ts` and unit-tested in `test/`. Shared modules that listen to the page import `./lifetime.js`; in the app, a Vite plugin points that at `web/src/lib/lifetime.ts`, which renews the signal on every mount so a hot swap retires the old copy.
- **Design tokens.** Colours (both dashboard themes and the state fields), type, spacing, radii, elevation and motion are custom properties in `web/src/styles/tokens.css`. Charts read the same tokens. Instrument Sans is bundled, so nothing loads from Google at runtime.
- **Charts.** ECharts is tree-shaken (`echarts/core` with the line, bar, heatmap and custom charts and the SVG renderer) and built into its own chunk, so a deploy that doesn't change it keeps the browser's cached copy. Charts follow the theme, resize with their box and don't animate under reduced motion.
- **CSP.** The build has no inline script or style (`modulePreload.polyfill` is off and component CSS is extracted), so it runs under the `script-src 'self'; style-src 'self'` policy in `web/public/_headers`.
- **Worker** (`src/worker.js`): routes, validation and caching. Heavy work goes in `src/jobs.js`.
- **Durable Objects:** `StatusHub` (`src/hub.js`) for status and history, `Jobs` (`src/jobs.js`) for fetching and parsing.

**To add a heavy route,** add an entry to `JOBS` in `src/jobs.js` (a time to live in seconds and a `run` function), then call `runJob(env, 'name', args)` from the route in `src/worker.js`.

**Tooling** (all open source): [Prettier](https://prettier.io/) formats the code, and [ESLint](https://eslint.org/) catches mistakes such as undefined names and unused code. The root configs cover `src/`, `shared/`, `functions/`, `scripts/` and `test/`; `web/` has its own (with `prettier-plugin-svelte`, `eslint-plugin-svelte` and `typescript-eslint`). CI checks both.

```bash
npm run format && npm run lint
```

```bash
cd web && npm run format && npm run lint && npm run check
```

Other open-source components: [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser) reads RSS and Atom feeds, [Wrangler](https://developers.cloudflare.com/workers/wrangler/) and Miniflare run the Worker locally, [Vitest](https://vitest.dev/) runs the app's unit tests, [Playwright](https://playwright.dev/) drives the browser tests and [axe-core](https://github.com/dequelabs/axe-core) checks accessibility.

## Testing

From the repository root:

| Command                | What it covers                                                                                                                                                        |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build`        | Installs and builds the app, then checks the catalog, the Worker and shared modules and the build output (`web/dist` with `_headers`, `_routes.json`, `version.json`) |
| `npm test`             | Unit tests for the parsers, US relevance, history, news, the shared modules (weather helpers, sound scheduling, diagnostics, network verdicts …) and the Worker       |
| `npm run test:runtime` | Real workerd and SQLite: the built app as static assets, failing upstreams, WebSockets and webhook replay across a restart                                            |
| `npm run test:ui`      | The app's browser suite (`npm run test:e2e` in `web/`)                                                                                                                |
| `npm run test:live`    | Probes the real providers and writes `artifacts/live-check.json`. It exits nonzero when a source is down                                                              |
| `npm audit --omit=dev` | Known vulnerabilities in runtime dependencies                                                                                                                         |

In `web/`:

| Command            | What it does                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| `npm run check`    | `svelte-check`: types and Svelte diagnostics; warnings fail                                             |
| `npm test`         | Vitest: the sentence rules, rotation engine, network alarm, uptime maths, news helpers and hot swap     |
| `npm run test:e2e` | Playwright, in parallel on Chromium, Firefox and WebKit (`-- --project=chromium` to pick one)           |
| `npm run preview`  | Serves `web/dist` at `http://127.0.0.1:4184` with the CSP from `_headers`, proxying `/api` to port 4183 |

The browser tests start both servers themselves: the fixture API (`web/tests/api-server.mjs`, which runs `scripts/preview.mjs`) and `vite preview` of a fresh build, under the deployed CSP. Each area has its own spec file in `web/tests/e2e/`, with axe WCAG checks. Every test fails on a page error or a Content Security Policy violation. Traces are off; add `--trace on` to record them. Set `SIGNAL_API_PORT` or `SIGNAL_WEB_PORT` if port 4183 or 4184 is taken, and `CHROME_PATH` to use an installed Chrome for the Chromium project. Install the browsers once with `npx playwright install --with-deps` in `web/`.

CI (`.github/workflows/quality.yml`) runs three jobs: **backend** (lint, format, `npm run build`, unit tests, `test:runtime`, audit), **rust** (fmt, clippy, tests) and **web** (lint, format, `check`, unit tests and build once, then the browser suite on Chromium, Firefox and WebKit).

## Source map

| Path                                                                | Purpose                                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `web/index.html`, `web/src/main.ts`, `App.svelte`                   | The app shell: the radio's `<audio>` element outside the app root, mount and handoff        |
| `web/src/dashboard/`                                                | Dashboard: the band, sections and dialogs                                                   |
| `web/src/board/`                                                    | Board: the frame and one component per channel                                              |
| `web/src/components/`                                               | Cards, panels, charts (ECharts), the ticker, the radio bar, the train                       |
| `web/src/lib/stores/`, `lib/signal.svelte.ts`                       | Live state: status, feeds, weather, history, diagnostics, network watch, radio              |
| `web/src/lib/board/`, `lib/sentences/`                              | The Board's rotation engine and alerts; what each page says (`local.ts`: On our network)    |
| `web/src/lib/hot-swap.ts`, `lifetime.ts`, `version.svelte.ts`       | In-place updates that keep the radio playing; the running version                           |
| `web/src/styles/tokens.css`                                         | Design tokens for both themes and the state fields                                          |
| `web/public/`                                                       | `_headers` (CSP and security headers), `_routes.json`, `icon.svg`, `sw.js`, `help.html`     |
| `web/vite.config.ts`, `web/tests/`                                  | Build (hashed assets, `version.json`, the `$shared` alias); browser tests                   |
| `shared/board-*.js`, `ai-outlook.js`, `weather-icons.js`            | Board data shaping, status tones, the breaking sounder and speech, schedule, weather words  |
| `shared/network-*.js`, `diagnostics.js`, `dependencies.js`          | Network reports and verdicts, browser diagnostics, possible causes                          |
| `shared/news-desk.js`, `closings.js`, `policy.js`, `preferences.js` | Vendors and KEV lines, closings, notification policy, settings                              |
| `shared/radio-player.js`, `radio-control.js`, `stations.js`         | Stream recovery, volume and ducking, stations                                               |
| `shared/update-check.js`, `status-snapshot.js`, `easter-train.js`   | The version check, snapshot ordering, the train                                             |
| `src/worker.js`, `security.js`                                      | Routes, validation, rate limiting, upstream fetching, signatures                            |
| `src/jobs.js`                                                       | The Jobs Durable Object: heavy fetching and parsing, with time-to-live caching              |
| `src/hub.js`, `history.js`                                          | StatusHub collector, hold logic, WebSockets, SQL history                                    |
| `src/catalog.js`, `providers.js`, `relevance.js`, `m365.js`         | Service list (with where vendors run), provider parsers, US relevance rules, Microsoft 365  |
| `src/kev.js`, `cloud-health.js`                                     | CISA Known Exploited Vulnerabilities; Cloudflare Radar health of the clouds' networks       |
| `src/news.js`                                                       | Vendor, security and news feeds, sections, breaking detection, Patch Tuesday                |
| `src/bgp.js`                                                        | Upstreams from RIPE RIS looking-glass AS paths; address-block truncation                    |
| `src/weather.js`, `power.js`, `radio.js`, `network-watch.js`        | Weather and AI models; Rhode Island Energy outages; radio metadata; RIPE and Radar          |
| `functions/api/[[path]].js`                                         | Pages-to-Worker forwarding                                                                  |
| `server/`                                                           | Standalone Rust server for running on a local server (see above)                            |
| `server/src/local/`                                                 | Local monitoring: config, alert lifecycle, the http, tcp, dns, ups and dnsdist checks       |
| `server/src/local/reach.rs`, `trace.rs`, `path.rs`, `routes.rs`     | Reachability from inside; unprivileged traceroute; usual routes and changes; their schedule |
| `test/`, `scripts/`                                                 | Unit tests and fixtures; build checks, the fixture preview server, runtime and live checks  |
| `eslint.config.js`, `.prettierrc.json`                              | Lint rules and code formatting (`web/` has its own)                                         |
| `docs/WEBHOOKS.md`, `docs/network-relevance.md`                     | Webhook setup; which network reports the Board shows and why                                |
