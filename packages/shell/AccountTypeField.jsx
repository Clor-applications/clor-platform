import React from 'react';

export default function AccountTypeField({ value, onChange, disabled }) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="ui-label">Account type</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {[['COMPANY', 'Regular company'], ['CA_FIRM', 'CA firm']].map(([key, title]) => (
          <label key={key} className="ui-panel flex cursor-pointer items-center gap-2 px-3 py-3 text-sm font-medium"
            style={value === key ? { borderColor: 'rgb(var(--brand))' } : undefined}>
            <input type="radio" name="accountType" value={key} checked={value === key} onChange={() => onChange(key)} />
            {title}
          </label>
        ))}
      </div>
      <p className="ui-caption" aria-live="polite">{value === 'CA_FIRM'
        ? 'Owners and admins get a CA Firm Workspace in Admin Centre. Each client grants access separately.'
        : 'Choose CA firm if your team manages accounts for clients.'}</p>
    </fieldset>
  );
}
