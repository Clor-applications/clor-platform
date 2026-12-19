import useRequest from './ui/useRequest';

export default function PayrollJournal({ id, runId, company, db, onBack, getDocumentPostings, Detail }) {
  const posting = useRequest(async () => {
    const entries = await getDocumentPostings('PAYROLL_RUN', runId, { includeReversals: true });
    const ledger = entries.find((entry) => String(entry.id) === id);
    if (!ledger) return null;
    return {
      ...ledger,
      number: ledger.entryNo,
      backendEntryId: ledger.id,
      lines: ledger.lines.map((line) => ({
        ...line,
        accountCode: line.ledgerAccount?.code,
        accountName: line.ledgerAccount?.name,
      })),
    };
  }, [id, runId, company.id, getDocumentPostings]);
  if (posting.loading || posting.refreshing) return <p role="status">Loading journal entry…</p>;
  if (posting.error || !posting.data) return <section role="alert" className="space-y-2">
    <p>{posting.error ? 'Could not load the payroll journal.' : 'This posting is unavailable in the current branch.'}</p>
    <button type="button" className="ui-btn ui-btn-secondary" onClick={posting.reload}>Retry</button>
    <button type="button" className="ui-btn ui-btn-ghost" onClick={onBack}>Back to journals</button></section>;
  return <Detail entry={posting.data} db={db} company={company} onBack={onBack} />;
}
