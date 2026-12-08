import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import ColumnMapper, { applySavedMapping, toSavedMapping } from './ColumnMapper';

const FIELDS = [{ value: 'name', label: 'Name' }, { value: 'code', label: 'Employee ID' }, { value: 'basic', label: 'Basic' }];
const guess = (headers) => headers.map((h) => ({ 'employee name': 'name', 'emp id': 'code', basic: 'basic' })[h.toLowerCase()] || '');

function Harness({ headers, rows, initial, ...rest }) {
  const [value, setValue] = useState(initial ?? []);
  return <><ColumnMapper headers={headers} rows={rows} fields={FIELDS} guess={guess} value={value} onChange={setValue} {...rest} /><output data-testid="value">{value.join('|')}</output></>;
}

describe('the shared column mapper', () => {
  it('maps a file with columns in any order to the right fields from the guesser', () => {
    render(<Harness headers={['Basic', 'Notes', 'Emp ID', 'Employee name']} rows={[['20000', 'x', 'E1', 'Asha']]} />);
    expect(screen.getByTestId('value')).toHaveTextContent('basic||code|name');
    expect(screen.getByRole('combobox', { name: 'Field for Emp ID' })).toHaveTextContent('Employee ID');
    expect(screen.getByText('Asha')).toBeInTheDocument();
  });

  it('lets one column be pointed at another field', async () => {
    const user = userEvent.setup();
    render(<Harness headers={['Notes']} rows={[['x']]} />);
    await user.click(screen.getByRole('combobox', { name: 'Field for Notes' }));
    await user.click(await screen.findByRole('option', { name: /Basic/ }));
    expect(screen.getByTestId('value')).toHaveTextContent('basic');
  });

  it('restores every pairing of a saved mapping on a second file with columns in another order', () => {
    const saved = toSavedMapping(['Employee name', 'Emp ID', 'Pay basic'], ['name', 'code', 'basic']);
    expect(saved).toEqual({ 'Employee name': 'name', 'Emp ID': 'code', 'Pay basic': 'basic' });
    expect(applySavedMapping(['Pay basic', 'Extra', 'Emp ID', 'Employee name'], saved)).toEqual(['basic', '', 'code', 'name']);
  });

  it('picks a saved mapping by name and saves the current one by name', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Harness headers={['Pay basic', 'Employee name']} rows={[]} initial={['', '']} savedMappings={[{ id: 'm1', name: 'greytHR register', mapping: { 'Employee name': 'name', 'Pay basic': 'basic' } }]} onSaveMapping={onSave} />);
    await user.click(screen.getByRole('combobox', { name: 'Use a saved mapping' }));
    await user.click(await screen.findByRole('option', { name: /greytHR register/ }));
    expect(screen.getByTestId('value')).toHaveTextContent('basic|name');
    await user.type(screen.getByLabelText('Save this mapping as'), 'Keka export');
    await user.click(screen.getByRole('button', { name: 'Save mapping' }));
    expect(onSave).toHaveBeenCalledWith('Keka export', { 'Pay basic': 'basic', 'Employee name': 'name' });
  });

  it('shows no saved-mapping controls when none are offered', () => {
    render(<Harness headers={['Name']} rows={[]} />);
    expect(screen.queryByRole('combobox', { name: 'Use a saved mapping' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save mapping' })).toBeNull();
  });
});
