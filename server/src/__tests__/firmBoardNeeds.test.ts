import { describe, it, expect } from 'vitest';
import { boardNeeds, type Engagement } from '../services/firmBoard.js';

const now = Date.parse('2026-12-08T06:00:00Z');
const eng = (over: Partial<Engagement> = {}): Engagement => ({
  id: 'e1', orgId: 'o1', status: 'ACTIVE', apps: ['payroll'], endsAt: null, client: { name: 'Kave Traders' }, people: [], documents: [], pendingChanges: [], ...over,
});

describe('boardNeeds', () => {
  it('puts an overdue filing first and drops filings more than a week away', () => {
    const needs = boardNeeds(
      [eng({ documents: [{ name: 'Bank statement', uploaded: false }] })],
      [
        { orgId: 'o1', code: 'PF_ECR', title: 'PF ECR for November', period: '2026-11', dueDate: '2026-12-01' },
        { orgId: 'o1', code: 'TDS_DEPOSIT', title: 'TDS deposit', period: '2026-11', dueDate: '2026-12-08' },
        { orgId: 'o1', code: 'ESIC', title: 'ESIC', period: '2026-11', dueDate: '2026-12-15' },
        { orgId: 'o1', code: 'FORM16', title: 'Form 16', period: '2026', dueDate: '2027-06-15' },
      ],
      now
    );
    expect(needs.map((n) => n.kind)).toEqual(['task-overdue', 'documents', 'task-due', 'task-due']);
    expect(needs[0].title).toBe('PF ECR for November');
  });

  it('shows filings only for running engagements that cover People or Payroll', () => {
    const task = { orgId: 'o1', code: 'PF_ECR', title: 'PF', period: '2026-11', dueDate: '2026-12-01' };
    expect(boardNeeds([eng({ apps: ['accounting'] })], [task], now)).toEqual([]);
    expect(boardNeeds([eng({ status: 'ENDED' })], [task], now)).toEqual([]);
    expect(boardNeeds([eng({ apps: null })], [task], now)).toHaveLength(1);
  });

  it('names endings within two weeks, waiting changes and open requests', () => {
    const needs = boardNeeds(
      [eng({ endsAt: '2026-12-15T00:00:00Z', pendingChanges: [{}] }), eng({ id: 'e2', orgId: 'o2', status: 'REQUESTED', client: { name: 'Bay Foods' } })],
      [],
      now
    );
    expect(needs.map((n) => n.kind)).toEqual(['decision', 'ending', 'waiting']);
    expect(needs[2].client).toBe('Bay Foods');
  });
});
