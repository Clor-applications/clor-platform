import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import CentrePicker from './CentrePicker';

const centres = [
  { id: 'retail', name: 'Retail', isActive: true },
  { id: 'services', name: 'Services', isActive: true },
];

function Host() {
  const [value, setValue] = useState('');
  return <CentrePicker centres={centres} value={value} onChange={setValue} />;
}

describe('profit centre picker', () => {
  it('accepts a pasted exact name and supports selecting a search result', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const field = screen.getByRole('combobox');
    await user.click(field);
    await user.paste('Retail');
    expect(field).toHaveValue('Retail');
    await user.click(field);
    await user.type(field, 'Serv');
    await user.click(screen.getByRole('option', { name: 'Services' }));
    expect(field).toHaveValue('Services');
  });
});
