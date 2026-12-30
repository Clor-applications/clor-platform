export const VOUCHER_DEFS = [
  { key: 'invoice', label: 'Invoice', listKey: 'invoices' },
  { key: 'estimate', label: 'Estimate', listKey: 'estimates' },
  { key: 'bill', label: 'Purchase (Bill)', listKey: 'bills' },
  { key: 'purchaseOrder', label: 'Purchase Order', listKey: 'purchaseOrders' },
  { key: 'debitNote', label: 'Debit Note', listKey: 'debitNotes' },
  { key: 'expense', label: 'Expense', listKey: 'expenses' },
  { key: 'creditNote', label: 'Credit Note', listKey: 'creditNotes' },
  { key: 'journalEntry', label: 'Journal Entry', listKey: 'journalEntries' },
];

// Numbering supports additional voucher types beyond printable templates.
export const NUMBERING_VOUCHER_DEFS = [
  ...VOUCHER_DEFS,
  { key: 'warehouseTransfer', label: 'Warehouse Transfer', listKey: 'stockTransfers' },
  { key: 'branchTransfer', label: 'Location Transfer', listKey: 'stockTransfers' },
  // Every document a branch raises gets its own series, so two branches
  // never collide on a number and each book reads as its own.
  { key: 'salesOrder', label: 'Sales Order', listKey: 'salesOrders' },
  { key: 'pos', label: 'POS Sale', listKey: null },
  { key: 'deliveryChallan', label: 'Delivery Challan', listKey: 'deliveryChallans' },
  { key: 'receipt', label: 'Receipt', listKey: null },
  { key: 'payment', label: 'Payment', listKey: null },
  { key: 'stockAdjustment', label: 'Stock Adjustment', listKey: 'stockAdjustments', match: (row) => row.kind !== 'inventoryJournal' },
  { key: 'inventoryJournal', label: 'Inventory Journal', listKey: 'stockAdjustments', match: (row) => row.kind === 'inventoryJournal' },
];

export const TEMPLATE_OPTIONS = [
  { id: 'classic', name: 'Classic' },
  { id: 'modern', name: 'Modern' },
  { id: 'minimal', name: 'Minimal' },
  { id: 'compact', name: 'Compact' },
  { id: 'bold', name: 'Bold' },
  { id: 'a5', name: 'A5 (GST)' },
  { id: 'a5Compact', name: 'A5 (Compact)' },
  { id: 'a5Clean', name: 'A5 (Clean)' },
  { id: 'a5Boxed', name: 'A5 (Boxed)' },
  { id: 'a4Modern', name: 'A4 (Modern)' },
  { id: 'a4BoxedGst', name: 'A4 (Boxed GST Split)' },
  { id: 'a4Letterhead', name: 'A4 (Letterhead)' },
  { id: 'a4DetailedGst', name: 'A4 (Detailed GST)' },
  { id: 'standardClor', name: 'Standard CLOR Tax Invoice' },
];

export const TRANSFER_TEMPLATE_OPTIONS = [
  { id: 'standard', name: 'Standard Transfer' },
  { id: 'compact', name: 'Compact Transfer' },
];

export const ACCENT_OPTIONS = [
  { id: 'blue', name: 'Blue', barClass: 'bg-blue-600' },
  { id: 'indigo', name: 'Indigo', barClass: 'bg-indigo-600' },
  { id: 'green', name: 'Green', barClass: 'bg-green-600' },
  { id: 'orange', name: 'Orange', barClass: 'bg-orange-600' },
  { id: 'violet', name: 'Violet', barClass: 'bg-violet-600' },
  { id: 'slate', name: 'Slate', barClass: 'bg-slate-600' },
];

export const getVoucherDef = (voucherKey) => VOUCHER_DEFS.find((v) => v.key === voucherKey);

export const getNumberingVoucherDef = (voucherKey) => NUMBERING_VOUCHER_DEFS.find((v) => v.key === voucherKey);

export const getNumberingDocuments = (db, companyId, voucherKey) => {
  const definition = getNumberingVoucherDef(voucherKey);
  return (db?.[definition?.listKey] || []).filter((row) => String(row.companyId) === String(companyId)
    && (!definition?.match || definition.match(row)));
};

