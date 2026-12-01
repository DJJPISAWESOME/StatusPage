// ESLint: catches real mistakes (undefined names, unused code, unreachable branches).
// Formatting is Prettier's job, so no style rules here.
import js from '@eslint/js';
import globals from 'globals';

export default [
  // web/ (the new Svelte UI) has its own ESLint config.
  { ignores: ['node_modules/**', 'artifacts/**', '.claude/**', 'server/target/**', 'web/**'] },
  js.configs.recommended,
  {
    files: ['public/**/*.js'],
    languageOptions: { sourceType: 'module', globals: globals.browser }
  },
  {
    files: ['src/**/*.js', 'functions/**/*.js'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        ...globals.serviceworker,
        WebSocketPair: 'readonly',
        WebSocketRequestResponsePair: 'readonly',
        HTMLRewriter: 'readonly'
      }
    }
  },
  {
    files: ['scripts/**/*.mjs', 'test/**/*.{js,mjs}', 'eslint.config.js'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node, ...globals.browser } }
  },
  {
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }]
    }
  }
];
