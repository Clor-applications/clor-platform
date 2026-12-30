import PayrollJournal from '@ui/components/PayrollJournal';
import DocumentApprovals, { ApprovalOptions, isApprovalFilter } from '../approvals/DocumentApprovals';
import { rowActionProps } from '../../components/table/rowActionProps';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ClipboardList, Plus, Receipt, Upload } from 'lucide-react';

import { ColumnHeader, useColumnFilters } from '../../components/ColumnFilters';
import { usePeriodFilter } from '../../components/ListControls';
import { useListSearch } from '../../components/ListToolbar';
import { EmptyState, TableTotals } from '../../components/ui/Primitives';
import { confirmDialog } from '../../components/ui/notify';
import DocumentListShell from '../../components/list/DocumentListShell';
import Popover from '../../components/ui/Popover';
import JournalEntryDetail from './JournalEntryDetail';
import { journalExportColumns, journalExportRows } from './journalExport';
import { formatMoney } from '../../utils/money';
import { formatDateIn } from '../../utils/dates';
import { reverseJournalOnLedger } from '../../utils/journalSync';
import { exportFormatFromKey, exportMenuItem, runListExport } from '../../components/list/exportMenu';
import { useFeatures } from '../../permissions/useFeatures';
import { tdsReversalEventFrom } from '../tds/engine';
import { getDocumentPostings, getJournalEntries } from '../../api/ledger';

const journalValue = (entry) => Number(entry.totalDebit ?? (entry.lines || []).reduce((sum, line) => sum + Number(line.debit || 0), 0));

/**
 * The journal list.
 *
 * Lifted out of App.jsx when it moved onto the shared list layout — a screen
 * that cannot be rendered on its own cannot be tested on its own either.
 */
