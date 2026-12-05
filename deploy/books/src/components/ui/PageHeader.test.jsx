import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { PageHeader } from './Primitives';
describe('module heading without decorative icons', () => {
  it('keeps the title, description and action icons while omitting the module mark', () => {
    const { container } = render(<PageHeader title="Receipts" entity="receipt" description="All receipts" actions={<button><svg data-testid="action-icon"/>Export</button>}/>);
    expect(screen.getByRole('heading', { name: 'Receipts' })).toBeTruthy();
    expect(screen.getByText('All receipts')).toBeTruthy();
    expect(container.querySelector('.ui-entity-mark')).toBeNull();
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(screen.getByTestId('action-icon')).toBeTruthy();
  });
});
