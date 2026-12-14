// Preloaded into the preview server for the visual tests (node --import): every fixture is built at one
// fixed moment, so "open 40 min" and the forecast hours read the same on every run.
const fixed = Date.parse(process.env.FREEZE_TIME || '2026-03-12T15:00:00Z');
const Real = Date;
globalThis.Date = class extends Real {
  constructor(...args) {
    if (args.length) super(...args);
    else super(fixed);
  }
  static now() {
    return fixed;
  }
};
