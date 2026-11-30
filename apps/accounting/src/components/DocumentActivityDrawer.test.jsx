import React from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import DocumentActivityDrawer from './DocumentActivityDrawer';
vi.mock('@platform/http', () => ({ apiFetch: vi.fn().mockResolvedValue({ entries: [{ id: 'one', action: 'CREATE', at: '2026-11-29T10:00:00Z', by: { name: 'Anand' }, metadata: {} }], nextCursor: null }) }));
it('shows the creator and creation event without category tabs', async () => {
  localStorage.setItem('activeOrgId', 'org');
  render(<DocumentActivityDrawer documentId="invoice" documentType="invoice" documentReference="INV-1" open onClose={() => {}}/>);
  expect(await screen.findByText('Invoice created.')).toBeInTheDocument();
  expect(screen.getByText('Anand')).toBeInTheDocument();
  expect(screen.queryByText('All Activity')).toBeNull();
  expect(screen.queryByText('Related Documents')).toBeNull();
});
