import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import PopupSelect from './PopupSelect';

vi.mock('@ui/permissions/useFeatures', () => ({ useFeatures: () => ({ isEnabled: () => true }) }));
const options = [{ value: 'bill-1', label: 'BILL-001' }, { value: 'bill-2', label: 'BILL-002' }];
function Picker() {
  const [value, setValue] = useState('');
  return <PopupSelect ariaLabel="Original bill" options={options} value={value} onChange={setValue} showValueSubtext={false} />;
}
it('types and selects directly in the full-width field', async () => {
  const user = userEvent.setup();
  render(<Picker />);
  const input = screen.getByRole('combobox', { name: 'Original bill' });
  expect(input.tagName).toBe('INPUT');
  await user.type(input, '002');
  expect(screen.queryByRole('option', { name: 'BILL-001' })).toBeNull();
  await user.click(screen.getByRole('option', { name: 'BILL-002' }));
  expect(input).toHaveValue('BILL-002');
});
it('resolves an exact pasted document number to its stable ID', () => {
  const change = vi.fn();
  render(<PopupSelect ariaLabel="Original bill" options={options} value="" onChange={change} />);
  fireEvent.paste(screen.getByRole('combobox'), { clipboardData: { getData: () => 'BILL-001' } });
  expect(change).toHaveBeenCalledWith('bill-1');
});
