// ESLint for the new UI: real mistakes (undefined names, unused code, Svelte misuse), no style
// rules. Formatting is Prettier's job.
import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import svelteConfig from './svelte.config.js';

export default ts.config(
  { ignores: ['dist/**', 'node_modules/**', 'test-results/**', 'playwright-report/**'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } }
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { parser: ts.parser, extraFileExtensions: ['.svelte'], svelteConfig } }
  },
  {
    rules: {
      // API data is untyped JSON (see src/legacy.d.ts); `any` is deliberate there.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      // Links here are external (target=_blank) or same-page anchors, not SvelteKit routes.
      'svelte/no-navigation-without-resolve': 'off',
      // Maps, Sets and Dates here are private bookkeeping or one-off values, not reactive state
      // (reactive state is $state / $derived).
      'svelte/prefer-svelte-reactivity': 'off'
    }
  }
);
