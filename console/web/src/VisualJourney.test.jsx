import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import VisualJourney from './VisualJourney';

afterEach(cleanup);

describe('People leave walkthrough', () => {
  it('shows the real form, follows the review, and reaches the request status', () => {
    render(<VisualJourney />);
    expect(screen.getByRole('img', { name: /ask for leave screen/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /next.*check/i }));
    expect(screen.getByRole('status').textContent).toContain('11 days left');

    fireEvent.click(screen.getByRole('button', { name: /next.*review/i }));
    expect(screen.getByText('Automatic approval')).toBeTruthy();
    expect(screen.getByText('Waiting for approval')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /next.*track/i }));
    expect(screen.getByRole('img', { name: /waiting status/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByRole('heading', { name: 'Pick the dates' })).toBeTruthy();
  });

  it('routes the over-balance example back to the request instead of review', () => {
    render(<VisualJourney />);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask for 14 days' }));
    expect(screen.getByRole('status').textContent).toContain('2 days over');
    expect(screen.queryByRole('button', { name: /next.*review/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change dates' }));
    expect(screen.getByRole('heading', { name: 'Pick the dates' })).toBeTruthy();
  });
});