const DEFAULT_SERIES_PREFIX = { invoice: 'INV-', estimate: 'EST-', bill: 'BILL-', purchaseOrder: 'PO-', expense: 'EXP-', creditNote: 'CN-', debitNote: 'DN-', journalEntry: 'JE-', warehouseTransfer: 'WT-', branchTransfer: 'BT-', salesOrder: 'SO-', pos: 'POS-', deliveryChallan: 'DC-', receipt: 'RCPT-', payment: 'PAY-', stockAdjustment: 'ADJ-', inventoryJournal: 'IJ-' };

export const getVoucherSeries = (company, voucherKey, branchId = null) => {
  const base = company?.docSettings || {};
  const additional = Array.isArray(base.numberingSeries?.[voucherKey]) ? base.numberingSeries[voucherKey] : [];
  const scoped = base.numberingByBranch?.[branchId]?.[voucherKey];
  const local = scoped?.shared ? undefined : scoped;
  const legacy = base.numbering?.[voucherKey];
  const shared = legacy?.branchId && String(legacy.branchId) !== String(branchId) ? undefined : legacy;
  const serverId = local?.serverId ?? (!local?.locationSpecific && (shared?.branchId || !branchId) && shared ? shared.serverId : undefined);
  const configured = [
    { mode: 'auto', enabled: true, prefix: DEFAULT_SERIES_PREFIX[voucherKey] || '', ...(shared || {}), ...local, branchId: branchId || undefined, serverId, id: 'default', name: 'Default series', isDefault: true, isActive: (local?.locationSpecific ? local : shared)?.isActive !== false },
    ...additional.filter((item) => !item.shared && String(item.branchId || '') === String(branchId || '')).map((series) => ({ ...series, isDefault: false, isActive: series.isActive !== false })),
  ];
  // Older books can contain two independently counted series with the same
  // format. Give the later series its own prefix before it issues a duplicate.
  const used = new Set();
  return configured.map((series, index) => {
    let result = series;
    let key = voucherSeriesFormatKey(result);
    if (used.has(key)) {
      const stem = String(series.name || `Series ${index + 1}`).replace(/[^a-z0-9 ]/gi, '').trim().split(/\s+/)[0].slice(0, 3).toUpperCase() || `S${index + 1}`;
      let suffix = 1;
      do {
        result = { ...series, prefix: `${stem}${suffix === 1 ? '' : suffix}-` };
        key = voucherSeriesFormatKey(result);
        suffix += 1;
      } while (used.has(key));
    }
    used.add(key);
    return result;
  });
};

export const voucherSeriesFormatKey = (series) => formatVoucherNumberPreview({
  ...series, branchCode: 'BR', mode: 'auto', enabled: true, nextNumber: 1, digits: 0,
});

export const mergeVoucherFormat = (base, { voucherKey, series, updatedAt }, { preserveCounter = false } = {}) => {
  const current = getVoucherSeries({ docSettings: base }, voucherKey).find((entry) => entry.id === series.id);
  if (updatedAt && current?.settingsUpdatedAt && updatedAt < current.settingsUpdatedAt) return base;
  const nextNumber = preserveCounter && current && voucherSeriesFormatKey(current) === voucherSeriesFormatKey(series)
    ? Math.max(Number(current.nextNumber || 1), series.nextNumber)
    : series.nextNumber;
  const saved = { ...series, nextNumber, settingsUpdatedAt: updatedAt };
  if (series.id === 'default') {
    const formatKeys = ['mode', 'enabled', 'prefix', 'suffix', 'digits', 'dateFormat', 'separator', 'resetFrequency', 'includeBranchCode', 'allowManualOverride'];
    const format = Object.fromEntries(formatKeys.filter((key) => key in saved).map((key) => [key, saved[key]]));
    const numberingByBranch = Object.fromEntries(Object.entries(base.numberingByBranch || {}).map(([branchId, config]) => [
      branchId, config?.[voucherKey] ? { ...config, [voucherKey]: { ...config[voucherKey], ...format } } : config,
    ]));
    return { ...base, numbering: { ...(base.numbering || {}), [voucherKey]: saved }, numberingByBranch };
  }
  const additional = base.numberingSeries?.[voucherKey] || [];
  const next = additional.some((entry) => entry.id === saved.id)
    ? additional.map((entry) => entry.id === saved.id ? saved : entry)
    : [...additional, saved];
  return { ...base, numberingSeries: { ...base.numberingSeries, [voucherKey]: next } };
};

