// The board's rotation engine: one small state machine that knows which channel and page are on screen
// and when to turn. Channels only describe themselves ({ id, pages, pageMs, visible }); nothing else keeps
// a timer or a deadline. It is pure (time is passed in), so every rule here is covered by unit tests.
export const MIN_PAGE_MS = 15_000;
export const MAX_PAGE_MS = 90_000;

/** A channel's dwell time is pages × pageMs. This picks pageMs so a channel with few pages is not left up forever. */
export const pageMsFor = (pages, targetMs = 180_000) =>
  Math.min(MAX_PAGE_MS, Math.max(MIN_PAGE_MS, Math.round(targetMs / Math.max(1, pages))));

export function createRotation({ channels, now = () => Date.now() }) {
  let id = null,
    page = 0,
    pageStart = 0,
    locked = null;
  const find = cid => channels().find(c => c.id === cid);
  const shown = () => channels().filter(c => c.visible !== false);
  const pagesOf = c => Math.max(1, c?.pages ?? 1);
  // A channel that disappeared (power, once the outage ends) or lost pages is corrected before anything else.
  function sync(t) {
    const here = find(id);
    if (!here || here.visible === false) {
      id = shown()[0]?.id ?? null;
      page = 0;
      pageStart = t;
    } else if (page >= pagesOf(here)) page = pagesOf(here) - 1;
  }
  const enter = (cid, p, t) => {
    id = cid;
    page = p;
    pageStart = t;
  };
  function view(t = now()) {
    sync(t);
    const c = find(id);
    if (!c) return { id: null, page: 0, pages: 0, pageMs: 0, elapsedMs: 0, remainingMs: 0, locked: false };
    const inPage = Math.min(c.pageMs, Math.max(0, t - pageStart));
    return {
      id,
      page,
      pages: pagesOf(c),
      pageMs: c.pageMs,
      elapsedMs: page * c.pageMs + inPage,
      remainingMs: Math.max(0, (pagesOf(c) - page) * c.pageMs - inPage),
      locked: locked === id
    };
  }
  function next(t = now()) {
    sync(t);
    const list = shown();
    if (!list.length) return null;
    const target = list[(list.findIndex(c => c.id === id) + 1) % list.length];
    enter(target.id, 0, t);
    return target.id;
  }
  return {
    view,
    next,
    get id() {
      return view().id;
    },
    get page() {
      return view().page;
    },
    /** Starts on a channel (default: the first one shown). */
    start(cid, t = now()) {
      locked = null;
      enter(cid && find(cid) ? cid : (shown()[0]?.id ?? null), 0, t);
    },
    /** Jumps to a channel and page, restarting that page's time. */
    go(cid, p = 0, t = now()) {
      const c = find(cid);
      if (!c) return false;
      enter(cid, Math.max(0, Math.min(pagesOf(c) - 1, p)), t);
      return true;
    },
    /** Moves to another page of the current channel; `wrap` goes round instead of stopping at the ends. */
    turn(direction = 1, { wrap = false } = {}, t = now()) {
      const v = view(t);
      if (!v.id) return false;
      let p = v.page + direction;
      p = wrap ? (p + v.pages) % v.pages : Math.max(0, Math.min(v.pages - 1, p));
      if (p === v.page) return false;
      enter(id, p, t);
      return true;
    },
    /** While locked, the rotation wraps round inside this channel instead of moving on (incident mode). */
    lock(cid) {
      locked = cid;
    },
    unlock() {
      locked = null;
    },
    /** Advances time. Returns 'page', 'channel' or null, so the caller knows what to redraw. */
    tick(t = now()) {
      const v = view(t);
      if (!v.id || t - pageStart < v.pageMs) return null;
      if (page + 1 < v.pages) {
        enter(id, page + 1, t);
        return 'page';
      }
      if (locked === id) {
        enter(id, 0, t);
        return 'page';
      }
      return next(t) === v.id ? 'page' : 'channel';
    },
    /** Fill (0 to 1) of each page segment of a channel, for the progress bars. */
    progress(cid, t = now()) {
      const c = find(cid),
        v = view(t);
      if (!c) return [];
      return Array.from({ length: pagesOf(c) }, (_, i) =>
        cid !== v.id ? 0 : Math.max(0, Math.min(1, (v.elapsedMs - i * c.pageMs) / c.pageMs))
      );
    }
  };
}
