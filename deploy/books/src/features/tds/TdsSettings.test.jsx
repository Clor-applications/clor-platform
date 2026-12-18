import { useEffect, useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import TdsSettings from './TdsSettings';
import { subscribeToasts } from '../../components/ui/notify';

// Exercise the default profile, the e-filing view, and the separate Rates screen.

const COMPANY = {
  id: 1,
  name: 'Neev Steels',
  profile: { taxCompliances: { tds: { enabled: true, tan: 'BLRN12345F' } } },
};

const db0 = {
  companies: [COMPANY],
  accountGroups: [
    { id: 30, companyId: 1, name: 'Statutory Payables', parentGroupId: null },
    { id: 31, companyId: 1, name: 'TDS Payable', parentGroupId: 30 },
    { id: 32, companyId: 1, name: 'Statutory Receivables', parentGroupId: null },
    { id: 33, companyId: 1, name: 'TDS Receivable', parentGroupId: 32 },
  ],
  chartOfAccounts: [
    { id: 201, companyId: 1, name: 'TDS Payable - Contractor', groupId: 31, tdsNatureCode: 'CONTRACTOR_SUB_CONTRACTOR' },
    { id: 202, companyId: 1, name: 'TDS Receivable - Contractor', groupId: 33, tdsNatureCode: 'CONTRACTOR_SUB_CONTRACTOR' },
  ],
  vendors: [
    { id: 9, companyId: 1, name: 'Steel Supply Co', tdsApplicable: true, tdsNatureCode: 'CONTRACTOR_SUB_CONTRACTOR', pan: '' },
  ],
  customers: [],
  tdsTransactions: [],
};

const latest = { db: db0 };
const Host = ({ sectionsOnly = false }) => {
  const [db, setDb] = useState(db0);
  useEffect(() => {
    latest.db = db;
  }, [db]);
  const company = db.companies.find((c) => c.id === 1);
  return (
    <TdsSettings
      db={db}
      setDb={(next) => setDb((prev) => (typeof next === 'function' ? next(prev) : next))}
      currentCompany={company}
      sectionsOnly={sectionsOnly}
    />
  );
};

describe('the configuration page', () => {
  beforeEach(() => {
    latest.db = db0;
  });

  it('opens on the profile and switches to e-filing details', async () => {
    const user = userEvent.setup();
    render(<Host />);
    expect(screen.getByRole('heading', { name: 'TDS Profile' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Enable TDS for this company' })).toBeChecked();
    expect(screen.getByRole('heading', { name: 'Defaults & Mapping' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Responsible Person')).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: 'TDS view' }), 'filing');
    expect(screen.getByRole('heading', { name: 'E-Filing Details' })).toBeInTheDocument();
    for (const label of ['Responsible Person', 'Designation', 'PAN', 'Email', 'Phone']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });

  it('shows the registration details and defaults, with the financial year shown as a reference', () => {
    render(<Host />);
    expect(screen.getByLabelText('TAN')).toHaveValue('BLRN12345F');
    expect(screen.getByLabelText('Deductor Name')).toHaveValue(COMPANY.name);
    expect(screen.getByLabelText('Deductor Type')).toBeInTheDocument();
    expect(screen.getByText('Financial Year').parentElement).toHaveTextContent(/\d{4}/);
    expect(screen.queryByLabelText('Financial Year')).toBeNull();
    expect(screen.getByLabelText('Default Nature')).toBeInTheDocument();
  });

  it('lists statutory rates and thresholds on the dedicated Sections screen', () => {
    render(<Host sectionsOnly />);
    expect(screen.getByRole('heading', { name: 'TDS Sections' })).toBeInTheDocument();
    const table = screen.getByRole('table');
    for (const title of ['Section', 'Rate (%)', 'Threshold Limit (₹)']) {
      expect(within(table).getByRole('columnheader', { name: title })).toBeInTheDocument();
    }
    expect(within(table).getAllByRole('row').length).toBeGreaterThan(1);
    expect(within(table).queryAllByRole('textbox')).toHaveLength(0);
    expect(within(table).queryAllByRole('spinbutton')).toHaveLength(0);
  });

  it('offers payable and receivable ledgers in their matching fields', () => {
    render(<Host />);
    const payable = within(screen.getByLabelText('Default Payable Ledger'));
    const receivable = within(screen.getByLabelText('Default Receivable Ledger'));
    expect(payable.getByRole('option', { name: 'TDS Payable - Contractor' })).toHaveValue('201');
    expect(payable.queryByRole('option', { name: 'TDS Receivable - Contractor' })).toBeNull();
    expect(receivable.getByRole('option', { name: 'TDS Receivable - Contractor' })).toHaveValue('202');
    expect(receivable.queryByRole('option', { name: 'TDS Payable - Contractor' })).toBeNull();
  });

  it('saves the profile onto the company, defaults included', async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.selectOptions(screen.getByLabelText('Default Payable Ledger'), '201');
    await user.selectOptions(screen.getByLabelText('Default Nature'), 'CONTRACTOR_SUB_CONTRACTOR');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    const tds = latest.db.companies[0].profile.taxCompliances.tds;
    expect(tds).toMatchObject({
      enabled: true,
      tan: 'BLRN12345F',
      defaultPayableLedgerId: '201',
      defaultNatureCode: 'CONTRACTOR_SUB_CONTRACTOR',
    });
  });

  it('refuses to enable TDS without a real TAN', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const tan = screen.getByLabelText('TAN');
    await user.clear(tan);
    await user.type(tan, 'NOT-A-TAN');
    let toast;
    const unsubscribe = subscribeToasts((message) => { toast = message; });
    try {
      await user.click(screen.getByRole('button', { name: 'Save' }));
      expect(toast).toMatchObject({ kind: 'error', message: 'Enter a valid TAN to enable TDS.' });
      expect(latest.db.companies[0].profile.taxCompliances.tds.tan).toBe('BLRN12345F');
    } finally {
      unsubscribe();
    }
  });
});

describe('the rates list under Masters', () => {
  it('opens the section table from Masters', () => {
    render(<TdsSettings db={db0} setDb={() => {}} currentCompany={COMPANY} sectionsOnly />);
    expect(screen.getByRole('heading', { name: 'TDS Sections' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Section/ })).toBeInTheDocument();
  });
});


it('labels TDS defaults and filing fields and keeps them read-only for a Viewer', async () => {
  const user = userEvent.setup();
  render(<TdsSettings db={db0} setDb={() => {}} currentCompany={COMPANY} canEdit={false} />);
  expect(screen.getByLabelText('Threshold Handling')).toBeDisabled();
  expect(screen.getByLabelText('Round-off')).toBeDisabled();
  expect(screen.getByRole('button', { name: /^Save$/ })).toBeDisabled();
  await user.selectOptions(screen.getByLabelText('TDS view'), 'filing');
  for (const label of ['Responsible Person', 'Designation', 'PAN', 'Email', 'Phone']) {
    expect(screen.getByLabelText(label)).toBeDisabled();
  }
});
