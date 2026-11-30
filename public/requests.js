import { createPageMotion } from './motion.js';
import { requestAPI, youtubeLink } from './request-api.js';
import { STATIONS } from './stations.js';
const $ = id => document.getElementById(id),
  make = (tag, text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
const mobileLayout = matchMedia('(max-width:650px)'),
  sheet = $('mobile-player-sheet'),
  fullPlayer = document.querySelector('.request-now'),
  playerHome = fullPlayer.parentElement,
  portalMotion = createPageMotion(document.body),
  results = $('request-results'),
  resultMotion = createPageMotion(results);
function showSearchResults(rows = []) {
  results.replaceChildren(...rows);
  resultMotion.reveal(rows);
}
let activeView,
  presentedQueue = false;
function syncPortalMotion() {
  if (document.hidden) return;
  const view = mobileLayout.matches ? document.body.dataset.mobileTab : 'desktop';
  // Start the live comparison when the first queue response arrives.
  const values = latest ? new Map() : undefined;
  if (latest) {
    const track = JSON.stringify([
      latest.current?.id,
      $('request-current').textContent,
      $('request-artist').textContent
    ]);
    for (const id of ['request-current', 'mini-title']) values.set(id, { element: $(id), value: track });
    for (const id of ['request-count', 'player-badge', 'request-quota']) values.set(id, $(id));
    for (const row of $('request-queue').children)
      values.set('queued:' + row.dataset.requestId, row.querySelector('.track-copy'));
  }
  if (view !== activeView) {
    activeView = view;
    const groups = [
      ...document.querySelectorAll('.request-heading, .request-compose, .request-up-next, .request-now')
    ];
    portalMotion.enter(view, { groups, values });
  } else if (latest && !presentedQueue) {
    // A slow first poll may outlast the shell entrance. Reveal the actual track,
    // allowance and queue when they arrive without flagging them as live changes.
    portalMotion.seed(view, { values });
    const groups = document.querySelectorAll(
      '#request-current, #mini-title, .request-limits, #request-queue > li, #queue-empty'
    );
    portalMotion.reveal(
      [...groups].filter(group => {
        const { top, bottom, height } = group.getBoundingClientRect();
        return height > 0 && top < innerHeight && bottom > 0;
      })
    );
  } else {
    portalMotion.refresh(view, { values });
  }
  if (latest) presentedQueue = true;
}
let quota = null,
  quotaClockOffset = 0,
  queueRevision = 0,
  pollingRevision = null;
function renderQuota() {
  if (!quota) return;
  renderLimitAvailability();
  const consecutiveLimit = quota.consecutiveLimit || 3;
  $('request-streak-meter').max = consecutiveLimit;
  $('quota-meters').hidden = false;
  $('request-streak-meter').value = quota.consecutive;
  $('request-quota-meter').hidden = false;
  $('request-quota-meter').max = quota.limit;
  $('request-quota-meter').value = quota.used;
  $('request-quota').textContent = `${quota.used} / ${quota.limit} used · ${quota.remaining} remaining`;
  const left = quota.nextResetAt
    ? Math.max(0, Math.ceil((quota.nextResetAt - Date.now() - quotaClockOffset) / 1000))
    : 0;
  $('request-reset').textContent = quota.nextResetAt
    ? left
      ? `Next slot in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} · ${new Date(quota.nextResetAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : 'Refreshing allowance…'
    : `All ${quota.limit} requests available`;
  $('request-streak').textContent =
    quota.consecutive >= consecutiveLimit
      ? `${consecutiveLimit} in a row · limit reached`
      : `${quota.consecutive} / ${consecutiveLimit} consecutive songs`;
}
let searching = false,
  adding = false,
  latest = null,
  connected = false,
  controlling = false,
  draggingVolume = false,
  draggingBalance = false;
const clock = value => {
  const seconds = Math.max(0, Math.floor(value || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
function progress() {
  renderQuota();
  const p = latest?.playback,
    duration = p?.duration || 0;
  const extra =
    connected && latest?.playerOnline && !p?.paused
      ? Math.min(5, Math.max(0, (Date.now() - (p?.at || Date.now())) / 1000))
      : 0;
  const position = Math.min(duration, (p?.position || 0) + extra);
  for (const id of ['request-progress', 'mini-progress']) {
    $(id).max = duration || 1;
    $(id).value = position;
  }
  $('request-elapsed').textContent = clock(position);
  $('request-duration').textContent = duration ? clock(duration) : '--:--';
}
function artwork(item) {
  const art = make('div', '♫');
  art.className = 'track-art';
  art.setAttribute('aria-hidden', 'true');
  if (/^[A-Za-z0-9_-]{11}$/.test(item?.videoId || '')) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`;
    img.onerror = () => img.remove();
    art.append(img);
  }
  return art;
}
let artworkId = null,
  artworkVersion = 0,
  queueKey = '',
  removing = false;
