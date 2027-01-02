import React, { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PostedDocumentJournal from '../../components/PostedDocumentJournal';
import PosSettings from './PosSettings';
import { MobileInput } from '../../components/ui/MobileInput';
import { defaults, matchingCustomers, mobileKey, validMobile, photoKey, posApi, printPos, formatPosMoney } from './posOptions';
import Drawer from '../../components/ui/Drawer';
import Popover from '../../components/ui/Popover';
import './PosScreen.css';
import { ArrowLeft, Banknote, CreditCard, Minus, MoreVertical, Phone, Plus, QrCode, ScanLine, ShoppingCart, Trash2, UserRound } from 'lucide-react';
import { confirmDialog, notify } from '../../components/ui/notify';
import { CustomerForm } from '../../components/pickers/CustomerPicker';
import { getCustomerDisplayName, partyMobile } from '../../utils/contacts';
import { computeInventorySummaryByItemId, isStockItem } from '../../utils/inventory';
import { computeGstForLines, getCompanyGstProfile, getPartyGstProfile, isIntraStateSupply, isGstRegistrationActive } from '../../utils/gst';
import { formatNumber } from '../../utils/money';
import { blockIfClosed } from '../../utils/bookClose';
import { formatDateIn } from '../../utils/dates';
import { checkoutErrorCode, newCheckoutId, posCheckoutApi } from '../../api/posCheckout';
import { hasApiSession } from '../../api/purchaseDocs';
import { connected } from '../../api/locationSeries';

/**
 * Point of sale — the fast lane for counter sales. Search or tap items, take
 * cash/UPI/card, done.
 *
 * The server rings the sale up, as one transaction: invoice, sale posting,
 * receipt into the account this branch configured for the tender, allocation,
 * receipt posting, settlement. What this screen keeps locally afterwards is a
 * projection of that — the server's numbers and ids, not a second set of books.
 * It used to be the other way round: the invoice went to the server marked
 * Paid, the receipt lived only here, and the ledger carried the sale as still
 * owed.
 */

/** The three the counter takes, in the spelling the books use. */
const TENDERS = [
  { key: 'CASH', label: 'Cash', icon: Banknote },
  { key: 'UPI', label: 'UPI', icon: QrCode },
  { key: 'CARD', label: 'Card', icon: CreditCard },
];
const tenderLabel = (key) => {
  const mode = String(key || '').toUpperCase();
  return TENDERS.find(t => t.key === mode)?.label || (mode === 'CREDIT' ? 'Credit' : 'Unknown');
};

// A tab number identifies an open cart on this till, never an invoice number.
const emptyBill = (id, paymentKey) => ({
  id, cart: [], fields: {}, matches: [], customer: null, customerName: '', customerMobile: '', search: '', paymentKey, checkoutId: '',
});

function billLabel(bill) {
  const customer = bill.customerName.trim() || bill.customerMobile.replace(/\D/g, '').slice(-4);
  return 'Bill ' + bill.id + (customer ? ' · ' + customer : '');
}

function PosBillingScreen({ db, stockDb = db, branchId, locations, warehouses, defaultWarehouseId, onBranchChange, onBillsChange, setDb, currentCompany, onNavigate, settings, configuredTenders = [], paymentOptions = [], photos, visible, customers, balances, creditPoints, picked, clearPick }) {
  const companyId = currentCompany.id;
  const selectedLocation = locations.find(b => String(b.id) === branchId);
  const [invoicePreview, setInvoicePreview] = useState('\u2026');
  const [previewRevision, refreshPreview] = React.useReducer(n => n + 1, 0);
  const previewDate = new Date().toISOString().slice(0, 10);
  useEffect(() => {
    if (!visible) return;
    window.addEventListener('focus', refreshPreview);
    return () => window.removeEventListener('focus', refreshPreview);
  }, [visible]);
  // Only checkout reserves a number. Another cashier can post between preview and payment.
  useEffect(() => {
    if (!visible) return;
    if (!branchId || !connected()) {
      setInvoicePreview('Unavailable');
      return;
    }
    let active = true;
    setInvoicePreview('\u2026');
    const query = new URLSearchParams({ date: previewDate });
    posApi('next-invoice?' + query, undefined, 'GET', branchId)
      .then(result => { if (active) setInvoicePreview(result?.number || 'Unavailable'); })
      .catch(() => { if (active) setInvoicePreview('Unavailable'); });
    return () => { active = false; };
  }, [visible, branchId, previewDate, previewRevision]);

  const items = useMemo(
    () => (db.items || []).filter((i) => i.companyId === companyId && Number(i.salePrice || 0) > 0),
    [db.items, companyId]
  );

  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const methods = [
    ...TENDERS.filter(t => configuredTenders.includes(t.key)).map(t => ({ ...t, tender: t.key })),
    ...paymentOptions.map(o => ({ key: o.id, label: o.name, tender: o.tender, id: o.id })),
  ];
  const [bills, setBills] = useState(() => [emptyBill(1, methods[0]?.key)]);
  const [activeId, setActiveId] = useState(1);
  const nextBillId = useRef(2);
  const searchRef = useRef(null);
  const activeTabRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const activeBill = bills.find(bill => bill.id === activeId);
  const { search, cart, customer, customerName, customerMobile } = activeBill;
  const selectedMethod = activeBill.paymentKey ? methods.find(m => m.key === activeBill.paymentKey) : methods[0];
  const { tender, id: paymentOptionId } = selectedMethod || {};

  const updateBill = patch => {
    setBills(previous => previous.map(bill => bill.id === activeId ? { ...bill, ...patch } : bill));
  };

  const hasWork = bills.some(b => b.cart.length || b.customer || b.customerName.trim() || b.customerMobile.trim() || Object.values(b.fields).some(Boolean));
  useLayoutEffect(() => { onBillsChange(hasWork); }, [hasWork, onBillsChange]);

  const assigned = settings.warehouseId || defaultWarehouseId;
  const warehouseId = warehouses.find(w => String(w.id) === assigned)?.id || '';
  const stock = useMemo(() => warehouseId
    ? computeInventorySummaryByItemId({ db: stockDb, companyId, warehouseId })
    : new Map(), [stockDb, companyId, warehouseId]);
  const available = id => stock.get(String(id))?.closingQty ?? 0;
  const trackedItem = item => isStockItem(item) && item.trackInventory !== false;
  const visibleItems = settings.showSoldOut ? items : items.filter(item => !trackedItem(item) || available(item.id) > 0);
  const needsWarehouse = cart.some(c => c.tracked);
  // A parked bill can become short when another bill sells the last units.
  const shortage = warehouseId && cart.find(c => c.tracked && c.qty > available(c.itemId) + 1e-9);
  const replayOnly = !!(shortage && activeBill.checkoutId);
  const selectLocation = id => {
    if (hasWork) {
      notify.error('Finish or cancel open bills before changing location.');
      return;
    }
    onBranchChange?.(id);
  };

  const defaultBuyer = settings.walkInCustomerId
    ? getCustomerDisplayName(customers.find(c => c.backendPartyId === settings.walkInCustomerId)) || 'Default customer'
    : settings.walkInCustomer;
  const incompleteMobile = !!customerMobile && !validMobile(customerMobile);
  const selectCustomer = (saved, mobile = mobileKey(partyMobile(saved))) => updateBill({
    customer: saved, customerName: getCustomerDisplayName(saved), customerMobile: mobile,
    matches: [], checking: false, lookupError: false,
  });
  const enterMobile = mobile => {
    const matches = matchingCustomers(customers, mobile);
    const match = matches.length === 1 ? matches[0] : null;
    updateBill({
      customerMobile: mobile, customer: match, matches, pickedId: null,
      customerName: match ? getCustomerDisplayName(match) : customer ? '' : customerName,
      checking: hasApiSession() && validMobile(mobile), lookupError: false,
    });
  };

  // The customer master refreshes during billing. Read its latest local IDs when
  // the lookup returns without restarting the request on each refresh.
  const mergeCustomerMatches = useEffectEvent(rows => rows.map(p => {
    const local = customers.find(c => c.backendPartyId === p.backendPartyId);
    return { ...local, ...p, displayName: p.name, id: local?.id ?? p.backendPartyId,
      billingAddress: { ...local?.billingAddress, state: p.state } };
  }));
  const retryLookup = () => updateBill({ checking: true, lookupError: false });

  useEffect(() => {
    const pickedId = activeBill.pickedId;
    if (!visible || !activeBill.checking || (!pickedId && !validMobile(customerMobile))) return;
    let pending = true;
    let timeout;
    const finish = matches => {
      if (!pending) return;
      pending = false;
      clearTimeout(timeout);
      setBills(prev => prev.map(b => {
        if (b.id !== activeId || b.customerMobile !== customerMobile || b.pickedId !== pickedId || !b.checking) return b;
        if (!matches) return { ...b, checking: false, lookupError: true };
        const found = matches.length === 1 ? matches[0] : null;
        return { ...b, checking: false, matches, lookupError: false,
          customer: found, customerMobile: mobileKey(found?.mobile) || b.customerMobile, customerName: found ? getCustomerDisplayName(found) : b.customer ? '' : b.customerName };
      }));
    };
    const timer = setTimeout(async () => {
      timeout = setTimeout(() => finish(null), 8000);
      try {
        const query = pickedId ? { id: pickedId } : { mobile: customerMobile };
        const data = await posApi('customer-lookup', query, 'POST', branchId);
        if (pending) finish(mergeCustomerMatches(data.customers));
      } catch { finish(null); }
    }, 250);
    return () => { pending = false; clearTimeout(timer); clearTimeout(timeout); };
  }, [visible, activeId, activeBill.checking, activeBill.pickedId, customerMobile, branchId]);

  useEffect(() => {
    if (!picked) return;
    const mobile = mobileKey(partyMobile(picked));
    setBills(list => list.map(b => b.id === activeId ? { ...b, matches: [], customer: picked,
      customerName: getCustomerDisplayName(picked), customerMobile: mobile, lookupError: false,
      checking: hasApiSession() && !!picked.backendPartyId, pickedId: picked.backendPartyId } : b));
    clearPick(null);
  }, [activeId, picked, clearPick]);

  const addBill = () => {
    const bill = emptyBill(nextBillId.current++, methods[0]?.key);
    setBills(previous => [...previous, bill]);
    setActiveId(bill.id);
  };

  const closeBill = () => {
    const index = bills.indexOf(activeBill);
    const remaining = bills.filter(bill => bill.id !== activeId);
    if (!remaining.length) {
      nextBillId.current = 2;
      remaining.push(emptyBill(1, methods[0]?.key));
    }
    setBills(remaining);
    setActiveId(remaining[Math.max(0, index - 1)].id);
  };

  const hasDetails = !!(cart.length || customerName.trim() || customerMobile.trim() || Object.values(activeBill.fields).some(Boolean));
  const cancelBill = async () => {
    if (hasDetails && !(await confirmDialog({
      title: 'Cancel ' + billLabel(activeBill) + '?',
      message: 'This will discard the items and customer details for this bill.',
      confirmLabel: 'Discard bill',
    }))) return;
    closeBill();
  };

  useLayoutEffect(() => {
    if (!visible) return;
    activeTabRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    searchRef.current?.focus({ preventScroll: true });
  }, [activeId, busy, visible]);

  const filtered = visibleItems.filter(
    (i) =>
      !search ||
      String(i.name || '').toLowerCase().includes(search.toLowerCase()) ||
      String(i.code || '').toLowerCase().includes(search.toLowerCase()) ||
      String(i.barcode || '').toLowerCase() === search.toLowerCase()
  );

  /**
   * Barcode scanners are keyboards that type fast and press Enter. Enter in
   * the search box with an exact barcode/code match adds the item and clears
   * the box, so back-to-back scans just work.
   */
  const onSearchKeyDown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const term = search.trim().toLowerCase();
    if (!term) return;
    const hit =
      visibleItems.find((i) => String(i.barcode || '').toLowerCase() === term) ||
      visibleItems.find((i) => String(i.code || '').toLowerCase() === term) ||
      (filtered.length === 1 ? filtered[0] : null);
    if (hit) {
      addToCart(hit);
      updateBill({ search: '' });
    } else {
      notify.error(`No item matches "${search.trim()}"`);
    }
  };

  // Only edits to this cart start a new checkout attempt. Switching tabs
  // must retain the original id if the server response was lost.
  const changeCart = transform => {
    setBills(previous => previous.map(bill => bill.id === activeId
      ? { ...bill, cart: transform(bill.cart), checkoutId: '' }
      : bill));
  };

  // Reveal the scanned product without taking focus from the scanner input.
  const cartLinesRef = useRef(null);
  const scannedItem = useRef(null);
  useLayoutEffect(() => {
    if (scannedItem.current == null) return;
    const index = cart.findIndex(line => line.itemId === scannedItem.current);
    cartLinesRef.current?.children[index]?.scrollIntoView?.({ block: 'nearest' });
    scannedItem.current = null;
  }, [cart]);

  const addToCart = (item) => {
    if (trackedItem(item) && !warehouseId) {
      notify.error('Assign a warehouse in POS Settings under General.');
      return;
    }
    if (trackedItem(item) && available(item.id) <= 0) {
      notify.error(item.name + ' is out of stock.');
      return;
    }
    scannedItem.current = item.id;
    changeCart((prev) => {
      const existing = prev.find((c) => c.itemId === item.id);
      if (existing) return prev.map((c) => (c.itemId === item.id ? { ...c, qty: c.qty + 1 } : c));
      return [...prev, { itemId: item.id, backendItemId: item.backendItemId, tracked: trackedItem(item), name: item.name, rate: Number(item.salePrice || 0), gstRate: Number(item.gstRate || 0), discount: 0, qty: 1 }];
    });
  };
  const drop = (itemId) => {
    changeCart((prev) => prev.filter((c) => c.itemId !== itemId));
  };
  const editLine = (itemId, key, value) => {
    changeCart((prev) => prev.map((c) => c.itemId === itemId ? { ...c, [key]: Math.max(0, Number(value) || 0) } : c));
  };

  // Use the Sales Invoice supply calculation for a customer saved at the till.
  const { state: customerState, gstin: customerGstin } = getPartyGstProfile(customer);
  const supplyState = selectedLocation?.state || getCompanyGstProfile(currentCompany).state;
  const gstActive = isGstRegistrationActive(currentCompany, {
    state: supplyState,
    gstin: selectedLocation?.gstin || selectedLocation?.gstIn || currentCompany.gstin,
  });
  const isIntra = isIntraStateSupply({
    companyState: supplyState,
    partyState: customerState,
  });
  const taxType = isIntra ? 'CGST_SGST' : 'IGST';
  const computed = computeGstForLines({
    lines: cart.map((c) => ({ itemId: String(c.itemId), backendItemId: c.backendItemId, trackInventory: c.tracked, description: c.name, quantity: c.qty, rate: c.rate, discountPct: c.discount, gstRate: gstActive ? c.gstRate : 0 })),
    isIntra,
  });

  const rewardBalance = customer ? Math.max(balances[customer.backendPartyId] || 0, customer.rewardBalance || 0) : 0;
  const earned = customer && settings.rewards ? Math.floor(Math.round(computed.total * 100) / (100 * settings.spend)) * settings.points : 0;
  const checkout = async () => {
    if (!selectedMethod || (shortage && !replayOnly) || computed.total <= 0) return;
    if (!cart.length) {
      notify.error('Cart is empty');
      return;
    }
    if (activeBill.checking) return;
    if (activeBill.lookupError) { retryLookup(); return; }
    if ((settings.requireMobile || customerMobile.trim()) && !validMobile(customerMobile)) {
      notify.error('Enter exactly 10 digits for the mobile number.');
      return;
    }
    if ((customerMobile.trim() || customer) && !customer?.backendPartyId) {
      if (activeBill.matches.length > 1) { notify.error('Select the correct customer.'); return; }
      setCreatingCustomer(true);
      return;
    }
    if (settings.requireName && !customerName.trim()) { notify.error('Enter the customer name.'); return; }
    const missing = settings.fields.find(f => f.required && !activeBill.fields[f.id]?.trim());
    if (missing) { notify.error('Enter ' + missing.label + '.'); return; }
    if (!hasApiSession()) {
      notify.error('Sign in to ring up a sale — the counter records money on the server, not in this browser.');
      return;
    }
    setBusy(true);
    try {
      const activeBranchId = branchId;
      if (needsWarehouse && !warehouseId) { notify.error('Assign a warehouse in POS Settings under General.'); return; }
      if (!activeBranchId) { notify.error('Select a location before recording a POS sale.'); return; }
      const today = new Date().toISOString().slice(0, 10);
      const closed = blockIfClosed(db, companyId, today, 'This POS sale') ||
        blockIfClosed(db, companyId, today, 'This receipt');
      if (closed) { notify.error(closed); return; }
      const checkoutId = activeBill.checkoutId || newCheckoutId();
      if (!activeBill.checkoutId) updateBill({ checkoutId });

      let sale;
      try {
        sale = await posCheckoutApi({
          checkoutId,
          ...(replayOnly && { replayOnly: true }),
          branchId: activeBranchId,
          tender,
          paymentOptionId: paymentOptionId || undefined,
          date: today,
          fields: activeBill.fields,
          placeOfSupplyState: customerState || undefined,
          customerId: customer?.backendPartyId || undefined,
          customerName: customerName.trim() || undefined,
          customerMobile: customerMobile.trim() || undefined,
          warehouseId: warehouseId || undefined,
          taxType,
          subtotal: computed.subtotal,
          cgstTotal: computed.cgstTotal,
          sgstTotal: computed.sgstTotal,
          igstTotal: computed.igstTotal,
          gstTotal: computed.gstTotal,
          total: computed.total,
          items: computed.lines,
        });
      } catch (err) {
        /* The cart and its checkout id both stay: pressing Charge again sends
           the same id, and a sale the server had already committed comes back
           as itself rather than as a second one. */
        const code = checkoutErrorCode(err);
        if (code === 'POS_TENDER_UNCONFIGURED') {
          notify.error(paymentOptionId ? 'Payment account unavailable. Check POS Settings > Payments.' :
            'Configure ' + tenderLabel(tender) + ' in POS Settings > Payments.');
        } else if (code === 'POS_CHECKOUT_CONFLICT') {
          notify.error(`${String(err?.message || 'This sale is in a state the counter cannot complete.')} Do not retry it.`);
        } else {
          notify.error(String(err?.message || 'The sale did not go through. Nothing was recorded — try again.'));
        }
        return;
      }

      // Confirmed by the server: this attempt is finished with its id.
      closeBill();
      refreshPreview();

      const number = sale.invoice.number;
      const buyer = sale.invoice.customerName || customerName.trim() || defaultBuyer;
      const partyId = sale.invoice.customerId || customer?.backendPartyId;
      if (sale.replayed && stockDb.invoices?.some(row => row.companyId === companyId && row.backendInvoiceId === sale.invoice.id)) {
        notify.success(number + ' is already recorded.');
        return;
      }

      /*
       * What stays in this browser is a projection of the sale the server just
       * rang up — its number, its ids, what it settled to. The invoice feeds
       * the invoice list and POS transactions. The
       * receipt row feeds the cash book and the dashboard. Neither is a second
       * accounting write: the server's payment carries the money, and this
       * row points at it.
       */
      const invoice = {
        companyId,
        backendInvoiceId: sale.invoice.id,
        number,
        date: today,
        dueDate: today,
        customerId: partyId || customer?.id || '',
        customerGstin,
        placeOfSupplyState: customerState,
        customerName: buyer,
        taxType,
        items: computed.lines,
        subtotal: computed.subtotal,
        cgstTotal: computed.cgstTotal,
        sgstTotal: computed.sgstTotal,
        igstTotal: computed.igstTotal,
        gstTotal: computed.gstTotal,
        total: computed.total,
        paidAmount: Number(sale.invoice.paidAmount || 0),
        status: sale.invoice.status,
        posSale: true,
        ...sale.details,
        tender,
        customerMobile: customerMobile.trim(),
        branchId: activeBranchId || '',
        warehouseId: sale.invoice.warehouseId ?? warehouseId,
        createdAt: new Date().toISOString(),
      };
      const receipt = {
        companyId,
        branchId: activeBranchId || '',
        backendPaymentId: sale.payment.id,
        voucherType: 'receipt',
        direction: 'IN',
        receiptNo: sale.payment.number,
        date: today,
        partyId,
        partyType: partyId ? 'CUSTOMER' : null,
        customerId: invoice.customerId || null,
        customerName: buyer,
        amount: Number(sale.payment.amount || computed.total),
        allocatedAmount: Number(sale.allocation.amount || computed.total),
        advanceAmount: 0,
        mode: sale.details?.paymentOptionName || tenderLabel(tender),
        ledgerAccountId: sale.payment.ledgerAccountId,
        notes: `POS sale ${number}`,
        sourceSystem: 'POS',
        sourceKey: checkoutId,
        createdAt: new Date().toISOString(),
      };

      setDb(prev => {
        // A sync can finish while a lost checkout response is being retried.
        if (prev.invoices?.some(i => i.companyId === companyId && i.backendInvoiceId === sale.invoice.id)) return prev;
        const nextId = rows => (rows || []).reduce((m, row) => Math.max(m, Number(row.id) || 0), 0) + 1;
        // normalizeDB creates the customer ledger on this same update. Never
        // replace an existing master or create another one on a replay.
        let parties = prev.customers || [];
        const automatic = sale.invoice.automaticCustomer;
        let party = partyId && parties.find(c => c.companyId === companyId && c.backendPartyId === partyId);
        if (!party && automatic && automatic.id === partyId) {
          party = { id: nextId(parties), backendPartyId: automatic.id, companyId,
            name: automatic.name, displayName: automatic.name, code: automatic.code || '',
            openingBalance: 0, balance: 0, isActive: true, hydratedFromServer: true };
          parties = [...parties, party];
        }
        const customerId = party?.id ?? invoice.customerId;
        const voucherId = nextId(prev.invoices);
        const allocation = { voucherType: 'invoice', voucherId, documentNumber: number, amount: receipt.allocatedAmount };
        return {
          ...prev,
          customers: parties,
          invoices: [...(prev.invoices || []), { ...invoice, customerId, id: voucherId }],
          payments: prev.payments?.some(p => p.companyId === companyId && p.backendPaymentId === sale.payment.id)
            ? prev.payments : [...(prev.payments || []), { ...receipt, customerId, id: nextId(prev.payments), allocations: [allocation] }],
        };
      });

      if (customer && !sale.replayed && invoice.rewardPoints) creditPoints(customer.backendPartyId, rewardBalance + invoice.rewardPoints);
      if (settings.autoPrint && !printPos(invoice, currentCompany, settings)) {
        notify.error('Pop-up blocked. Print the receipt from POS Transactions.');
      }

      notify.success(
        `${number} — ${formatPosMoney(computed.total, currentCompany)} received by ${sale.details?.paymentOptionName || tenderLabel(tender)}${sale.replayed ? ' (already recorded)' : ''}.`
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pos-billing">
      <PosHeader active="Billing" onNavigate={onNavigate} location={
        <label className="pos-location">
          <span>Location</span>
          <select aria-label="Location" className="ui-input" value={branchId}
            title={selectedLocation?.name || selectedLocation?.branchName}
            disabled={busy || !onBranchChange} onChange={e => selectLocation(e.target.value)}>
            {locations.map(b => <option key={b.id} value={b.id}>{b.name || b.branchName}</option>)}
          </select>
        </label>
      }>
        <div className="pos-invoice-preview">
          <span>Next invoice</span>
          <output aria-label="Next invoice number" title={invoicePreview}>{invoicePreview}</output>
        </div>
      </PosHeader>

      {creatingCustomer && (
        <Drawer open onClose={() => setCreatingCustomer(false)} title="Create Customer" widthClass="ui-form-drawer">
          <CustomerForm db={db} setDb={setDb} currentCompany={currentCompany}
            initialName={customerName.trim()} initialMobile={customerMobile.trim()} requireServerSave
            onCreated={saved => selectCustomer({ ...saved, rewardBalance: 0 })}
            onClose={() => setCreatingCustomer(false)}
          />
        </Drawer>
      )}

      <div className="pos-counter">
        <section className="pos-stock" aria-label="Customer and products">
          {!warehouseId && items.some(trackedItem) && <div role="status" className="ui-card px-3 py-2 text-sm">
            Stock items need a warehouse.{' '}
            <button type="button" className="ui-link" onClick={() => onNavigate('Settings')}>Open POS settings</button>
          </div>}
          <div className="ui-card pos-customer-panel">
            <div className="pos-customer">
              <label className="ui-label" htmlFor="pos-mobile">Mobile no.</label>
              <div className="pos-field">
                <Phone size={16} aria-hidden="true" />
                <MobileInput id="pos-mobile" disabled={busy} value={customerMobile}
                  required={settings.requireMobile} onChange={e => enterMobile(e.target.value)}
                  className="ui-input w-full" placeholder={settings.requireMobile ? 'Mobile number *' : 'Mobile number'} />
              </div>
              <label className="ui-label" htmlFor="pos-customer-name">Customer name</label>
              <div className="pos-field">
                <UserRound size={16} aria-hidden="true" />
                <input id="pos-customer-name" type="text" disabled={busy} value={customerName}
                  required={settings.requireName} readOnly={!!customer && !!customerMobile}
                  onChange={e => updateBill({ customer: null, customerName: e.target.value })}
                  className="ui-input w-full" placeholder={settings.requireName ? 'Customer name *' : defaultBuyer} />
              </div>
              <button type="button" className="ui-btn ui-btn-secondary pos-add-customer"
                aria-label="Add customer" title="Add customer" disabled={busy || incompleteMobile || activeBill.checking || !!customer?.backendPartyId || activeBill.matches.length > 1 || activeBill.lookupError}
                onClick={() => setCreatingCustomer(true)}>
                <Plus size={16} aria-hidden="true" />
              </button>
              {incompleteMobile ? <span className="pos-customer-link ui-muted text-xs" role="status">Enter exactly 10 digits.</span>
                : activeBill.checking ? <span className="pos-customer-link ui-muted">Looking up customer…</span>
                : activeBill.lookupError ? <button className="pos-customer-link ui-link" onClick={retryLookup}>Lookup failed · Retry</button>
                : activeBill.matches.length > 1 ? <select className="pos-customer-link ui-input" aria-label="Matching customers"
                  value={customer?.backendPartyId || ''} onChange={e => {
                    const match = activeBill.matches.find(c => c.backendPartyId === e.target.value);
                    if (match) updateBill({ customer: match, customerName: getCustomerDisplayName(match) });
                  }}>
                  <option value="">Select customer</option>
                  {activeBill.matches.map(c => <option key={c.backendPartyId} value={c.backendPartyId}>{getCustomerDisplayName(c)} · {c.code || c.gstin}</option>)}
                </select>
                : customer ? <span className="pos-customer-link ui-muted text-xs">{customerGstin ? 'GSTIN ' + customerGstin : 'Saved customer'}</span>
                : validMobile(customerMobile) && <span className="pos-customer-link ui-muted text-xs">Use + to save this customer.</span>}
            </div>
            {settings.rewards && <div className="pos-rewards" aria-live="polite">
              <span>Reward points</span><strong>{activeBill.checking || !customer ? '—' : rewardBalance}</strong>
              <small>{customer ? '+' + earned + ' on this bill' : 'Enter mobile to check'}</small>
            </div>}
            {!!settings.fields.length && <div className="pos-custom-fields">
              {settings.fields.map(f => <label key={f.id}>{f.label}{f.required && ' *'}
                <input type={f.type} step={f.type === 'number' ? 'any' : undefined}
                  required={f.required} disabled={busy} className="ui-input w-full" maxLength={200}
                  value={activeBill.fields[f.id] ?? ''} onChange={e => updateBill({ fields: { ...activeBill.fields, [f.id]: e.target.value } })} />
              </label>)}
            </div>}
          </div>
          <div className="pos-catalog ui-card">
            <div className="pos-bar pos-bill-bar">
              <div className="pos-bills" role="group" aria-label="Open bills">
                {bills.map(bill => (
                  <button type="button" key={bill.id} disabled={busy}
                    ref={bill.id === activeId ? activeTabRef : null}
                    aria-pressed={bill.id === activeId} title={billLabel(bill)}
                    onClick={() => setActiveId(bill.id)}>
                    {billLabel(bill)}
                  </button>
                ))}
              </div>
              <button type="button" className="ui-btn ui-btn-sm ui-btn-secondary" disabled={busy} onClick={addBill}>
                <Plus size={14} aria-hidden="true" /> New bill
              </button>
            </div>
            <div className="pos-field m-3">
              <ScanLine size={18} aria-hidden="true" />
              <input ref={searchRef} type="search" disabled={busy} value={search} onChange={e => updateBill({ search: e.target.value })}
                onKeyDown={onSearchKeyDown} className="ui-input w-full"
                aria-label="Find item" placeholder="Search name / code — or scan a barcode" />
            </div>
            <div className="pos-products" data-size={settings.cardSize} aria-label="Products">
              {filtered.map(item => {
                const tracked = trackedItem(item);
                const qty = available(item.id);
                const soldOut = tracked && !!warehouseId && qty <= 0;
                return (
                  <button key={item.id} type="button" disabled={busy || soldOut || (tracked && !warehouseId)} onClick={() => addToCart(item)}
                    className={soldOut ? 'pos-product pos-sold-out' : 'pos-product'} title={item.name}>
                    {settings.showPhotos && photos[photoKey(item)] && <img className="pos-item-photo" src={photos[photoKey(item)]} alt="" loading="lazy" />}
                    <span className="font-medium break-words">{item.name}</span>
                    {(settings.showCode || settings.showBarcode || settings.showGst || settings.showMrp || !tracked) &&
                      <span className="ui-muted text-xs break-words">{[settings.showCode && item.code, settings.showBarcode && item.barcode,
                        !tracked && item.unit, gstActive && settings.showGst && 'GST ' + (item.gstRate || 0) + '%',
                        settings.showMrp && item.mrp && 'MRP ' + formatPosMoney(item.mrp, currentCompany)].filter(Boolean).join(' · ')}</span>}
                    {tracked && warehouseId && (soldOut || settings.showStock) && <span className="pos-availability">
                      {soldOut ? 'Out of stock' : 'Available ' + [formatNumber(qty, currentCompany, { maximumFractionDigits: 6 }), item.unit].filter(Boolean).join(' ')}
                    </span>}
                    <span className="pos-product-price">
                      {formatPosMoney(Number(item.salePrice), currentCompany)}
                      <Plus size={16} aria-hidden="true" />
                    </span>
                  </button>
                );
              })}
              {!filtered.length && <p className="ui-muted col-span-full text-center py-6">No items match.</p>}
            </div>
          </div>
        </section>
        <section className="pos-cart ui-card" aria-label="Cart">
          <div className="pos-bar">
            <div className="flex items-center gap-2">
              <ShoppingCart size={16} aria-hidden="true" />
              <h2>Cart · Bill {activeId}</h2>
              <span className="pos-count">{cart.length}</span>
            </div>
            <button type="button" disabled={busy || (bills.length === 1 && !hasDetails && !search)}
              onClick={cancelBill} className="ui-btn ui-btn-sm ui-btn-ghost">Cancel bill</button>
          </div>
          <div className="pos-lines">
            {!cart.length && <div className="pos-empty">
              <ShoppingCart size={28} strokeWidth={1.5} aria-hidden="true" />
              <strong>Cart is empty</strong>
              <span>Scan or select an item to begin.</span>
            </div>}
            {cart.length > 0 && (
              <div className="pos-editors pos-column-labels" aria-hidden="true">
                <span>Qty</span>
                <span>Rate</span>
                <span>Disc %</span>
                <span>GST</span>
              </div>
            )}
            <div ref={cartLinesRef}>
              {cart.map((line, index) => (
                <fieldset className="pos-line" disabled={busy} key={line.itemId} aria-label={line.name}>
                  <div className="pos-line-heading">
                    <span className="pos-line-number" aria-hidden="true">{index + 1}</span>
                    <span className="flex-1 min-w-0 break-words">{line.name}</span>
                    <span className="ui-money">{formatPosMoney(computed.lines[index].taxableAmount, currentCompany)}</span>
                    <button className="ui-icon-btn" type="button" onClick={() => drop(line.itemId)} aria-label={'Remove ' + line.name}>
                      <Trash2 size={15} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="pos-editors">
                    <div className="pos-stepper">
                      <button type="button" aria-label={'Decrease ' + line.name} disabled={line.qty <= 1}
                        onClick={() => editLine(line.itemId, 'qty', Math.max(1, line.qty - 1))}><Minus size={14} /></button>
                      <input aria-label={line.name + ' quantity'} type="number" min="1" value={line.qty}
                        onChange={e => editLine(line.itemId, 'qty', Math.max(1, e.target.value))} />
                      <button type="button" aria-label={'Increase ' + line.name} onClick={() => editLine(line.itemId, 'qty', line.qty + 1)}><Plus size={14} /></button>
                    </div>
                    <input aria-label={line.name + ' rate'} type="number" min="0" step="any" value={line.rate}
                      onChange={e => editLine(line.itemId, 'rate', e.target.value)} className="ui-input text-right" />
                    <input aria-label={line.name + ' discount'} type="number" min="0" max="100" step="any" value={line.discount}
                      onChange={e => editLine(line.itemId, 'discount', Math.min(100, Number(e.target.value) || 0))}
                      className="ui-input text-right" />
                    <span className="pos-tax"><span className="sr-only">GST </span>{computed.lines[index].gstRate}%</span>
                  </div>
                </fieldset>
              ))}
            </div>
          </div>
          <footer className="pos-summary">
            <dl>
              <div><dt>Subtotal</dt><dd>{formatPosMoney(computed.subtotal, currentCompany)}</dd></div>
              <div><dt>GST</dt><dd>{formatPosMoney(computed.gstTotal, currentCompany)}</dd></div>
              <div className="pos-total"><dt>Total</dt><dd aria-live="polite">{formatPosMoney(computed.total, currentCompany)}</dd></div>
            </dl>
            {!methods.length ? (
              <button type="button" className="ui-btn ui-btn-secondary w-full my-2" onClick={() => onNavigate('Settings', 'Payments')}>
                Configure payment accounts
              </button>
            ) : methods.length <= 6 ? (
              <div className="pos-tenders" role="group" aria-label="Payment method"
                style={{ gridTemplateColumns: 'repeat(' + Math.min(methods.length, 3) + ', minmax(0, 1fr))' }}>
                {methods.map(({ key, label, icon: Icon }) => (
                  <button key={key} type="button" disabled={busy} onClick={() => updateBill({ paymentKey: key })}
                    className="ui-btn ui-btn-secondary min-w-0" title={label} aria-pressed={selectedMethod?.key === key}>
                    {Icon && <Icon size={16} aria-hidden="true" />} <span className="truncate">{label}</span>
                  </button>
                ))}
              </div>
            ) : (
              <select className="ui-select w-full my-2" aria-label="Payment account" disabled={busy}
                value={selectedMethod?.key || ''} onChange={event => updateBill({ paymentKey: event.target.value })}>
                <option value="" disabled>Select payment account</option>
                {methods.map(method => <option key={method.key} value={method.key}>{method.label}</option>)}
              </select>
            )}
            {methods.length > 0 && !selectedMethod && <div role="alert" className="text-xs mb-2">Choose a payment method again.</div>}
            {shortage && <div role="alert" className="text-xs text-red-600 mb-2">
              {shortage.name} available: {formatNumber(available(shortage.itemId), currentCompany, { maximumFractionDigits: 6 })}
            </div>}
            {!!cart.length && computed.total <= 0 && <div role="alert" className="text-xs mb-2">The total must be greater than zero.</div>}
            <button type="button" onClick={checkout} disabled={busy || !selectedMethod || activeBill.checking || computed.total <= 0 || (shortage && !replayOnly) || (needsWarehouse && !warehouseId)} className="ui-btn ui-btn-primary w-full">
              {busy ? 'Booking…' : activeBill.lookupError ? 'Retry customer lookup' : replayOnly ? 'Check previous payment' : 'Charge ' + formatPosMoney(computed.total, currentCompany)}
            </button>
          </footer>
        </section>
      </div>
    </div>
  );
}

const POS_VIEWS = {
  Billing: PosBillingScreen,
  Customers: PosCustomers,
  Dashboard: PosDashboard,
  Transactions: PosTransactions,
  Returns: PosReturns,
  Settings: PosSettings,
};

function PosHeader({ active, onNavigate, location, children }) {
  const anchor = useRef(null);
  const [open, setOpen] = useState(false);
  return <header className="ui-page-heading pos-header">
    {active !== 'Billing' && <button type="button" className="ui-icon-btn" aria-label="Back to billing"
      onClick={() => onNavigate('Billing')}><ArrowLeft size={16} /></button>}
    <h1 className="ui-t-page">{active === 'Billing' ? 'Point of Sale' : 'POS · ' + active}</h1>
    {location}
    <div className="pos-actions flex flex-wrap items-center gap-2">
      {children}
      <button type="button" ref={anchor} className="ui-icon-btn" aria-label="POS actions"
        aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <MoreVertical size={18} />
      </button>
      {open && <Popover anchorRef={anchor} minWidth={168} maxWidth={210} onClose={() => setOpen(false)}>
        <nav aria-label="POS workspace" className="p-1">
          {Object.keys(POS_VIEWS).filter(view => view !== active).map(view => (
            <button key={view} type="button" className="block w-full rounded-md px-3 py-2 text-left text-sm ui-hover-sunken"
              onClick={() => { setOpen(false); onNavigate(view); }}>{view}</button>
          ))}
        </nav>
      </Popover>}
    </div>
  </header>;
}

const dateOf = (value) => String(value || '').slice(0, 10);
const timeOf = (value) => {
  const d = new Date(value || 0);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

function PosMetric({ label, value, note }) {
  return (
    <div className="ui-card min-w-0 px-4 py-3">
      <div className="ui-caption">{label}</div>
      <div className="ui-money mt-1 truncate text-lg font-semibold">{value}</div>
      {note ? <div className="ui-helper mt-0.5">{note}</div> : null}
    </div>
  );
}

function PosDashboard({ db, currentCompany }) {
  const today = new Date().toISOString().slice(0, 10);
  const sales = (db.invoices || []).filter((x) => x.companyId === currentCompany.id && x.posSale && dateOf(x.date) === today && String(x.status).toLowerCase() !== 'cancelled');
  const returns = (db.creditNotes || []).filter((x) => x.companyId === currentCompany.id && (x.posReturn || x.sourceSystem === 'POS') && dateOf(x.date) === today);
  const total = sales.reduce((n, x) => n + Number(x.total || 0), 0);
  const cash = sales.filter((x) => String(x.tender).toUpperCase() === 'CASH').reduce((n, x) => n + Number(x.total || 0), 0);
  const byMode = ['CASH', 'UPI', 'CARD', 'CREDIT'].map((mode) => ({ mode, amount: sales.filter((x) => String(x.tender).toUpperCase() === mode).reduce((n, x) => n + Number(x.total || 0), 0) }));
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <PosMetric label="Today's sales" value={formatPosMoney(total, currentCompany)} />
        <PosMetric label="Transactions" value={sales.length} />
        <PosMetric label="Returns" value={formatPosMoney(returns.reduce((n, x) => n + Number(x.total || 0), 0), currentCompany)} />
        <PosMetric label="Average bill value" value={formatPosMoney(sales.length ? total / sales.length : 0, currentCompany)} />
        <PosMetric label="Cash collected" value={formatPosMoney(cash, currentCompany)} />
      </div>
      <section className="ui-card p-4"><h2 className="ui-t-sec mb-3">Sales by payment mode</h2>{byMode.map((x) => <div key={x.mode} className="flex justify-between border-b py-2 last:border-0" style={{ borderColor: 'rgb(var(--border))' }}><span>{tenderLabel(x.mode)}</span><span className="ui-money">{formatPosMoney(x.amount, currentCompany)}</span></div>)}</section>
    </div>
  );
}

function PosTransactions({ db, currentCompany, settings }) {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState('');
  const [selected, setSelected] = useState(null);
  const rows = (db.invoices || []).filter((x) => x.companyId === currentCompany.id && x.posSale).filter((x) => !mode || String(x.tender).toUpperCase() === mode).filter((x) => !query || `${x.number} ${x.customerName} ${x.customerMobile || ''} ${x.paymentOptionName || ''}`.toLowerCase().includes(query.toLowerCase())).sort((a, b) => String(b.createdAt || b.date).localeCompare(String(a.createdAt || a.date)));
  return <div className="space-y-3">
    <div className="flex flex-wrap gap-2"><select aria-label="Payment mode" value={mode} onChange={(e) => setMode(e.target.value)} className="ui-input w-40"><option value="">All payments</option><option value="CASH">Cash</option><option value="UPI">UPI</option><option value="CARD">Card</option><option value="CREDIT">Credit</option></select><input className="ui-input min-w-56 flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search invoice or customer…" /></div>
    <div className="ui-table-shell overflow-auto" style={{ maxHeight: 'calc(100dvh - 15rem)' }}><table className="ui-table min-w-[830px]"><thead><tr><th>Date</th><th>Time</th><th>Invoice No</th><th>Customer</th><th className="text-right">Amount</th><th>Payment Mode</th><th>Cashier</th><th>Status</th><th className="ui-action-col">Action</th></tr></thead><tbody>{rows.map((x) => <tr key={x.id} onClick={() => setSelected(x)} className="cursor-pointer"><td>{formatDateIn(dateOf(x.date), currentCompany)}</td><td>{timeOf(x.createdAt)}</td><td><button className="ui-link" onClick={(e) => { e.stopPropagation(); setSelected(x); }}>{x.number}</button></td><td>{x.customerName || 'Walk-in Customer'}</td><td className="ui-money text-right">{formatPosMoney(x.total, currentCompany)}</td><td>{x.paymentOptionName || tenderLabel(x.tender)}</td><td>{x.cashierName || 'Current user'}</td><td>{x.status}</td><td className="ui-action-col">⋮</td></tr>)}{!rows.length ? <tr><td colSpan="9" className="py-10 text-center ui-muted">No POS transactions match the filters.</td></tr> : null}</tbody></table></div>
    {selected ? <div className="ui-modal-backdrop" role="presentation" onMouseDown={() => setSelected(null)}><section role="dialog" aria-modal="true" aria-label="Accounting entry" className="ui-modal-panel max-w-5xl" onMouseDown={(e) => e.stopPropagation()}><div className="flex items-start justify-between"><div><h2 className="ui-t-major">Sales Invoice · {selected.number}</h2><p className="ui-muted">{formatDateIn(dateOf(selected.date), currentCompany)} · {selected.customerName}</p></div><div className="flex gap-2"><button className="ui-btn ui-btn-secondary" onClick={() => {
        if (!printPos(selected, currentCompany, settings)) notify.error('Allow pop-ups to print.');
      }}>Print receipt</button><button className="ui-btn ui-btn-secondary" onClick={() => setSelected(null)}>Close</button></div></div>
      {selected.backendInvoiceId
        ? <PostedDocumentJournal key={selected.backendInvoiceId} docId={selected.backendInvoiceId} type="invoice"
            number={selected.number} date={selected.date} company={currentCompany} partyName={selected.customerName}
            parties={(db.customers || []).filter(c => c.companyId === currentCompany.id)} moneyFormatter={formatPosMoney} />
        : <p className="ui-muted mt-4">No posted journal is linked to this sale.</p>}
      <p className="ui-narration mt-4">POS sale {selected.number} · {selected.customerMobile}</p>
      {!!selected.rewardPoints && <p>Points earned +{selected.rewardPoints}</p>}
      {selected.posFields?.map(f => <p key={f.id}>{f.label} · {f.value}</p>)}</section></div> : null}
  </div>;
}

function PosReturns({ db, currentCompany }) {
  const rows = (db.creditNotes || []).filter((x) => x.companyId === currentCompany.id && (x.posReturn || x.sourceSystem === 'POS'));
  return <div className="ui-table-shell overflow-auto" style={{ maxHeight: 'calc(100dvh - 13rem)' }}><table className="ui-table min-w-[800px]"><thead><tr><th>Date</th><th>Return No</th><th>Original Invoice</th><th>Customer</th><th className="text-right">Amount</th><th>Refund Mode</th><th>Cashier</th><th>Status</th></tr></thead><tbody>{rows.map((x) => <tr key={x.id}><td>{formatDateIn(dateOf(x.date), currentCompany)}</td><td>{x.number}</td><td>{x.refNo || x.againstInvoiceNumber || '—'}</td><td>{x.customerName}</td><td className="ui-money text-right">{formatPosMoney(x.total, currentCompany)}</td><td>{x.refundMode || 'Original mode'}</td><td>{x.cashierName || 'Current user'}</td><td>{x.status}</td></tr>)}{!rows.length ? <tr><td colSpan="8" className="py-10 text-center ui-muted">No POS returns yet.</td></tr> : null}</tbody></table></div>;
}

function PosCustomers({ customers, onPick }) {
  const [query, setQuery] = useState('');
  const rows = customers.filter(c => [getCustomerDisplayName(c), partyMobile(c), c.code, c.gstin]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="space-y-2">
    <input className="ui-input w-full max-w-sm" placeholder="Search name, mobile, code or GSTIN" value={query} onChange={e => setQuery(e.target.value)} />
    <div className="ui-table-shell overflow-auto"><table className="ui-table w-full">
      <thead><tr><th>Customer</th><th>Mobile</th><th>Code</th><th>GSTIN</th></tr></thead>
      <tbody>{rows.map(c => <tr key={c.id} className="cursor-pointer" onClick={() => onPick(c)}>
        <td><button type="button" className="ui-link">{getCustomerDisplayName(c)}</button></td>
        <td>{partyMobile(c) || '—'}</td><td>{c.code || '—'}</td><td>{c.gstin || '—'}</td>
      </tr>)}{!rows.length && <tr><td colSpan={4}>No matching customers.</td></tr>}</tbody>
    </table></div>
  </div>;
}

function LocationWorkspace(props) {
  const { branchId, currentCompany, db } = props;
  const [hasOpenBills, setHasOpenBills] = useState(false);
  const [active, setActive] = useState('Billing');
  const [settingsTab, setSettingsTab] = useState('General');
  const navigate = (page, tab = 'General') => {
    if (page === 'Settings') setSettingsTab(tab);
    setActive(page);
  };
  const [config, setConfig] = useState(() => ({
    settings: { ...defaults, ...currentCompany.posSettings }, photos: {}, loading: hasApiSession(), error: '',
  }));
  const updatePayments = React.useCallback(changes => setConfig(prev => ({ ...prev, ...changes })), []);
  const [balances, setBalances] = useState({});
  const [refresh, setRefresh] = useState(0);
  const [picked, setPicked] = useState(null);
  const customers = useMemo(() => (db.customers || []).filter(c => c.companyId === currentCompany.id &&
    c.isActive !== false && (!c.branchId || String(c.branchId) === branchId)), [db.customers, currentCompany.id, branchId]);
  useEffect(() => {
    if (!hasApiSession()) return;
    let cancelled = false;
    posApi('settings', undefined, 'GET', branchId).then(data => {
      if (!cancelled) setConfig({ settings: { ...defaults, ...data.settings }, configuredTenders: data.configuredTenders || [], paymentOptions: data.paymentOptions || [], photos: data.photos || {}, warehouses: data.warehouses || [], defaultWarehouseId: data.defaultWarehouseId || '' });
    }).catch(e => {
      if (!cancelled) setConfig(prev => ({ ...prev, loading: false, error: e.message }));
    });
    return () => { cancelled = true; };
  }, [refresh, branchId]);
  if (config.loading) return <div className="ui-card p-3">Loading POS…</div>;
  if (config.error) return <div className="ui-card p-3" role="alert">Could not load this location’s settings. {config.error}
    <button type="button" className="ui-btn ui-btn-secondary ml-2" onClick={() => setRefresh(n => n + 1)}>Retry</button></div>;
  const { settings, photos } = config;
  const View = POS_VIEWS[active];
  const warehouses = (config.warehouses ?? db.warehouses ?? []).filter(w =>
    w.isActive !== false && String(w.branchId) === branchId && (!w.companyId || w.companyId === currentCompany.id));
  // POS transactions span the location, including bills
  // charged from a shelf other than the application's active warehouse.
  const atLocation = row => row.companyId === currentCompany.id &&
    (row.branchId ? String(row.branchId) === branchId : !row.warehouseId || warehouses.some(w => w.id === row.warehouseId));
  const defaultWarehouseId = config.defaultWarehouseId ?? (warehouses.length === 1 ? String(warehouses[0].id) : '');
  const common = { ...props, warehouses, defaultWarehouseId, hasOpenBills, customers, settings, photos, balances };
  return <div className="pos-workspace">
    <div hidden={active !== 'Billing'} className="h-full">
      <PosBillingScreen {...common} configuredTenders={config.configuredTenders} paymentOptions={config.paymentOptions}
        visible={active === 'Billing'} onBillsChange={setHasOpenBills}
        creditPoints={(id, total) => setBalances(b => ({ ...b, [id]: total }))}
        picked={active === 'Billing' ? picked : null} clearPick={setPicked} onNavigate={navigate} />
    </div>
    {active !== 'Billing' && <div className="pos-subpage space-y-3">
      <PosHeader active={active} onNavigate={navigate} />
      <View {...common} initialTab={settingsTab} db={{ ...db,
        invoices: (props.stockDb?.invoices || db.invoices || []).filter(atLocation),
        creditNotes: (props.stockDb?.creditNotes || db.creditNotes || []).filter(atLocation),
      }}
        onPick={customer => { setPicked(customer); setActive('Billing'); }}
        updatePhoto={(id, src) => setConfig(prev => ({ ...prev, photos: { ...prev.photos, [id]: src } }))}
        onOptionsChanged={updatePayments}
        onSaved={value => setConfig(prev => ({ ...prev, settings: { ...defaults, ...value } }))} />
    </div>}
  </div>;
}

export default function PosScreen(props) {
  const locations = (props.db.branches || []).filter(b => b.isActive !== false &&
    (!b.companyId || b.companyId === props.currentCompany.id));
  const branchId = String(props.branchId ?? (localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '')).trim();
  if (props.onBranchChange && !locations.some(b => String(b.id) === branchId)) {
    return <div className="ui-card p-3">
      <label>Location <select className="ui-input" value="" onChange={e => props.onBranchChange(e.target.value)}>
        <option value="" disabled>Select an active location</option>
        {locations.map(b => <option key={b.id} value={b.id}>{b.name || b.branchName}</option>)}
      </select></label>
    </div>;
  }
  const scope = [localStorage.getItem('activeOrgId'), props.currentCompany.id, branchId].join(':');
  return <LocationWorkspace key={scope} {...props} locations={locations} branchId={branchId} />;
}
