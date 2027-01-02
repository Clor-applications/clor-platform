import React, { useEffect, useState } from 'react';
import { getJournalEntries } from '../api/ledger';
import InvoiceJournal from '../features/sales/InvoiceJournal';

const cents = value => Math.round(Number(value || 0) * 100);

export default function PostedDocumentJournal({ docId, type, partyName, parties = [], billDescription, ...props }) {
 const [result, setResult] = useState(null);
 useEffect(() => {
   let active = true;
   getJournalEntries(200, type.toUpperCase(), { docId, allBranches: true }).then(({ entries }) => {
     const entry = entries.find(row => row.status === 'POSTED' && !row.reversedById &&
       !row.lines.every(line => String(line.description || '').startsWith('Reversal:')));
     if (active) setResult({ entry });
   }).catch(() => { if (active) setResult({ error: true }); });
   return () => { active = false; };
 }, [docId, type]);
 if (!result) return <p role="status">Loading posted journal…</p>;
 if (result.error) return <p role="alert">Could not load the posted journal.</p>;
 const rows = (result.entry?.lines || []).map(line => {
   const account = line.ledgerAccount;
   const party = line.partyId && parties.find(row => [row.id, row.backendPartyId].some(id => String(id) === String(line.partyId)));
   const name = party?.displayName || party?.name || partyName;
   return { ledger: (['AR', 'AP'].includes(account?.controlKind) && name) || account?.name,
     description: type === 'bill' && account?.controlKind === 'AP' ? billDescription : line.description, debit: cents(line.debit), credit: cents(line.credit) };
 });
 return <InvoiceJournal {...props} rows={rows} emptyMessage="No posted journal found for this voucher." />;
}