export const locationDefaults = (company, headOfficeId) => Object.fromEntries(
  NUMBERING_VOUCHER_DEFS.map(({ key }) => {
    const [source] = getVoucherSeries(company, key, headOfficeId);
    return [key, { ...source, serverId: undefined, branchId: undefined, locationSpecific: true, includeBranchCode: true,
      branchCode: '', nextNumber: 1, isActive: true }];
  }),
);

export const selectVoucherSeries = (company, key, id, branchId) => {
  const base = company.docSettings || {};
  const scopes = base.activeSeriesByBranch || {};
  const scoped = Boolean(branchId);
  const selection = scoped
    ? { activeSeriesByBranch: { ...scopes, [branchId]: { ...scopes[branchId], [key]: id } } }
    : { activeNumberingSeries: { ...base.activeNumberingSeries, [key]: id } };
  return { ...company, docSettings: { ...base, ...selection } };
};

export const getActiveVoucherSeries = (company, voucherKey, branchId = null) => {
  const series = getVoucherSeries(company, voucherKey, branchId).filter((item) => item.isActive);
  const base = company?.docSettings;
  const activeId = base?.activeSeriesByBranch?.[branchId]?.[voucherKey] ??
    (base?.numberingByBranch?.[branchId]?.[voucherKey]?.locationSpecific ? 'default' : base?.activeNumberingSeries?.[voucherKey]);
  return series.find((item) => item.id === activeId) || series[0] || getVoucherSeries(company, voucherKey, branchId)[0];
};

