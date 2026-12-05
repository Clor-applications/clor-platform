import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import InvoiceShipToPicker from './InvoiceShipToPicker';
import { updateCustomer } from '../../api/masters';
vi.mock('../../api/masters', () => ({ updateCustomer: vi.fn(), toServerCustomer: customer => ({ extraAddresses: customer.shipToAddresses }) }));
vi.mock('./PopupSelect', () => ({ default: ({ label, ariaLabel, value, onChange, options }) => ariaLabel === 'City *' ? <label>{label}<input aria-label={ariaLabel} value={value} onChange={e => onChange(e.target.value)} /></label> : <label>{label}<select aria-label={ariaLabel} value={value} onChange={e => onChange(e.target.value)}><option value="">Select</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label> }));
const customer = { id: 2, companyId: 1, backendPartyId: 'server-2', name: 'Customer', billingAddress: { line1: 'Existing billing' }, shipToAddresses: [{ id: 'old', label: 'Old address', line1: 'Old road' }] };
function setup(overrides = {}) {
  updateCustomer.mockReset(); updateCustomer.mockResolvedValue({});
  const props = { customer, currentCompany: { id: 1 }, setDb: vi.fn(), options: [], value: '', onChange: vi.fn(), ...overrides };
  render(<InvoiceShipToPicker {...props}/>);
  return props;
}
function openAndFill() {
  fireEvent.change(screen.getByLabelText('Ship To'), { target: { value: '__CREATE_SHIP_TO__' } });
  for (const [label, value] of [['Address name *', 'Warehouse'], ['Address line 1 *', '12 New Road'], ['PIN / Postal code *', '560001']]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.change(screen.getByLabelText('Shipping state'), { target: { value: 'Karnataka' } });
  fireEvent.change(screen.getByLabelText('City *'), { target: { value: 'Bengaluru' } });
}
describe('invoice ship to creation', () => {
  it('saves to backend and customer master, preserves existing addresses and selects the new address', async () => {
    const props=setup(); updateCustomer.mockResolvedValue({ party: { addresses: [{ key: 'saved-address-42', label: 'Warehouse', builtIn: false }] } }); openAndFill(); fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await waitFor(() => expect(props.onChange).toHaveBeenCalled());
    expect(updateCustomer).toHaveBeenCalledWith('server-2', { extraAddresses: expect.arrayContaining([customer.shipToAddresses[0], expect.objectContaining({ label: 'Warehouse', state: 'Karnataka', pincode: '560001' })]) });
    const next=props.setDb.mock.calls[0][0]({ customers: [customer, { id: 3, companyId: 1, name: 'Unchanged' }] });
    expect(next.customers[0].shipToAddresses).toHaveLength(2);
    expect(next.customers[1].name).toBe('Unchanged');
    expect(props.onChange.mock.calls[0][0].address.label).toBe('Warehouse');
    expect(props.onChange.mock.calls[0][0].id).toBe('saved-address-42');
    expect(next.customers[0].shipToAddresses[1].id).toBe('saved-address-42');
  });
  it('does not create an address if server save fails', async () => {
    const props=setup(); updateCustomer.mockRejectedValue(new Error('Save refused')); openAndFill(); fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    await screen.findByText('Save refused'); expect(props.setDb).not.toHaveBeenCalled(); expect(props.onChange).not.toHaveBeenCalled();
  });
  it('validates missing fields and allows cancellation without saving', () => {
    const props=setup(); fireEvent.change(screen.getByLabelText('Ship To'), { target: { value: '__CREATE_SHIP_TO__' } }); fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
    expect(screen.getByRole('alert')).toBeTruthy(); expect(updateCustomer).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole('button', { name: 'Cancel' })); expect(props.onChange).not.toHaveBeenCalled();
  });
  it('prevents creation before a customer is selected and keeps existing address selection', () => {
    const props=setup({ options: [{ value: 'old', id: 'old', label: 'Old address', address: customer.shipToAddresses[0] }] });
    fireEvent.change(screen.getByLabelText('Ship To'), { target: { value: 'old' } }); expect(props.onChange).toHaveBeenCalledWith(props.options[0]);
  });
});
