import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { needTag, needWhen, docsWords } from './firmBoardModel';

const remind = vi.fn(async () => ({ ok: true }));
vi.mock('@platform/admin/engagements', () => ({
  remindClient: (...a) => remind(...a),
  getFirmBoard: async () => ({
    needs: [
      { key: 't1', kind: 'task-overdue', engagementId: 'e1', client: 'Kave Traders', title: 'PF ECR for November', due: '2026-12-01' },
      { key: 'd1', kind: 'documents', engagementId: 'e1', client: 'Kave Traders', title: '1 document not shared yet: Bank statement', due: null },
    ],
    clients: [{ engagementId: 'e1', orgId: 'o1', client: 'Kave Traders', status: 'ACTIVE', people: [{ id: 'u', name: 'Ravi' }], apps: ['payroll'], documents: { shared: 0, total: 1 }, nextDue: '2026-12-01', endsAt: null, needs: 2 }],
  }),
}));
vi.mock('@ui/components/ui/notify', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

const { default: FirmBoard } = await import('./FirmBoard');

describe('firm board words', () => {
  it('tags only overdue filings and says when things are due', () => {
    expect(needTag({ kind: 'task-overdue' })).toEqual({ label: 'Overdue', tone: 'danger' });
    expect(needTag({ kind: 'documents' })).toBeNull();
    expect(needWhen({ kind: 'documents' })).toMatch(/Remind the client/);
    expect(docsWords({ shared: 1, total: 3 })).toBe('1 of 3 shared');
    expect(docsWords({ shared: 0, total: 0 })).toBe('None asked');
  });
});

describe('FirmBoard', () => {
  it('lists needs, opens a client and reminds about documents', async () => {
    const switchCompany = vi.fn();
    render(<FirmBoard switchCompany={switchCompany} openScreen={vi.fn()} />);
    expect(await screen.findByText('PF ECR for November')).toBeInTheDocument();
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remind client' }));
    await waitFor(() => expect(remind).toHaveBeenCalledWith('e1'));
    fireEvent.click(screen.getByRole('button', { name: 'Open Kave Traders' }));
    expect(switchCompany).toHaveBeenCalledWith('o1');
  });
});