export const getDocSettings = (db, company, { branchId = null } = {}) => {
  const companyId = company?.id;
  const base = company?.docSettings || {};

  const normalizedBranchId = branchId ? String(branchId).trim() : '';
  // The branches API is organisation-scoped and its rows may have no companyId.
  const companyBranches = (Array.isArray(db?.branches) ? db.branches : []).filter((branch) => !branch?.companyId || String(branch.companyId) === String(companyId || ''));
  const selectedBranch = normalizedBranchId
    ? companyBranches.find((branch) => String(branch?.id || '').trim() === normalizedBranchId)
    : (companyBranches.length === 1 ? companyBranches[0] : null);
  const selectedBranchCode = String(selectedBranch?.branchCode || selectedBranch?.code || '').trim();

  const ensureNumbering = (voucherKey, fallbackPrefix, { fallbackNextNumber } = {}) => {
    const count = getNumberingDocuments(db, companyId, voucherKey).length;
    const existing = getActiveVoucherSeries(company, voucherKey, normalizedBranchId);
    return {
      seriesId: existing.id,
      serverId: existing.serverId,
      mode: existing.mode || 'auto',
      enabled: existing.enabled !== false,
      prefix: existing.prefix !== undefined ? existing.prefix : fallbackPrefix,
      suffix: existing.suffix !== undefined ? existing.suffix : '',
      nextNumber:
        Number(existing.nextNumber || 0) > 0
          ? Number(existing.nextNumber)
          : (Number(fallbackNextNumber || 0) > 0 ? Number(fallbackNextNumber) : count + 1),
      allowManualOverride: existing.allowManualOverride !== undefined ? Boolean(existing.allowManualOverride) : true,
      componentOrder: existing.componentOrder,
      dateFormat: existing.dateFormat || 'none',
      separator: existing.separator !== undefined ? existing.separator : '-',
      resetFrequency: existing.resetFrequency || 'never',
      includeBranchCode: Boolean(existing.includeBranchCode),
      includeLocationCode: Boolean(existing.includeLocationCode),
      includeDocumentTypeCode: Boolean(existing.includeDocumentTypeCode),
      // Branch codes are maintained on the branch master. A saved generic
      // numbering placeholder such as "BR" must never mask that real code.
      branchCode: selectedBranchCode,
      locationCode: String(existing.locationCode || ''),
      documentTypeCode: String(existing.documentTypeCode || ''),
      /**
       * How wide the counter is written: 4 turns 1 into 0001.
       *
       * Zero means no padding, and it is the default on purpose. A book that
       * has already issued INV-1 and INV-2 must not have its next document
       * come out as INV-0003 — the run would read as two different series.
       * Widening is a choice somebody makes, usually before the first
       * document, not something applied to their existing numbers.
       */
      digits: clampDigits(existing.digits),
    };
  };

  const ensureTemplate = (voucherKey, templateId, accentId) => {
    const existing = base?.templates?.[voucherKey] || {};
    return {
      // Preserve everything stored (termsText and future options) — only the
      // two defaults are normalized.
      ...existing,
      templateId: existing.templateId || templateId,
      accentId: existing.accentId || accentId,
    };
  };

  return {
    ...base,
    numbering: {
      invoice: ensureNumbering('invoice', 'INV-'),
      estimate: ensureNumbering('estimate', 'EST-'),
      bill: ensureNumbering('bill', 'BILL-'),
      purchaseOrder: ensureNumbering('purchaseOrder', 'PO-'),
      expense: ensureNumbering('expense', 'EXP-'),
      creditNote: ensureNumbering('creditNote', 'CN-'),
      debitNote: ensureNumbering('debitNote', 'DN-'),
      journalEntry: ensureNumbering('journalEntry', 'JE-'),
      warehouseTransfer: ensureNumbering('warehouseTransfer', 'WT-', { fallbackNextNumber: 1 }),
      branchTransfer: ensureNumbering('branchTransfer', 'BT-', { fallbackNextNumber: 1 }),
      salesOrder: ensureNumbering('salesOrder', 'SO-', { fallbackNextNumber: 1 }),
      pos: ensureNumbering('pos', 'POS-', { fallbackNextNumber: 1 }),
      deliveryChallan: ensureNumbering('deliveryChallan', 'DC-', { fallbackNextNumber: 1 }),
      receipt: ensureNumbering('receipt', 'RCPT-', { fallbackNextNumber: 1 }),
      payment: ensureNumbering('payment', 'PAY-', { fallbackNextNumber: 1 }),
      inventoryJournal: ensureNumbering('inventoryJournal', 'IJ-'),
      stockAdjustment: ensureNumbering('stockAdjustment', 'ADJ-', { fallbackNextNumber: 1 }),
    },
    templates: {
      invoice: ensureTemplate('invoice', 'classic', 'blue'),
      receipt: ensureTemplate('receipt', 'modernReceipt', 'blue'),
      payment: ensureTemplate('payment', 'classic', 'slate'),
      estimate: ensureTemplate('estimate', 'classic', 'blue'),
      bill: ensureTemplate('bill', 'classic', 'indigo'),
      purchaseOrder: ensureTemplate('purchaseOrder', 'classic', 'indigo'),
      expense: ensureTemplate('expense', 'minimal', 'slate'),
      creditNote: ensureTemplate('creditNote', 'classic', 'orange'),
      debitNote: ensureTemplate('debitNote', 'classic', 'orange'),
      journalEntry: ensureTemplate('journalEntry', 'minimal', 'slate'),
      warehouseTransfer: ensureTemplate('warehouseTransfer', 'standard', 'blue'),
      branchTransfer: ensureTemplate('branchTransfer', 'standard', 'blue'),
    },
  };
};

const defaultOrder = ['prefix', 'document', 'date', 'branch', 'location', 'number', 'suffix'];
export function seriesOrder(settings) {
  const order = settings.componentOrder;
  return Array.isArray(order) && order.length === defaultOrder.length && defaultOrder.every(key => order.includes(key))
    ? order : defaultOrder;
}

export const voucherDateFormats = [
  ['none', 'No date'], ['mmyy', 'MMYY'], ['mmyyyy', 'MMYYYY'], ['yy', 'YY'], ['yyyy', 'YYYY'],
  ['yy-mm', 'YY-MM'], ['yyyy-mm', 'YYYY-MM'], ['fy', 'YYYY-YY (FY)'], ['fycompact', 'YYYY(FY)'],
];

export const voucherDigitOptions = Array.from({ length: 15 }, (_, index) => index + 2);

export function invoiceLengthNote(key, settings, preview) {
  if (key !== 'invoice' || settings?.enabled === false || String(settings?.mode).toLowerCase() === 'manual') return '';
  const length = Array.from(preview).length;
  return length > 16 ? `This invoice number has ${length} characters. GST Rule 46(b) allows up to 16 characters, including custom text, dates, location codes and separators.` : '';
}

