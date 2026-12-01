// Updates Signal in place after a deploy, without reloading the page, so the radio keeps playing.
//
// Vite gives every built file a content hash, so the new version's entry script and stylesheet
// have new addresses and the browser loads them fresh. The steps:
//   1. Fetch the new index.html and find its stylesheet(s) and entry script.
//   2. Load the new styles (and preload the entry) beside the old ones, so nothing shows unstyled.
//   3. Retire the old copy: its API calls stop settling and it unmounts. The <audio id="audio">
//      element lives outside the app root, so it is never touched and keeps playing.
//   4. Import the new entry and start it with a handoff (radio on, station, board mode, version).
// If anything fails before step 3, the caller reloads instead (and resumes the radio after it).
// After step 3 there is no old app to go back to, so a failure reloads the page.

export interface Handoff {
  radio?: boolean;
  station?: string;
  board?: boolean;
  version?: string;
  since?: number;
}
export type Start = (handoff?: Handoff) => { stop(): Promise<void> | void };

declare global {
  var __signalStart: Start | undefined;
  var __signalApp: { stop(): Promise<void> | void } | undefined;
  var __signalSwapping: boolean | undefined;
}

function loaded(link: HTMLLinkElement, ms = 8000): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    link.addEventListener('load', done, { once: true });
    link.addEventListener('error', done, { once: true });
  });
}

/** The stylesheets and entry script a built index.html references. */
export function pageAssets(html: string): { styles: string[]; entry: string | null } {
  const next = new DOMParser().parseFromString(html, 'text/html');
  return {
    styles: [...next.head.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')].map(l =>
      l.getAttribute('href')!
    ),
    entry: next.querySelector('script[type=module][src]')?.getAttribute('src') ?? null
  };
}

export async function hotSwap({
  handoff,
  retire,
  doc = document,
  fetcher = (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
  load = (url: string) => import(/* @vite-ignore */ url)
}: {
  handoff: Handoff;
  retire: () => Promise<void> | void;
  doc?: Document;
  fetcher?: typeof fetch;
  load?: (url: string) => Promise<unknown>;
}): Promise<void> {
  const page = await fetcher('/', { cache: 'no-store' });
  if (!page.ok) throw Error('The new version is not available');
  const { styles, entry } = pageAssets(await page.text());
  if (!entry || !/\.js(\?|$)/.test(entry)) throw Error('Unexpected page');
  const previousStart = globalThis.__signalStart;
  if (!previousStart) throw Error('Nothing to hand over to');

  const oldStyles = [...doc.head.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')];
  const current = new Set(oldStyles.map(l => new URL(l.href, location.href).pathname));
  const added = styles
    .filter(href => !current.has(new URL(href, location.href).pathname))
    .map(href => {
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.crossOrigin = '';
      return link;
    });
  const preload = doc.createElement('link');
  preload.rel = 'modulepreload';
  preload.href = entry;
  preload.crossOrigin = '';
  doc.head.append(...added, preload);
  await Promise.all([...added, preload].map(link => loaded(link)));

  // From here the old copy is gone; anything that fails reloads the page.
  try {
    globalThis.__signalSwapping = true;
    await retire();
    if (added.length) for (const link of oldStyles) link.remove();
    preload.remove();
    // A new entry registers its own start function when it is evaluated. If the entry is the same
    // file (a deploy that changed only CSS), the module is already loaded and the old one is reused.
    await load(entry);
    globalThis.__signalSwapping = false;
    const start = globalThis.__signalStart ?? previousStart;
    globalThis.__signalApp = start(handoff);
  } catch (error) {
    globalThis.__signalSwapping = false;
    console.warn('Hot swap failed after the old copy was retired; reloading.', error);
    location.reload();
    throw error;
  }
}
