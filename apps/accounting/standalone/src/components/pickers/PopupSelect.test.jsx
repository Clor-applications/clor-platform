import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import PopupSelect from './PopupSelect';
import Drawer from '../ui/Drawer';

it('opens ledger groups above a creation drawer and allows selecting an expense group', async () => {
  const user = userEvent.setup();
  function LedgerDrawer() {
    const [group, setGroup] = useState('');
    return (
      <Drawer open title="New Ledger" onClose={() => {}}>
        <PopupSelect ariaLabel="Ledger Group" value={group} onChange={setGroup}
          options={[{ value: 'cash', label: 'Cash-in-Hand' }, { value: 'expense', label: 'Indirect Expenses' }]} />
      </Drawer>
    );
  }
  render(<LedgerDrawer />);
  await user.click(screen.getByRole('combobox', { name: 'Ledger Group' }));
  const option = await screen.findByRole('option', { name: /Indirect Expenses/ });
  expect(option.closest('.ui-popover').style.zIndex).toBe('var(--z-drawer-popover)');
  await user.click(option);
  expect(screen.getByRole('combobox', { name: 'Ledger Group' })).toHaveValue('Indirect Expenses');
});

/**
 * The head of an invoice, in miniature: three selections in a row, which is
 * the arrangement every report of a lost keystroke has come from.
 */
const Head = () => {
  const [branch, setBranch] = useState('');
  const [warehouse, setWarehouse] = useState('');
  return (
    <form>
      <PopupSelect
        label="Branch"
        value={branch}
        onChange={setBranch}
        options={[
          { value: 'ho', label: 'Head Office' },
          { value: 'blr', label: 'Bengaluru' },
        ]}
        placeholder="Select Branch"
      />
      <PopupSelect
        label="Warehouse"
        value={warehouse}
        onChange={setWarehouse}
        options={[
          { value: 'hw', label: 'Head Warehouse' },
          { value: 'ms', label: 'Main Store' },
        ]}
        placeholder="Select Warehouse"
      />
      <button type="button">Customer</button>
    </form>
  );
};

const triggers = () => screen.getAllByRole('combobox');

describe('PopupSelect keyboard', () => {
  it('opens on ArrowDown and keeps the caret on its trigger', async () => {
    const user = userEvent.setup();
    render(<Head />);
    const [branch] = triggers();
    await user.click(branch);
    await user.keyboard('{Escape}');
    branch.focus();

    await user.keyboard('{ArrowDown}');
    expect(branch).toHaveAttribute('aria-expanded', 'true');
    // The combobox pattern: focus never leaves the trigger.
    expect(document.activeElement).toBe(branch);
  });

  it('moves the highlight with the arrows', async () => {
    const user = userEvent.setup();
    render(<Head />);
    const [branch] = triggers();
    branch.focus();
    await user.keyboard('{ArrowDown}');
    const first = branch.getAttribute('aria-activedescendant');
    await user.keyboard('{ArrowDown}');
    expect(branch.getAttribute('aria-activedescendant')).not.toBe(first);
  });

  it('Enter commits the highlighted row', async () => {
    const user = userEvent.setup();
    render(<Head />);
    const [branch] = triggers();
    await user.click(branch);
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Enter}');
    expect(branch).toHaveValue('Bengaluru');
  });

  it('Tab commits and lands on the NEXT field, not the one after it', async () => {
    const user = userEvent.setup();
    render(<Head />);
    const [branch, warehouse] = triggers();
    branch.focus();
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{Tab}');
    expect(branch).toHaveValue('Bengaluru');
    await waitFor(() => expect(document.activeElement).toBe(warehouse));
  });

  it('Tab on an untouched list changes nothing and still advances', async () => {
    const user = userEvent.setup();
    render(<Head />);
    const [branch, warehouse] = triggers();
    branch.focus();
    // Focusing the editable field opens suggestions without moving the highlight.
    await user.keyboard('{Tab}');
    expect(branch).toHaveValue('');
    await waitFor(() => expect(document.activeElement).toBe(warehouse));
  });

  it('a plain Tab through a closed field reaches the next field', async () => {
    const user = userEvent.setup();
    render(<Head />);
    const [branch, warehouse] = triggers();
    branch.focus();
    await user.tab();
    expect(document.activeElement).toBe(warehouse);
  });
});

describe('PopupSelect create flow', () => {
  it('shows a permanent create action as soon as the picker opens', async () => {
    const user = userEvent.setup();
    let opened = false;
    render(
      <PopupSelect
        ariaLabel="Unit"
        value=""
        onChange={() => {}}
        options={[{ value: 'Pcs', label: 'Pcs' }]}
        alwaysSearch
        actionText="+ Create new unit"
        onAction={() => { opened = true; }}
      />
    );

    await user.click(screen.getByRole('combobox', { name: 'Unit' }));
    await user.click(screen.getByRole('button', { name: '+ Create new unit' }));
    expect(opened).toBe(true);
  });

  it('can always search and offers creation when the value is missing', async () => {
    const user = userEvent.setup();
    let created = '';
    render(
      <PopupSelect
        ariaLabel="Category"
        title="categories"
        value=""
        onChange={() => {}}
        options={[{ value: 'Beverages', label: 'Beverages' }]}
        alwaysSearch
        allowCustom
        customActionText="Create category"
        onCustomAction={(value) => { created = value; }}
      />
    );

    await user.click(screen.getByRole('combobox', { name: 'Category' }));
    await user.type(screen.getByRole('combobox', { name: 'Category' }), 'Snacks');
    await user.click(screen.getByRole('button', { name: 'Create category “Snacks”' }));

    expect(created).toBe('Snacks');
  });
});

it('filters options as the user types in the selection field', async () => {
  const user = userEvent.setup();
  render(<Head />);
  const branch = screen.getByRole('combobox', { name: 'Branch' });
  await user.type(branch, 'benga');
  expect(screen.getByRole('option', { name: /Bengaluru/ })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: /Head Office/ })).not.toBeInTheDocument();
  await user.keyboard('{Enter}');
  expect(branch).toHaveValue('Bengaluru');
});

it('selects an exact pasted option name immediately', async () => {
  const user = userEvent.setup();
  render(<Head />);
  const branch = screen.getByRole('combobox', { name: 'Branch' });
  await user.click(branch);
  await user.paste('Head Office');
  expect(branch).toHaveValue('Head Office');
  expect(branch).toHaveAttribute('aria-expanded', 'false');
});
