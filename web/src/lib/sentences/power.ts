// What the Power channel says, from Rhode Island Energy's outage report for Warren and Bristol.
// A regional total is not proof that a particular address has lost power, so the detail says so.
import type { Sentence } from './types';
import type { Json } from '../api';

export function powerSentence(report: Json, test = false): Sentence {
  const kicker = `${test ? 'Test view · ' : ''}Rhode Island Energy · Warren & Bristol`;
  if (!report?.available)
    return {
      field: 'neutral',
      kicker,
      headline: 'Power status is unavailable.',
      detail: 'The utility’s report could not be read. Check the official outage map.'
    };
  const count = Number(report.count) || 0;
  if (!count)
    return {
      field: 'calm',
      kicker,
      headline: 'The power is on.',
      detail: 'No outages reported in Warren or Bristol.'
    };
  const towns = (report.towns || [])
    .filter((t: Json) => t.count > 0)
    .map((t: Json) => `${t.name} ${t.count}`);
  return {
    field: count >= 500 ? 'problem' : 'attention',
    kicker,
    headline: `${count.toLocaleString()} ${count === 1 ? 'customer is' : 'customers are'} without power.`,
    detail: `${towns.length ? `${towns.join(', ')}. ` : ''}Markers show approximate locations, not individual homes.`
  };
}
