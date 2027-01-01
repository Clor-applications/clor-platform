import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { apiFetch } from '@platform/http';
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

it('discards a delayed Load more response when the document changes', async () => {
  const entry = (name) => ({ id: name, action: 'CREATE', at: '2026-11-29T10:00:00Z', by: { name } });
  let finish;
  const response = new Promise((resolve) => { finish = resolve; });
  apiFetch.mockResolvedValueOnce({ entries: [entry('First')], nextCursor: 'older' })
    .mockReturnValueOnce(response)
    .mockResolvedValueOnce({ entries: [entry('Second')], nextCursor: null });
  localStorage.setItem('activeOrgId', 'org');
  const drawer = (id) => <DocumentActivityDrawer documentId={id} documentType="invoice" open onClose={() => {}} />;
  const { rerender } = render(drawer('first'));
  fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
  rerender(drawer('second'));
  await screen.findByText('Second');
  await act(async () => { finish({ entries: [entry('Stale')], nextCursor: 'obsolete' }); await response; });
  expect(screen.queryByText('Stale')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
});
