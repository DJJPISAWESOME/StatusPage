// Starts the synthetic API (scripts/preview.mjs) for the browser tests. Run from the repository
// root (it serves fixtures and reads paths relative to it). A separate entry file gives the test
// server its own process name, so tools that stop "the preview" don't stop a running test suite.
await import('../../scripts/preview.mjs');
