// Hot swap (public/hot-swap.js): /v/<version>/<module>.js is the current /<module>.js, so a page
// updating in place loads every module afresh. Pages serves it from its own static files; this
// runs only while open pages update after a deploy (about 30 requests per page).
const VERSIONED = /^\/v\/[\w.-]{1,40}\/([a-z0-9-]+\.js)$/;
export function onRequest({ request, env }) {
  const url = new URL(request.url);
  const match = url.pathname.match(VERSIONED);
  if (!match) return new Response('Not found', { status: 404 });
  return env.ASSETS.fetch(new Request(new URL(`/${match[1]}`, url), request));
}
