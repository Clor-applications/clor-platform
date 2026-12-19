import React, { StrictMode, useState } from 'react';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { COMMON_UOMS } from '../../data/uoms';
import { UomsList } from './AccountingMasters';

vi.mock('@ui/api/purchaseDocs', async (original) => ({ ...await original(), hasApiSession: () => false }));
vi.mock('@ui/permissions/usePermissions', () => ({ usePermissions: () => ({ can: () => true, loading: false }) }));

function Units({ companyId }) {
  const [db, setDb] = useState({ uoms: [{ ...COMMON_UOMS[0], companyId: 1, id: 17, name: 'Custom name' }] });
  return (
    <>
      <UomsList db={db} setDb={setDb} currentCompany={{ id: companyId }} />
      <output data-testid="units">{JSON.stringify(db.uoms)}</output>
    </>
  );
}

it('seeds presets once per company under repeated effects and keeps existing codes', () => {
  const view = (id) => <StrictMode><Units companyId={id} /></StrictMode>;
  const { rerender } = render(view(1));
  rerender(view(2));
  rerender(view(1));
  const rows = JSON.parse(screen.getByTestId('units').textContent);
  expect(rows[0]).toMatchObject({ id: 17, name: 'Custom name', companyId: 1 });
  expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  for (const companyId of [1, 2]) {
    expect(rows.filter((row) => row.companyId === companyId).map((row) => row.code).sort())
      .toEqual(COMMON_UOMS.map((unit) => unit.code).sort());
  }
});
