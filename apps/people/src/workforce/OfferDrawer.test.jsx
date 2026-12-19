import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createOffer, offerSetup, previewOffer } from './api';
import OfferDrawer from './OfferDrawer';

vi.mock('./api', () => ({ createOffer: vi.fn(), offerSetup: vi.fn(), previewOffer: vi.fn() }));

it('explains the assumptions behind the take-home estimate alongside the selected payroll annexure', async () => {
  offerSetup.mockResolvedValue({ payrollOn: true, structures: [{ id: 'monthly', name: 'QA Monthly Structure' }] });
  previewOffer.mockResolvedValue({ annexure: ['QA Basic: ₹25,000', 'Monthly gross: ₹25,000'] });
  render(<OfferDrawer candidate={{ id: 'c1', name: 'Test candidate', email: 'test@example.com' }} onClose={vi.fn()} />);
  await screen.findByText('QA Monthly Structure');
  fireEvent.change(screen.getByLabelText(/Annual CTC/), { target: { value: '300000' } });
  expect(screen.getByText('Illustrative take-home estimate')).toBeInTheDocument();
  expect(screen.getByText(/assumes a standard pay split/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Show the pay annexure' }));
  expect(await screen.findByLabelText('Pay annexure')).toHaveTextContent('Monthly gross: ₹25,000');
  expect(previewOffer).toHaveBeenCalledWith({ annualCtc: 300000, structureId: 'monthly' });
  expect(createOffer).not.toHaveBeenCalled();
});
