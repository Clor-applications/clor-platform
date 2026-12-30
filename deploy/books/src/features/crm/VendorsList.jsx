import React, { useMemo, useState } from 'react';
import { Plus, Truck } from 'lucide-react';

import { ColumnHeader, useColumnFilters } from '../../components/ColumnFilters';
import { useListSearch } from '../../components/ListToolbar';
import { EmptyState, TableTotals } from '../../components/ui/Primitives';
import DocumentListShell from '../../components/list/DocumentListShell';
import { VendorForm } from '../../components/pickers/VendorPicker';
import CustomerDetailPage from './CustomerDetailPage';
import { getVendorDisplayName } from '../../utils/contacts';
import { branchLabel } from '../../utils/branchLabel';
import { formatMoney } from '../../utils/money';
import { isGstRegistered, outstandingByParty, standingOf } from '../../utils/partyStanding';
import { exportFormatFromKey, exportMenuItem, runListExport } from '../../components/list/exportMenu';

/**
 * The vendor master.
 *
 * Lifted out of App.jsx when it moved onto the shared list layout: it is a
 * screen in its own right, and a screen that cannot be rendered on its own
 * cannot be tested on its own either.
 */
export default function VendorsList({ db, setDb, currentCompany, initialPartyId = null }) {
  const vendors = db.vendors.filter((v) => v.companyId === currentCompany.id);
  const companyBranches = (db.branches || []).filter(branch => String(branch.companyId) === String(currentCompany.id));
  const vendorSearch = useListSearch(vendors, [(v) => getVendorDisplayName(v), 'phone', 'mobile', 'email', 'gstin']);
  const vendorSearchFilters = useColumnFilters();
  const shownVendors = vendorSearchFilters.applyFilters(vendorSearch.filtered, {
    name: (r) => getVendorDisplayName(r),
    phone: (r) => r.mobile || r.phone || '',
    email: (r) => r.email,
    gstReg: (r) => r.gstRegistration,
    gstin: (r) => r.gstin,
    branch: (r) => branchLabel(r, companyBranches),
  });
  const [isCreating, setIsCreating] = useState(false);
  const [editingVendor, setEditingVendor] = useState(null);
  const [viewingVendor, setViewingVendor] = useState(() => initialPartyId == null ? null : vendors.find((party) => String(party.id) === String(initialPartyId)) || null);

  /*
   * What is owed to each vendor, from the bills themselves — the mirror of the
   * customer side, and computed the same way for the same reason: the stored
   * `balance` was never maintained and read ₹0.00 for everybody.
   */
  const vendorStanding = useMemo(
    () => outstandingByParty({ docs: db.bills || [], notes: db.debitNotes || [], parties: db.vendors || [], idKey: 'vendorId', companyId: currentCompany.id }),
    [db.bills, db.debitNotes, db.vendors, currentCompany.id]
  );

  const [vendStatus, setVendStatus] = useState('');
  const VEND_STATUS_TABS = [
    { value: '', label: 'All', tone: 'all' },
    { value: 'Owed', label: 'You owe', tone: 'outstanding' },
    { value: 'Overdue', label: 'Overdue', tone: 'overdue' },
    { value: 'Registered', label: 'GST registered', tone: 'paid' },
    { value: 'Unregistered', label: 'Unregistered', tone: 'draft' },
  ];
  const vendMatches = (v, tab) => {
    const st = standingOf(vendorStanding, v.id);
    if (tab === 'Owed') return st.outstanding > 0.0001;
    if (tab === 'Overdue') return st.overdue > 0.0001;
    if (tab === 'Registered') return isGstRegistered(v);
    if (tab === 'Unregistered') return !isGstRegistered(v);
    return true;
  };
  const visibleVendors = vendStatus ? shownVendors.filter((v) => vendMatches(v, vendStatus)) : shownVendors;

  const vendStatusCounts = useMemo(() => {
    const counts = { '': shownVendors.length };
    for (const t of VEND_STATUS_TABS) {
      if (!t.value) continue;
      counts[t.value] = shownVendors.filter((v) => vendMatches(v, t.value)).length;
    }
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownVendors, vendorStanding]);

  const payable = shownVendors.reduce((total, vendor) => total + standingOf(vendorStanding, vendor.id).outstanding, 0);

  const vendExportColumns = [
    { key: 'name', label: 'Name', value: (r) => getVendorDisplayName(r) },
    { key: 'phone', label: 'Phone', value: (r) => r.mobile || r.phone || '' },
    { key: 'email', label: 'Email' },
    { key: 'gstRegistration', label: 'GST Reg.' },
    { key: 'gstin', label: 'GSTIN' },
    { key: 'branch', label: 'Location', value: (r) => branchLabel(r, companyBranches) },
    { key: 'outstanding', label: 'Payable', value: (r) => standingOf(vendorStanding, r.id).outstanding },
    { key: 'overdue', label: 'Overdue', value: (r) => standingOf(vendorStanding, r.id).overdue },
  ];

  const onEditVendor = (vendor) => {
    setEditingVendor(vendor);
    setIsCreating(false);
  };
  if (viewingVendor) {
    return (
      <CustomerDetailPage
        db={db}
        currentCompany={currentCompany}
        customer={viewingVendor}
        partyKind="vendor"
        onBack={() => setViewingVendor(null)}
        onEdit={() => {
          const v = viewingVendor;
          setViewingVendor(null);
          onEditVendor(v);
        }}
      />
    );
  }

  /*
   * The form carries its own header — the name on the left, Back, Cancel, Save
   * and the ⋮ on the right, which is what the spec asks for. This screen used
   * to print a second heading and a second Back above the card, so the title
   * appeared twice and there were two ways back that looked like different
   * things.
   */
  if (isCreating) {
    const seed = isCreating === true ? null : isCreating;
    return (
      <div className="space-y-6">
        <VendorForm
          db={db}
          setDb={setDb}
          currentCompany={currentCompany}
          seedData={seed}
          onClose={() => setIsCreating(false)}
        />
      </div>
    );
  }

  if (editingVendor) {
    return (
      <div className="space-y-6">
        <VendorForm
          db={db}
          setDb={setDb}
          currentCompany={currentCompany}
          initialData={editingVendor}
          onClose={() => setEditingVendor(null)}
          onDuplicate={(values) => {
            setEditingVendor(null);
            setIsCreating(values);
          }}
        />
      </div>
    );
  }

  return (
    <DocumentListShell
      entity="vendors"
      title="Vendors"
      compact
      tight
      className="customer-list-page"
      company={currentCompany}
      search={{
        value: vendorSearch.query,
        onChange: vendorSearch.setQuery,
        placeholder: 'Search vendors…',
        label: 'Search vendors',
      }}
      moreItems={[exportMenuItem('Export vendors')]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({
          format,
          title: 'Vendors',
          fileName: `Vendors_${currentCompany?.name || 'company'}`,
          label: 'vendor(s)',
          columns: vendExportColumns,
          rows: visibleVendors,
        });
      }}
      primary={
        <button type="button" onClick={() => setIsCreating(true)} className="ui-btn ui-btn-primary">
          <Plus size={16} aria-hidden="true" /> New Vendor
        </button>
      }
      savedView={{ filters: vendorSearchFilters }}
      tabs={VEND_STATUS_TABS}
      tabsLabel="Vendor filter"
      statusInHeader
      statusValue={vendStatus}
      statusCounts={vendStatusCounts}
      onStatusChange={setVendStatus}
    >
      <div className="overflow-x-auto ui-table-scroll customer-table-scroll">
        <table className="ui-table ui-table-wide ui-table-sticky branch-fill-table customers-fill-table">
          <thead>
            <tr>
              <ColumnHeader label="Name" col="name" state={vendorSearchFilters} className="branch-fill-grow" />
              <ColumnHeader label="Phone" col="phone" state={vendorSearchFilters} />
              <ColumnHeader label="Email" col="email" state={vendorSearchFilters} />
              <ColumnHeader label="GST Reg." col="gstReg" state={vendorSearchFilters} />
              <ColumnHeader label="GSTIN" col="gstin" state={vendorSearchFilters} />
              <ColumnHeader label="Location" col="branch" state={vendorSearchFilters} />
              <th scope="col" className="ui-num">Payable</th>
              <th scope="col" className="ui-num">Overdue</th>
            </tr>
          </thead>
          <tbody className="ui-rows">
            {visibleVendors.length === 0 ? (
              <tr>
                <td colSpan="8">
                  <EmptyState
                    icon={Truck}
                    kind="new"
      title={vendStatus ? 'No vendors match' : 'No vendors yet'}
                    description={
                      vendStatus
                        ? 'Nothing in this company matches that filter.'
                        : 'A vendor is who a bill comes from — their GSTIN decides whether you can claim the tax on it.'
                    }
                    routes={
                      vendStatus
                        ? undefined
                        : [
                            {
                              label: 'Add one now',
                              description: 'Name, GSTIN, how you pay them.',
                              onSelect: () => setIsCreating(true),
                            },
                            {
                              label: 'Import your list',
                              description: 'Bring across the suppliers you already buy from.',
                              onSelect: () => setIsCreating(true),
                            },
                          ]
                    }
                  />
                </td>
              </tr>
            ) : (
              visibleVendors.map((vendor) => (
                <tr
                  key={vendor.id}
                  className="cursor-pointer"
                  onClick={(e) => {
                    if (e.target?.closest?.('button')) return;
                    setViewingVendor(vendor);
                  }}
                >
                  <td className="ui-col-entity truncate" title={getVendorDisplayName(vendor) || ''}>
                    {getVendorDisplayName(vendor) || '-'}
                  </td>
                  <td className="ui-col-meta">{vendor.mobile || vendor.phone || '-'}</td>
                  <td className="ui-col-meta truncate" title={vendor.email || ''}>
                    {vendor.email || '-'}
                  </td>
                  <td className="ui-col-meta">{vendor.gstRegistration || 'Unregistered'}</td>
                  <td className="ui-col-meta truncate" title={vendor.gstin || ''}>
                    {vendor.gstin || '-'}
                  </td>
                  <td className="ui-col-meta truncate" title={branchLabel(vendor, companyBranches)}>{branchLabel(vendor, companyBranches)}</td>
                  <td className="ui-col-amount">
                    {formatMoney(standingOf(vendorStanding, vendor.id).outstanding, currentCompany)}
                  </td>
                  <td className="ui-col-amount">
                    {standingOf(vendorStanding, vendor.id).overdue > 0.0001 ? (
                      <span className="ui-amount-neg">
                        {formatMoney(standingOf(vendorStanding, vendor.id).overdue, currentCompany)}
                      </span>
                    ) : (
                      <span className="ui-muted">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <TableTotals
        count={visibleVendors.length}
        totalCount={vendors.length}
        noun="vendors"
        figures={[{ label: 'Payable', value: formatMoney(payable, currentCompany) }]}
      />
    </DocumentListShell>
  );
}
