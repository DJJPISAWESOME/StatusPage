// What the News channel says. An actively exploited flaw in software you run comes first
// ("Chrome has a flaw that attackers are already using."), then a breaking story, then the
// newest vendor announcement.
import { kevItems, vendorGroups } from '../news';
import type { Sentence } from './types';
import type { Json } from '../api';

export interface NewsLead extends Sentence {
  /** A pill above the headline, e.g. "Patch now · in your stack". */
  pill: string;
}

export function newsSentence(news: Json, kev: Json): NewsLead {
  const exploited = kevItems(kev, 10).find(item => item.ours);
  if (exploited)
    return {
      field: 'problem',
      pill: 'Patch now · in your stack',
      kicker: 'CISA: exploited in the wild',
      headline: `${exploited.product || exploited.vendor} has a flaw that attackers are already using.`,
      detail: `${exploited.name || exploited.cveID}${exploited.dueDate ? ` · patch by ${exploited.dueDate}` : ''}.`
    };
  const breaking = news?.breaking?.[0];
  if (breaking)
    return {
      field: 'attention',
      pill: breaking.desk === 'local' ? 'Breaking · Rhode Island' : 'Breaking',
      kicker: breaking.source || 'Breaking news',
      headline: breaking.title,
      detail: breaking.summary || ''
    };
  const top = vendorGroups(news, 1)[0];
  if (top)
    return {
      field: 'neutral',
      pill: '',
      kicker: `${top.vendor} announced`,
      headline: top.items[0].title,
      detail: top.items[0].summary || ''
    };
  return {
    field: 'neutral',
    pill: '',
    kicker: 'The Signal Desk',
    headline: news ? 'A quiet news day.' : 'Loading the news…',
    detail: ''
  };
}
