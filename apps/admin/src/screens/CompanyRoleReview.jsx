import React, { useEffect, useRef, useState } from 'react';
import { appsText, indiaTime } from './outsideAccessModel';

function Permissions({ title, items }) {
  const [search, setSearch] = useState('');
  if (!items.length) return null;
  const list = rows => <ul>{rows.map((item, i) => <li key={i}>{item}</li>)}</ul>;
  const words = search.toLowerCase().trim().split(/\s+/);
  const results = search.trim() ? items.filter(item => words.every(word => item.toLowerCase().includes(word))) : items.slice(3);
  return <div>
    <strong>{title} ({items.length})</strong>
    {!search.trim() && list(items.slice(0, 3))}
    {items.length > 3 && <details onToggle={event => { if (!event.currentTarget.open) setSearch(''); }}>
      <summary>Show {items.length - 3} more{items.length > 8 && ' or search'}</summary>
      {items.length > 8 && <label className="block">
        <span className="ui-label">Find a task</span>
        <input type="search" aria-label={'Find a task · ' + title} className="ui-input w-full" placeholder="Try invoices or export"
          value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} />
      </label>}
      {search.trim() && <p role="status">{results.length ? results.length + ' of ' + items.length + ' match' : 'No matches. Clear the search to see the list.'}</p>}
      {list(results)}
    </details>}
  </div>;
}

function Rights({ changes }) {
  const { gain, lose, ownBefore, ownAfter, adminBefore, adminAfter } = changes;
  return <>
    {adminBefore !== adminAfter && <p className="ws-notice">{adminAfter
      ? 'Gains administrator access. They can manage people and roles. Check that this is intended.'
      : 'Loses administrator access. Another active administrator must stay in the company.'}</p>}
    {ownBefore !== ownAfter && <p>{ownAfter ? 'Limited to documents they created.' : 'The own-document limit ends for any remaining permissions.'}</p>}
    <Permissions title="Gains" items={gain} />
    <Permissions title="Loses" items={lose} />
    {!gain.length && !lose.length && adminBefore === adminAfter && ownBefore === ownAfter && <p>No change to these permissions.</p>}
  </>;
}

export default function CompanyRoleReview({ review, company, onBack, busy }) {
  const title = useRef(null);
  useEffect(() => { title.current?.focus(); }, [review]);
  const { from, to, groups, profiles, branchRoles, warehouseRoles, limit } = review;
  const combined = groups.length === 1 && JSON.stringify(groups[0].changes) === JSON.stringify(review.company);
  return <section className="ws-access-preview ws-company-review" aria-labelledby="role-review-heading">
    <h3 className="ws-panel-title" id="role-review-heading" ref={title} tabIndex={-1}>{review.name} · {company}</h3>
    <dl>
      <div><dt>Current company roles</dt><dd>{from.join(', ') || 'None'}</dd></div>
      <div><dt>{review.unchanged ? 'Selected role' : 'After saving'}</dt><dd>{to || 'No direct company role'}</dd></div>
    </dl>
    {review.unchanged ? <p role="status">This is already the current role choice. No further save is needed.</p>
      : !from.length ? <p>Saving adds this role in this company only. The account role stays the same.</p>
      : <p>Saving replaces {from.length > 1 ? 'all ' + from.length + ' direct company roles' : 'the direct company role'} here. Other companies and the account role stay the same.</p>}
    {!review.active && <p className="ws-notice">Their sign-in is inactive. A role change will not turn it on.</p>}
    {limit && <p className="ws-notice">Outside access · {appsText(limit.apps)} · {indiaTime(limit.until)}.
      {limit.stopped ? ' Access is stopped. These permissions may apply if access returns.' : ' The role cannot extend this access.'}</p>}
    {Boolean(profiles.length || branchRoles.length || warehouseRoles) && <div>
      <strong>Stays in place</strong>
      {profiles.length > 0 && <p>Roles from profiles · {profiles.join(', ')}</p>}
      {branchRoles.length > 0 && <p>Branch roles · {branchRoles.join(', ')}</p>}
      {warehouseRoles > 0 && <p>Warehouse roles ({warehouseRoles}) can still add sales, purchase and stock permissions at those locations.</p>}
    </div>}
    {!review.unchanged && <>
      <p>These are role permissions. The plan and record limits still apply{review.restrictionCount ? ' (' + review.restrictionCount + ' record limits)' : ''}.</p>
      {!groups.length && <p>No branch is assigned. Check branch access before asking them to open an app.</p>}
      <ul>
        <li><strong>{combined ? 'Company and branches · ' + groups[0].branches.join(', ') : 'Company-wide permissions'}</strong>
          <Rights changes={review.company} /></li>
        {!combined && groups.map(({ branches, changes }) => <li key={JSON.stringify(branches)}>
          <strong>At {branches.join(', ')}</strong>
          <Rights changes={changes} />
        </li>)}
      </ul>
      <Permissions title="Blocked by the outside app limit" items={review.excluded} />
    </>}
    <button type="button" disabled={busy} className="ws-btn ws-btn--quiet" onClick={onBack}>Choose another role</button>
  </section>;
}
