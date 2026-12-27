import { SELLABLE_APP_CODES } from '../../constants/appCatalog.js';
import { publishedBook } from '../pricing/books.js';
import { fromBookPlan } from '../pricing/deals.js';
import type { PlanData } from '../pricing/engine.js';

// Internal quotes may include plans hidden on clor.in. Apply the same app and
// period checks when listing plans, calculating a quote and loading Overview.
export const demoPlans = (plans: PlanData[]) => plans
  .filter(p => p.apps.length && p.apps.every(app => SELLABLE_APP_CODES.includes(app)))
  .map(fromBookPlan)
  .filter(p => p.monthly || p.yearly);

export async function demoPricingStatus() {
  try {
    const book = await publishedBook();
    if (!book) return 'NO_BOOK';
    return demoPlans(book.plans).length ? 'READY' : 'NO_PLANS';
  } catch {
    // Keep customer follow-ups available if the price book cannot be read.
    return 'UNAVAILABLE';
  }
}