/** Zero leaves the counter unpadded. */
export const clampDigits = (value) => {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(16, n);
};

export const formatVoucherNumberPreview = (numbering, offset = 0) => {
  if (!numbering) return '';
  if (numbering.enabled === false) return '(automatic numbering off)';
  if (String(numbering.mode || '').toLowerCase() === 'manual') return '(manual)';
  const prefix = String(numbering.prefix || '');
  const suffix = String(numbering.suffix || '');
  const raw = Number(numbering.nextNumber || 1) + (Number(offset) || 0);
  const n = Number.isFinite(raw) ? raw : 1;
  const digits = clampDigits(numbering.digits);
  // A counter that has outgrown its width keeps every digit. Trimming 10000
  // down to 0000 to fit would hand two documents the same number.
  const body = digits ? String(n).padStart(digits, '0') : String(n);
  const dateFormat = String(numbering.dateFormat || 'none').toLowerCase();
  const usesSegments = dateFormat !== 'none' || numbering.includeBranchCode || numbering.includeLocationCode || numbering.includeDocumentTypeCode;
  if (!usesSegments && !numbering.componentOrder) return `${prefix}${body}${suffix}`;
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const yy = yyyy.slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const fyStart = now.getFullYear() - (now.getMonth() < 3 ? 1 : 0);
  const datePart = ({ fycompact: String(fyStart).slice(-2) + String(fyStart + 1).slice(-2), yyyy, yy, mmyy: mm + yy, mmyyyy: mm + yyyy, 'yyyy-mm': `${yyyy}-${mm}`, 'yy-mm': `${yy}-${mm}`, 'fy': `${yyyy}-${String(now.getFullYear() + 1).slice(-2)}` })[dateFormat] || '';
  const separator = String(numbering.separator ?? '-');
  // Prefixes from older books commonly end in "-". Strip only known
  // separator punctuation at segment edges so switching to "/", ".", or no
  // separator never leaves a mixed "INV-/2026" number and never constructs a
  // dynamic regular expression from an empty value.
  const clean = (value) => String(value || '').replace(/^[\s./_-]+|[\s./_-]+$/g, '');
  const values = {
    prefix: usesSegments ? clean(prefix) : prefix,
    document: numbering.includeDocumentTypeCode && clean(numbering.documentTypeCode),
    date: datePart, branch: numbering.includeBranchCode && clean(numbering.branchCode),
    location: numbering.includeLocationCode && clean(numbering.locationCode || 'LOC'),
    number: body, suffix: usesSegments ? clean(suffix) : suffix,
  };
  return seriesOrder(numbering).map(key => values[key]).filter(Boolean).join(usesSegments ? separator : '');
};

/** `offset` numbers a run of documents created in one go (e.g. an import). */
export const generateVoucherNumber = ({ db, company, voucherKey, branchId = null, offset = 0 }) => {
  const settings = getDocSettings(db, company, { branchId });
  const numbering = settings?.numbering?.[voucherKey];
  if (!numbering) return '';
  if (String(numbering.mode || '').toLowerCase() === 'manual') return '';
  return formatVoucherNumberPreview(numbering, offset);
};

/**
 * The next number that is actually free.
 *
 * The stored counter can fall behind what the book contains — an import, a
 * restored backup, or a voucher created before the counter existed. Trusting it
 * blindly makes every new voucher collide with an existing number and the save
 * is refused, which reads to the user as "the form does not work". Walking
 * forward past taken numbers heals that without touching their data.
 */
export const nextFreeVoucherNumber = ({ db, company, voucherKey, branchId = null, takenNumbers = [] }) => {
  const settings = getDocSettings(db, company, { branchId });
  const numbering = settings?.numbering?.[voucherKey];
  if (!numbering) return '';
  if (String(numbering.mode || '').toLowerCase() === 'manual') return '';

  const taken = new Set(
    (Array.isArray(takenNumbers) ? takenNumbers : []).map((n) => String(n || '').trim()).filter(Boolean)
  );

  // Bounded so a pathological book can never spin the UI.
  for (let offset = 0; offset < 10000; offset += 1) {
    const candidate = formatVoucherNumberPreview(numbering, offset);
    if (!taken.has(candidate)) return candidate;
  }
  return formatVoucherNumberPreview(numbering);
};

