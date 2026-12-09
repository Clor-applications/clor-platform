import React, { useState } from 'react';

import { Panel } from '../../apps/admin/src/screens/wsKit';
import { opsAccounts } from './api';
import { Err, Loading, errorWords } from './kit';

export function ChooseCustomer({ onSelect }) {
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function search(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMatches(null);
    try {
      const found = await opsAccounts({ q: query.trim(), status: 'all', page: 0 });
      setMatches(found.accounts);
    } catch (failure) {
      setError(errorWords(failure, 'find the customer'));
    } finally {
      setBusy(false);
    }
  }
  return <Panel title="Choose a customer">
    <form className="platform-check-toolbar" onSubmit={search}>
      <label>Customer name or code<input className="ui-input" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <button type="submit" className="ws-btn ws-btn--quiet" disabled={busy || !query.trim()}>Find customer</button>
    </form>
    <Err>{error}</Err>
    {busy ? <Loading /> : null}
    {matches?.length ? <ul className="ws-list">
      {matches.map((account) => <li key={account.id}><button type="button" className="ws-link"
        onClick={() => onSelect(account.id)}>{account.title || account.name || account.code}{account.code ? ' · ' + account.code : ''}</button></li>)}
    </ul> : null}
    {matches?.length === 0 ? <p>No matching customer accounts.</p> : null}
  </Panel>;
}
