import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { listInterviews } from '../api/talent';
import Interviews from './Interviews';

vi.mock('../api/talent', () => ({ listInterviews: vi.fn(), listCandidates: vi.fn() }));
vi.mock('./CandidateDrawer', () => ({ default: () => null, InterviewForm: () => null }));
vi.mock('./round53Server', () => ({ InterviewQuestionsDrawer: () => null }));

it('labels a future interview Done in both views of the time-based Coming up list', async () => {
  listInterviews.mockResolvedValue({ interviews: [{
    id: 'interview-1', at: '2027-10-02T10:00:00Z', status: 'DONE', mode: 'VIDEO', candidate: { id: 'c1', name: 'Asha' },
    openingTitle: 'Analyst', interviewers: ['HR'], mine: false, owesFeedback: false,
  }] });
  render(<Interviews />);
  expect(screen.getByRole('tab', { name: 'Coming up' })).toHaveAttribute('aria-selected', 'true');
  expect(await within(screen.getByRole('table', { name: 'Interviews' })).findByText('Done')).toBeInTheDocument();
  expect(within(screen.getByRole('list', { name: 'Interviews' })).getByText('Done')).toBeInTheDocument();
});
