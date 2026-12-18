import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import TermsSettings from './TermsSettings';

it('gives each editable document terms field the name shown on screen', async () => {
  const company = { id: 1, name: 'QA Company' };
  render(<TermsSettings db={{ companies: [company] }} setDb={vi.fn()} currentCompany={company} />);
  const user = userEvent.setup();
  for (const document of ['Invoice', 'Purchase Bill', 'Expense Voucher']) {
    const editor = screen.getByRole('textbox', { name: document });
    await user.click(screen.getByText(document, { selector: 'label' }));
    expect(editor).toHaveFocus();
    await user.keyboard(document);
    expect(editor).toHaveValue(document);
  }
});
