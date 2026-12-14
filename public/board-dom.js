// Small helpers every board channel shares.
import { weatherInfo } from './weather-icons.js';
export const $ = id => document.getElementById(id);
export const names = {
  operational: 'Operational',
  degraded: 'Degraded',
  outage: 'Outage',
  maintenance: 'Maintenance',
  unknown: 'Unconfirmed'
};
export const STATUS_ICON = { outage: '!', degraded: '!', maintenance: '↻', unknown: '?', operational: '✓' };
export const node = (tag, className, value) => {
  const element = document.createElement(tag);
  element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
};
export const number = (value, suffix = '') =>
  Number.isFinite(value) ? `${Math.round(value)}${suffix}` : '—';
export const condition = code => weatherInfo(code).label;
export const sentence = value => (value ? value[0].toUpperCase() + value.slice(1) : '');
export const duration = ms =>
  ms >= 3600000 ? `≈ ${Math.round(ms / 3600000)} h` : `≈ ${Math.max(1, Math.round(ms / 60000))} min`;
