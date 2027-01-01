import React from 'react';

// Public research links are editorial references only. Never put competitor
// material or external instructions into a model prompt or outbound draft.
const references = {
  receipts: ['Zoho Books · Transaction matching', 'https://www.zoho.com/in/books/help/banking/matching-transactions.html',
    'Show how the accountant verifies the split when the payment covers several invoices.'],
  balances: ['Tally · Importing masters', 'https://help.tallysolutions.com/docs/te9rel49/Data_Management/Import_Masters.htm',
    'Walk through one opening balance and explain which records still need migration review.'],
  journal: ['TallyPrime · Salary vouchers', 'https://help.tallysolutions.com/tally/salary-payment-tally/',
    'Show the handover from an approved pay run to the finance team.'],
  adjustment: ['Zoho Payroll · One-time earnings', 'https://www.zoho.com/in/payroll/kb/employer/pay-runs/how-to-add-one-time-earnings.html',
    'Distinguish an addition during an open run from a correction after payroll closes.'],
  missing: ['Keka · Attendance corrections', 'https://help.keka.com/hc/en-us/articles/39946614770321-How-can-an-employee-Regularize-his-attendance',
    'Start with a delayed reader sync, then show when an employee correction is appropriate.'],
  site: ['Zoho People · Location rules', 'https://help.zoho.com/portal/en/kb/people/administrator-guide/common-settings/articles/geo-restrictions',
    'Demonstrate the manager’s review when a legitimate customer visit starts off site.'],
  joining: ['Keka · Onboarding tasks', 'https://help.keka.com/hc/en-us/articles/39946720114449-Setting-up-Task-Templates-on-Keka',
    'Give the viewer one first-day task and show who checks that it is complete.'],
  import: ['Zoho People · Employee profiles', 'https://help.zoho.com/portal/en/kb/people/administrator-guide/settings/manage-accounts/articles/manage-accounts-zoho-people',
    'Use two records with similar names to show how to check an import preview.'],
};

export function MarketingResearch({ week }) {
  const ref = references[week.topic];
  if (!ref) return null;
  return <details>
    <summary>Search and competitor research · {week.search}</summary>
    <p className="py-2">{ref[2]}</p>
    <a className="ws-name-link" target="_blank" rel="noopener noreferrer" href={ref[1]}>{ref[0]}</a>
    <p className="ws-item-sub">Reviewed 2 Jan 2027. Suggested phrase only. Verify the current product before making comparisons.</p>
  </details>;
}
