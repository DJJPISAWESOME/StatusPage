// Svelte 5 with runes everywhere. Component CSS is emitted as files (never injected <style>), so
// the built app runs under the CSP's style-src 'self'.
export default {
  compilerOptions: { runes: true, css: 'external' }
};
