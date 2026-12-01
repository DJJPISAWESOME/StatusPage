// Every Board page (and the dashboard's top band) says one thing in plain language: a short
// kicker, a headline of at most two lines, and a sentence of detail. The field colour is the state.
export type Field = 'calm' | 'attention' | 'problem' | 'neutral';

export interface Sentence {
  field: Field;
  kicker: string;
  headline: string;
  detail: string;
}

/** "A", "A and B", "A, B and C". */
export function list(names: string[]): string {
  if (names.length <= 1) return names[0] || '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** "is" or "are" for a list of names. */
export const verb = (names: string[], one: string, many: string): string => (names.length === 1 ? one : many);

/** A soft card: a label, a big value and a short note. */
export interface Card {
  label: string;
  value: string;
  note?: string;
  tone?: string;
}
