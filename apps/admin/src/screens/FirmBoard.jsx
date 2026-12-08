import React, { useCallback, useEffect, useState } from 'react';
import { notify } from '@ui/components/ui/notify';
import { ExceptionTag } from '@ui/components/ui/ExceptionTag';
import { CountLine } from '@ui/components/ui/CountLine';
import { errorWords } from '@ui/utils/errorWords';
import { getFirmBoard, remindClient } from '@platform/admin/engagements';
import { Empty, Loading, PageHead } from './wsKit';
import { appsWords, dateOf, peopleWords } from './engagementsModel';
import { docsWords, needTag, needWhen } from './firmBoardModel';
import './workspace.css';
import './ws-access.css';

/**
 * Admin center → Outside access → Board: what a CA firm has to do today across
 * every client it works for, from its engagements and the statutory tasks of
 * clients whose engagement covers People or Payroll.
 * Plan: docs/plans/2026-12-08-1640-feat-firm-board-plan.md.
 */
export default function FirmBoard({ switchCompany, openScreen }) {
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState('');
  const [reminding, setReminding] = useState('');

  const load = useCallback(() => {
    getFirmBoard()
      .then((r) => {
        setData({ needs: r.needs || [], clients: r.clients || [] });
        setFailed('');
      })
      .catch((e) => setFailed(errorWords(e, 'load your board')));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const remind = async (engagementId) => {
    setReminding(engagementId);
    try {
      await remindClient(engagementId);
      notify.success('Reminder sent to the client.');
    } catch (e) {
      notify.error(errorWords(e, 'send the reminder'));
    } finally {
      setReminding('');
    }
  };
  const toRequests = () => openScreen?.('firmEngagements');
  const needs = data?.needs || [];
  const clients = data?.clients || [];

  return (
    <div className="ws">
      <div className="ws-inner">
        <PageHead crumbs={['Users & access', 'Board']} title="Board" description="What needs doing across every client your firm works for." />
        {data ? (
          <CountLine label="Board figures" items={[
            { key: 'clients', label: clients.length === 1 ? 'client' : 'clients', value: clients.length },
            { key: 'needs', label: 'need you', value: needs.length },
            { key: 'overdue', label: 'overdue', value: needs.filter((n) => n.kind === 'task-overdue').length },
          ]} />
        ) : null}

        {failed ? (
          <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
            <span>{failed}</span>
            <button type="button" className="ws-btn ws-btn--quiet ws-btn--small" onClick={load}>Try again</button>
          </div>
        ) : !data ? (
          <Loading shape="rows" rows={4} label="Loading your board…" />
        ) : !clients.length ? (
          <Empty compact action={{ label: 'Go to Client work', onClick: toRequests }}>No clients yet. Ask a client who uses CLOR to let your firm in.</Empty>
        ) : (
          <>
            <section className="ws-table-wrap" aria-label="Needs you">
              <table className="ws-table">
                <caption className="fb-caption">Needs you</caption>
                <tbody>
                  {needs.length ? needs.map((n) => {
                    const tag = needTag(n);
                    return (
                      <tr key={n.key}>
                        <td className="fb-client">{n.client || 'Client company'}</td>
                        <td>
                          <div>{n.title}</div>
                          <div className="fb-sub">{needWhen(n)}</div>
                        </td>
                        <td>{tag ? <ExceptionTag label={tag.label} tone={tag.tone} /> : null}</td>
                        <td className="fb-act">
                          {n.kind === 'documents' ? (
                            <button type="button" className="ws-row-link" disabled={reminding === n.engagementId} onClick={() => remind(n.engagementId)}>Remind client</button>
                          ) : n.kind === 'ending' ? (
                            <button type="button" className="ws-row-link" onClick={toRequests}>Renew</button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  }) : (
                    <tr><td colSpan={4}>Nothing needs you today.</td></tr>
                  )}
                </tbody>
              </table>
            </section>

            <div className="ws-table-wrap fb-gap">
              <table className="ws-table" aria-label="Clients">
                <thead>
                  <tr><th scope="col">Client</th><th scope="col">People</th><th scope="col">Apps</th><th scope="col">Documents</th><th scope="col">Next filing</th><th scope="col">Access ends</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
                </thead>
                <tbody>
                  {clients.map((c) => (
                    <tr key={c.engagementId}>
                      <td>{c.client || 'Client company'}{c.status !== 'ACTIVE' ? <div className="fb-sub">{c.status === 'REQUESTED' ? 'Waiting for the client' : 'Ended'}</div> : null}</td>
                      <td>{peopleWords(c.people)}</td>
                      <td>{appsWords(c.apps)}</td>
                      <td>{docsWords(c.documents)}</td>
                      <td>{c.nextDue ? dateOf(c.nextDue) : '—'}</td>
                      <td>{c.endsAt ? dateOf(c.endsAt) : 'No end date'}</td>
                      <td>{c.orgId && switchCompany ? <button type="button" className="ws-row-link" onClick={() => { switchCompany(c.orgId); openScreen?.('home'); }} aria-label={`Open ${c.client}`}>Open</button> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
