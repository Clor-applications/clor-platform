import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { AmountInWordsBand, DocFormActions } from './DocumentForm';

describe('DocFormActions', () => {
  it('submits a form that handles validation itself from its action menu', async () => {
    const onSelect = vi.fn();
    const onSubmit = vi.fn((event) => {
      event.preventDefault();
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
    const user = userEvent.setup();
    render(<form noValidate onSubmit={onSubmit}>
      <DocFormActions primaryLabel="Save" menu={[{ key: 'saveAndNew', label: 'Save and add another', submit: true, onSelect }]} />
      <input aria-label="Name" required />
    </form>);

    await user.click(screen.getByRole('button', { name: 'More options' }));
    await user.click(screen.getByRole('menuitem', { name: 'Save and add another' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('AmountInWordsBand', () => {
  /*
   * The words print on a GST invoice and earn their place. The numeral beside
   * them did not: it repeated the Total in the column above and the running
   * total pinned at the foot, so the same figure sat on screen three times.
   */
  it('writes the amount out and does not restate it as a figure', () => {
    render(<AmountInWordsBand words="Rupees Two Thousand Nine Hundred Fifty Only" />);
    expect(screen.getByText(/Rupees Two Thousand Nine Hundred Fifty Only/)).toBeInTheDocument();
    expect(screen.queryByText(/Total payable/i)).toBeNull();
    expect(screen.queryByText(/2,950/)).toBeNull();
  });
});
