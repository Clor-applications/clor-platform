import React, { useState } from 'react';
import { Download } from '@ui/components/ui/lineIcons';
import { Button } from '@ui/components/ui/Primitives';
import { notify } from '@ui/components/ui/notify';
import { dayTimeText, errorWords } from '@ui/utils/errorWords';
import { exportCompanyData } from '@platform/admin/dataExport';
import { requestOpenScreen } from '@platform/context';
import { LoadError, PageHead } from './wsKit';
import './workspace.css';

const number = (value) => Number(value || 0).toLocaleString('en-IN');
const kb = (bytes) => `${number(Math.max(1, Math.round(bytes / 1024)))} KB`;

const Row = ({ label, value }) => (
  <div>
    <dt>{label}</dt>
    <dd>{value}</dd>
  </div>
);

function ExportPanel({ title, description, action, scope, busy, failure, last, onDownload, highlights, footnote }) {
  return (
    <section className="ws-data-card" aria-labelledby={`ws-export-${scope}`}>
      <div className="ws-data-card-lead">
        <div>
          <h2 className="ws-h2" id={`ws-export-${scope}`}>{title}</h2>
          <p>{description}</p>
          {footnote ? <p className="ws-data-note">{footnote}</p> : null}
        </div>
        <Button
          plain
          className={`ws-btn ${scope === 'data' ? 'ws-btn--primary' : 'ws-btn--quiet'}`}
          icon={Download}
          loading={busy === scope}
          disabled={Boolean(busy) && busy !== scope}
          onClick={() => onDownload(scope)}
        >
          {busy === scope ? 'Preparing…' : action}
        </Button>
      </div>

      {failure?.scope === scope ? (
        <LoadError onRetry={() => onDownload(scope)}>{failure.message}</LoadError>
      ) : null}
      {last ? (
        <div className="ws-data-result">
          <div>
            <h3 className="ws-data-subhead">Last downloaded</h3>
            <dl className="ws-data-facts">
              <Row label="When" value={dayTimeText(last.at)} />
              <Row label="Records" value={number(last.rows)} />
              <Row label="File size" value={kb(last.size)} />
              {highlights.map(([label, key]) => <Row key={key} label={label} value={number(last.counts[key])} />)}
            </dl>
          </div>
          {last.withheld.length ? (
            <div>
              <h3 className="ws-data-subhead">Left out of this copy</h3>
              <ul className="ws-data-exclusions">
                {last.withheld.map(({ domain, reason }) => (
                  <li key={domain}><strong className="capitalize">{domain}</strong> · {reason}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export default function DataBackup({ currentCompany }) {
  const [busy, setBusy] = useState('');
  const [last, setLast] = useState({});
  const [failure, setFailure] = useState(null);

  async function download(scope) {
    if (busy) return;
    setBusy(scope);
    setFailure(null);
    try {
      const payload = await exportCompanyData(scope);
      const counts = payload?.export?.counts || {};
      const rows = Object.values(counts).reduce((total, count) => total + Number(count || 0), 0);
      const withheld = Array.isArray(payload?.export?.withheld) ? payload.export.withheld : [];

      const stamp = new Date().toISOString().slice(0, 10);
      const name = String(currentCompany?.name || 'company').replace(/[\\/:*?"<>|]+/g, '-');
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${name}-${scope}-${stamp}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      setLast((previous) => ({ ...previous, [scope]: { at: new Date(), rows, counts, size: blob.size, withheld } }));
      notify.success(
        withheld.length
          ? `${number(rows)} records downloaded. ${withheld.map((item) => item.domain).join(' and ')} left out.`
          : `${number(rows)} records downloaded.`,
      );
    } catch (error) {
      setFailure({ scope, message: errorWords(error, 'download the export') });
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="ws ws-data-closing-page">
      <div className="ws-inner ws-board">
        <PageHead
          crumbs={['Settings', 'Data & closing']}
          title="Data & closing"
          description="Download records or configuration for this company as a JSON file."
        />

        <div className="ws-data-stack">
          <p className="ws-data-intro">
            Download a JSON file for <strong>{currentCompany?.name || 'this company'}</strong>.
          </p>
          <ExportPanel
            title="Books and documents"
            description="Customers, vendors, items, invoices, bills, payments and journal entries."
            action="Download data"
            scope="data"
            busy={busy}
            failure={failure}
            last={last.data}
            onDownload={download}
            highlights={[
              ['Invoices', 'invoices'],
              ['Journal entries', 'journalEntries'],
              ['Customers & vendors', 'parties'],
            ]}
          />
          <ExportPanel
            title="Configuration"
            description="Branches, warehouses, chart of accounts, numbering series, roles, tax rates and approval rules."
            action="Download configuration"
            scope="configuration"
            busy={busy}
            failure={failure}
            last={last.configuration}
            onDownload={download}
            highlights={[
              ['Ledger accounts', 'ledgerAccounts'],
              ['Roles', 'roles'],
              ['Numbering series', 'numberSeries'],
            ]}
            footnote="Passwords and API secrets are left out."
          />

          <section className="ws-data-notes" aria-labelledby="ws-data-notes">
            <h2 className="ws-h2" id="ws-data-notes">Backups and retention</h2>
            <dl>
              <div><dt>Scheduled backups</dt><dd>Scheduled exports are not connected yet. Download is the only way to take a copy.</dd></div>
              <div>
                <dt>Restoring records</dt>
                <dd>Restoring from an export is not available yet. For help, contact{' '}
                  <button type="button" className="ws-link" onClick={() => requestOpenScreen('support')}>CLOR support</button>.
                </dd>
              </div>
              <div>
                <dt>Closing a company</dt>
                <dd>The Close company tab shows the notice period. Download a full export there and keep a copy for your records.</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
