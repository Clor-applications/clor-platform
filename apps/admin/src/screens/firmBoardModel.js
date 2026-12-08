/** Words and tags for the firm board (server: services/firmBoard.ts boardNeeds). */
import { dateOf } from './engagementsModel';

const KIND = {
  'task-overdue': { tag: 'Overdue', tone: 'danger' },
  'task-due': { tag: null },
  documents: { tag: null },
  decision: { tag: null },
  ending: { tag: null },
  waiting: { tag: null },
};

export const needTag = (n) => (KIND[n.kind]?.tag ? { label: KIND[n.kind].tag, tone: KIND[n.kind].tone } : null);

/** The short line under a need: when it is due, or what the firm can do. */
export function needWhen(n, now = Date.now()) {
  if (n.kind === 'task-overdue') return `Was due ${dateOf(n.due)}`;
  if (n.kind === 'task-due') return `Due ${dateOf(n.due)}`;
  if (n.kind === 'ending') return `Ends ${dateOf(n.due)}`;
  if (n.kind === 'documents') return 'Remind the client, or share the list again';
  if (n.kind === 'decision') return 'The client approves or declines it';
  if (n.kind === 'waiting') return 'The client approves it from CLOR';
  return '';
}

export const docsWords = (d) => (d.total ? `${d.shared} of ${d.total} shared` : 'None asked');
