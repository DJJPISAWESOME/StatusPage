// Entry point. It registers how to start this version (globalThis.__signalStart) so a hot swap
// can mount it in place of the running one, and starts it right away on a normal page load.
import { mount, unmount } from 'svelte';
import App from './App.svelte';
import { renewLifetime, retire } from '$lib/lifetime';
import type { Start } from '$lib/hot-swap';
// Instrument Sans, bundled with the app so fonts load from our own origin (CSP font-src 'self').
import '@fontsource-variable/instrument-sans/standard.css';
import './styles/tokens.css';
import './styles/base.css';

const start: Start = handoff => {
  renewLifetime();
  const app = mount(App, { target: document.getElementById('app')!, props: { handoff } });
  return {
    async stop() {
      retire();
      await unmount(app);
    }
  };
};

globalThis.__signalStart = start;
if (!globalThis.__signalSwapping) globalThis.__signalApp = start();
