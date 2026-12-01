// What the Network channel says, from networkVerdict() in public/network-board.js:
// "The network is fine.", "This building is offline.", "Keep an eye on the network."
import type { Sentence } from './types';
import type { Row } from '$legacy/network-board.js';

export function networkSentence(
  verdict: { tone: string; title: string; detail: string },
  rows: Row[],
  online = true
): Sentence {
  const latency = rows.find(r => r.label === 'Latency to Signal');
  const loss = rows.find(r => r.label === 'Packet loss');
  const measured =
    latency && latency.value !== '—'
      ? `${latency.value} to Signal${loss && loss.value !== '—' ? ` with ${loss.value} loss` : ''}.`
      : '';
  if (!online)
    return {
      field: 'problem',
      kicker: 'Problem here',
      headline: 'This building is offline.',
      detail: 'This display reports no connection. Check the switch and the circuit.'
    };
  switch (verdict.tone) {
    case 'ok':
      return {
        field: 'calm',
        kicker: 'Nothing to worry about',
        headline: 'The network is fine.',
        detail: [measured, 'Our networks announce normally and nothing is reported upstream.']
          .filter(Boolean)
          .join(' ')
      };
    case 'watch':
      return {
        field: 'attention',
        kicker: 'Working, with something to watch',
        headline: 'The network is working.',
        detail: `${verdict.detail}.`.replace(/\.\.$/, '.')
      };
    case 'bad':
      return {
        field: 'problem',
        kicker: 'Problem',
        headline: verdict.title.startsWith('Problem at this display')
          ? 'This building has a network problem.'
          : verdict.title.startsWith('Problem with our networks')
            ? 'Our network has a problem.'
            : 'There is a problem upstream.',
        detail: verdict.detail.split(' · ')[0] + '.'
      };
    default:
      return {
        field: 'neutral',
        kicker: 'Still measuring',
        headline: 'Checking the network…',
        detail: verdict.detail
      };
  }
}
