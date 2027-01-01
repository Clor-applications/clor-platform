import type { EditorialJob } from './marketingQuestions.js';
import { createHash } from 'node:crypto';
import { addDays } from '../../utils/istDate.js';
import { weeklyMarketingPlan } from './marketingPlan.js';

// Match the claims in packages/platform/clorKnowledge.js. Examples are fictional.
// Keep the copy independent of customer records and unpublished pricing.
type Topic = {
  topic: EditorialJob['topic']; insight: string; question: string; search: string; title: string; hook: string; example: string; steps: string[]; proof: string; demo: string;
};
const topics: Record<ReturnType<typeof weeklyMarketingPlan>['product'], Topic[]> = {
  Books: [{
    topic: 'receipts', insight: 'A matching total is a clue. Before allocating the receipt, check whether it covers more than one invoice, includes a deduction or belongs to another branch. Note the reference so the next person can trace your decision.',
    question: 'When a receipt covers two invoices, where does your team record the split?',
    search: 'bank reconciliation software', title: 'One receipt, two invoices',
    hook: 'A client pays ₹15,000. Neither open invoice is for ₹15,000. What would you check first?',
    example: 'One invoice is for ₹9,000 and the other is for ₹6,000. The total matches, but the payer still needs to confirm the split.',
    steps: ['Check the bank reference and payer.', 'Match the remittance advice to both invoices.', 'Review the balance before closing the entry.'],
    proof: 'CLOR Books brings receipts, bank reconciliation and financial reports into the same accounting workflow.',
    demo: 'reconcile a sample receipt',
  }, {
    topic: 'balances', insight: 'Two systems can show the same total and still disagree on individual suppliers. Pick one debit balance and one credit balance, then trace both back to the closing report before importing the rest.',
    question: 'Which report would you compare first after a migration?',
    search: 'Tally opening balance import', title: 'Moving books at month end',
    hook: 'Would you move a year of accounts before testing one opening balance?',
    example: 'Start with a test company and one supplier. A balance on the wrong side of the ledger changes the very first report.',
    steps: ['Pick a cut-off date with your accountant.', 'Test the masters and opening balances.', 'Compare the trial balances on both sides.'],
    proof: 'CLOR Books supports importing masters and opening balances from Tally. Confirm historical voucher coverage separately.',
    demo: 'check an opening balance import',
  }],
  Payroll: [{
    topic: 'adjustment', insight: 'The first question is whether the pay run is still open. If it has been locked, record the original period and explain the adjustment in the period where it will appear. That gives the employee a clear answer when the two payslips look different.',
    question: 'How do you explain a correction that appears on the next payslip?',
    search: 'payroll adjustments', title: 'A correction after payday',
    hook: 'A reimbursement arrives just after payroll is locked. What happens to the payslip?',
    example: 'An employee submits an approved expense a day late. The payroll team needs to show where the correction went.',
    steps: ['Check the approved amount and pay period.', 'Review the adjustment in the next run.', 'Explain the difference to the employee.'],
    proof: 'In CLOR Payroll, corrections to a locked run go into the next run as adjustments. Issued payslips stay unchanged.',
    demo: 'review a sample payroll adjustment',
  }, {
    topic: 'journal', insight: 'A journal can balance and still post to the wrong expense head. Ask finance to check one earnings line and one deduction against the approved payroll before accepting the full journal.',
    question: 'Who checks the payroll journal after it reaches finance?',
    search: 'payroll journal export', title: 'From payroll to the ledger',
    hook: 'Payroll is approved. Can finance trace the journal back to the same totals?',
    example: 'Two ledger names differ by a single word. Checking the destination before importing can save a second round of work.',
    steps: ['Start with an approved pay run.', 'Check the destination ledger names.', 'Compare the voucher totals with payroll.'],
    proof: 'CLOR Payroll can export a payroll journal as Tally XML from an approved pay run.',
    demo: 'export a sample payroll journal',
  }],
  Attendance: [{
    topic: 'missing', insight: 'Start at the reader. Check whether several people on the same shift are missing punches. If they are, look for a connection issue before asking everyone to submit corrections.',
    question: 'How do you distinguish a missing punch from a delayed sync?',
    search: 'employee attendance corrections', title: 'A missing punch before close',
    hook: 'The shift ended at six. Why is the attendance record still blank?',
    example: 'The employee used a reader that lost its connection. A delayed punch and a missed shift need different answers.',
    steps: ['Check when the reader last connected.', 'Compare the device clock and queued punches.', 'Review exceptions before closing the month.'],
    proof: 'CLOR Attendance brings reader and phone punches, shifts and corrections together. Closing the month passes paid days to CLOR Payroll.',
    demo: 'review an attendance exception',
  }, {
    topic: 'site', insight: 'A location flag tells you where a phone was used. The shift assignment tells you where the employee was expected to be. Compare both before making a correction, especially when the workday starts at a client site.',
    question: 'What does your manager check before approving a field punch?',
    search: 'mobile attendance tracking', title: 'A punch outside the site',
    hook: 'A technician starts the day at a customer site. Who checks the first punch?',
    example: 'The technician is on time but outside the usual office boundary. The manager needs the assignment details before approving it.',
    steps: ['Check the site assigned for the shift.', 'Review the outside-site punch.', 'Confirm the exception with the manager.'],
    proof: 'CLOR Attendance checks phone punches against work sites. A manager can review and approve an outside-site punch.',
    demo: 'review a field team punch',
  }],
  People: [{
    topic: 'joining', insight: 'Try a quick handover test. Pick a task and ask who will confirm it is finished. If two people give different answers, add an owner and a due date to the checklist before the employee arrives.',
    question: 'Which joining task is easiest to miss on day one?',
    search: 'employee onboarding checklist', title: 'Ready for the first morning',
    hook: 'A new hire starts on Monday. Which task still has no owner?',
    example: 'HR has the joining documents, but the manager thinks someone else arranged access. A short handover makes that gap visible.',
    steps: ['List the documents needed for joining.', 'Name the owner of each open task.', 'Check employee access on day one.'],
    proof: 'CLOR People manages employee records, documents, joining checklists and employee access by phone.',
    demo: 'walk through a joining checklist',
  }, {
    topic: 'import', insight: 'Take a sample containing two similar names and one recent joiner. Review the identifier, joining date and reporting manager on each row. A correct total alone cannot tell you if the right person has the right details.',
    question: 'What do you check first when an employee spreadsheet has two similar names?',
    search: 'employee data import', title: 'Before the employee import',
    hook: 'Two employees share a name. How will you tell their rows apart?',
    example: 'A spreadsheet sorted by first name can hide a duplicate. Start with a small sample and check it against your source.',
    steps: ['Check for duplicate employee identifiers.', 'Compare a sample with the import preview.', 'Confirm the record count after saving.'],
    proof: 'CLOR People supports spreadsheet imports with a preview before saving employee records.',
    demo: 'preview an employee import',
  }],
};