const queueList = $('request-queue');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const queueMoves = new Map();
function stopQueueMoves() {
  for (const move of queueMoves.values()) move.cancel();
  queueMoves.clear();
}
reducedMotion.addEventListener('change', () => {
  if (reducedMotion.matches) stopQueueMoves();
});
function focusQueueNear(index) {
  const buttons = [...queueList.children].map(row => row.querySelector('.queue-remove:not(:disabled)'));
  const nearest = buttons.slice(index).find(Boolean) || buttons.slice(0, index).reverse().find(Boolean);
  (nearest || $('queue-title')).focus({ preventScroll: true });
}
function renderQueue(items) {
  const list = queueList;
  const oldRows = [...list.children];
  const previous = new Map(oldRows.map(row => [row.dataset.requestId, row]));
  const focused = document.activeElement;
  const focusedIndex = oldRows.indexOf(focused?.closest('[data-request-id]'));
  // Measure the visible position before the order changes. A second update during
  // a move starts from the on-screen position instead of jumping to the old target.
  const previousTops = new Map();
  if (!reducedMotion.matches && !document.hidden && list.offsetWidth) {
    for (const row of oldRows) previousTops.set(row, row.getBoundingClientRect().top);
  }
  stopQueueMoves();
  const queued = new Set(items.map(item => item.id));
  for (const [id, row] of previous) if (!queued.has(id)) row.remove();
  items.forEach((item, index) => {
    let row = previous.get(item.id);
    if (!row) {
      row = document.createElement('li');
      row.dataset.requestId = item.id;
      const copy = document.createElement('div');
      copy.className = 'track-copy';
      copy.append(make('strong', ''), make('span', ''));
      row.append(artwork(item), copy);
    }
    const copy = row.querySelector('.track-copy');
    copy.firstElementChild.textContent = item.title;
    copy.lastElementChild.textContent = item.artist;
    let button = row.querySelector('.queue-remove');
    if (item.canRemove) {
      if (!button) {
        button = make('button', 'Remove');
        button.type = 'button';
        button.className = 'queue-remove';
        button.onclick = () => removeSong(item);
        row.append(button);
      }
      button.setAttribute('aria-label', `Remove ${item.title} from queue`);
    } else button?.remove();
    if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
  });
  if (focusedIndex >= 0 && document.activeElement === document.body && !removing) {
    if (focused.isConnected && !focused.disabled) focused.focus({ preventScroll: true });
    else focusQueueNear(focusedIndex);
  }
  for (const [row, previousTop] of previousTops) {
    if (!row.isConnected) continue;
    const { top, bottom, height } = row.getBoundingClientRect();
    const shift = previousTop - top;
    if (Math.abs(shift) < 1 || top >= innerHeight || bottom <= 0) continue;
    // Large queue reshuffles should not send controls flying across the player.
    const from = Math.sign(shift) * Math.min(Math.abs(shift), height);
    const move = row.animate([{ transform: `translateY(${from}px)` }, { transform: 'none' }], {
      id: 'queue-reorder',
      duration: 240,
      easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)'
    });
    queueMoves.set(row, move);
    move.onfinish = () => {
      if (queueMoves.get(row) === move) queueMoves.delete(row);
    };
  }
}
function quotaUnavailable(message) {
  quota = null;
  $('quota-meters').hidden = true;
  $('request-quota-meter').hidden = true;
  $('request-quota').textContent = 'Allowance temporarily unavailable';
  $('request-reset').textContent = message;
  $('request-streak').textContent = '';
}
function render(data, expectQuota = false) {
  const validQuota =
    data.requester &&
    ['used', 'limit', 'remaining', 'consecutive', 'serverTime'].every(key =>
      Number.isFinite(data.requester[key])
    );
  if (expectQuota && !validQuota) quotaUnavailable('Retrying automatically…');
  if (validQuota) {
    quota = data.requester;
    quotaClockOffset = quota.serverTime - Date.now();
    renderQuota();
  }
  if (!connected) $('request-control-status').textContent = '';
  latest = data;
  connected = true;
  const radio = data.playerOnline && !data.current ? data.radio : null;
  document.querySelector('.request-now').dataset.online = String(data.playerOnline);
  const requestedPause = data.transport?.paused;
  const reportedPause = data.playback?.paused;
  const paused = requestedPause ?? reportedPause ?? false;
  const transitioning = requestedPause != null && reportedPause != null && requestedPause !== reportedPause;
  let playerStatus = 'OFFLINE';
  if (data.playerOnline) {
    if (!data.current) playerStatus = radio?.playing ? 'RADIO' : 'CONNECTING';
    else if (transitioning) playerStatus = paused ? 'PAUSING' : 'RESUMING';
    else playerStatus = paused ? 'PAUSED' : 'CONNECTED';
  }
  $('player-badge').textContent = playerStatus;
  fullPlayer.dataset.onAir = String(playerStatus === 'RADIO' || playerStatus === 'CONNECTED');
  document.querySelector('.request-now').dataset.paused = String(
    data.playerOnline && !!data.current && paused
  );
  $('request-artist').textContent = data.current?.artist || radio?.artist || radio?.name || '';
  const videoId = data.current?.videoId || '';
  if (videoId !== artworkId) {
    artworkId = videoId;
    const version = ++artworkVersion;
    const sleeve = $('request-art');
    sleeve.querySelector('img')?.remove();
    if (/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      const img = document.createElement('img');
      img.alt = '';
      // Start the sleeve fade when there are pixels to show, even on a slow image
      // request. A late response for a skipped track must never cover the new one.
      img.onload = () => {
        if (artworkVersion === version) sleeve.append(img);
      };
      img.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    }
  }
  $('mini-title').textContent =
    data.current?.title ||
    radio?.song ||
    radio?.title ||
    radio?.name ||
    (data.playerOnline ? 'Radio is on air' : 'Ready for your requests');
  $('mini-subtitle').textContent = data.playerOnline
    ? data.current?.artist ||
      [radio?.artist, radio?.name].filter(Boolean).join(' · ') ||
      'Signal Local · live radio'
    : 'Board offline · requests stay queued';
  if (data.playerOnline && data.current && (paused || transitioning)) {
    $('mini-subtitle').textContent = [
      playerStatus[0] + playerStatus.slice(1).toLowerCase(),
      data.current.artist
    ]
      .filter(Boolean)
      .join(' · ');
  }
  $('mini-pause').disabled = controlling || !data.playerOnline || !data.current;
  $('mini-pause').textContent = paused ? '▶' : 'Ⅱ';
  $('mini-pause').setAttribute('aria-label', paused ? 'Resume Board playback' : 'Pause Board playback');
  $('mobile-queue-count').textContent = String(data.items.length);
  if ($('mini-art').dataset.video !== videoId) {
    $('mini-art').dataset.video = videoId;
    $('mini-art').replaceChildren(...artwork(data.current).childNodes);
  }
  $('queue-empty').hidden = data.items.length > 0;
  $('request-volume').disabled = controlling || !data.playerOnline;
  for (const id of ['request-station', 'request-radio-level'])
    $(id).disabled = controlling || !data.playerOnline || !Number.isSafeInteger(data.playerRevision);
  $('request-station').value = data.radioSettings?.station || radio?.station || '';
  if (!draggingBalance) {
    const level = data.radioSettings?.level ?? 1;
    $('request-radio-level').value = level;
    $('request-radio-level-value').textContent = `${Math.round(level * 100)}%`;
  }

  if (!draggingVolume) {
    const volume = data.remoteVolume?.value ?? data.playback?.volume ?? 0.4;
    $('request-volume').value = volume;
    $('request-volume-value').textContent = `${Math.round(volume * 100)}%`;
  }
  for (const id of ['request-rewind', 'request-pause', 'request-skip'])
    $(id).disabled = controlling || !data.playerOnline || !data.current;
  $('request-pause').textContent = (data.transport?.paused ?? data.playback?.paused) ? 'Resume' : 'Pause';
  progress();
  $('request-current').textContent =
    data.current?.title || radio?.song || radio?.title || radio?.name || 'The next song could be yours';
  const transportLabel = transitioning ? (paused ? 'pausing' : 'resuming') : paused ? 'paused' : 'playing';
  $('request-online').textContent = data.playerOnline
    ? data.current
      ? `Song Request · ${transportLabel} on the Board`
      : radio?.playing
        ? `Live radio · ${radio.name}${radio.title ? '' : ' · track info unavailable'}`
        : 'Radio is connecting · requests play automatically'
    : 'Board playback is offline · requests will wait in the queue';
  $('request-count').textContent = `${data.items.length} / ${data.queueLimit || 36} songs`;
  const key = JSON.stringify(data.items);
  if (key !== queueKey) {
    queueKey = key;
    renderQueue(data.items);
  }
  for (const button of $('request-queue').querySelectorAll('.queue-remove')) button.disabled = removing;
  syncPortalMotion();
  if (typeof data.searchEnabled === 'boolean')
    $('request-query').placeholder = data.searchEnabled
      ? 'Search a song or paste a YouTube link'
      : 'Paste a YouTube or YouTube Music video link';
}
async function refresh() {
  if (adding || removing || controlling || pollingRevision === queueRevision) return;
  const revision = queueRevision;
  pollingRevision = revision;
  try {
    const data = await requestAPI();
    if (revision !== queueRevision) return;
    render(data, true);
  } catch (error) {
    if (revision !== queueRevision) return;
    connected = false;
    quotaUnavailable('Connection interrupted · retrying automatically…');
    fullPlayer.dataset.online = 'false';
    fullPlayer.dataset.onAir = 'false';
    $('player-badge').textContent = 'RECONNECTING';
    for (const id of [
      'request-rewind',
      'request-pause',
      'request-skip',
      'request-volume',
      'mini-pause',
      'request-station',
      'request-radio-level'
    ])
      $(id).disabled = true;
    $('request-control-status').textContent = 'Playback controls will return when the connection recovers.';
    $('request-online').textContent = `Queue unavailable: ${error.message}`;
    $('mini-subtitle').textContent = 'Connection interrupted · retrying';
    syncPortalMotion();
  } finally {
    if (pollingRevision === revision) pollingRevision = null;
  }
}
const limitDialog = $('request-limit-dialog');
let limitKind = null;
function renderLimitAvailability() {
  if (!limitDialog.open) return;
  const reset = quota?.nextResetAt;
  if (limitKind === 'hourly' && reset) {
    const seconds = Math.max(0, Math.ceil((reset - Date.now() - quotaClockOffset) / 1000));
    $('request-limit-availability').textContent = seconds
      ? `Next hourly slot in ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} · ${new Date(reset).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Back-to-back limits still apply.`
      : 'An hourly slot is due now. Try your request again.';
  } else
    $('request-limit-availability').textContent =
      limitKind === 'consecutive'
        ? 'You can request again when someone else adds a song, your run of songs advances through playback, or you remove one of your queued songs. There is no fixed reset time for this limit.'
        : '';
}
function showLimitWarning(error) {
  const message = error.message;
  limitKind =
    error.code === 'consecutive_limit' || /\d+ songs in a row/i.test(message) ? 'consecutive' : 'hourly';
  $('request-limit-title').textContent =
    limitKind === 'consecutive' ? "You've hit your back-to-back limit" : "You've hit your hourly limit";
  $('request-limit-message').textContent = message;
  if (!limitDialog.open) limitDialog.showModal();
  renderLimitAvailability();
}
$('request-limit-close').onclick = () => limitDialog.close();
$('request-limit-queue').onclick = () => {
  limitDialog.close();
  mobileTab('queue');
  $('queue-title').scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    block: 'start'
  });
};
async function removeSong(item) {
  if (removing) return;
  const focusedRow = document.activeElement?.closest('[data-request-id]');
  const focusIndex =
    focusedRow?.dataset.requestId === item.id ? [...queueList.children].indexOf(focusedRow) : -1;
  removing = true;
  queueRevision++;
  render(latest);
  $('queue-feedback').textContent = 'Removing song…';
  try {
    render(await requestAPI('/remove', { id: item.id }), true);
    $('queue-feedback').textContent = 'Song removed. Your request allowance has been updated.';
  } catch (error) {
    $('queue-feedback').textContent = error.message;
    removing = false;
    await refresh();
  } finally {
    removing = false;
    document.querySelectorAll('.queue-remove').forEach(button => (button.disabled = false));
    if (focusIndex >= 0 && document.activeElement === document.body) focusQueueNear(focusIndex);
  }
}
async function add(url) {
  if (adding) return;
  adding = true;
  queueRevision++;
  const buttons = [...document.querySelectorAll('.request-compose button')];
  buttons.forEach(b => (b.disabled = true));
  const originalInput = $('request-query').value;
  try {
    render(await requestAPI('', { url, requestId: crypto.randomUUID() }), true);
    $('request-feedback').textContent = 'Added to the queue. Thanks for the request!';
    if ($('request-query').value === originalInput) {
      $('request-query').value = '';
      updateSearchAction();
    }
    showSearchResults();
  } catch (error) {
    $('request-feedback').textContent = error.message;
    if (
      ['consecutive_limit', 'hourly_limit'].includes(error.code) ||
      /\d+ songs in a row|used all \d+ requests this hour/i.test(error.message)
    )
      showLimitWarning(error);
    adding = false;
    await refresh();
  } finally {
    adding = false;
    buttons.forEach(b => (b.disabled = false));
  }
}
let searchVersion = 0;
function updateSearchAction() {
  const query = $('request-query').value.trim();
  $('request-submit').textContent = /^https?:\/\//i.test(query) ? 'Add link' : 'Search';
  $('request-youtube-search').href =
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query || 'music')}`;
}
$('request-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (searching || adding) return;
  const query = $('request-query').value.trim();
  if (/^https?:\/\//i.test(query)) {
    await add(query);
    return;
  }
  const version = ++searchVersion;
  searching = true;
  $('request-submit').disabled = true;
  $('request-feedback').textContent = 'Searching YouTube…';
  showSearchResults();
  try {
    const data = await requestAPI(`/search?q=${encodeURIComponent(query)}`);
    if (version !== searchVersion) return;
    $('request-feedback').textContent = data.results.length
      ? 'Choose a video to add.'
      : 'No results found. Try another search.';
    const rows = data.results.map(item => {
      const row = make('article', ''),
        copy = make('div', ''),
        title = make('h3', item.title),
        by = make('p', item.artist),
        link = make('a', 'View on YouTube ↗'),
        button = make('button', 'Add to queue');
      link.href = youtubeLink(item.videoId);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      button.type = 'button';
      button.onclick = () => add(youtubeLink(item.videoId));
      copy.className = 'track-copy';
      copy.append(title, by, link);
      row.dataset.video = item.videoId;
      row.append(artwork(item), copy, button);
      return row;
    });
    showSearchResults(rows);
  } catch (error) {
    if (version === searchVersion) $('request-feedback').textContent = error.message;
  } finally {
    if (version === searchVersion) {
      searching = false;
      $('request-submit').disabled = adding;
    }
  }
});
async function command(action, volume, extra = {}) {
  if (
    controlling ||
    !connected ||
    !latest?.playerOnline ||
    (!latest.current && !['volume', 'station', 'radioLevel'].includes(action))
  )
    return;
  controlling = true;
  queueRevision++;
  render(latest);
  try {
    const data = await requestAPI('/remote', {
      command: action,
      id: latest.current?.id || null,
      volume,
      playerRevision: latest.playerRevision,
      ...extra
    });
    render(data);
    $('request-control-status').textContent = 'Sent to Board · updates within 5 seconds.';
  } catch (error) {
    $('request-control-status').textContent = error.message;
  } finally {
    controlling = false;
    if (latest) render(latest);
  }
}
for (const station of STATIONS) {
  const option = make('option', station.name);
  option.value = station.id;
  $('request-station').append(option);
}
$('request-station').onchange = () =>
  void command('station', undefined, { station: $('request-station').value });
$('request-radio-level').oninput = () => {
  draggingBalance = true;
  $('request-radio-level-value').textContent = `${Math.round(Number($('request-radio-level').value) * 100)}%`;
};
$('request-radio-level').onchange = () => {
  draggingBalance = false;
  void command('radioLevel', undefined, { radioLevel: Number($('request-radio-level').value) });
};
$('request-volume').oninput = () => {
  draggingVolume = true;
  $('request-volume-value').textContent = `${Math.round(Number($('request-volume').value) * 100)}%`;
};
$('request-volume').onchange = () => {
  const volume = Number($('request-volume').value);
  draggingVolume = false;
  void command('volume', volume);
};
$('request-rewind').onclick = () => command('rewind');
$('request-skip').onclick = () => command('skip');
$('request-pause').onclick = () =>
  command((latest?.transport?.paused ?? latest?.playback?.paused) ? 'resume' : 'pause');
setInterval(progress, 1000);
void refresh();
setInterval(() => {
  if (!document.hidden) void refresh();
}, 5000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    syncPortalMotion();
    void refresh();
  }
});

function mobileTab(tab) {
  document.body.dataset.mobileTab = tab;
  if (tab === 'queue') void refresh();
  document.querySelectorAll('[data-music-tab]').forEach(button => {
    if (button.dataset.musicTab === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (mobileLayout.matches) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    syncPortalMotion();
  }
}
function openPlayer() {
  if (!mobileLayout.matches) return;
  $('player-sheet-content').append(fullPlayer);
  sheet.showModal();
  document.body.classList.add('player-sheet-open');
}
function closePlayer() {
  sheet.close();
}
sheet.addEventListener('close', () => {
  playerHome.append(fullPlayer);
  document.body.classList.remove('player-sheet-open');
});
$('mini-open').onclick = openPlayer;
$('mobile-player').onclick = openPlayer;
$('player-close').onclick = closePlayer;
$('player-queue').onclick = () => {
  closePlayer();
  mobileTab('queue');
  document.querySelector('[data-music-tab="queue"]').focus();
};
$('mini-pause').onclick = () =>
  command((latest?.transport?.paused ?? latest?.playback?.paused) ? 'resume' : 'pause');
document
  .querySelectorAll('[data-music-tab]')
  .forEach(button => (button.onclick = () => mobileTab(button.dataset.musicTab)));
document
  .querySelectorAll('a[href="#add-title"]')
  .forEach(link => link.addEventListener('click', () => mobileTab('search')));
document
  .querySelectorAll('a[href="#queue-title"]')
  .forEach(link => link.addEventListener('click', () => mobileTab('queue')));
mobileLayout.addEventListener('change', () => {
  if (sheet.open) closePlayer();
  syncPortalMotion();
});
$('request-query').addEventListener('input', () => {
  ++searchVersion;
  searching = false;
  $('request-submit').disabled = adding;
  if (results.childElementCount) showSearchResults();
  $('request-feedback').textContent = '';
  updateSearchAction();
});
updateSearchAction();
showSearchResults();
syncPortalMotion();