export const parseVoucherNumberInt = (value, { prefix = '', suffix = '' } = {}) => {
  const s = String(value || '').trim();
  const p = String(prefix || '');
  const suf = String(suffix || '');
  if (p && !s.startsWith(p)) return null;
  if (suf && !s.endsWith(suf)) return null;
  const core = s.slice(p.length, suf ? -suf.length : undefined).trim();
  if (!core) return null;
  const n = parseInt(core, 10);
  return Number.isFinite(n) ? n : null;
};

function parseFormattedCounter(value, settings) {
  const first = formatVoucherNumberPreview({ ...settings, nextNumber: 1, digits: 0 });
  const second = formatVoucherNumberPreview({ ...settings, nextNumber: 2, digits: 0 });
  const position = [...first].findIndex((character, index) => character !== [...second][index]);
  if (position < 0) return null;
  const characters = [...first];
  const prefix = characters.slice(0, position).join('');
  const suffix = characters.slice(position + 1).join('');
  const source = String(value || '').trim();
  if (!source.startsWith(prefix) || !source.endsWith(suffix)) return null;
  const digits = source.slice(prefix.length, suffix ? -suffix.length : undefined);
  const number = Number(digits);
  return /^\d+$/.test(digits) && Number.isSafeInteger(number) ? number : null;
}

export const bumpCompanyNextNumber = ({ db, companyId, voucherKey, usedNumber, branchId = null, issuedSettings }) => {
  const company = db.companies.find((c) => c.id === companyId);
  if (!company) return db.companies;

  const currentSettings = getDocSettings(db, company, { branchId });
  const currentNumbering = currentSettings?.numbering?.[voucherKey];
  if (!currentNumbering || String(currentNumbering.mode || '').toLowerCase() !== 'auto') return db.companies;

  const parsed = issuedSettings || currentNumbering.includeBranchCode
    ? parseFormattedCounter(usedNumber, issuedSettings || currentNumbering)
    : parseVoucherNumberInt(usedNumber, currentNumbering);
  const nextCandidate = parsed !== null ? parsed + 1 : Number(currentNumbering.nextNumber || 1) + 1;
  const nextNumber = Math.max(Number(currentNumbering.nextNumber || 1), Number(nextCandidate || 1));

  return db.companies.map((c) => {
    if (c.id !== companyId) return c;

    const baseDoc = (c?.docSettings && typeof c.docSettings === 'object') ? c.docSettings : {};
    if (currentNumbering.seriesId && currentNumbering.seriesId !== 'default') {
      const existingSeries = Array.isArray(baseDoc.numberingSeries?.[voucherKey]) ? baseDoc.numberingSeries[voucherKey] : [];
      return {
        ...c,
        docSettings: {
          ...baseDoc,
          numberingSeries: {
            ...(baseDoc.numberingSeries || {}),
            [voucherKey]: existingSeries.map((series) => series.id === currentNumbering.seriesId
              ? { ...series, nextNumber: Math.max(Number(series.nextNumber || 1), nextNumber) }
              : series),
          },
        },
      };
    }
    const normalizedBranchId = branchId ? String(branchId).trim() : '';

    if (normalizedBranchId) {
      const prevByBranch = (baseDoc?.numberingByBranch && typeof baseDoc.numberingByBranch === 'object') ? baseDoc.numberingByBranch : {};
      const prevBranchNum = (prevByBranch?.[normalizedBranchId] && typeof prevByBranch[normalizedBranchId] === 'object') ? prevByBranch[normalizedBranchId] : {};
      const currentMerged = getDocSettings(db, c, { branchId: normalizedBranchId });
      const prevCfg = prevBranchNum?.[voucherKey] || currentMerged?.numbering?.[voucherKey] || {};
      const nextByBranch = {
        ...prevByBranch,
        [normalizedBranchId]: {
          ...prevBranchNum,
          [voucherKey]: {
            ...prevCfg,
            nextNumber,
          },
        },
      };

      return {
        ...c,
        docSettings: {
          ...baseDoc,
          numberingByBranch: nextByBranch,
        },
      };
    }

    const merged = {
      ...baseDoc,
      numbering: {
        ...baseDoc.numbering,
        [voucherKey]: { ...baseDoc.numbering?.[voucherKey], nextNumber },
      },
    };
    return {
      ...c,
      docSettings: merged,
    };
  });
};