export function campaignWeek(monday: string) {
  const { product, audience } = weeklyMarketingPlan(new Date(monday));
  const cycle = Math.floor((Date.parse(monday) - Date.UTC(1970, 0, 5)) / (28 * 86400000));
  const topic = topics[product][cycle % 2];
  const { title, search, hook, example, steps, proof, demo, question, insight } = topic;
  const name = 'CLOR ' + product;
  const tag = 'clor-team-' + product.toLowerCase() + '-' + monday;
  const checklist = steps.map((step, i) => (i + 1) + '. ' + step).join('\n');
  const ask = 'See how to ' + demo + ' in a ' + name + ' demo.';
  const sourcePage = 'https://clor.in/products/' + product.toLowerCase();
  const card = { title, steps, name };
  function task(offset: number, role: string, format: string, source: string, medium: string,
    body: string, review: string, graphic?: typeof card) {
    const link = 'https://clor.in/demo?' + new URLSearchParams({ utm_source: source, utm_medium: medium, utm_campaign: tag });
    const text = body + '\n\n' + link;
    const asset = { date: addDays(monday, offset), role, format, source, text, review, graphic };
    return { ...asset, version: createHash('sha256').update(JSON.stringify(asset)).digest('hex') };
  }
  const items = [
    task(0, 'SEO editor', 'Search article', 'blog', 'organic',
      [title + ' | ' + name, hook + ' ' + example, 'What to look for', insight, 'Three checks to try', checklist, proof, ask].join('\n\n'),
      'Suggested search phrase “' + search + '”. Check existing pages for duplicate coverage and link to the product page.'),
    task(0, 'Conversion writer', 'Landing page', 'landing', 'website',
      [title, hook, proof, 'In the walkthrough', checklist, 'Bring a process question. We’ll use sample records.', 'Request a demo'].join('\n\n'),
      'Test the demo button and mobile form with sample data before publishing.'),
    task(1, 'Social writer', 'LinkedIn post', 'linkedin', 'social',
      [hook, example, 'Here’s our three-step check.', checklist, question, ask].join('\n\n'),
      'Review the example and tagged link. Pair with the checklist graphic.'),
    task(2, 'Designer', 'Checklist graphic', 'instagram', 'social',
      [title, checklist, proof, ask].join('\n\n'),
      'Use the caption as alt text and put the tracked link in the profile or story.', card),
    task(3, 'Video producer', 'YouTube Short', 'youtube', 'video',
      ['0–5s · Open on the question\n' + hook, '5–15s · Show an example with fictional data\n' + example,
        '15–30s · Reveal each step as you say it\n' + checklist, '30–40s · Close on the product name\n' + ask,
        'Description\n' + proof].join('\n\n'),
      'Record only sample screens. Check captions and spoken product names.'),
    task(4, 'Email marketer', 'Opt-in email', 'email', 'email',
      ['Subject: ' + title, 'Hello,', question, insight, proof, ask, 'The CLOR team'].join('\n\n'),
      'Use only opted-in recipients. Verify suppression lists and add a working unsubscribe link in your email service.'),
    task(4, 'Paid search specialist', 'Search ad brief', 'google', 'cpc',
      ['Search phrase · ' + search, 'Headline A · ' + name + ' Demo', 'Headline B · ' + title,
        'Description · ' + ask, 'Exclude unrelated searches for jobs, courses and exam answers.', 'Destination'].join('\n\n'),
      'Planning only. Confirm targeting, destination, budget and a separate spend approval before running ads.'),
    task(5, 'Community manager', 'Discussion and reply', 'community', 'referral',
      ['Discussion\nI work with CLOR. ' + question, 'Follow-up if asked\n' + insight,
        'If someone requests a walkthrough\n' + ask].join('\n\n'),
      'Check group rules and disclose your CLOR role. Keep private records out of replies.'),
  ];
  return { monday, product, audience, title, tag, sourcePage, topic: topic.topic, hook, search, objective: 'Help ' + audience.toLowerCase().replace('hr ', 'HR ') +
    ' ' + demo + ' and invite them to a demo.', items };
}
