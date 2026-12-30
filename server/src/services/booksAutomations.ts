import { defineRecipe } from './people/engagement/automations.js';

// One delivery path for all four rules. The pre-existing Books digest owns
// its schedule and unread suppression. Do not start a second daily worker.
const daily = {
  module: 'accounting' as const, job: 'books.digest', when: 'Daily', channels: ['bell' as const],
};
export const booksRules = {
  overdue: defineRecipe({
    ...daily, key: 'overdue', group: 'Collections', defaultOn: true,
    sentence: 'Remind the sales team about overdue invoices with a balance.',
  }),
  payables: defineRecipe({
    ...daily, key: 'payables', group: 'Payments', defaultOn: true,
    sentence: 'Remind the purchasing team about bills and expenses due in the next seven days.',
  }),
  approvals: defineRecipe({
    ...daily, key: 'approvals', group: 'Approvals', defaultOn: false,
    sentence: 'Notify company administrators when approvals have waited at least {n} days.',
    n: { default: 2, min: 1, max: 30 },
  }),
  drafts: defineRecipe({
    ...daily, key: 'drafts', group: 'Invoicing', defaultOn: false,
    sentence: 'Notify company administrators about invoice drafts dated at least {n} days ago.',
    n: { default: 3, min: 1, max: 30 },
  }),
};
