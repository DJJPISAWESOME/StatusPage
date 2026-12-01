# Signal

Signal is a status dashboard and a full-screen display board for a Rhode Island school district's IT team. It follows 34 services, shows local weather and power outages, checks the network, and runs a vendor and security news front page. A radio plays in the background. It runs on Cloudflare: a Pages site for the UI and a Worker with a SQLite Durable Object for the API.

It has two views:

- **Dashboard:** the everyday page for one person at a desk. It shows service status with incident detail, history, weather, network checks and the radio.
- **Board ("Mission Control"):** a rotating, full-screen display for desktop monitors, large-format displays and projectors. It is not designed for phones.

## Contents

- [What it monitors](#what-it-monitors)
- [Dashboard](#dashboard)
- [Board view](#board-view)
- [Radio](#radio)
- [Architecture](#architecture)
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
- [New UI (web/)](#new-ui-web)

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

- **Services.** Every service with its state, incidents (title, latest update, stage, affected components), scheduled maintenance and notices outside the US. You can search, filter and mark favorites.
- **Settings (gear).** Show or hide services, pick exact components or regions, reorder panels, set the density and choose notifications. Settings are stored only in this browser. Notifications work only while the page is open; there is no background push.
- **History.** Observation history for 24 hours, 7 days or 30 days. You can filter it by provider or state, page through it and export it. Coverage is shown separately from uptime; missing observations never count as uptime.
- **Breaking news.** A banner at the top of the overview shows the current breaking story (Rhode Island, national or vendor/security), linked to its source. For vendor stories, the status-page state of the vendor it names appears beneath it. The **News** link in the sidebar is flagged while a story is breaking. The dashboard never plays sound for news.
- **News.** The Signal Desk as a page section: lead story, watch list with the next Patch Tuesday, Security (led by CISA's exploited flaws in software you run), Release notes and From your vendors columns, then National and Rhode Island columns. Every headline links to its source. It refreshes every 2 minutes while the page is open.
- **Weather.** Current conditions plus gusts, dew point, pressure, visibility, UV and air quality. Also an hourly table with rain and gusts, a 7-day outlook, NWS alerts, and a **Sky & air** panel with sunrise, sunset, daylight, UV and rain. The AI model comparison shows ECMWF AIFS against NOAA AIGFS for the next 48 hours, then the **AI model outlook**: plain-language lines ("AI models agree: 1–3 in. of snow Thursday", "AI models split on Saturday rain") and a day-by-day table of each model's high, low, rain and snow with their agreement, for up to 15 days. Location comes from the visitor's IP, a saved city or the device location. Coordinates are rounded to two decimals.
- **Connection.** Edge location, ASN, HTTP/TLS details and a latency test against the dashboard.
- **Live diagnostics.** While the panel is on screen: latency every 10 seconds (median, p95, jitter, loss, a sparkline), clock drift, DNS over HTTPS for Cloudflare, Google and Quad9, reachability of Google, Cloudflare and Apple, and an event log. It pauses when scrolled away or hidden, to stay within the per-IP rate limit.
- **Network watch.** This browser's route and upstream in BGP, then each monitored network: its launch state, its upstreams (from BGP for AS402280 after launch), any planned upstream missing from BGP, and its 7-day incident count. Board view has the full reports.
- **Theme.** Mission Control colors (graphite and cyan) in dark, with a matching light theme.

## Board view

Press **Board** to open it. The board is designed at 1920×1080 and scales up uniformly for 1440p and 4K. Every channel shares the same frame:

- **Header:** channel tabs with a progress bar, a status pill naming the services that need attention, Warren, RI weather, and the clock.
- **Footer:** the radio, a news ticker and a countdown to the next channel.

Channels rotate every three minutes. Select a channel name to jump to it. **Next channel**, **Exit board**, **Sound alerts**, **Test alert**, **Test power** and **Test breaking** sit in a control bar that fades out when the mouse is idle. Reduced-motion settings turn off the animations.

| Channel      | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Services** | A verdict ("1 outage and 2 degraded services") above two views. **Layer stack:** the 34 services as chips in four layers, from Classroom apps down through Identity, devices & productivity and Cloud infrastructure to Network & DNS; each chip has a 7-day history bar, and a layer with a problem lights up with a one-line summary. **Spotlight:** one issue at a time with the provider's latest update quoted, its layer, how long it has been open, its stage, what it affects and when it was updated, a possible cause when its cloud is in trouble, plus a queue of the other issues. Below: coming maintenance, failed checks, problems resolved this week and notices outside the US.                                                                                                               |
| **Weather**  | Five pages for Warren, RI. **Local conditions:** nine readings, the rest of today and tomorrow, daylight and air quality. **Hour by hour.** **AI model outlook:** what the AI models say in plain words, then up to 15 days from ECMWF AIFS and NOAA AIGFS: each model's daily high and low as lines, its rain and snow as bars, and a dot a day for whether they agree. **The week ahead:** 7 days plus a "Watch for" panel. **Alerts & sky:** NWS alerts beside air quality, fine particles, UV, gusts, sunrise, sunset, daylight and rain today.                                                                                                                                                                                                                                                             |
| **Power**    | Appears only while Rhode Island Energy reports outages in Warren or Bristol. It shows the official affected-customer count by town and the utility's outage map. A town total is not proof that a particular address has lost power.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Network**  | **At a glance:** one verdict, then three columns: this display (latency, loss, reachability, DNS over HTTPS, Cloudflare edge), our networks (AS25710, AS32145, AS402280) and upstreams and the region. It never says healthy while any source is still unknown. **The path:** this display → our network → upstreams in BGP (with each one's share of collector paths) → Cloudflare edge → the internet. **Routing timeline:** seven days of Cloudflare Radar outages, route leaks and possible hijacks as lanes for each network, our upstreams and North America, with the reports beneath. **Launch control:** a checklist for AS402280 that ticks itself from RIPE RIS data; it leaves the rotation once the network is announced. There is no speed test. Routing detections do not prove customer impact. |
| **News**     | Two pages. **Vendor & security news** (_The Signal Desk_): a lead story, sections for Security (led by CISA's exploited flaws in software you run), Release notes and From your vendors, and a watch list that flags vendors you depend on along with the next Patch Tuesday. **National & Rhode Island**: top stories from ABC, CBS and NBC News, rotated so one network can't fill the list, and Rhode Island stories with the East Bay first. The ticker carries breaking news, possible causes, exploited flaws in software you run, vendor and security, national and Rhode Island headlines.                                                                                                                                                                                                              |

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

A major story plays an original synthesized sounder and reads the headline aloud ("Breaking local news", "Breaking news" or "Breaking from the Signal Desk"). **The radio is muted for the whole announcement** and then restored. The sounder is an original news theme of about 8 seconds. It opens with the **Signal motif**: three notes, D–A–E (a falling fourth, then a rising fifth, short-short-long), on a bright chime with a muted trumpet over a quiet open fifth, heard alone. Then comes a trumpet fanfare rising in fourths over driving staccato strings, a French-horn countermelody, and a D–G–A progression with timpani and a snare backbeat. A roll, snare fill and reverse cymbal lead into a final chord that lands suspended and resolves to D major, with the Signal motif ringing once more on top. It is synthesized in the browser in stereo with a hall reverb, and runs through a compressor and limiter at about broadcast loudness (−13 LUFS). `MOTIF` in `public/board-alerts.js` holds the three notes.

- **When:** weekdays from 7 AM to 6 PM Eastern. At other times and on weekends the story only appears on screen.
- **Limits:** each story plays once, at most once every 15 minutes and three times an hour, and only within two hours of publication.
- **Settings:** the schedule is `SOUND_SCHEDULE` in `public/board-sound.js`. The **Sound alerts** button turns off all board sound.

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

Type `train` (or `choo`) anywhere outside a text field, on the dashboard or the board, or click the Signal logo five times. A small steam train crosses the bottom of the screen with a quiet synthesized whistle. Its freight cars carry the services in an outage or degraded state, or read "All systems on time" when everything is fine. On the board the whistle follows the **Sound alerts** button. With reduced motion the train pulls in and parks briefly instead of crossing. The code is in `public/easter-train.js`.

### Status alerts

When a service changes state, the board shows a popup and plays a tone for that kind of change. It also speaks the service name with its old and new states, and lowers the radio during the speech. The first snapshot after opening the board is silent. **Test alert** cycles through sample outage, degraded, maintenance, recovery and unconfirmed alerts without changing live status.

## Radio

The stations are listed in `public/stations.js`:

- 92.5 The River (the default)
- 105.7 WROR
- Cape Cod's X 102.3 (back with live audio since late November 2026; it sends "Song – Artist", which Signal reverses)
- 94HJY

Ocean 104.7 (WOCN) is not listed: its stream answers only inside the station's own web player.

The station, play state and volume are remembered in this browser. If a stream drops, it reconnects up to three times with backoff, then tries the station's fallback stream. Each new stream fades in. Now-playing text comes from the stream's metadata through `/api/radio` when the station provides it. Audio streams directly from the broadcaster.

## Architecture

```
Browser ──► Pages (statuspage) ──► functions/api/[[path]].js ──STATUS_API──► Worker (signal-status-dashboard)
            static UI in public/                                              ├─ StatusHub Durable Object (SQLite)
                                                                              ├─ Jobs Durable Object (heavy fetching and parsing)
                                                                              ├─ Cron every 5 minutes
                                                                              └─ Cache API, rate limiter
```

- **Pages** serves `public/`. `public/_routes.json` sends only `/api/*` (and `/v/*`, for hot swaps) to Pages Functions, which forwards the original request to the Worker through the `STATUS_API` service binding. The Worker can also serve the UI by itself on `workers.dev`.
- **The Worker** (`src/worker.js`) validates same-origin API requests, rate-limits them and routes them.
- **StatusHub** (`src/hub.js`) is one shared collector. It stores the latest snapshot, observation history as SQL intervals (closed intervals are pruned after 30 days) and webhook receipts. It pushes snapshots to browsers over hibernating WebSockets, with a cap of 10 connections per IP and 200 in total. Browsers fall back to polling once a minute.
- **Jobs** (`src/jobs.js`) is a second Durable Object for routes that fetch and parse large upstream responses: news, the CISA KEV catalog, cloud network health, network watch, the BGP route lookup, power, closings and weather. A Worker request gets 10 ms of CPU on the Free plan; a Durable Object request gets 30 seconds. One Jobs instance per job keeps each answer in memory for its time to live and shares one in-flight fetch between simultaneous callers.
- **Cron** runs every 5 minutes. Webhooks can trigger refreshes sooner.
- **Caching:** the Worker caches each job's answer with the Cache API in each data center, and the Jobs object holds it once for all data centers. Times to live: news 3 minutes; weather, power, closings and network watch 5 minutes; the BGP route and cloud health 10 minutes; KEV and routing security 1 hour.
- **Upstream safety:** `upstream()` in `src/security.js` fetches only allowlisted hosts. It handles redirects manually, limits response size and decodes UTF-16. Provider text is reduced to plain text, and links must be https.
- **Free-tier conscious:** there is no KV, D1, R2 or paid AI. One collector serves every viewer.

## Updates after a deploy

`npm run build` writes `public/version.json`, a hash of every browser and Worker file, and both the Pages build and `npm run deploy` run it. If you deploy another way, run `npm run build` first.

Every open dashboard and board checks `version.json` every 5 minutes and whenever the tab becomes visible again. Static files are free and don't count against the Workers request allowance. When the version changes:

- **A hidden tab** updates at once.
- **A visible page** shows "A new version of Signal is ready" and updates 30 seconds later. If the Board is playing the breaking-news sounder, it waits for that to finish, up to 5 minutes.
- **While the radio is on** (playing or reconnecting), the page is not reloaded at all. It is updated in place (`public/hot-swap.js`) and the music keeps playing:
  1. The new page and its styles are fetched and loaded beside the old ones.
  2. The old copy of the app is retired (`public/lifetime.js`): its timers are cleared, its listeners removed and its API calls stop settling.
  3. The new markup replaces the old around the same `<audio>` element, which never leaves the page.
  4. The new code loads from `/v/<version>/`, a fresh address so the browser can't reuse old modules. The Worker, the Pages Function in `functions/v/` and the local preview all serve the current `/<module>.js` there. That costs about 30 requests per open page per deploy.
  5. The new radio takes over the playing stream, and a board stays fullscreen in board mode.

  If anything fails along the way, the page reloads instead and the radio resumes after it.

- **A board** that reloads comes back in board mode. Fullscreen needs a click, so a kiosk browser that is already fullscreen is best.
- **The radio** starts again if it was playing. If the browser blocks playback without a click, it shows "Press play to resume the radio".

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
| Radio metadata hosts (`[radio]` in the config, `public/stations.js`)                                     | Now-playing text                                                                                                                       |

No longer contacted: `feeds.megaphone.fm` (ABC newscast), `marine-api.open-meteo.com`, `api.tidesandcurrents.noaa.gov`, `kubra.io` (National Grid MA/NY), `www.rienergy.com`, `i-ready.status.io` (now its status.io API), `www.cisa.gov/cybersecurity-advisories` (now 403), `feeds.npr.org`, `www.pbs.org`, `rhodeislandcurrent.com`, `www.theverge.com`, `feeds.arstechnica.com`, `techcrunch.com`, `api.theregister.com`, `www.edsurge.com` and `chromereleases.googleblog.com` (now via feedburner).

## API

All routes are `GET` unless noted, and all are same-origin.

| Route                                                             | Purpose                                                                                                                                                                 |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/status`, `/api/live` (WebSocket)                            | Current snapshot; live updates                                                                                                                                          |
| `/api/history?days=1\|7\|30`                                      | Observation intervals                                                                                                                                                   |
| `/api/ping`, `/api/network`, `/api/location`                      | Latency and server time; edge/ASN/IP version; visitor location                                                                                                          |
| `/api/weather`, `/api/places`                                     | Forecasts, the AI models (up to 16 days, one request) and alerts; place search                                                                                          |
| `/api/power`                                                      | Rhode Island Energy outage totals for Warren and Bristol (`region` may only be `RI`)                                                                                    |
| `/api/kev`                                                        | CISA Known Exploited Vulnerabilities added in the last 30 days, `ours` marking the district's stack (cached an hour)                                                    |
| `/api/cloud-health`                                               | Cloudflare Radar outages and traffic anomalies of the last 48 hours on the major clouds' networks, for possible causes                                                  |
| `/api/closings`                                                   | School and organization closings and delays (Rhode Island Broadcasters Association), East Bay entries marked                                                            |
| `/api/routing-security?asn=`                                      | For a watched network: registration, RPKI route authorizations, routing-registry (IRR) route objects and RPKI validity of announced prefixes (RIPEstat, cached an hour) |
| `/api/network-watch`, `/api/network-watch-page`, `/api/asn-names` | RIPE/Radar watch data (with BGP upstreams for a launched network) and continuations                                                                                     |
| `/api/network-route`                                              | This browser's address block in BGP: origin AS, prefix and upstreams                                                                                                    |
| `/api/news`                                                       | News: vendor & security front page (lead, sections, watch list), national and Rhode Island top stories, breaking stories with major flags                               |
| `/api/radio`                                                      | Now-playing metadata                                                                                                                                                    |
| `POST /api/webhooks/<service>`                                    | Signed provider webhooks (see [docs/WEBHOOKS.md](docs/WEBHOOKS.md))                                                                                                     |

## Run locally

Use Node.js 24 or later.

```bash
npm ci
```

```bash
npm run dev
```

`npm run dev` runs the Worker with Wrangler. Local development has no GeoIP data, so the location defaults to Providence, RI.

To preview the design with synthetic data and no network calls, run:

```bash
npm run preview
```

Then open `http://127.0.0.1:4173`. The preview is clearly labeled as synthetic. Its fixtures in `test/fixtures.mjs` are never deployed.

## Deploy

Both projects are required, because Pages cannot host a Durable Object or a Cron trigger.

1. **Worker:** run `npm run deploy`, or connect the repository as a Worker in Cloudflare Builds. `wrangler.jsonc` defines the SQLite Durable Object migration, the Cron trigger, the rate limiter and the static assets.
2. **Pages:** in the `statuspage` project, set the build command to `npm run build` and the output directory to `public`. `.node-version` selects Node 24.
3. **Binding:** in Pages, go to Settings > Bindings and add a service binding named `STATUS_API` that points to `signal-status-dashboard`. Add it to preview as well if previews need the API. Then redeploy Pages.
4. **Verify:** open the site, `/api/ping`, `/api/status`, weather and history, and confirm that the Worker Cron is enabled.

Worker preview builds get isolated Durable Object storage and their own rate-limit namespace, and do not run the production Cron.

To move off Cloudflare, see [Running on a local server](#running-on-a-local-server).

## Running on a local server

`server/` is a standalone Rust server (`signal-server`) that replaces the Worker, the Durable Objects and Pages with one process and no Cloudflare dependency. It serves `public/` unchanged, with the same API paths, parameters, status codes and JSON shapes.

- **One process:** the API, `/api/live` WebSockets, the 5-minute status collection (aligned to the clock, like the cron), the webhook re-check queue and the static files.
- **One cache:** an in-process cache with the same time-to-live values as the Worker, and one shared fetch for simultaneous requests. It replaces the Cache API and the Jobs object.
- **SQLite:** history and the latest snapshot are kept in `signal.sqlite3` in the data directory, so a restart resumes where it left off.
- **Code layout:** `server/src/` has a module per domain: `providers/` (catalog and status-page parsers), `news`, `weather`, `power`, `closings`, `radio`, `network/` (RIPE, BGP, Radar, report, routing security), `hub/` (collection and live updates), `history`, `jobs` and `cache`, `http/` (outbound client and request security), `config`, `routes` and `statics`. Each data source is a `Job` in `server/src/jobs.rs`, so a new source is a module plus a `Job`.

### Build

Install Rust (stable, edition 2024; `rustup` is the easiest way), then:

```bash
cd server
cargo build --release
```

The binary is `server/target/release/signal-server`.

### Configure

Copy `server/signal.example.toml` to `server/signal.toml` and edit it. Every setting is optional and documented in the example:

- `[server]`: listen address, `public_dir`, `data_dir`, `public_origin`, whether to trust reverse-proxy headers, the per-address rate limit and live-connection caps.
- `[location]`: the place `/api/location` answers with (Cloudflare used each visitor's IP address).
- `[status]`: refresh period, webhook-mode services, fetch concurrency.
- `[network]`: watched networks (AS402280's launch entry included), the edge label and the site's public address.
- `[radio]`: stations and the hosts their streams may redirect to. Keep them in step with `public/stations.js`.
- `[kev]`: the district's software stack for CISA KEV (`stack`, as `Vendor` or `Vendor:product`).
- `[http]`: User-Agent and an optional extra CA bundle. `HTTPS_PROXY` and `NO_PROXY` are honored.

Secrets are read only from the environment, never from the file: `WEBHOOK_SECRETS`, `STATUSPAGE_TOKENS`, `RADAR_API_TOKEN` (optional), `M365_TENANT_ID`, `M365_CLIENT_ID` and `M365_CLIENT_SECRET` (optional) and `OPEN_METEO_API_KEY` (only for commercial use). Their formats are the same as for the Worker.

### Run

```bash
cd server
WEBHOOK_SECRETS='{"cloudflare":"…"}' ./target/release/signal-server --config signal.toml
```

Then open `http://127.0.0.1:8787`. Without `--config`, `signal.toml` in the working directory is used if it exists, and the defaults otherwise. `RUST_LOG=debug` gives more detail.

For a permanent install, `server/deploy/signal.service` is a hardened systemd unit. Its header lists the install steps: a `signal` system user, the binary in `/usr/local/bin`, the config in `/etc/signal/signal.toml`, secrets in `/etc/signal/signal.env` (mode 0600) and the database in `/var/lib/signal`.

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
- **Static files:** headers from `public/_headers` are applied to every static response, and files starting with `_` or `.` are not served. Responses carry `Cache-Control: public, max-age=0, must-revalidate`. `/version.json` is computed by the server from `public/` and the server's own sources, recomputed at most every 10 seconds, so `npm run build` is not needed for update checks.
- **Radio stations** are read from the config file, not from `public/stations.js`.

### Checks

```bash
cd server
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

The tests cover every parser with fixtures and start the router in-process against a mocked upstream server. They never use the network. CI runs them in the `rust` job.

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

The board's location is fixed to Warren, RI (`WARREN` in `public/board-weather.js`). The watched ASNs, AS402280's launch entry, the networks it replaces and any expected upstreams are set in `NETWORKS` in `src/network-watch.js`. News feeds are configured in `src/news.js`, the KEV stack in `src/kev.js` and where vendors run in `src/catalog.js`.

## Working on the code

Signal is plain JavaScript ("vanilla JS"): ES modules served as they are, with no framework and no build step. That keeps it fast to load, easy to debug in the browser and free of framework upgrades. The parts:

- **Browser** (`public/`): `app.js` is the dashboard and `tv.js` the Board. Logic that can be tested without a browser lives in small modules (`board-*.js`, `network-*.js`, `diagnostics.js` and others) with unit tests in `test/`.
- **Worker** (`src/worker.js`): routes, validation and caching. Heavy work goes in `src/jobs.js`.
- **Durable Objects:** `StatusHub` (`src/hub.js`) for status and history, `Jobs` (`src/jobs.js`) for fetching and parsing.

**To add a heavy route,** add an entry to `JOBS` in `src/jobs.js` (a time to live in seconds and a `run` function), then call `runJob(env, 'name', args)` from the route in `src/worker.js`.

**Tooling** (all open source): [Prettier](https://prettier.io/) formats the code, and [ESLint](https://eslint.org/) catches mistakes such as undefined names and unused code. CI checks both.

```bash
npm run format
```

```bash
npm run lint
```

`index.html` preloads every module the app imports, so the browser fetches them in parallel. After adding or removing an import, run `npm run modules` and update the `modulepreload` list; a test fails until they match.

Other open-source components: [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser) reads RSS and Atom feeds, [Wrangler](https://developers.cloudflare.com/workers/wrangler/) and Miniflare run the Worker locally, [Playwright](https://playwright.dev/) drives the browser tests and [axe-core](https://github.com/dequelabs/axe-core) checks accessibility.

## Testing

```bash
npm run build
```

```bash
npm test
```

```bash
npm run test:runtime
```

```bash
npm audit --omit=dev
```

```bash
SIGNAL_START_PREVIEW=1 BROWSER=chromium npm run test:ui
```

```bash
SIGNAL_START_PREVIEW=1 npm run test:status-ui
```

What each command covers:

- **build:** the catalog, static assets and Worker modules.
- **test:** unit tests for the parsers, US relevance, history, news, weather helpers, sound scheduling, diagnostics and more.
- **test:runtime:** real workerd and SQLite with failing upstreams, WebSockets and webhook replay across a restart.
- **test:ui:** Playwright flows for the dashboard and every board channel and page, with axe WCAG checks. Run it with `BROWSER=firefox` or `BROWSER=webkit` to test the other engines after installing them with `npx playwright install --with-deps firefox webkit`.
- **test:status-ui:** stale and delayed snapshots are rejected.
- **test:live** (`npm run test:live`): probes the real providers and writes `artifacts/live-check.json`. It exits nonzero when a source is down.

CI (`.github/workflows/quality.yml`) runs the lint and format checks, the backend checks, the Rust server's checks, and the browser suite on Chromium, Firefox and WebKit.

## Source map

| Path                                                              | Purpose                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/worker.js`, `security.js`                                    | Routes, validation, rate limiting, upstream fetching, signatures                                 |
| `src/jobs.js`                                                     | The Jobs Durable Object: heavy fetching and parsing, with time-to-live caching                   |
| `src/hub.js`, `history.js`                                        | StatusHub collector, hold logic, WebSockets, SQL history                                         |
| `src/catalog.js`, `providers.js`, `relevance.js`, `m365.js`       | Service list (with where vendors run), provider parsers, US relevance rules, Microsoft 365       |
| `src/kev.js`, `cloud-health.js`                                   | CISA Known Exploited Vulnerabilities; Cloudflare Radar health of the clouds' networks            |
| `src/news.js`                                                     | Vendor, security and news feeds, sections, breaking detection, Patch Tuesday                     |
| `src/bgp.js`                                                      | Upstreams from RIPE RIS looking-glass AS paths; address-block truncation                         |
| `src/weather.js`, `power.js`, `radio.js`, `network-watch.js`      | Weather and AI models; Rhode Island Energy outages; radio metadata; RIPE and Radar               |
| `functions/api/[[path]].js`                                       | Pages-to-Worker forwarding                                                                       |
| `functions/v/[[path]].js`                                         | Versioned modules for hot swaps                                                                  |
| `public/hot-swap.js`, `public/lifetime.js`                        | In-place updates that keep the radio playing                                                     |
| `public/app.js`, `enhancements.js`, `preferences.js`, `policy.js` | Dashboard UI, settings and notification policy                                                   |
| `public/dashboard-extras.js`, `news-desk.js`                      | Dashboard breaking news, News, weather extras, diagnostics and network watch; vendors, KEV lines |
| `public/dependencies.js`, `ai-outlook.js`                         | Possible causes from where apps run; the AI model outlook (agreement and plain-language summary) |
| `public/easter-train.js`                                          | The train Easter egg                                                                             |
| `public/tv.js`, `mission-control.css`, `tv.css`                   | Board channels, rotation and theme                                                               |
| `public/board-services.js`, `board-weather.js`, `board-status.js` | Board data shaping                                                                               |
| `public/board-alerts.js`, `board-sound.js`                        | Status tones, the breaking sounder and speech, radio muting, schedule                            |
| `public/diagnostics.js`, `network-*.js`, `power-map.js`           | Network diagnostics, network-watch pages, power map                                              |
| `public/radio-player.js`, `radio-control.js`, `stations.js`       | Stream recovery, volume and ducking, stations                                                    |
| `public/_headers`                                                 | CSP and security headers                                                                         |
| `server/`                                                         | Standalone Rust server for running on a local server (see above)                                 |
| `test/`, `scripts/`                                               | Unit tests, fixtures, preview server, runtime/browser/live checks                                |
| `eslint.config.js`, `.prettierrc.json`                            | Lint rules and code formatting                                                                   |
| `docs/WEBHOOKS.md`, `docs/network-relevance.md`                   | Webhook setup; which network reports the Board shows and why                                     |

## New UI (web/)

`web/` is a rewrite of the browser UI in [Svelte 5](https://svelte.dev/) (runes) with [Vite](https://vite.dev/), TypeScript and [Apache ECharts](https://echarts.apache.org/). It is built side by side with the current UI in `public/`, which stays live until the new one is switched in. It has its own `package.json`.

The design is "Ambient": every Board page is one plain sentence on a full-bleed field whose colour is the state (green: calm, amber: attention, red: problem; the weather pages paint the sky), with a row of soft cards for the facts. The dashboard opens with the same sentence in a band of the state colour, then cards, then the full service list and the other sections. The dashboard has light and dark themes; the Board is always the light design. Instrument Sans is bundled with the app.

### Develop, build and test

Use Node.js 24 or later. Run these in `web/`:

```bash
npm ci
```

```bash
npm run dev
```

`npm run dev` serves the app at `http://localhost:5183` and proxies `/api` (and the `/api/live` WebSocket) to the synthetic preview API, which you start from the repository root with `PORT=4183 npm run preview`. The preview answers `/api/live` with 503, so the app falls back to polling, as it would without the Worker's WebSocket.

| Command            | What it does                                                                                        |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `npm run build`    | Builds `web/dist`: hashed JS and CSS, `version.json`, and the static files in `web/public/`         |
| `npm run preview`  | Serves `web/dist` at `http://127.0.0.1:4184` with the CSP from `_headers`, proxying `/api` as above |
| `npm run check`    | `svelte-check`: types and Svelte diagnostics; warnings fail                                         |
| `npm run lint`     | ESLint with `eslint-plugin-svelte` and `typescript-eslint`                                          |
| `npm run format`   | Prettier with `prettier-plugin-svelte` (the same style as the repository root)                      |
| `npm test`         | Vitest: the sentence rules, rotation engine, network alarm, uptime maths, news helpers and hot swap |
| `npm run test:e2e` | Playwright, in parallel on Chromium, Firefox and WebKit (`-- --project=chromium` to pick one)       |

The browser tests start both servers themselves: the synthetic API from `scripts/preview.mjs` and `vite preview` of a fresh build. Each area has its own small spec file in `web/tests/e2e/`. Every test fails on a page error or a Content Security Policy violation. Traces are off; add `--trace on` to record them. Set `SIGNAL_API_PORT` or `SIGNAL_WEB_PORT` if port 4183 or 4184 is taken, and `CHROME_PATH` to use an installed Chrome for the Chromium project.

### How it is put together

- **One source of truth.** The plain logic modules in `public/` (board summaries, weather helpers, network verdicts, sound and speech, closings, preferences, policy, radio recovery, stations, the update check and more) are imported unchanged through the `$legacy` alias and typed in `web/src/legacy.d.ts`. Only DOM-bound code was rewritten, in `web/src/lib` (lifetime, hot swap, power map, train) and as components.
- **Logic apart from layout.** State lives in stores (`web/src/lib/stores/`, `lib/signal.svelte.ts`). The Board's rotation is `lib/board/engine.svelte.ts` and its alerts `lib/board/alerts.svelte.ts`. What each page says comes from small, unit-tested modules in `lib/sentences/`. Pages in `web/src/board/pages/` and `web/src/dashboard/` only draw.
- **Design tokens.** Colours (both dashboard themes and the state fields), type, spacing, radii, elevation and motion are custom properties in `web/src/styles/tokens.css`. Charts read the same tokens.
- **Charts.** ECharts is tree-shaken (`echarts/core` with the line, bar, heatmap and custom charts and the SVG renderer). Charts follow the theme, resize with their box and don't animate under reduced motion.
- **CSP.** The build has no inline script or style (`modulePreload.polyfill` is off and component CSS is extracted), so it runs under the `script-src 'self'; style-src 'self'` policy in `public/_headers`. Fonts are bundled, so nothing loads from Google at runtime.

### New in this UI

- **Running version.** The Network channel's first page and the dashboard's diagnostics show which version the display runs, when it last updated, and whether that was a page load or a hot swap.
- **Network alert.** When the Network verdict stays "bad" for three minutes, the Board plays the outage tone and says so once; when it recovers, it says that once. It never repeats while the network stays bad.
- **Uptime.** A Services page with the last seven days per service from `/api/history?days=7`: one cell per service and day, coloured by the worst state seen and labelled with the operational share of confirmed time. Unknown time never counts as uptime.
- **Vendor news and exploited flaws.** News is grouped by the vendors behind your services, each with its live status. A panel and a ticker item list CISA Known Exploited Vulnerabilities in software you run (`/api/kev`).
- **Possible cause.** When the status snapshot links a degraded service to an infrastructure provider's active incident (`service.causes`), the Board's issue page and the dashboard's service details name it.

### Updates after a deploy (hot swap)

The `<audio id="audio">` element is in `web/index.html`, outside the Svelte root, so the app can be replaced without touching the stream. When `/version.json` changes and the radio is on:

1. The new `index.html` is fetched, and its hashed stylesheet and entry script are read. Vite gives every changed file a new name, so the browser loads the new code fresh; no `/v/` route is needed.
2. The new stylesheet loads beside the old one, and the entry script is preloaded.
3. The old copy is retired (its API calls stop settling) and unmounted. Its radio lets go of the element without pausing it.
4. The new entry is imported and mounted with a handoff: radio on, station, Board mode and the new version. Its radio adopts the playing stream.

If a step before the old copy is retired fails, the page reloads instead and resumes the radio and the Board from `sessionStorage`, as today. A visible page announces the update and waits 30 seconds (longer while the Board plays an alert or the sounder); a hidden one updates at once.

### Cut-over

1. In the Pages build, run `npm ci && npm run build` in `web/` and set the output directory to `web/dist` instead of `public`. `web/dist` holds everything the site serves: the app, `version.json`, `_headers`, `icon.svg`, `sw.js` and `help.html`. `functions/v/` and the `/v/*` entry in `_routes.json` are no longer needed.
2. Have the root `npm run build` build `web/` too. The new build writes its own `version.json` (a hash of the built files), so `scripts/version.mjs` can go.
3. When the old UI is retired, move the logic modules that `web/` imports from `public/` into `web/src/lib` (with their unit tests) and drop the `$legacy` alias.

Open pages of the old UI reload into the new one at the first update after cut-over: with the radio on, the old hot swap can't find `/v/<version>/app.js` and falls back to a reload.
