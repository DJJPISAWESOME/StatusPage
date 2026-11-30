// Updates Signal in place after a deploy, without reloading the page, so the radio keeps playing.
//
// The new page's markup replaces the old one around the same <audio> element, which is moved in
// a single task so it never stops. The new code then loads from /v/<version>/: a fresh address,
// so the browser cannot reuse the old modules it already has. The server answers /v/<any>/<file>.js
// with the current /<file>.js (the Worker, the Pages Function in functions/v/, and the local
// preview all do). If anything fails, the caller falls back to a normal reload.
const sameAddress = href => new URL(href, location.href).pathname;

function loaded(link, ms = 8000) {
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

export async function hotSwap({
  version,
  retire,
  handoff = {},
  doc = document,
  fetcher = (...args) => globalThis.fetch(...args),
  load = url => import(url)
}) {
  if (!/^[\w.-]{1,40}$/.test(String(version))) throw Error('Unknown version');
  const base = `/v/${version}/`;
  const [page, entry] = await Promise.all([
    fetcher('/', { cache: 'no-store' }),
    fetcher(`${base}app.js`, { method: 'HEAD', cache: 'no-store' })
  ]);
  // A static host without the /v/ route answers with its HTML fallback page, not a module.
  if (!page.ok || !entry.ok || !/javascript/.test(entry.headers.get('content-type') || ''))
    throw Error('The new version is not available');
  const next = new DOMParser().parseFromString(await page.text(), 'text/html');
  const audio = doc.getElementById('audio');
  if (!audio || !next.getElementById('audio') || !next.querySelector('script[type=module][src]'))
    throw Error('Unexpected page');

  // New styles load beside the old ones first, so the new markup is never shown unstyled.
  const oldStyles = [...doc.head.querySelectorAll('link[rel=stylesheet]')];
  const boardOn = oldStyles.some(link => link.hasAttribute('data-board-css') && link.media === 'all');
  const newStyles = [...next.head.querySelectorAll('link[rel=stylesheet]')].map(source => {
    const link = doc.importNode(source, true);
    link.href = `${sameAddress(source.getAttribute('href'))}?v=${encodeURIComponent(version)}`;
    if (link.hasAttribute('data-board-css') && boardOn) link.media = 'all';
    return link;
  });
  // The new modules download in parallel while the styles load, under the new address.
  const preloads = [...next.head.querySelectorAll('link[rel=modulepreload]')].map(source => {
    const link = doc.createElement('link');
    link.rel = 'modulepreload';
    link.href = `${base}${sameAddress(source.getAttribute('href')).replace(/^\//, '')}`;
    return link;
  });
  doc.head.append(...newStyles, ...preloads);
  await Promise.all([...newStyles, ...preloads].map(link => loaded(link)));

  // From here the old copy is retired; everything below runs in one task until the import.
  retire();
  const body = doc.importNode(next.body, true);
  body.querySelector('#audio').replaceWith(audio);
  for (const { name } of [...doc.body.attributes]) doc.body.removeAttribute(name);
  for (const { name, value } of [...body.attributes]) doc.body.setAttribute(name, value);
  doc.body.replaceChildren(...body.childNodes);
  oldStyles.forEach(link => link.remove());
  doc.head.querySelectorAll('link[rel=modulepreload]').forEach(link => link.remove());
  doc.title = next.title || doc.title;
  globalThis.__signalHandoff = handoff;
  await load(`${base}app.js`);
}
