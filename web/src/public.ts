// The public status page's entry (public.html). Follows the device's light or dark setting.
import { mount } from 'svelte';
import PublicPage from './public/PublicPage.svelte';
import '@fontsource-variable/instrument-sans/standard.css';
import './styles/tokens.css';
import './styles/base.css';

const dark = matchMedia('(prefers-color-scheme: dark)');
const theme = () => document.documentElement.setAttribute('data-theme', dark.matches ? 'dark' : 'light');
theme();
dark.addEventListener('change', theme);
mount(PublicPage, { target: document.getElementById('public')! });
