import { normalizeDB } from '../data/db';
import { recordLocalActivities } from './localDocumentActivity';

/**
 * Work out the books after an update.
 *
 * An updater that changed nothing hands back the same object, and that object
 * is kept. Normalising it anyway made new books on every call, so an effect
 * that writes "only if something changed" (the expense TDS check) ran again on
 * its own write, forever.
 */
export const booksAfterUpdate = (prev, nextOrUpdater, actor) => {
  const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
  if (next === prev) return prev;
  return normalizeDB(recordLocalActivities(prev, next, actor));
};
