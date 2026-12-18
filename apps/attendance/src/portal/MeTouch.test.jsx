import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import MyMoney from './MyMoney';
import { MyDetails } from './MyDetails';

/*
 * The Me tab on a phone (QA, 1 Nov 2026): "Add a bill" and "Change details" were
 * small buttons, 28px tall. Each sits inside a `.ui-touch-44` card, which makes
 * every control in it 44px under 768px wide (packages/ui index.css).
 */
const portal = vi.hoisted(() => ({
  SignedOut: class SignedOut extends Error {},
  todayIst: () => '2026-11-02',
  getMyDetails: vi.fn(),
  getLeaving: vi.fn(async () => null),
  getPolicies: vi.fn(async () => ({ policies: [] })),
  getPolicy: vi.fn(),
  acceptItem: vi.fn(),
  answerMyRequest: vi.fn(),
  askDetailsChange: vi.fn(),
  shrinkPhoto: vi.fn(),
  withdrawMyRequest: vi.fn(),
}));
vi.mock('./portalApi', () => portal);
const money = vi.hoisted(() => ({
  getMoney: vi.fn(), addBill: vi.fn(), answerMoney: vi.fn(), askAdvance: vi.fn(), askSalaryAdvance: vi.fn(), billData: vi.fn(), billUrl: vi.fn(),
  previewSalaryAdvance: vi.fn(), reopenClaim: vi.fn(), removeBill: vi.fn(), sendClaim: vi.fn(), withdrawMoney: vi.fn(),
}));
vi.mock('./moneyApi', () => money);
vi.mock('@ui/components/ui/notify', () => ({ confirmDialog: vi.fn(async () => true), notify: { error: vi.fn(), success: vi.fn() } }));
const guard = (p) => p;

it('Add a bill is a 44px target on a phone', async () => {
  money.getMoney.mockResolvedValue({ draft: null, claims: [], advances: [], categories: [], salaryAdvance: null });
  render(<MyMoney guard={guard} />);
  const add = await screen.findByRole('button', { name: /Add a bill/ });
  expect(add.closest('.ui-touch-44')).toBeTruthy();
});

it('preserves the sign of a pasted bill and blocks a negative reimbursement', async () => {
  const user = userEvent.setup();
  money.addBill.mockClear();
  money.getMoney.mockResolvedValue({
    draft: null, claims: [], advances: [], categories: [{ id: 'travel', name: 'Travel' }], merchants: [], salaryAdvance: null,
  });
  render(<MyMoney guard={guard} />);
  await user.click(await screen.findByRole('button', { name: 'Add a bill' }));
  const amount = screen.getByRole('textbox', { name: 'Amount' });
  await user.click(amount);
  await user.paste('-12.34');
  expect(amount).toHaveValue('-12.34');
  expect(amount).toHaveAccessibleDescription('Enter an amount greater than zero.');
  fireEvent.submit(screen.getByRole('form', { name: 'Add a bill' }));
  expect(money.addBill).not.toHaveBeenCalled();
});

it('requires a note for a bill without a receipt before adding it to the claim', async () => {
  money.addBill.mockClear().mockResolvedValue({});
  money.getMoney.mockResolvedValue({
    draft: null, claims: [], advances: [], categories: [{ id: 'travel', name: 'Travel' }], merchants: [], salaryAdvance: null,
  });
  render(<MyMoney guard={guard} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Add a bill' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), { target: { value: '120' } });
  fireEvent.change(screen.getByLabelText('What it was for'), { target: { value: 'travel' } });
  fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'Taxi' } });
  const form = screen.getByRole('form', { name: 'Add a bill' });
  fireEvent.submit(form);
  const note = screen.getByLabelText('Note (required without a receipt)');
  expect(note).toHaveAccessibleDescription('Explain why there is no receipt for this bill.');
  expect(money.addBill).not.toHaveBeenCalled();
  fireEvent.change(note, { target: { value: 'The driver did not provide a receipt.' } });
  fireEvent.submit(form);
  expect(await screen.findByRole('button', { name: 'Add a bill' })).toBeInTheDocument();
  expect(money.addBill).toHaveBeenCalledWith(expect.objectContaining({ note: 'The driver did not provide a receipt.', bill: undefined }));
});

it('Change details is a 44px target on a phone', async () => {
  portal.getMyDetails.mockResolvedValue({
    terms: null, requests: [], hrDecidesWithinDays: 3,
    fields: { phone: '98450 00000' }, labels: { phone: 'Phone' }, atOnce: ['phone'], changeAtOnce: ['phone'],
  });
  render(<MyDetails guard={guard} />);
  const change = await screen.findByRole('button', { name: /Change details|Ask HR to change/ });
  expect(change.closest('.ui-touch-44')).toBeTruthy();
});

it('keeps the sign of typed and pasted salary advances and refuses non-positive requests', async () => {
  const user = userEvent.setup();
  money.askSalaryAdvance.mockClear();
  money.getMoney.mockResolvedValue({
    draft: null, claims: [], advances: [], categories: [], salaryAdvance: { available: true, asks: [], loans: [], maxMonths: 3 },
  });
  render(<MyMoney guard={guard} />);
  await user.click(await screen.findByRole('button', { name: 'Ask for one' }));
  const amount = screen.getByRole('textbox', { name: 'Amount' });
  const ask = screen.getByRole('button', { name: 'Ask' });
  await user.type(amount, '-1');
  expect(amount).toHaveValue('-1');
  expect(amount).toHaveAccessibleDescription('Enter a salary advance amount greater than zero.');
  expect(ask).toBeDisabled();
  fireEvent.submit(screen.getByRole('form', { name: 'Ask for a salary advance' }));
  await user.clear(amount);
  await user.click(amount);
  await user.paste('-23.45');
  expect(amount).toHaveValue('-23.45');
  expect(ask).toBeDisabled();
  await user.clear(amount);
  await user.type(amount, '0');
  expect(ask).toBeDisabled();
  expect(money.askSalaryAdvance).not.toHaveBeenCalled();
});