export default function JournalEntriesList({ db, setDb, currentCompany, onNewJournal, onEditJournal, onNavigate = null, canCreate = true, canEdit = true, canDelete = true }) {
  const { isEnabled } = useFeatures();
  const importsOn = isEnabled('imports');
  const [importedEntries, setImportedEntries] = useState([]);
  useEffect(() => {
    let cancelled = false;
    setImportedEntries([]);
    Promise.resolve().then(() => getJournalEntries(200, 'IMPORT_JOURNAL')).then(({ entries = [] }) => {
      if (cancelled) return;
      const reversalIds = new Set(entries.map((entry) => entry.reversedById).filter(Boolean));
      setImportedEntries(entries.filter((entry) => entry.status !== 'REVERSED' && !reversalIds.has(entry.id)).map((entry) => {
        const lines = (entry.lines || []).map((line) => ({
          accountName: line.ledgerAccount?.name || '',
          accountCode: line.ledgerAccount?.code || '',
          description: line.description || '',
          debit: Number(line.debit || 0),
          credit: Number(line.credit || 0),
        }));
        return {
          id: `import-${entry.id}`,
          companyId: currentCompany.id,
          backendEntryId: entry.id,
          imported: true,
          number: entry.entryNo || '',
          date: String(entry.date || '').slice(0, 10),
          narration: entry.narration || '',
          refNo: entry.refNo || '',
          refDate: entry.refDate || '',
          lines,
          totalDebit: lines.reduce((sum, line) => sum + line.debit, 0),
          totalCredit: lines.reduce((sum, line) => sum + line.credit, 0),
          status: entry.status || 'POSTED',
        };
      }));
    }).catch(() => {
      // Local entries remain available if the import history cannot be loaded.
    });
    return () => { cancelled = true; };
  }, [currentCompany.id]);
  const allJournals = useMemo(() => {
    const local = (db.journalEntries || []).filter((entry) => entry.companyId === currentCompany.id);
    const localIds = new Set(local.map((entry) => String(entry.backendEntryId || '')).filter(Boolean));
    return [...local, ...importedEntries.filter((entry) => !localIds.has(String(entry.backendEntryId)))];
  }, [db.journalEntries, currentCompany.id, importedEntries]);
  const jvPeriod = usePeriodFilter();
  const jvSearch = useListSearch(
    allJournals,
    ['number', 'narration', 'date']
  );
  const jvFilters = useColumnFilters();
  const [actionRow, setActionRow] = useState(null);
  const [linkedJournal, setLinkedJournal] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    return query.get('open') === 'journalEntries' && query.get('drawer') && query.get('payrollRun')
      ? { id: query.get('drawer'), runId: query.get('payrollRun') } : null;
  });
  const [journalStatus, setJournalStatus] = useState('');
  const [selectedJournalId, setSelectedJournalId] = useState(null);
  const actionAnchorRef = useRef(null);
  const journalEntries = jvFilters.applyFilters(jvSearch.filtered.filter((r) => jvPeriod.inRange(r?.date)), {
    number: (r) => r.number,
    date: (r) => r.date,
    narration: (r) => r.narration,
    value: journalValue,
  });

  const jvShown = journalEntries;

  /*
   * Debit and credit are the same figure on a balanced book, so showing both
   * as headline money would be one fact twice. What differs — and what somebody
   * opens this screen to find — is how many entries there are, how many lines
   * they move, and whether anything is out.
   */
  const jvHeadline = useMemo(() => {
    let debit = 0;
    let lines = 0;
    for (const jv of journalEntries) {
      if (String(jv?.status || '').toUpperCase() === 'REVERSED') continue;
      debit += journalValue(jv);
      lines += (jv.lines || []).length;
    }
    return { count: journalEntries.length, debit, lines };
  }, [journalEntries]);

  const deleteEntry = async (jv) => {
    /*
     * An entry that reached the ledger is reversed, not deleted. Erasing the
     * row here while the server kept the posting is exactly the divergence
     * this screen was fixed to stop, and a posting is undone by an equal and
     * opposite entry so the trail shows both.
     */
    const posted = Boolean(String(jv?.backendEntryId || '').trim());
    const ok = await confirmDialog({
      title: 'Please confirm',
      message: posted
        ? `Entry "${String(jv?.number || '').trim() || 'this entry'}" is posted to the ledger. Reverse it with an opposite entry?`
        : `Delete journal entry "${String(jv?.number || '').trim() || 'this entry'}"?`,
      confirmLabel: posted ? 'Yes, reverse it' : 'Yes, continue',
    });
    if (!ok) return;

    const reverseTdsEvents = (state) => {
      const events = Array.isArray(state.tdsTransactions) ? state.tdsTransactions : [];
      const mine = events.filter(
        (event) =>
          Number(event?.companyId) === Number(currentCompany.id) &&
          String(event?.sourceType) === 'journal' &&
          String(event?.sourceId) === String(jv.id) &&
          String(event?.status).toLowerCase() === 'posted' &&
          !event?.reversalOfId
      );
      if (!mine.length) return events;
      let nextId = events.reduce((max, event) => Math.max(max, Number(event?.id) || 0), 0);
      const stamp = new Date().toISOString();
      const reversals = mine.map((event) => ({
        ...tdsReversalEventFrom(event, { reason: `Journal ${jv?.number || jv.id} reversed` }),
        id: ++nextId,
      }));
      return [
        ...events.map((event) =>
          mine.some((row) => row.id === event.id)
            ? { ...event, status: 'Reversed', modifiedBy: reversals[0]?.createdBy || 'User', modifiedAt: stamp }
            : event
        ),
        ...reversals,
      ];
    };

    if (posted) {
      const { reversed } = await reverseJournalOnLedger(jv);
      if (!reversed) return;
      if (jv.imported) setImportedEntries((entries) => entries.map((entry) => entry.id === jv.id ? { ...entry, status: 'REVERSED' } : entry));
      else setDb({
        ...db,
        tdsTransactions: reverseTdsEvents(db),
        journalEntries: (Array.isArray(db.journalEntries) ? db.journalEntries : []).map((x) =>
          x.companyId === currentCompany.id && String(x.id) === String(jv.id) ? { ...x, status: 'REVERSED' } : x
        ),
      });
      return;
    }

    setDb({
      ...db,
      tdsTransactions: reverseTdsEvents(db),
      journalEntries: (Array.isArray(db.journalEntries) ? db.journalEntries : []).filter(
        (x) => !(x.companyId === currentCompany.id && String(x.id) === String(jv.id))
      ),
    });
  };

  const selectedJournal = allJournals.find((entry) => String(entry.id) === String(selectedJournalId));
  if (linkedJournal) return <PayrollJournal Detail={JournalEntryDetail} getDocumentPostings={getDocumentPostings} key={currentCompany.id} {...linkedJournal} company={currentCompany} db={db} onBack={() => {
    const url = new URL(window.location.href);
    url.searchParams.delete('drawer');
    url.searchParams.delete('payrollRun');
    window.history.replaceState(window.history.state, '', url);
    setLinkedJournal(null);
  }} />;
  if (selectedJournal) return <JournalEntryDetail entry={selectedJournal} db={db} company={currentCompany} onBack={() => setSelectedJournalId(null)} />;

  const approvalPicker = (
    <select className="ui-select ui-ctl-compact w-48" value={journalStatus} aria-label="Journal status"
      onChange={event => setJournalStatus(event.target.value)}>
      <option value="">All</option>
      <ApprovalOptions />
    </select>
  );
  if (isApprovalFilter(journalStatus)) {
    return <DocumentApprovals type="JOURNAL" title="Manual Journals" status={journalStatus} picker={approvalPicker}
      db={db} currentCompany={currentCompany} />;
  }

  return (
    <DocumentListShell
      entity="journal"
      title="Manual Journals"
      compact
      tight
      denseCards
      className="journal-list-page"
      company={currentCompany}
      search={{
        before: approvalPicker,
        value: jvSearch.query,
        onChange: jvSearch.setQuery,
        placeholder: 'Search journal entries…',
        label: 'Search journal entries',
      }}
      moreItems={[
        exportMenuItem('Export journal entries'),
        /* An opening trial balance arrives as a spreadsheet, not as
           four hundred vouchers somebody types. */
        ...(canCreate && onNavigate && importsOn ? [{ key: 'dataImport', label: 'Import journal entries', Icon: Upload }] : []),
      ]}
      onMoreSelect={(k) => {
        if (k === 'dataImport') {
          if (!canCreate) return;
          onNavigate?.('dataImport', 'JOURNAL');
          return;
        }
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({
          format,
          title: 'Journal entries',
          fileName: `JournalEntries_${currentCompany?.name || 'company'}`,
          label: 'entry/entries',
          columns: journalExportColumns,
          rows: journalExportRows(jvShown, {
            company: currentCompany,
            accounts: db.chartOfAccounts || [],
            branches: db.branches || [],
          }),
        });
      }}
      primary={
        <button type="button" onClick={onNewJournal} disabled={!canCreate} className="ui-btn ui-btn-primary">
          <Plus size={16} aria-hidden="true" /> New Entry
        </button>
      }
      cards={[
        { label: 'Entries', value: jvHeadline.count, count: true, tone: 'draft', Icon: BookOpen },
        { label: 'Posted value', value: jvHeadline.debit, tone: 'sent', Icon: Receipt },
        { label: 'Lines posted', value: jvHeadline.lines, count: true, tone: 'partial', Icon: ClipboardList },
      ]}
      tip={{
        storageKey: 'neev.tip.journalEntries',
        Icon: BookOpen,
        text: 'An entry that reached the ledger is reversed rather than deleted — the original stays, and the opposite entry shows what was undone.',
      }}
    >
      <div
        className={`ui-table-scroll journal-table-scroll ${jvShown.length ? '' : 'journal-table-empty'}`}
        {...(jvShown.length ? { 'data-fill-viewport': '' } : {})}
      >
        <table className="transaction-register ui-table ui-table-sticky journal-entry-table">
          <colgroup>
            <col className="journal-col-number" />
            <col className="journal-col-date" />
            <col className="journal-col-narration" />
            <col className="journal-col-money" />
          </colgroup>
          <thead>
            <tr>
              <ColumnHeader label="JV #" col="number" state={jvFilters} />
              <ColumnHeader label="Date" col="date" state={jvFilters} />
              <ColumnHeader label="Narration" col="narration" state={jvFilters} />
              <ColumnHeader label="Journal Value" col="value" state={jvFilters} className="ui-num" align="right" type="number" />
            </tr>
          </thead>
          <tbody className="ui-rows">
            {jvShown.length === 0 ? (
              <tr>
                <td colSpan="4">
                  <EmptyState
                    icon={BookOpen}
                    kind="new"
      title={journalEntries.length ? 'No entries match' : 'No journal entries yet'}
                    description={
                      journalEntries.length
                        ? 'Nothing in this status for the chosen period.'
                        : 'A journal entry posts a debit and a matching credit straight to the ledger — for the adjustments no document covers.'
                    }
                    routes={
                      journalEntries.length || !canCreate
                        ? undefined
                        : [
                            {
                              label: 'Post one now',
                              description: 'Pick the two ledgers, enter the amount, say why.',
                              onSelect: () => onNewJournal?.(),
                            },
                          ]
                    }
                  />
                </td>
              </tr>
            ) : (
              jvShown.map((jv) => (
                <tr key={jv.id} className="cursor-pointer" tabIndex={0} onClick={() => setSelectedJournalId(jv.id)} {...rowActionProps(jv.status !== 'REVERSED' ? (row) => { actionAnchorRef.current = row; setActionRow(jv); } : null)} onKeyUp={(event) => { if (event.key === 'Enter') setSelectedJournalId(jv.id); }}>
                  <td className="ui-col-id" title={jv.number || ''}>{jv.number}</td>
                  <td className="ui-col-date">{formatDateIn(jv.date, currentCompany)}</td>
                  <td className="ui-col-entity" title={jv.narration || ''}>{jv.narration || '—'}</td>
                  <td className="ui-col-amount">{formatMoney(journalValue(jv), currentCompany)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {actionRow ? <Popover anchorRef={actionAnchorRef} onClose={() => setActionRow(null)} minWidth={150} maxWidth={190}>
        <div role="menu" aria-label={`Actions for ${actionRow.number}`} className="p-1">
          {canCreate && canEdit && !actionRow.imported ? <button type="button" role="menuitem" className="report-menu-item w-full text-left" onClick={() => { const row = actionRow; setActionRow(null); onEditJournal?.(row); }}>Edit</button> : null}
          {(actionRow.backendEntryId ? canEdit : canDelete) ? <button type="button" role="menuitem" className="report-menu-item w-full text-left text-[rgb(var(--neg))]" onClick={() => { const row = actionRow; setActionRow(null); deleteEntry(row); }}>{actionRow.backendEntryId ? 'Reverse' : 'Delete'}</button> : null}
        </div>
      </Popover> : null}
      <TableTotals
        count={jvShown.length}
        totalCount={allJournals.length}
        noun="entries"
        figures={[{ label: 'Posted value', value: formatMoney(jvHeadline.debit, currentCompany) }]}
      />
    </DocumentListShell>
  );
}
