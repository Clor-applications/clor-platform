import { financialYearLabel, financialYearOf, returnYear, returnYears } from '@ui/utils/gstYear';
import { payrollForLocation } from '@ui/utils/bookJournals';
import { ListSkeleton } from '@ui/components/ui/ListFeedback';
import { isDocumentInBooksLocation } from './utils/documentLocation';
import { booksIdentityCodes } from './api/booksIdentityCodes';
import BooksAppDrawer, { booksAppAddress } from './components/BooksAppDrawer';
import './books-shell.css';
import BooksLogo from './components/BooksLogo';
import { booksCompanyCode, resolveBooksOrg, restoreBooksCompanyContext } from './api/restoreBooksCompanyContext';
import DocumentApprovals, { ApprovalOptions, isApprovalFilter, submittedForApproval } from './features/approvals/DocumentApprovals';
import { useGeneratedNumber, numberRequest } from './api/locationSeries';
import { purchaseOverviewRows } from './features/purchase/purchaseOverviewRows';
import { syncPaymentLedgerAllocations, syncTdsLedger } from './utils/paymentLedgerSync';
import InvoiceDetailPage from './features/sales/InvoiceDetailPage';
import { statementSource } from './utils/statementCounterparty';
import JournalEntryDetail from './features/accounting/JournalEntryDetail';
import TransactionDetailPage from './components/TransactionDetailPage';
import { booksAfterUpdate } from './utils/booksUpdate';
import { DocumentActivityContext } from './components/DocumentActivityContext';
import InvoiceJournal, { JournalTabs, documentJournalRows } from './features/sales/InvoiceJournal';
import { contextMenuAnchor, dispatchRowAction, rowActionProps } from './components/table/rowActionProps';
import InventoryModule from './features/inventory/InventoryModule';
import TrialBalanceReport from './features/reports/TrialBalanceReport';
import CashFlowReport from './features/reports/CashFlowReport';
import InventoryJournals from './features/inventory/InventoryJournals';
import StockAdjustments from './features/inventory/StockAdjustments';
import { notify, confirmDialog } from './components/ui/notify';
import { blockIfClosed } from './utils/bookClose';
import { getMyPeriodLocks } from './api/periodLock';
import { apiFetch } from './api/http';
import { attachDraftsForNewRecords } from './components/pendingAttachments';
import BranchField from './components/BranchField';
import { listCustomers, listVendors, listOrgMasters, createOrgMaster, updateOrgMaster } from './api/masters';
import { reconcilePartyCodes } from './utils/partyCodeSync';
import { patchMaster, pushMaster, removeMaster, saveMaster } from './utils/masterSync';
import { applyJournalLedgers } from '../../../packages/ui/src/utils/journalLedgerCodes';
import { saveManualJournal } from './utils/journalSync';
import { listDimensions } from './api/dimensions';
import DimensionLineAllocation from './components/DimensionLineAllocation';
import CentrePicker from './components/pickers/CentrePicker';
import { createDocApi, deleteDocApi, updateDocApi, hasApiSession as hasDocsApiSession } from './api/purchaseDocs';
import { useServerDocSync } from './hooks/useServerDocSync';
import useTdsSync from './features/tds/useTdsSync';
import useStockSync from './features/inventory/useStockSync';
import { reconcileExpenseTdsTransactions } from './features/tds/expenseReconciliation';
import { useCompanyFromServer } from './hooks/useCompanyFromServer';
import OnboardingWizard, { shouldOnboard, markOnboardingSeen } from './components/OnboardingWizard';
import { gstr1Classifier, buildGstr1Json, buildGstr3bJson, downloadJson } from './utils/gstrExport';
import { exportGstr1Excel } from './utils/gstr1Excel';
import { exportListXlsx } from './utils/listXlsx';
import Toaster from './components/ui/Toaster';
import ResizableTables from './components/ResizableTables';
import { ensureBranchAccounts } from './features/inventory/branchAccounts';
import { computeInventorySummaryByItemId, isStockItem } from './utils/inventory';
import React, { Fragment, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BadgePercent,
  Ban,
  BarChart3,
  Bell,
  BookOpen,
  Boxes,
  Building2,
  Check,
  ChevronDown,
  CircleHelp,
  ClipboardList,
  Coins,
  Download,
  FileStack,
  FileText,
  FolderTree,
  Info,
  Landmark,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MoreVertical,
  Menu,
  Network,
  NotebookPen,
  Package,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShoppingCart,
  SlidersHorizontal,
  Tags,
  Trash2,
  TrendingDown,
  TrendingUp,
  ToggleLeft,
  ToggleRight,
  Truck,
  Undo2,
  Upload,
  UserRound,
  Users,
  X,
} from 'lucide-react';
/* Duotone icons for the module rail — the two-tone fill is what reads as a
   "coloured icon" rather than a tinted outline. Leaf items stay lucide, tinted
   with their module colour, so the two sets never mix at the same level. */
import {
  Bank as PhBank,
  ChartBar as PhReports,
  Database as PhMaster,
  GearSix as PhSettings,
  Notebook as PhJournal,
  Package as PhInventory,
  Receipt as PhSales,
  Scales as PhTrialBalance,
  ShieldCheck as PhApprovals,
  ShoppingCartSimple as PhPurchases,
  SquaresFour as PhDashboard,
  Storefront as PhBranch,
  Wallet as PhExpenses,
  Warehouse as PhWarehouse,
} from '@phosphor-icons/react';
import Modal from './components/ui/Modal';
import PopupSelect from './components/pickers/PopupSelect';
import AccountPicker from './components/pickers/AccountPicker';
import VendorPicker, { VendorForm } from './components/pickers/VendorPicker';
import { CustomerForm } from './components/pickers/CustomerPicker';
import { buildLedgerStatement, getDefaultDocSettings, initDB, initEmptyDB, normalizeDB } from './data/db';
import { addInventoryReportSamples, addSampleScenario } from './data/sampleScenario';
import { COMMON_UOMS, UOM_DECIMAL_PLACES, UOM_TYPES } from './data/uoms';
import { nextFreeVoucherNumber } from './utils/docSettings';
import InvoiceTemplateDesigner from './features/settings/InvoiceTemplateDesigner';
import NumberingDesigner from './features/settings/NumberingSeriesDesigner';
import { dueDateFor } from './utils/paymentTerms';
import { exportLedgerToExcel, exportLedgerToPdf, printLedger } from './utils/ledgerExport';
import { formatMoney, rememberCompanyDisplaySettings, round2 } from './utils/money';
import { CURRENCY_CATALOG } from './utils/currencyCatalog';
import { downloadCsvTemplate, parseCsv, readFileText } from './utils/csv';
import { useColumnFilters, ColumnHeader } from './components/ColumnFilters';
import { ListToolbar, exportRows, useListSearch } from './components/ListToolbar';
import { getVendorDisplayName } from './utils/contacts';
import {
  ACCENT_OPTIONS,
  TEMPLATE_OPTIONS,
  VOUCHER_DEFS,
  bumpCompanyNextNumber,
  getDocSettings,
  getVoucherDef,
} from './utils/docSettings';
import {
  computeGstForLine,
  getCompanyGstProfile, getCompanyStateCode,
  GST_STATE_BY_CODE,
  getGstStateFromGstin,
  getPartyGstProfile,
  vendorChargesGst as supplierChargesGst,
  isIntraStateSupply,
  isCompanyGstEnabled,
} from './utils/gst';

import {
  PaymentsTransactionsList,
  ReceiptsTransactionsList,
} from './features/payments/TransactionsList';
import RecordReceiptForm from './features/payments/RecordReceiptForm';
import RecordDisbursementForm from './features/payments/RecordDisbursementForm';
import { cashBankIndex } from './features/cashBank/transactions';

const InvoicePreview = lazy(() => import('./features/sales/InvoicePreview'));
import AuthGate from './components/AuthGate';

/*
 * Screens reached from inside another screen rather than from the rail.
 *
 * Every report lives behind the Reports hub, and so do the master-data,
 * financials and import screens. The address bar was already being written
 * for them — opening Trial Balance put `#/trialBalance` in it — and then
 * refused on the way back in, because the rail had never heard of the key.
 * The product was handing out links to its own reports that opened something
 * else, and a reload on any of them lost the screen.
 *
 * Listed rather than read off the render switch: a key here is a promise that
 * the screen stands up from a cold load with nothing selected. The
 * single-ledger view is absent for that reason — it needs a ledger, and a
 * link that restores the screen but not the document lies about where it
 * goes.
 */
const HUB_SCREENS = new Set([
  'accounts',
  /*
   * Features, and the seven surfaces that now render it.
   *
   * The seven were settings screens and were known through the settings map;
   * they left it when capability management left Settings, so they are named
   * here to stay openable from a link somebody saved.
   */
  'features',
  'settingsFeatures',
  'settingsSales',
  'settingsPurchases',
  'settingsInventory',
  'settingsAccounting',
  'settingsPaymentsReceipts',
  'settingsDocuments',
  'approvalSettings',
  'approvals',
  'approvalsMine',
  'approvalsRequests',
  'balanceSheet',
  'cashBankImport',
  'cashFlow',
  'companyProfile',
  'costCenters',
  'profitCenters',
  'dimensionSettings',
  'dataImport',
  'discountRules',
  'docTemplates',
  'financials',
  'fixedAssets',
  'gstCompliance',
  'gstr1',
  'gstr2bReco',
  'gstr3b',
  'inventoryOverview',
  'ledgerTrialBalance',
  'mdm',
  'msmeCompliance',
  'paymentsExpense',
  'profitLoss',
  'salesBySalesman',
  'salesReports',
  'settingsNumbering',
  'settingsGovernance',
  'settingsPosAccounts',
  'settingsProfile',
  'stockAdjustment',
  'tallyExport',
  'tds',
  'tdsTcs',
  'trialBalance',
  'yearEndClose',
  'periodLock',
]);

const HUB_SCREEN_FEATURES = {
  approvalSettings: ['approvals'],
  approvals: ['approvals'],
  approvalsMine: ['approvals'],
  approvalsRequests: ['approvals'],
  settingsGovernance: ['approvals'],
  settingsPosAccounts: ['pos'],
  costCenters: ['costCenters'],
  profitCenters: ['profitCenters'],
  dimensionSettings: ['costCenters'],
  discountRules: ['discountRules'],
  inventoryOverview: ['inventory'],
  paymentsExpense: ['expenses'],
  salesBySalesman: ['salesmen'],
  stockAdjustment: ['inventory'],
};
const SCREEN_PERMISSIONS = {
  approvalSettings: 'SETTINGS::Roles::VIEW',
  settingsGovernance: 'SETTINGS::Roles::VIEW',
  settingsPosAccounts: 'SETTINGS::Company Profile::VIEW',
  costCenters: 'MASTERS::Cost Centers::VIEW',
  profitCenters: 'MASTERS::Profit Centers::VIEW',
  dimensionSettings: 'SETTINGS::Centre Settings::VIEW',
  dimensionRules: 'MASTERS::Centre Rules::VIEW',
  dimensionReport: 'REPORTS::Centre Analysis::VIEW',
  costCentreSummary: 'REPORTS::Centre Analysis::VIEW',
  costCentreProfitLoss: 'REPORTS::Centre Analysis::VIEW',
};
import {
  CreditNoteForm,
  CreditNotesList,
  EstimateForm,
  EstimatesList,
  InvoiceForm,
  InvoicesList,
} from './features/sales';

import {
  BillForm,
  BillsList,
  DebitNoteForm,
  DebitNotesList,
  PurchaseOrderForm,
  PurchaseOrdersList,
} from './features/purchase';
const StockTransferModule = lazy(() => import('./features/inventory/StockTransferModule'));
const StockTransferEditor = lazy(() => import('./features/inventory/StockTransferModule').then((m) => ({ default: m.StockTransferEditor })));
const CashBankModule = lazy(() => import('./features/cashBank/CashBankModule'));
import { AccountGroupForm } from './features/accounts/AccountGroupTypeForms';
import { SettingsBranches } from './features/admin/SettingsBranches';
import EInvoiceSettings from './features/admin/EInvoiceSettings';
import { SettingsWarehouses } from './features/admin/SettingsWarehouses';
import { SettingsUsers } from './features/admin/SettingsUsers';
import { SettingsRoles } from './features/admin/SettingsRoles';
import { listWarehouses } from './api/admin';
import { listBranches } from './api/admin';
import { getMyAuthContext } from './api/auth';
import { createLedgerAccount, getLedgerCodeFormat } from './api/ledger';
import { partyCodeFormat, nextPartyCode, isValidPartyCode } from './utils/masterCodes';
import PartyCodeSettingsButton from './components/pickers/PartyCodeSettingsButton';
import BooksIcon from './components/ui/BooksIcon';
import { PageHeader, StatTile, SkeletonStats, TableTotals, FieldError, FieldErrorSummary, StatusPill, EmptyState } from './components/ui/Primitives';
import DocumentListShell from './components/list/DocumentListShell';
import { MoreButton } from './components/list/ListPageParts';
import DocHeaderStrip from './components/ui/DocHeaderStrip';
import Drawer from './components/ui/Drawer';
import Popover from './components/ui/Popover';
import { PermissionProvider } from './permissions/PermissionContext';
import { usePermissions } from './permissions/usePermissions';
import { PermissionButton } from './permissions/ActionGuard';
import { MASTER_DATA_KEYS } from './features/masters/MasterDataWorkspace';
import { TcsRatesMaster } from './features/masters/TaxRateMaster';
import SettingsHub from './features/settings/SettingsHub';
import { canOpenSetting, isSettingsKey, isSettingsRoute, settingsBackTarget, visibleCategories, visibleSettings } from './features/settings/settingsRegistry';
import FeaturesPage from './features/features/FeaturesPage';
import FeaturesPanel from './features/features/FeaturesPanel';
import { FEATURES_PAGE_ROUTES, featuresPresentationFor } from './features/features/featuresPresentation';
import PosPaymentAccounts from './features/admin/PosPaymentAccounts';
import ModulePicker from './features/settings/ModulePicker';
import { AddressTab, ContactsTab, CURRENCY_OPTIONS, FormRow as PartyFormRow } from './components/pickers/customerFormParts';
import { TDS_SECTIONS, tdsSection } from './utils/tds';
import { TDS_NATURES, natureByCode, natureForSection, resolveRule, ruleReference } from './features/tds/ruleMaster';
import { tdsEventFrom, tdsReversalEventFrom } from './features/tds/engine';
import { tdsGroupSide, tdsLedgerRate, tdsPayableLedgers } from './utils/tdsLedgers';
import { linkTdsPayableLedger } from './utils/tdsMapping';
import { formatDateIn, localDateIso, todayIso } from './utils/dates';
import { payableOutstanding } from './utils/onAccount';
import { allocatedPaymentDate, daysAfter, estimateMsmeInterestWithRates, MSME_BANK_RATE, msmeDueDate } from './utils/msmeCompliance';
import {
  ledgerHasPostings,
  openingTypeForNature,
  tdsLedgerNature,
  tdsSectionSummary,
  validateLedger,
} from './utils/ledgerMaster';
import { lookupGstin } from './api/masters';

/* The state list the ledger address table offers, same source as everywhere. */
const LEDGER_STATES = Object.entries(GST_STATE_BY_CODE)
  .map(([code, name]) => ({ code, name }))
  .sort((a, b) => a.name.localeCompare(b.name));
import InvoiceFieldSettings from './features/settings/InvoiceFieldSettings';
import { DocFormActions, DocFormFootnote } from './components/DocumentForm';
import MasterFormPage from './components/MasterFormPage';
import DocNumberField from './components/DocNumberField';
import LedgerField from './components/pickers/LedgerField';
import ItemForm from './features/masters/ItemForm';
import ItemDetailPage from './features/masters/ItemDetailPage';
import FormSection from './components/ui/FormSection';
import EmailSettings from './features/settings/EmailSettings';
import ProfileSettings from './features/settings/ProfileSettings';
import CompanyProfileDetails from './features/settings/CompanyProfileDetails';
import CompanyProfileForm from './features/settings/CompanyProfileForm';
import NumberingSettings from './features/settings/NumberingSettings';
import CodeNumberingSettings from './features/settings/CodeNumberingSettings';
import CurrencySettings from './features/settings/CurrencySettings';
import useEnabledCurrencies from './hooks/useEnabledCurrencies';
const BatchSerialManager = lazy(() => import('./features/inventory/BatchSerialManager'));
const PriceLists = lazy(() => import('./features/pricing/PriceLists'));
const Salesmen = lazy(() => import('./features/sales/Salesmen'));
const DeliveryChallans = lazy(() => import('./features/sales/DeliveryChallans'));
const PosScreen = lazy(() => import('./features/sales/PosScreen'));
const DiscountRules = lazy(() => import('./features/sales/DiscountRules'));
const SalesOrders = lazy(() => import('./features/sales/SalesOrders'));
const ExpenseVoucher = lazy(() => import('./features/expenses/ExpenseVoucher'));
const BatchStock = lazy(() => import('./features/inventory/BatchStock'));
const Gstr2bReco = lazy(() => import('./features/reports/Gstr2bReco'));
const PaymentReminders = lazy(() => import('./features/sales/PaymentReminders'));
const TallyExport = lazy(() => import('./features/reports/TallyExport'));
const ReorderAlerts = lazy(() => import('./features/inventory/ReorderAlerts'));
const TdsTcsReport = lazy(() => import('./features/reports/TdsTcsReport'));
const SalesBySalesman = lazy(() => import('./features/reports/SalesBySalesman'));
const FixedAssets = lazy(() => import('./features/accounting/FixedAssets'));
const YearEndClose = lazy(() => import('./features/accounting/YearEndClose'));
const PeriodLockSettings = lazy(() => import('./features/settings/PeriodLockSettings'));
const CostProfitCentres = lazy(() => import('./features/accounting/CostProfitCentres'));
const DimensionSettings = lazy(() => import('./features/accounting/DimensionSettings'));
const DimensionReport = lazy(() => import('./features/accounting/DimensionReport'));
const CostCentreReports = lazy(() => import('./features/accounting/CostCentreReports'));
const DimensionRules = lazy(() => import('./features/accounting/DimensionRules'));
const SharedInvoice = lazy(() => import('./features/sales/SharedInvoice'));
const BankReconciliation = lazy(() => import('./features/cashBank/BankReconciliation'));
const BankCashAccounts = lazy(() => import('./features/cashBank/BankCashAccounts'));
const CashBankTransactions = lazy(() => import('./features/cashBank/CashBankTransactions'));
const TdsModule = lazy(() => import('./features/tds/TdsModule'));
const TdsChallanForm = lazy(() => import('./features/tds/ChallanForm'));
const TdsSettings = lazy(() => import('./features/tds/TdsSettings'));
const ContraForm = lazy(() => import('./features/cashBank/ContraForm'));
const AccountOverview = lazy(() => import('./features/account/AccountOverview'));
const BillingPreview = lazy(() => import('./features/account/BillingPreview'));
const DataBackup = lazy(() => import('./features/account/DataBackup'));
const RecurringInvoices = lazy(() => import('./features/sales/RecurringInvoices'));
const ImportCenter = lazy(() => import('./features/data/ImportCenter'));
import DashboardOverview from './features/dashboard/DashboardOverview';
import ChartCard from './components/charts/ChartCard';

/* Lazily loaded chart primitives for module overviews — same chunk the main
   dashboard pulls, so navigating between them costs one fetch total. */
const LazyPeriodBars = lazy(() => import('./components/charts/CircularCharts').then((m) => ({ default: m.PeriodBars })));
const LazyCompositionPie = lazy(() => import('./components/charts/CircularCharts').then((m) => ({ default: m.CompositionPie })));
const ModuleChartFallback = ({ height = 220 }) => (
  <div className="ui-skel w-full" style={{ height, borderRadius: 'var(--radius)' }} aria-hidden="true" />
);
import PurchaseOverview from './features/purchase/PurchaseOverview';
import PartyDetail from './features/parties/PartyDetail';
import CustomersList from './features/crm/CustomersList';
import JournalEntriesList from './features/accounting/JournalEntriesList';
import VendorsList from './features/crm/VendorsList';
import CompanyGroups from './features/companies/CompanyGroups';
import CommandPalette from './components/ui/CommandPalette';
import { buildRecordIndex, searchRecords } from './utils/searchIndex';
import { setSearchSeed } from './utils/searchSeed';
import { useGlobalShortcuts } from './components/ui/useGlobalShortcuts';
import { useFitToViewport } from './components/ui/useFitToViewport';
import { useListKeys } from './components/ui/useListKeys';
import { useScreenUrl } from './components/ui/useScreenUrl';
import ShortcutSheet, { useShortcutSheet } from './components/ui/ShortcutSheet';
import { useCommandPalette } from './components/ui/useCommandPalette';
import { useDocumentFormKeys } from './components/ui/useDocumentFormKeys';
import SalesOverview from './features/sales/SalesOverview';
import GovernanceSettings from './features/admin/GovernanceSettings';
import ApprovalsInbox from './features/approvals/ApprovalsInbox';
import ApprovalSettings from './features/approvals/ApprovalSettings';
import ApprovalConfig from './features/approvals/ApprovalConfig';
import LedgerTrialBalance from './features/reports/LedgerTrialBalance';
import ReportsWorkspace, { clearBooksReportLocation, isBooksReportLocation, reportSidebarItems } from './features/reports/ReportsWorkspace';
import ProfitLossReport from './features/reports/ProfitLossReport';
import BalanceSheetReport from './features/reports/BalanceSheetReport';
import { FeatureProvider } from './permissions/FeatureProvider';
import { useFeatures } from './permissions/useFeatures';
import { useDensity } from './components/ui/useDensity';
import { useFieldErrors } from './components/ui/useFieldErrors';
import { exportFormatFromKey, exportMenuItem, runListExport } from './components/list/exportMenu';
const normalizeId = (v) => String(v ?? '').trim();

const getBranchLabel = (b) => {
  if (!b) return '';
  const code = String(b.branchCode || b.code || '').trim();
  const name = String(b.branchName || b.name || '').trim();
  if (code && name) return `${code} - ${name}`;
  return name || code || `Location ${String(b.id)}`;
};

/**
 * The org id the SERVER knows this company by.
 *
 * The session's `activeOrgId` is also sent by apiFetch as `x-org-id`, so the
 * route parameter must come from that same source. A locally cached company
 * can briefly belong to the previously selected organisation while the new
 * company is hydrating; preferring its backend id makes the URL and header
 * disagree and the server correctly rejects the request as an org mismatch.
 * The company profile remains a cold-start fallback only.
 */
const resolveServerOrgId = (company) => {
  try {
    const active = String(localStorage.getItem('activeOrgId') || '').trim();
    if (active) return active;
  } catch {
    // Continue to the persisted company fallback below.
  }
  return String(company?.profile?.backendCompanyId || '').trim();
};


export const ExpensesList = ({ db, setDb, openModal, currentCompany, branches = [] }) => {
  const [detailId, setDetailId] = useState(null);

  const expenses = db.expenses.filter((e) => e.companyId === currentCompany.id);
  // This screen had no search at all — the only way to find a voucher was to
  // scroll, or to know its date and narrow the period around it.
  const expenseSearch = useListSearch(expenses, ['number', 'vendorName', 'description', 'refNo', 'date']);
  const [isCreating, setIsCreating] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [expenseActionMenu, setExpenseActionMenu] = useState(null);
  const [expenseStatus, setExpenseStatus] = useState('All');
  const [fromDate] = useState('');
  const [toDate] = useState('');
  const importInputRef = useRef(null);
  const expenseColFilters = useColumnFilters();

  const getDerivedStatus = (expense) => {
    const total = Math.max(0, Number(expense?.total ?? 0) - Number(expense?.tdsAmount ?? 0));
    const paid = Number(expense?.paidAmount ?? 0);

    const raw = String(expense?.status || '').trim();
    if (raw === 'Draft') return 'Draft';
    if (raw === 'Paid') return 'Paid';
    if (total > 0 && paid >= total - 0.0001) return 'Paid';

    const due = expense?.dueDate ? new Date(expense.dueDate) : null;
    const today = new Date();
    if (due && !Number.isNaN(due.getTime())) {
      const dueYmd = due.toISOString().slice(0, 10);
      const todayYmd = today.toISOString().slice(0, 10);
      if (dueYmd < todayYmd && total > 0 && paid < total - 0.0001) return 'Over due';
    }

    if (paid > 0) return 'Partial';
    return 'Unpaid';
  };

  const expensesBeforeStatus = expenseColFilters.applyFilters(
    expenseSearch.filtered
      .slice()
      .sort((a, b) => {
        const da = String(a?.date || '');
        const dbb = String(b?.date || '');
        if (da !== dbb) return da < dbb ? 1 : -1;
        return Number(b?.id || 0) - Number(a?.id || 0);
      }),
    {
      number: (r) => r.number,
      date: (r) => r.date,
      vendor: (r) => r.vendorName,
      amount: (r) => r.total,
      gst: (r) => r.gstTotal,
      tds: (r) => r.tdsAmount,
      payable: (r) => Math.max(0, Number(r.total || 0) - Number(r.tdsAmount || 0)),
      status: (r) => getDerivedStatus(r),
    }
  );

  const expenseStatusCounts = expensesBeforeStatus.reduce(
    (counts, expense) => {
      const status = getDerivedStatus(expense);
      counts.All += 1;
      counts[status] = (counts[status] || 0) + 1;
      return counts;
    },
    { All: 0, Draft: 0, Unpaid: 0, Partial: 0, Paid: 0, 'Over due': 0 }
  );
  const filteredExpenses = expenseStatus === 'All'
    ? expensesBeforeStatus
    : expensesBeforeStatus.filter((expense) => getDerivedStatus(expense) === expenseStatus);


  const ledgerNamesOf = (e) =>
    (Array.isArray(e?.lines) ? e.lines : []).map((l) => l.ledgerName).filter(Boolean).join('; ');

  const exportExpenses = (format = 'csv') => {
    if (!filteredExpenses.length) {
      notify.error('Nothing to export in the current view.');
      return;
    }
    runListExport({
      format,
      title: 'Expenses',
      label: 'expense(s)',
      fileName: `Expenses_${currentCompany?.name || 'company'}${fromDate || toDate ? `_${fromDate || 'start'}_to_${toDate || 'today'}` : ''}`,
      columns: [
        { key: 'number', label: 'Voucher No' },
        { key: 'date', label: 'Date' },
        { key: 'dueDate', label: 'Due Date' },
        { key: 'vendorName', label: 'Vendor' },
        { key: 'refNo', label: 'Vendor Inv No' },
        { key: 'refDate', label: 'Vendor Inv Date' },
        { key: 'description', label: 'Narration' },
        { key: 'ledgers', label: 'Expense Ledgers', value: (r) => ledgerNamesOf(r) },
        { key: 'taxable', label: 'Taxable', value: (r) => round2(Number(r.subtotal ?? r.taxableTotal ?? 0)) },
        { key: 'gstTotal', label: 'GST', value: (r) => round2(Number(r.gstTotal ?? 0)) },
        { key: 'total', label: 'Total', value: (r) => round2(Number(r.total ?? 0)) },
        { key: 'paidAmount', label: 'Paid', value: (r) => round2(Number(r.paidAmount ?? 0)) },
        { key: 'status', label: 'Status', value: (r) => getDerivedStatus(r) },
      ],
      rows: filteredExpenses,
    });
  };

  const downloadImportTemplate = () => {
    downloadCsvTemplate({
      fileName: 'Expense_Import_Template',
      columns: [
        { key: 'Date', label: 'Date' },
        { key: 'Vendor', label: 'Vendor' },
        { key: 'Vendor Inv No', label: 'Vendor Inv No' },
        { key: 'Vendor Inv Date', label: 'Vendor Inv Date' },
        { key: 'Narration', label: 'Narration' },
        { key: 'Expense Ledger', label: 'Expense Ledger' },
        { key: 'Description', label: 'Description' },
        { key: 'Amount', label: 'Amount' },
        { key: 'GST %', label: 'GST %' },
      ],
      sample: {
        Date: new Date().toISOString().slice(0, 10),
        Vendor: 'ABC Trading Co.',
        'Vendor Inv No': 'INV-2024-058',
        'Vendor Inv Date': new Date().toISOString().slice(0, 10),
        Narration: 'Office rent for the month',
        'Expense Ledger': 'Office Rent',
        Description: 'Monthly rent',
        Amount: '25000',
        'GST %': '18',
      },
    });
    notify.success('Template downloaded. One row per expense line; rows sharing a Vendor Inv No become one voucher.');
  };

  const importExpenses = async (file) => {
    try {
      const { rows } = parseCsv(await readFileText(file));
      if (!rows.length) {
        notify.error('That file has no data rows.');
        return;
      }

      const ledgers = (db.chartOfAccounts || []).filter((a) => a.companyId === currentCompany.id);
      const findLedger = (name) =>
        ledgers.find((l) => String(l.name || '').trim().toLowerCase() === String(name || '').trim().toLowerCase());
      const vendorsList = (db.vendors || []).filter((v) => v.companyId === currentCompany.id);
      const findVendor = (name) =>
        vendorsList.find((v) => getVendorDisplayName(v).trim().toLowerCase() === String(name || '').trim().toLowerCase());

      // Lines that share a vendor invoice number (or, failing that, a
      // date+vendor) belong to one voucher — the same grouping the entry form
      // produces.
      const groups = new Map();
      const problems = [];
      rows.forEach((r, i) => {
        const ledgerName = r['Expense Ledger'] || '';
        const ledger = findLedger(ledgerName);
        const amount = Number(r.Amount || 0);
        if (!ledger) {
          problems.push(`Row ${i + 2}: no ledger named "${ledgerName}"`);
          return;
        }
        if (!(amount > 0)) {
          problems.push(`Row ${i + 2}: amount must be greater than zero`);
          return;
        }
        const key = String(r['Vendor Inv No'] || '').trim() || `${r.Date}|${r.Vendor}`;
        if (!groups.has(key)) groups.set(key, { head: r, lines: [] });
        groups.get(key).lines.push({ ledger, description: r.Description || '', amount, gstRate: Number(r['GST %'] || 0) });
      });

      if (!groups.size) {
        notify.error(problems[0] || 'Nothing importable in that file.');
        return;
      }

      const { state: companyState } = getCompanyGstProfile(currentCompany);
      let nextId = (db.expenses || []).reduce((m, x) => Math.max(m, Number(x?.id) || 0), 0);
      const activeBranchId = normalizeId(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '');
      let seq = 0;
      const created = [];

      // Reserve a free number per voucher up front, so an import can never
      // hand out a number the book already uses.
      const usedNumbers = (db.expenses || [])
        .filter((e) => e.companyId === currentCompany.id)
        .map((e) => String(e.number || '').trim());
      const importedNumbers = [];
      for (let i = 0; i < groups.size; i += 1) {
        const n = nextFreeVoucherNumber({
          db,
          company: currentCompany,
          voucherKey: 'expense',
          branchId: activeBranchId || null,
          takenNumbers: [...usedNumbers, ...importedNumbers],
        });
        importedNumbers.push(n);
      }

      for (const { head, lines } of groups.values()) {
        const vendor = findVendor(head.Vendor);
        const { state: vendorState, gstin: vendorGstin } = getPartyGstProfile(vendor);
        const isIntra = isIntraStateSupply({ companyState, partyState: vendorState });
        const charges = supplierChargesGst(vendor);

        const built = lines.map((l) => {
          const rate = charges ? l.gstRate : 0;
          const gstAmount = round2((l.amount * rate) / 100);
          return {
            ledgerId: l.ledger.id,
            ledgerName: l.ledger.name,
            description: l.description,
            amount: round2(l.amount),
            gstRate: rate,
            gstAmount,
            cgstAmount: isIntra ? round2(gstAmount / 2) : 0,
            sgstAmount: isIntra ? round2(gstAmount / 2) : 0,
            igstAmount: isIntra ? 0 : gstAmount,
            lineTotal: round2(l.amount + gstAmount),
          };
        });
        const subtotal = round2(built.reduce((t, l) => t + l.amount, 0));
        const gstTotal = round2(built.reduce((t, l) => t + l.gstAmount, 0));
        seq += 1;
        created.push({
          id: ++nextId,
          companyId: currentCompany.id,
          number: importedNumbers[seq - 1] || `EXP-IMP-${nextId}`,
          date: String(head.Date || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
          dueDate: String(head.Date || '').slice(0, 10) || new Date().toISOString().slice(0, 10),
          refNo: head['Vendor Inv No'] || '',
          refDate: String(head['Vendor Inv Date'] || '').slice(0, 10),
          description: head.Narration || '',
          vendorId: vendor?.id ?? '',
          vendorName: getVendorDisplayName(vendor),
          vendorGstin,
          placeOfSupplyState: vendorState,
          taxType: isIntra ? 'CGST_SGST' : 'IGST',
          lines: built,
          subtotal,
          taxableTotal: subtotal,
          cgstTotal: round2(built.reduce((t, l) => t + l.cgstAmount, 0)),
          sgstTotal: round2(built.reduce((t, l) => t + l.sgstAmount, 0)),
          igstTotal: round2(built.reduce((t, l) => t + l.igstAmount, 0)),
          gstTotal,
          total: round2(subtotal + gstTotal),
          amount: subtotal,
          paidAmount: 0,
          status: 'Unpaid',
          branchId: activeBranchId || '',
          warehouseId: String(localStorage.getItem('activeWarehouseId') || '').trim(),
          importedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        });
      }

      setDb((prev) => {
        let companies = prev.companies;
        for (const row of created) {
          companies = bumpCompanyNextNumber({
            db: { ...prev, companies },
            companyId: currentCompany.id,
            voucherKey: 'expense',
            usedNumber: row.number,
            branchId: activeBranchId || null,
          });
        }
        return { ...prev, expenses: [...(prev.expenses || []), ...created], companies };
      });
      notify.success(
        `${created.length} expense voucher(s) imported${problems.length ? `. ${problems.length} row(s) skipped: ${problems[0]}` : '.'}`
      );
    } catch (err) {
      notify.error(String(err?.message || 'Import failed.'));
    }
  };

  const openVoucher = (expense) => { setDetailId(expense.id); };

  /* The same payment record as everywhere else, opened with this expense's
     vendor and balance already in it — so a payment that also carries a bank
     charge or a TDS deduction is one record, not this one plus a journal. */
  const openRecordPayment = (expense) => {
    openModal(
      <RecordDisbursementForm
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        initialData={{
          vendorId: expense?.vendorId ? String(expense.vendorId) : '',
          amount: String(Math.max(0, Number(expense?.total ?? 0) - Number(expense?.tdsAmount ?? 0) - Number(expense?.paidAmount ?? 0)) || ''),
          date: new Date().toISOString().slice(0, 10),
        }}
        onClose={() => openModal(null)}
      />
    );
  };

  const raiseExpenseCreditNote = (expense) => {
    openModal(
      <DebitNoteForm
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        initialData={{
          date: new Date().toISOString().slice(0, 10),
          vendorId: expense?.vendorId ? String(expense.vendorId) : '',
          items: (expense?.lines || []).map((line) => ({
            description: line.ledgerName || line.description || 'Expense credit',
            quantity: 1,
            rate: Number(line.amount || 0),
            gstRate: Number(line.gstRate || 0),
          })),
        }}
        screenTitle="Raise Credit Note"
        onClose={() => openModal(null)}
      />,
      { title: 'Raise Credit Note', maxWidthClass: 'max-w-5xl' }
    );
  };

  const deleteExpense = async (expense) => {
    const ok = await confirmDialog({
      title: 'Delete expense?',
      message: `Delete expense ${expense?.number || ''}?`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    if (expense?.backendDocId && hasDocsApiSession()) {
      try {
        await deleteDocApi('expense', expense.backendDocId);
      } catch (err) {
        notify.error(String(err?.message || 'Expense could not be deleted.'));
        return;
      }
    }
    setDb((prev) => {
      const events = Array.isArray(prev.tdsTransactions) ? prev.tdsTransactions : [];
      const mine = events.filter(
        (event) =>
          Number(event?.companyId) === Number(currentCompany.id) &&
          String(event?.sourceType) === 'expense' &&
          String(event?.sourceId) === String(expense.id) &&
          String(event?.status).toLowerCase() === 'posted' &&
          !event?.reversalOfId
      );
      let nextEventId = events.reduce((max, event) => Math.max(max, Number(event?.id) || 0), 0);
      const stamp = new Date().toISOString();
      const reversals = mine.map((event) => ({
        ...tdsReversalEventFrom(event, { reason: `Expense ${expense?.number || expense.id} deleted` }),
        id: ++nextEventId,
      }));
      const nextEvents = mine.length
        ? [
            ...events.map((event) =>
              mine.some((row) => row.id === event.id)
                ? { ...event, status: 'Reversed', modifiedBy: reversals[0]?.createdBy || 'User', modifiedAt: stamp }
                : event
            ),
            ...reversals,
          ]
        : events;
      return {
        ...prev,
        tdsTransactions: nextEvents,
        expenses: (prev.expenses || []).filter((row) => String(row.id) !== String(expense.id)),
      };
    });
    notify.success('Expense deleted.');
  };

  const EXPENSE_STATUS_TABS = [
    { value: 'All', label: 'All', tone: 'all' },
    { value: 'Draft', label: 'Draft', tone: 'draft' },
    { value: 'Unpaid', label: 'Unpaid', tone: 'sent' },
    { value: 'Partial', label: 'Partly paid', tone: 'partial' },
    { value: 'Paid', label: 'Paid', tone: 'paid' },
    { value: 'Over due', label: 'Overdue', tone: 'overdue' },
  ];

  if (isCreating) {
    return (
      <div className="space-y-3">
        <div className="ui-surface rounded-xl shadow-sm border p-3">
          <ExpenseForm
            key={editingExpense?.id ? `expense-${editingExpense.id}` : 'expense-new'}
            db={db}
            setDb={setDb}
            currentCompany={currentCompany}
            branches={branches}
            openModal={openModal}
            screenTitle={editingExpense ? `Edit Expense ${editingExpense.number || ''}`.trim() : 'New Expense'}
            initialData={editingExpense}
            onBack={() => { setEditingExpense(null); setIsCreating(false); }}
            onClose={() => { setEditingExpense(null); setIsCreating(false); }}
          />
        </div>
      </div>
    );
  }


  const expenseFlow = (() => {
    const active = expenses.filter((e) => String(e?.status || '') !== 'Draft');
    const total = active.reduce((sum, e) => sum + Number(e?.total || 0), 0);
    const paid = active.reduce((sum, e) => sum + Math.min(Number(e?.paidAmount || 0), Number(e?.total || 0)), 0);

    /*
     * What is late, as its own figure.
     *
     * Outstanding says what is owed and overdue says what is a problem, and the
     * two were one number — so a book with nothing late read the same as a book
     * three months behind.
     */
    const overdue = active.reduce((sum, e) => {
      if (getDerivedStatus(e) !== 'Over due') return sum;
      const owed = Math.max(0, Number(e?.total || 0) - Number(e?.paidAmount || 0));
      return sum + owed;
    }, 0);

    return { total, paid, unpaid: Math.max(0, total - paid), overdue, count: active.length };
  })();


    const detailDocument = (expenses).find(row => String(row.id) === String(detailId));
  if (detailId != null && detailDocument) return <TransactionDetailPage key={detailDocument.id} document={detailDocument} documentType="expense" db={db} setDb={setDb} currentCompany={currentCompany} onBack={() => setDetailId(null)} records={expenses} onSelect={row => setDetailId(row.id)} onEdit={() => { setEditingExpense(detailDocument); setIsCreating(true); }} onSettle={!['Paid', 'Draft', 'Cancelled'].includes(getDerivedStatus(detailDocument)) ? () => openRecordPayment(detailDocument) : undefined}/>;

  const approvalPicker = (
    <select
      value={expenseStatus}
      onChange={(event) => setExpenseStatus(event.target.value)}
      className="ui-select ui-ctl-compact w-48"
      aria-label="Expense status"
    >
      {EXPENSE_STATUS_TABS.map((item) => (
        <option key={item.value} value={item.value}>{item.label} ({expenseStatusCounts[item.value] || 0})</option>
      ))}
      <ApprovalOptions />
    </select>
  );
  if (isApprovalFilter(expenseStatus)) {
    return <DocumentApprovals type="EXPENSE" title="Expenses" status={expenseStatus} picker={approvalPicker}
      db={db} currentCompany={currentCompany} />;
  }

  return (
    <DocumentListShell
      entity="expense"
      title="Expenses"
      company={currentCompany}
      search={{
        before: approvalPicker,
        value: expenseSearch.query,
        onChange: expenseSearch.setQuery,
        placeholder: 'Search expenses…',
        label: 'Search expenses',
      }}
      moreItems={[
        exportMenuItem('Export expenses'),
        { key: 'template', label: 'Download import template', Icon: FileText },
        { key: 'import', label: 'Import expenses', Icon: Upload },
      ]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (format) exportExpenses(format);
        else if (k === 'template') downloadImportTemplate();
        else if (k === 'import') importInputRef.current?.click();
      }}
      primary={
        <PermissionButton
          permission="EXPENSES::Expenses::CREATE"
          onClick={() => { setEditingExpense(null); setIsCreating(true); }}
          className="ui-btn ui-btn-primary"
        >
          <Plus size={16} aria-hidden="true" /> New Expense
        </PermissionButton>
      }
      cards={[
        { label: 'Expenses', value: expenseFlow.count, count: true, tone: 'draft', Icon: ClipboardList },
        { label: 'Spend', value: expenseFlow.total, tone: 'sent', Icon: Receipt },
        { label: 'Paid', value: expenseFlow.paid, tone: 'paid', Icon: Check },
        { label: 'Outstanding', value: expenseFlow.unpaid, tone: 'outstanding', Icon: FileText },
        /* The average voucher stood here and answered nothing anybody asks of a
           list of expenses; what is late is the figure somebody opens this
           screen for. */
        { label: 'Overdue', value: expenseFlow.overdue, tone: 'overdue', Icon: AlertTriangle },
      ]}
      denseCards
      above={
        <input
          ref={importInputRef}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0] || null;
            e.target.value = '';
            if (f) importExpenses(f);
          }}
        />
      }
    >
      <div className="ui-table-scroll" style={{ '--table-scroll-h': 'calc(100dvh - 12rem)' }}>
        <table className="transaction-register ui-table ui-table-wide ui-table-sticky purchase-auto-table">
          <thead>
            <tr>
              <ColumnHeader label="Voucher No." col="number" state={expenseColFilters} />
              <ColumnHeader label="Date" col="date" state={expenseColFilters} type="date" />
              <ColumnHeader label="Vendor" col="vendor" state={expenseColFilters} />
              <ColumnHeader label="Amount" col="amount" state={expenseColFilters} type="number" className="ui-num" align="right" />
              <ColumnHeader label="GST" col="gst" state={expenseColFilters} type="number" className="ui-num" align="right" />
              <ColumnHeader label="TDS" col="tds" state={expenseColFilters} type="number" className="ui-num" align="right" />
              <ColumnHeader label="Payable Amount" col="payable" state={expenseColFilters} type="number" className="ui-num" align="right" />
              <ColumnHeader label="Status" col="status" state={expenseColFilters} type="choice" />
            </tr>
          </thead>
          <tbody className="ui-rows">
            {filteredExpenses.length === 0 ? (
              <tr>
                <td colSpan="8" className="p-0">
                  {/*
                    Was the bare words "No expenses found", where Bills gets an
                    icon, a sentence explaining what the record is for, and a
                    button to make one. Same component now, and it tells the
                    two cases apart: nothing recorded yet, against filters
                    hiding what is there.
                  */}
                  <EmptyState
                    icon={Receipt}
                    kind={expenses.length ? 'filtered' : 'new'}
                    totalCount={expenses.length}
      title={expenses.length ? 'No expenses match these filters' : 'No expenses yet'}
                    description={
                      expenses.length
                        ? 'Widen the period or clear the status filter to see the rest.'
                        : 'An expense voucher is money the business spent, and the input GST you can claim against it.'
                    }
                    action={
                      expenses.length ? null : (
                        <PermissionButton
                          permission="EXPENSES::Expenses::CREATE"
                          onClick={() => { setEditingExpense(null); setIsCreating(true); }}
                          className="ui-btn ui-btn-primary"
                        >
                          <Plus size={16} /> New Expense
                        </PermissionButton>
                      )
                    }
                  />
                </td>
              </tr>
            ) : (
              filteredExpenses.map((expense) => {
                const derived = getDerivedStatus(expense);
                const expensePayable = Math.max(0, Number(expense.total || 0) - Number(expense.tdsAmount || 0));
                return (
                  <tr
                    key={expense.id}
                    className="ui-hover-sunken cursor-pointer" {...rowActionProps((_, rect) => setExpenseActionMenu({ id: expense.id, rect }))}
                    onClick={(e) => {
                      if (e.target?.closest?.('button')) return;
                      openVoucher(expense);
                    }}
                  >
                  <td className="px-3 py-2 ui-col-entity">{expense.number || '-'}</td>
                  <td className="px-3 py-2 ui-col-meta">{formatDateIn(expense.date, currentCompany)}</td>
                  <td className="px-3 py-2 ui-col-entity">{expense.vendorName || '-'}</td>
                  <td className="px-3 py-2 ui-col-amount">{formatMoney(expense.total, currentCompany)}</td>
                  <td className="px-3 py-2 ui-col-amount">{formatMoney(expense.gstTotal || 0, currentCompany)}</td>
                  <td className="px-3 py-2 ui-col-amount">{formatMoney(expense.tdsAmount || 0, currentCompany)}</td>
                  <td className="px-3 py-2 ui-col-amount">{formatMoney(expensePayable, currentCompany)}</td>
                  <td className="px-3 py-2 ui-col-meta whitespace-nowrap">
                    <StatusPill status={derived} />
                  </td>
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {expenseActionMenu ? (() => {
        const expense = expenses.find((row) => String(row.id) === String(expenseActionMenu.id));
        if (!expense) return null;
        const derived = getDerivedStatus(expense);
        const width = 192;
        const left = Math.max(8, Math.min(window.innerWidth - width - 8, expenseActionMenu.rect.right - width));
        const top = Math.max(8, Math.min(window.innerHeight - 190, expenseActionMenu.rect.bottom + 4));
        return (
          <div
            className="fixed z-50 w-48 ui-surface border ui-border-c rounded-lg shadow-lg overflow-hidden"
            style={{ left, top }}
            onClick={(event) => event.stopPropagation()}
          >
            <button type="button" className="w-full px-3 py-2 text-left text-sm ui-hover-sunken" onClick={() => { setExpenseActionMenu(null); setEditingExpense(expense); setIsCreating(true); }}>Edit</button>
            <button type="button" className="w-full px-3 py-2 text-left text-sm ui-hover-sunken disabled:opacity-50" disabled={derived === 'Paid' || derived === 'Draft'} onClick={() => { setExpenseActionMenu(null); openRecordPayment(expense); }}>Record Payment</button>
            <button type="button" className="w-full px-3 py-2 text-left text-sm ui-hover-sunken" onClick={() => { setExpenseActionMenu(null); raiseExpenseCreditNote(expense); }}>Raise Credit Note</button>
            <button type="button" className="w-full px-3 py-2 text-left text-sm ui-hover-sunken text-[rgb(var(--neg))]" onClick={() => { setExpenseActionMenu(null); deleteExpense(expense); }}>Delete</button>
          </div>
        );
      })() : null}
    </DocumentListShell>
  );
};

const emptyExpenseLine = () => ({ ledgerId: '', description: '', amount: '', gstRate: 0 });

/** Only expense ledgers explicitly marked TDS-applicable form the deduction base. */
export const expenseTdsBase = (lines = [], ledgers = []) => {
  const applicable = new Set(
    (Array.isArray(ledgers) ? ledgers : [])
      .filter((ledger) => ledger?.tdsApplicable === true)
      .map((ledger) => String(ledger.id))
  );
  return round2(
    (Array.isArray(lines) ? lines : []).reduce(
      (sum, line) => sum + (applicable.has(String(line?.ledgerId || '')) ? Number(line?.amount || 0) : 0),
      0
    )
  );
};

/** Sentinel value for the "create one" entry inside the ledger picker. */
const NEW_LEDGER_OPTION = '__new_ledger__';

export const ExpenseForm = ({ db, setDb, currentCompany, openModal, onClose, initialData = null, screenTitle = '', onBack = null, branches = [] }) => {
  const [expenseDimensions, setExpenseDimensions] = useState({});
  useEffect(() => {
    if (!hasDocsApiSession()) return;
    let live = true;
    Promise.all(['COST_CENTRE'].map(async (kind) => [kind, await listDimensions(kind)]))
      .then((rows) => { if (live) setExpenseDimensions(Object.fromEntries(rows)); })
      .catch((error) => notify.error(`Could not load centre settings: ${String(error?.message || error)}`));
    return () => { live = false; };
  }, [currentCompany.id]);
  const expenseErrors = useFieldErrors('expense');
  const activeBranchId = normalizeId(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '');
  const companyBranches = useMemo(() => (Array.isArray(branches) ? branches : []).filter((row) => !row?.companyId || Number(row.companyId) === Number(currentCompany.id)), [branches, currentCompany.id]);
  const [selectedBranchId, setSelectedBranchId] = useState(() => String(initialData?.branchId || activeBranchId || companyBranches[0]?.id || '').trim());
  const expenseBranchId = companyBranches.some((row) => String(row.id) === selectedBranchId) ? selectedBranchId : String(companyBranches[0]?.id || selectedBranchId || '').trim();
  const expenseDocSettings = getDocSettings(db, currentCompany, { branchId: expenseBranchId || null });
  const expenseNumbering = expenseDocSettings?.numbering?.expense;
  const isExpenseAuto = String(expenseNumbering?.mode || '').toLowerCase() === 'auto';
  const lockExpenseNumber = isExpenseAuto && !expenseNumbering?.allowManualOverride;
  const takenExpenseNumbers = (db.expenses || [])
    .filter((e) => e.companyId === currentCompany.id)
    .map((e) => String(e.number || '').trim());
  const generatedExpenseNumber = nextFreeVoucherNumber({
    db,
    company: currentCompany,
    voucherKey: 'expense',
    branchId: expenseBranchId || null,
    takenNumbers: takenExpenseNumbers,
  });

  const formRef = useRef(null);
  const [submitAsDraft, setSubmitAsDraft] = useState(false);
  const [tdsPickerOpen, setTdsPickerOpen] = useState(() => Boolean(initialData?.tdsLedgerId || Number(initialData?.tdsAmount) > 0));

  const initialExpenseVendorId = (() => {
    if (initialData?.vendorId !== undefined && initialData?.vendorId !== null && initialData?.vendorId !== '') {
      return initialData.vendorId;
    }
    const partyId = String(initialData?.partyId || '').trim();
    const vendorName = String(initialData?.vendorName || '').trim().toLowerCase();
    const match = (db.vendors || []).find((row) =>
      row.companyId === currentCompany.id && (
        (partyId && String(row.backendPartyId || '') === partyId) ||
        (vendorName && getVendorDisplayName(row).trim().toLowerCase() === vendorName)
      )
    );
    return match?.id ?? '';
  })();

  const initialExpenseLines = (() => {
    if (Array.isArray(initialData?.lines) && initialData.lines.length) return initialData.lines.map((line) => ({ ...line, dimensions: (line.dimensions || []).filter((group) => group.kind === 'COST_CENTRE') }));
    if (!Array.isArray(initialData?.items) || !initialData.items.length) return [emptyExpenseLine()];
    const accounts = (db.chartOfAccounts || []).filter((row) => row.companyId === currentCompany.id);
    return initialData.items.map((item) => {
      const fullDescription = String(item?.description || '');
      const [ledgerLabel, ...detailParts] = fullDescription.split(' — ');
      const ledger = accounts.find((row) => String(row.name || '').trim().toLowerCase() === ledgerLabel.trim().toLowerCase());
      return {
        ledgerId: ledger?.id ?? '',
        description: detailParts.join(' — '),
        amount: item?.taxableAmount ?? item?.rate ?? '',
        gstRate: Number(item?.gstRate || 0),
        dimensions: Array.isArray(item?.dimensions) ? item.dimensions.filter((group) => group.kind === 'COST_CENTRE') : [],
      };
    });
  })();

  /*
   * Named, not inline: a ref read inside a prop passed to a component reads to
   * the hooks lint as a render-phase access, because it cannot tell an event
   * handler from any other callback.
   */
  const submitExpenseAsDraft = () => {
    setSubmitAsDraft(true);
    formRef.current?.requestSubmit();
  };

  const [formData, setFormData] = useState(() => ({
    number: initialData?.number || generatedExpenseNumber || '',
    date: initialData?.date || new Date().toISOString().split('T')[0],
    costCenterId: initialData?.costCenterId ?? '',
    // Same day unless the vendor grants credit — the vendor's terms decide,
    // not a blanket +30 days.
    dueDate: initialData?.dueDate || initialData?.date || new Date().toISOString().split('T')[0],
    dueDateTouched: Boolean(initialData?.dueDate),
    description: initialData?.description || '',
    vendorId: initialExpenseVendorId,
    refNo: initialData?.refNo || '',
    refDate: initialData?.refDate || '',
    tdsRate: initialData?.tdsRate ?? '',
    tdsLedgerId: initialData?.tdsLedgerId ?? '',
    dimensions: Array.isArray(initialData?.dimensions) ? initialData.dimensions.filter((group) => group.kind === 'COST_CENTRE') : [],
    lines: initialExpenseLines,
  }));
  useGeneratedNumber(setFormData, expenseBranchId, generatedExpenseNumber, initialData?.id);


  const vendors = db.vendors.filter((v) => v.companyId === currentCompany.id);

  // Every ledger sitting under a group whose category is Expense — that is
  // "all ledgers created under Direct or Indirect expenses", including any
  // sub-groups the user made themselves.
  const expenseLedgers = useMemo(() => {
    const groups = (db.accountGroups || []).filter((g) => g.companyId === currentCompany.id);
    const groupById = new Map(groups.map((g) => [String(g.id), g]));
    const isExpenseGroup = (gid) => {
      let cur = groupById.get(String(gid || ''));
      const seen = new Set();
      while (cur && !seen.has(String(cur.id))) {
        seen.add(String(cur.id));
        if (String(cur.groupCategory || '').trim() === 'Expense') return true;
        cur = cur.parentGroupId ? groupById.get(String(cur.parentGroupId)) : null;
      }
      return false;
    };
    return (db.chartOfAccounts || [])
      .filter((a) => a.companyId === currentCompany.id && isExpenseGroup(a.groupId))
      .map((a) => ({ ...a, groupName: String(groupById.get(String(a.groupId))?.name || '') }))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [db.chartOfAccounts, db.accountGroups, currentCompany.id]);

  const { state: companyState } = getCompanyGstProfile(currentCompany);
  const gstEnabled = isCompanyGstEnabled(currentCompany);
  const vendor = formData.vendorId ? vendors.find((v) => String(v.id) === String(formData.vendorId)) : null;

  // The due date follows the entry date plus whatever credit the vendor has on
  // file, and keeps following them until the operator types their own date.
  const derivedDueDate = vendor ? dueDateFor(formData.date, vendor, 0) : String(formData.date || '');
  if (!formData.dueDateTouched && derivedDueDate && derivedDueDate !== formData.dueDate) {
    setFormData((p) => (p.dueDateTouched ? p : { ...p, dueDate: derivedDueDate }));
  }
  const { state: vendorState, gstin: vendorGstin, gstRegistration } = getPartyGstProfile(vendor);
  const isIntra = isIntraStateSupply({ companyState, partyState: vendorState });

  // GST rides on the vendor's registration: an unregistered or composition
  // vendor cannot charge it, so those lines are taxable value only.
  const vendorChargesGst = gstEnabled && supplierChargesGst(vendor);

  const computed = useMemo(() => {
    const rows = (formData.lines || []).map((l) => {
      const amount = Number(l.amount) || 0;
      const rate = vendorChargesGst ? Number(l.gstRate) || 0 : 0;
      const gstAmount = round2((amount * rate) / 100);
      return {
        ledgerId: l.ledgerId,
        dimensions: Array.isArray(l.dimensions) ? l.dimensions : [],
        description: String(l.description || '').trim(),
        amount: round2(amount),
        gstRate: rate,
        gstAmount,
        cgstAmount: isIntra ? round2(gstAmount / 2) : 0,
        sgstAmount: isIntra ? round2(gstAmount / 2) : 0,
        igstAmount: isIntra ? 0 : gstAmount,
        lineTotal: round2(amount + gstAmount),
      };
    });
    const subtotal = round2(rows.reduce((s, r) => s + r.amount, 0));
    const gstTotal = round2(rows.reduce((s, r) => s + r.gstAmount, 0));
    return {
      rows,
      subtotal,
      gstTotal,
      cgstTotal: round2(rows.reduce((s, r) => s + r.cgstAmount, 0)),
      sgstTotal: round2(rows.reduce((s, r) => s + r.sgstAmount, 0)),
      igstTotal: round2(rows.reduce((s, r) => s + r.igstAmount, 0)),
      total: round2(subtotal + gstTotal),
    };
  }, [formData.lines, vendorChargesGst, isIntra]);
  const tdsRate = Math.max(0, Math.min(100, Number(formData.tdsRate) || 0));
  const tdsBaseAmount = expenseTdsBase(computed.rows, expenseLedgers);
  const tdsApplicableLineCount = computed.rows.filter((line) =>
    expenseLedgers.some((ledger) => String(ledger.id) === String(line.ledgerId) && ledger.tdsApplicable === true)
  ).length;
  const tdsAmount = round2((tdsBaseAmount * tdsRate) / 100);
  const netPayable = round2(Math.max(0, computed.total - tdsAmount));

  const updateLine = (idx, patch) =>
    setFormData((p) => ({ ...p, lines: p.lines.map((l, i) => (i === idx ? { ...l, ...patch } : l)) }));

  const onPickLedger = (idx, ledgerId) => {
    const led = expenseLedgers.find((l) => String(l.id) === String(ledgerId));
    updateLine(idx, {
      ledgerId,
      // The ledger's own rate is the default; the operator can still override.
      gstRate: led && led.gstRate !== null && led.gstRate !== undefined ? Number(led.gstRate) : 0,
      description: formData.lines[idx]?.description || '',
    });
  };

  // Creating the ledger without leaving the voucher: the picker is limited to
  // expense groups, and the new ledger drops straight into the current line.
  const addLine = () => setFormData((p) => ({ ...p, lines: [...p.lines, { ...emptyExpenseLine(), dimensions: p.dimensions || [] }] }));
  const setExpenseHeaderCentre = (kind, id) => setFormData((previous) => {
    const dimensions = (previous.dimensions || []).filter((group) => group.kind !== kind);
    if (id) dimensions.push({ kind, mode: 'percentage', allocations: [{ dimensionId: id, percentage: 100 }], source: 'HEADER' });
    return { ...previous, dimensions, lines: previous.lines.map((line) => {
      const groups = (line.dimensions || []).filter((group) => group.kind !== kind);
      const manual = (line.dimensions || []).find((group) => group.kind === kind && group.source === 'MANUAL');
      if (manual) groups.push(manual);
      else if (id) groups.push({ kind, mode: 'percentage', allocations: [{ dimensionId: id, percentage: 100 }], source: 'HEADER' });
      return { ...line, dimensions: groups };
    }) };
  });
  const removeLine = (idx) =>
    setFormData((p) => ({ ...p, lines: p.lines.length > 1 ? p.lines.filter((_, i) => i !== idx) : p.lines }));

  const handleSubmit = async (e) => {
    e.preventDefault();

    const wantsDraft = submitAsDraft;
    if (wantsDraft) setSubmitAsDraft(false);

    let expenseNumber = String(formData.number || '').trim();
    if (isExpenseAuto && !initialData?.id) {
      if (lockExpenseNumber) expenseNumber = String(generatedExpenseNumber || '').trim();
      else if (!expenseNumber) expenseNumber = String(generatedExpenseNumber || '').trim();
    }
    const expenseNumberClash = db.expenses.some(
      (ex) => ex.companyId === currentCompany.id && String(ex.id) !== String(initialData?.id ?? '') && String(ex.number || '').trim() === expenseNumber
    );
    const usableLines = computed.rows.filter((r) => String(r.ledgerId || '').trim() && r.amount > 0);

    // One pass, every failure, each at its own field.
    expenseErrors.reset();
    expenseErrors.require('number', expenseNumber, 'Voucher number is required');
    expenseErrors.check(
      'number',
      !expenseNumber || !expenseNumberClash,
      'That number is already used. Change it, or adjust numbering in Company Profile.'
    );
    expenseErrors.require('date', formData.date, 'Voucher date is required');
    expenseErrors.require('dueDate', formData.dueDate, 'Due date is required');
    expenseErrors.require('vendorId', formData.vendorId, 'Select a vendor');
    expenseErrors.check('lines', usableLines.length > 0, 'Add at least one line with a ledger and an amount.');
    expenseErrors.check(
      'lines',
      !(formData.lines || []).some((l) => Number(l.amount) > 0 && !String(l.ledgerId || '').trim()),
      'Every line with an amount needs an expense ledger.'
    );
    if (expenseErrors.failed()) return;

    if (gstEnabled && !companyState) {
      notify.error('Please set Company State in Tax & Compliances before creating GST expenses.');
      return;
    }

    {
      const closed = blockIfClosed(db, currentCompany.id, initialData?.date, 'This expense') ||
        blockIfClosed(db, currentCompany.id, formData.date, 'This expense');
      if (closed) {
        notify.error(closed);
        return;
      }
    }

    const ledgerName = (id) => expenseLedgers.find((l) => String(l.id) === String(id))?.name || '';

    // Server first: an unpaid expense is a liability; it must reach the books
    // or not exist. Drafts stay local until they become real.
    let backendDocId = initialData?.backendDocId || null;
    let serverNumber = '';
    if (!wantsDraft && hasDocsApiSession()) {
      try {
        const expensePostingLines = await syncPaymentLedgerAllocations({ chartRows: (db.chartOfAccounts || []).filter(account => Number(account.companyId) === Number(currentCompany.id)), rows: usableLines, party: vendor, partyType: 'VENDOR' });
        const payload = {
          ...numberRequest(expenseNumbering, expenseNumber, !initialData?.id && expenseNumber === generatedExpenseNumber, expenseBranchId),
          date: formData.date,
          dueDate: formData.dueDate || null,
          refNo: formData.refNo || null,
          refDate: formData.refDate || null,
          partyId: vendor?.backendPartyId ? String(vendor.backendPartyId) : null,
          partyName: getVendorDisplayName(vendor) || 'Expense',
          partyGstin: vendorGstin || null,
          placeOfSupplyState: vendorState || null,
          description: formData.description || null,
          subtotal: computed.subtotal,
          cgstTotal: computed.cgstTotal,
          sgstTotal: computed.sgstTotal,
          igstTotal: computed.igstTotal,
          gstTotal: computed.gstTotal,
          total: computed.total,
          tdsAmount,
          tdsBaseAmount,
          tdsLedgerId: formData.tdsLedgerId || null,
          tdsLedgerAccountId: await syncTdsLedger(db, currentCompany.id, formData.tdsLedgerId, tdsAmount),
          tdsLedgerName: expenseTdsLedgers.find((ledger) => String(ledger.id) === String(formData.tdsLedgerId))?.name || null,
          status: 'Unpaid',
          dimensions: formData.dimensions,
          items: usableLines.map((r, index) => ({
            ledgerAccountId: expensePostingLines[index].ledgerAccountId,
            description: `${ledgerName(r.ledgerId)}${r.description ? ` — ${r.description}` : ''}`,
            quantity: 1,
            rate: r.amount,
            gstRate: r.gstRate,
            taxableAmount: r.amount,
            gstAmount: r.gstAmount,
            lineTotal: r.lineTotal,
            dimensions: r.dimensions || [],
          })),
        };
        const saved = initialData?.backendDocId
          ? await updateDocApi('expense', initialData.backendDocId, payload, expenseBranchId)
          : await createDocApi('expense', payload, expenseBranchId);
        if (submittedForApproval(saved, setDb, 'expenses', initialData)) { onClose?.(); return; }
        backendDocId = saved?.id || backendDocId;
        serverNumber = String(saved?.number || '');
      } catch (err) {
        notify.error(String(err?.message || 'Expense not saved to the server.'));
        return;
      }
    }

    const newExpense = {
      id: initialData?.id ?? ((db.expenses || []).reduce((m, x) => Math.max(m, Number(x?.id) || 0), 0) + 1),
      companyId: currentCompany.id,
      backendDocId,
      number: serverNumber || expenseNumber,
      date: formData.date,
      dueDate: formData.dueDate,
      refNo: formData.refNo,
      refDate: formData.refDate,
      description: formData.description,
      costCenterId: formData.costCenterId,
      vendorId: formData.vendorId,
      vendorName: getVendorDisplayName(vendor),
      vendorGstin: vendorGstin,
      placeOfSupplyState: vendorState,
      taxType: isIntra ? 'CGST_SGST' : 'IGST',
      lines: usableLines.map((r) => ({ ...r, ledgerName: ledgerName(r.ledgerId) })),
      dimensions: formData.dimensions,
      taxableTotal: computed.subtotal,
      subtotal: computed.subtotal,
      cgstTotal: computed.cgstTotal,
      sgstTotal: computed.sgstTotal,
      igstTotal: computed.igstTotal,
      gstTotal: computed.gstTotal,
      total: computed.total,
      tdsRate,
      tdsAmount,
      tdsBaseAmount,
      tdsLedgerId: formData.tdsLedgerId || undefined,
      tdsLedgerName: tdsPayableLedgers(db, currentCompany.id).find((ledger) => String(ledger.id) === String(formData.tdsLedgerId))?.name || undefined,
      netPayable,
      amount: computed.subtotal,
      paidAmount: Number(initialData?.paidAmount || 0),
      status: wantsDraft ? 'Draft' : (initialData?.status && initialData.status !== 'Draft' ? initialData.status : 'Unpaid'),
      // Where this was entered from, so the header's scope can find it later.
      branchId: expenseBranchId || '',
      warehouseId: String(localStorage.getItem('activeWarehouseId') || '').trim(),
      createdAt: initialData?.createdAt || new Date().toISOString(),
    };

    const nextExpenses = initialData?.id
      ? db.expenses.map((expense) => String(expense.id) === String(initialData.id) ? newExpense : expense)
      : [...db.expenses, newExpense];
    const tdsEvents = Array.isArray(db.tdsTransactions) ? db.tdsTransactions : [];
    const existingTdsEvent = initialData?.id
      ? tdsEvents.find(
          (event) =>
            Number(event?.companyId) === Number(currentCompany.id) &&
            String(event?.sourceType) === 'expense' &&
            String(event?.sourceId) === String(initialData.id) &&
            String(event?.status).toLowerCase() === 'posted' &&
            !event?.reversalOfId
        )
      : null;
    const remainingTdsEvents = existingTdsEvent
      ? tdsEvents.filter((event) => event !== existingTdsEvent)
      : tdsEvents;
    const selectedTdsLedger = expenseTdsLedgers.find(
      (ledger) => String(ledger.id) === String(formData.tdsLedgerId || '')
    );
    const natureCode = String(selectedTdsLedger?.tdsNatureCode || '').trim()
      || natureForSection(selectedTdsLedger?.tdsSection)?.code
      || '';
    const rule = natureCode ? resolveRule(natureCode, formData.date) : null;
    const nextTdsEvent = !wantsDraft && tdsAmount > 0.005 && selectedTdsLedger && natureCode
      ? {
          id: existingTdsEvent?.id
            ?? (tdsEvents.reduce((max, event) => Math.max(max, Number(event?.id) || 0), 0) + 1),
          ...tdsEventFrom(
            {
              natureCode,
              ruleVersionId: rule?.id || '',
              statutoryReference: ruleReference(rule),
              sectionCode: rule?.sectionCode || selectedTdsLedger?.tdsSection || '',
              baseAmount: tdsBaseAmount,
              rate: tdsRate,
              tdsAmount,
              ledgerId: String(selectedTdsLedger.id),
              side: 'PAYABLE',
            },
            {
              company: currentCompany,
              party: vendor,
              source: { type: 'expense', id: newExpense.id, number: newExpense.number },
              branchId: expenseBranchId || '',
              date: formData.date,
            }
          ),
          ...(existingTdsEvent
            ? {
                createdAt: existingTdsEvent.createdAt,
                createdBy: existingTdsEvent.createdBy,
                modifiedAt: new Date().toISOString(),
              }
            : {}),
        }
      : null;
    setDb({
      ...db,
      expenses: nextExpenses,
      tdsTransactions: nextTdsEvent ? [...remainingTdsEvents, nextTdsEvent] : remainingTdsEvents,
      companies: initialData?.id
        ? db.companies
        : bumpCompanyNextNumber({ db, companyId: currentCompany.id, voucherKey: 'expense', usedNumber: newExpense.number, branchId: expenseBranchId || null }),
    });
    onClose?.();
    notify.success(initialData?.id ? 'Expense updated!' : 'Expense created!');
  };

  const expenseTdsLedgers = tdsPayableLedgers(db, currentCompany.id);

  // The shared document contract: same keys on an expense voucher as on a
  // bill.
  const onFormKeyDown = useDocumentFormKeys({
    formRef,
    lineCount: formData.lines.length,
    addLine,
    removeLine,
  });

  return (
    <form ref={formRef} onSubmit={handleSubmit} onKeyDown={onFormKeyDown} noValidate className="ui-creation-form space-y-3">
      <DocFormActions
        title={screenTitle}
        attachmentTarget={{ entityType: 'expense', entityId: initialData?.backendDocId || initialData?.id, branchId: initialData?.branchId || selectedBranchId }}
        onBack={onBack}
        sticky={Boolean(screenTitle)}
        primaryLabel={initialData ? 'Update Expense' : 'Submit Expense'}
        secondaryLabel="Save Draft"
        onSecondary={submitExpenseAsDraft}
      />

      {screenTitle ? null : (
        <div>
          <div className="ui-t-sec">Expense</div>
          <div className="text-xs ui-muted">Book a spend against one or more expense ledgers.</div>
        </div>
      )}

      {/*
        Branch and vendor stay together on the left. Voucher dates and the
        vendor's invoice reference stay together on the right.
      */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-x-6 gap-y-4">
        <div className="lg:col-span-7 space-y-4">
          <BranchField
            value={expenseBranchId}
            options={initialData?.id ? companyBranches.filter((row) => String(row.id) === expenseBranchId) : companyBranches}
            onChange={(branchId) => {
              const next = String(branchId || '').trim();
              if (!next || next === expenseBranchId) return;
              setSelectedBranchId(next);
              const nextNumber = nextFreeVoucherNumber({ db, company: currentCompany, voucherKey: 'expense', branchId: next, takenNumbers: takenExpenseNumbers });
              setFormData((prev) => ({ ...prev, number: nextNumber || prev.number }));
            }}
          />
          {/* Vendor drives GST on every line below, so it leads. */}
          <div>
            <VendorPicker
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
              value={formData.vendorId}
              onChange={(vendorId) => {
                expenseErrors.clearField('vendorId');
                setFormData((prev) => ({ ...prev, vendorId }));
              }}
              label="Vendor *"
            />
            <FieldError error={expenseErrors.error('vendorId')} id={expenseErrors.errorId('vendorId')} />
            {formData.vendorId ? (
              <div className="text-xs ui-muted mt-1">
                {vendorChargesGst
                  ? `Registered vendor — GST applies at each ledger's rate (${isIntra ? 'CGST + SGST' : 'IGST'}).`
                  : `${String(gstRegistration || 'Unregistered')} vendor — no GST on this expense.`}
              </div>
            ) : null}
          </div>

        </div>

        <div
          className="lg:col-span-5 space-y-4 lg:ps-6"
          style={{ borderInlineStart: '1px solid rgb(var(--border))' }}
        >
          <div className="document-number-row has-two-dates">
            <DocNumberField
              id="expense-number"
              label="Voucher No."
              value={formData.number}
              onChange={(e) => {
                expenseErrors.clearField('number');
                setFormData({ ...formData, number: e.target.value });
              }}
              disabled={lockExpenseNumber}
              required
              voucherKey="expense"
              seriesInHeader={!initialData?.id}
      title="Expense numbering"
              sampleLabel="Next voucher will be"
              manualLabel="Typed on each voucher"
              branchId={expenseBranchId || null}
              settings={expenseNumbering}
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
            >
              <FieldError error={expenseErrors.error('number')} id={expenseErrors.errorId('number')} />
            </DocNumberField>

            <div className="min-w-0">
              <label className="ui-label" htmlFor="expense-date">
                Date <span className="text-[rgb(var(--neg-ink))]">*</span>
              </label>
              <input
                id="expense-date"
                type="date"
                value={formData.date}
                onChange={(e) => {
                  expenseErrors.clearField('date');
                  setFormData({ ...formData, date: e.target.value });
                }}
                className="ui-input w-full"
                required
                {...expenseErrors.props('date')}
              />
              <FieldError error={expenseErrors.error('date')} id={expenseErrors.errorId('date')} />
            </div>

            <div className="min-w-0">
              <label className="ui-label" htmlFor="expense-due-date">
                Due Date <span className="text-[rgb(var(--neg-ink))]">*</span>
              </label>
              <input
                id="expense-due-date"
                type="date"
                value={formData.dueDate}
                onChange={(e) => {
                  expenseErrors.clearField('dueDate');
                  setFormData({ ...formData, dueDate: e.target.value, dueDateTouched: true });
                }}
                className="ui-input w-full"
                required
                {...expenseErrors.props('dueDate')}
              />
              <FieldError error={expenseErrors.error('dueDate')} id={expenseErrors.errorId('dueDate')} />
            </div>
          </div>

          <div className="document-number-row">
            <div className="min-w-0">
              <label className="ui-label" htmlFor="expense-ref-no">Vendor Inv No.</label>
              <input
                id="expense-ref-no"
                type="text"
                value={formData.refNo}
                onChange={(e) => setFormData({ ...formData, refNo: e.target.value })}
                className="ui-input w-full"
                placeholder="Vendor's invoice number"
              />
            </div>
            <div className="min-w-0">
              <label className="ui-label" htmlFor="expense-ref-date">Vendor Inv Date</label>
              <input
                id="expense-ref-date"
                type="date"
                value={formData.refDate}
                onChange={(e) => setFormData({ ...formData, refDate: e.target.value })}
                className="ui-input w-full"
              />
            </div>
          </div>

        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          {expenseDimensions.COST_CENTRE?.settings?.enabled && expenseDimensions.COST_CENTRE.settings.headerAllocation && <div className="flex items-center gap-2"><label className="ui-label" htmlFor="expense-cost-centre">Cost Centre</label><div className="w-52"><CentrePicker id="expense-cost-centre" centres={expenseDimensions.COST_CENTRE.centres || []} value={(formData.dimensions || []).find((group) => group.kind === 'COST_CENTRE')?.allocations?.[0]?.dimensionId || ''} onChange={(id) => setExpenseHeaderCentre('COST_CENTRE', id)} ariaLabel="Cost centre for all expense lines" placeholder="Use default / rule" emptyLabel="Use default / rule" /></div></div>}
          <FieldError error={expenseErrors.error('lines')} id={expenseErrors.errorId('lines')} />
        </div>
        <JournalTabs journal={<InvoiceJournal
          rows={documentJournalRows("expense", { ...computed, tdsLedgerName: expenseTdsLedgers.find(ledger => String(ledger.id) === String(formData.tdsLedgerId))?.name, lines: computed.rows.map(row => ({ ...row, ledgerName: expenseLedgers.find(ledger => String(ledger.id) === String(row.ledgerId))?.name })) }, vendor?.name || vendor?.displayName, formData.dimensions, tdsAmount)}
          title="Expense Journal"
          number={lockExpenseNumber ? generatedExpenseNumber : formData.number || generatedExpenseNumber}
          date={formData.date}
          branch={getBranchLabel(companyBranches.find((row) => String(row.id) === expenseBranchId))}
          centres={expenseDimensions.COST_CENTRE?.centres}
          centreLabel="Cost Centre"
          company={currentCompany}
          accounts={db.chartOfAccounts}
        />}>

          {expenseLedgers.length === 0 ? (
            <div className="ui-card p-4 text-sm ui-muted mb-2">
              No expense ledgers yet — pick <span className="font-medium">+ Create new ledger…</span> in the Expense Ledger
              column, or create them under Master Data → Chart of Accounts in a Direct or Indirect Expenses group.
            </div>
          ) : null}

          <div className="overflow-hidden rounded-lg border">
            <table className="ui-table ui-grid-dense w-full table-fixed">
              <colgroup>
                <col style={{ width: '4%' }} />
                <col style={{ width: expenseDimensions.COST_CENTRE?.settings?.lineAllocation ? '24%' : '28%' }} />
                <col style={{ width: expenseDimensions.COST_CENTRE?.settings?.lineAllocation ? '16%' : '20%' }} />
                {expenseDimensions.COST_CENTRE?.settings?.enabled && expenseDimensions.COST_CENTRE.settings.lineAllocation && <col style={{ width: '16%' }} />}
                <col style={{ width: expenseDimensions.COST_CENTRE?.settings?.lineAllocation ? '11%' : '13%' }} />
                {gstEnabled ? <col style={{ width: expenseDimensions.COST_CENTRE?.settings?.lineAllocation ? '7%' : '8%' }} /> : null}
                {gstEnabled ? <col style={{ width: expenseDimensions.COST_CENTRE?.settings?.lineAllocation ? '10%' : '12%' }} /> : null}
                <col style={{ width: expenseDimensions.COST_CENTRE?.settings?.lineAllocation ? '8%' : '11%' }} />
                <col style={{ width: '4%' }} />
              </colgroup>
              <thead className="ui-sunken border-b">
                <tr>
                  <th className="ui-th w-10">#</th>
                  <th className="ui-th">Expense Ledger</th>
                  <th className="ui-th">Description</th>
                  {expenseDimensions.COST_CENTRE?.settings?.enabled && expenseDimensions.COST_CENTRE.settings.lineAllocation && <th className="ui-th">Cost Centre</th>}
                  <th className="ui-th">Amount</th>
                  {gstEnabled ? <th className="ui-th">GST %</th> : null}
                  {gstEnabled ? <th className="ui-th ui-num">GST Amount</th> : null}
                  <th className="ui-th ui-num">Total</th>
                  <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {formData.lines.map((line, idx) => {
                  const row = computed.rows[idx] || { gstAmount: 0, lineTotal: 0 };
                  return (
                    <tr key={idx} data-line-row={idx}>
                      <td className="px-3 py-2 ui-muted">{idx + 1}</td>
                      <td className="px-2 py-2">
                        <LedgerField
                          db={db}
                          setDb={setDb}
                          currentCompany={currentCompany}
                          options={expenseLedgers}
                          value={line.ledgerId || ''}
                          onChange={(ledgerId) => onPickLedger(idx, ledgerId)}
                          placeholder="Type an expense ledger"
                          ariaLabel={`Expense ledger, line ${idx + 1}`}
                          openModal={openModal}
                          creationGroupCategory="Expense"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={line.description || ''}
                          onChange={(e) => updateLine(idx, { description: e.target.value })}
                          className="ui-input w-full px-2 py-1"
                          placeholder="Optional detail"
                        />
                      </td>
                      {expenseDimensions.COST_CENTRE?.settings?.enabled && expenseDimensions.COST_CENTRE.settings.lineAllocation && <td className="px-2 py-1.5"><DimensionLineAllocation inline kind="COST_CENTRE" title="Cost Centre" setting={expenseDimensions.COST_CENTRE.settings} centres={expenseDimensions.COST_CENTRE.centres || []} group={(line.dimensions || []).find((group) => group.kind === 'COST_CENTRE')} amount={Number(line.amount || 0)} onChange={(next) => updateLine(idx, { dimensions: [...(line.dimensions || []).filter((group) => group.kind !== 'COST_CENTRE'), ...(next ? [next] : [])] })} /></td>}
                      <td className="px-3 py-2">
                        {/* A box the width of a figure, not of the column, and
                            with the spin buttons off: they take 20px out of the
                            right of the field, which is exactly where a
                            right-set number ends up sitting. */}
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.amount}
                          onChange={(e) => updateLine(idx, { amount: e.target.value })}
                          className="ui-input ui-input-plain ui-mono w-full px-2 py-1"
                          aria-label={`Amount, line ${idx + 1}`}
                        />
                      </td>
                      {gstEnabled ? <td className="px-1.5 py-2">
                        {/* An unregistered vendor cannot charge GST, so the rate is
                            not a choice at all — showing NA beats a dead dropdown. */}
                        {vendorChargesGst ? (
                          <select
                            value={String(line.gstRate ?? 0)}
                            onChange={(e) => updateLine(idx, { gstRate: Number(e.target.value) })}
                            className="ui-select w-full px-1 py-1"
                          >
                            {[0, 0.25, 3, 5, 12, 18, 28].map((r) => (
                              <option key={r} value={String(r)}>{r}%</option>
                            ))}
                          </select>
                        ) : (
                          <span className="ui-muted text-sm" title="GST applies only to registered vendors">NA</span>
                        )}
                      </td> : null}
                      {gstEnabled ? <td className="ui-col-amount px-2 py-2 text-right">
                        {vendorChargesGst ? formatMoney(row.gstAmount, currentCompany) : <span className="ui-muted">NA</span>}
                      </td> : null}
                      <td className="ui-col-amount px-2 py-2 text-right">{formatMoney(row.lineTotal, currentCompany)}</td>
                      <td className="px-3 py-2 text-right">
                        <button type="button" onClick={() => removeLine(idx)} className="text-[rgb(var(--neg))]" aria-label={`Remove line ${idx + 1}`}>
                          <Trash2 size={16} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={addLine} className="ui-btn ui-btn-soft ui-btn-sm mt-3">
            <Plus size={16} aria-hidden="true" /> Add Row
          </button>
        </JournalTabs>
      </div>

      {/* Narration reads as a summary of the lines, so it comes after them —
          and it sits beside the totals rather than above them, because a full
          width field over a right-hand stack leaves a quarter of the page
          empty under it. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
        <div className="lg:col-span-7">
          <label className="ui-label" htmlFor="expense-narration">Narration</label>
          <input
            id="expense-narration"
            type="text"
            value={formData.description}
            onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            className="ui-input w-full"
            placeholder="What this spend was for"
          />
        </div>

        <div className="space-y-2 lg:col-span-5">
          <div className="flex justify-between">
            <span>Subtotal:</span>
            <span className="ui-money">{formatMoney(computed.subtotal, currentCompany)}</span>
          </div>
          {gstEnabled ? (vendorChargesGst ? (
            isIntra ? (
              <>
                <div className="flex justify-between">
                  <span>CGST:</span>
                  <span className="ui-money">{formatMoney(computed.cgstTotal, currentCompany)}</span>
                </div>
                <div className="flex justify-between">
                  <span>SGST:</span>
                  <span className="ui-money">{formatMoney(computed.sgstTotal, currentCompany)}</span>
                </div>
              </>
            ) : (
              <div className="flex justify-between">
                <span>IGST:</span>
                <span className="ui-money">{formatMoney(computed.igstTotal, currentCompany)}</span>
              </div>
            )
          ) : (
            <div className="flex justify-between ui-muted">
              <span>GST:</span>
              <span>NA</span>
            </div>
          )) : null}
          <div className="ui-total-row border-t pt-2">
            <span>Total Expense:</span>
            <span className="ui-money">{formatMoney(computed.total, currentCompany)}</span>
          </div>
          {!tdsPickerOpen && !formData.tdsLedgerId ? (
            <div className="ms-auto mt-2 w-full border-t ui-border-c pt-2">
              <button
                type="button"
                onClick={() => setTdsPickerOpen(true)}
                className="ui-btn ui-btn-ghost ui-btn-sm w-full justify-start !px-0 text-sm"
              >
                + TDS deduction <span className="ui-subtle">(if you deduct on this bill)</span>
              </button>
            </div>
          ) : null}

          <div className="ms-auto mt-2 w-full border-t ui-border-c pt-2" hidden={!tdsPickerOpen && !(tdsAmount > 0)}>
            <div className="grid min-w-0 grid-cols-[minmax(8rem,1fr)_4.5rem_minmax(6.5rem,7.5rem)] items-end gap-2">
              <div className="min-w-0">
                <label className="ui-label" htmlFor="expense-tds-ledger">TDS</label>
              <select
                id="expense-tds-ledger"
                value={formData.tdsLedgerId}
                onChange={(e) => {
                  const ledgerId = e.target.value;
                  const ledger = expenseTdsLedgers.find((row) => String(row.id) === String(ledgerId));
                  setFormData((prev) => ({
                    ...prev,
                    tdsLedgerId: ledgerId,
                    tdsRate: ledger ? String(tdsLedgerRate(ledger, vendor?.tdsDeducteeType || 'COMPANY')) : '',
                  }));
                  if (!ledgerId) setTdsPickerOpen(false);
                }}
                className="ui-select w-full"
                aria-label="TDS payable ledger"
              >
                <option value="">No deduction</option>
                {expenseTdsLedgers.map((ledger) => (
                  <option key={ledger.id} value={ledger.id}>
                    {ledger.name}
                  </option>
                ))}
              </select>
              </div>
              <div>
              <label className="ui-label" htmlFor="expense-tds-rate">%</label>
              <input
                id="expense-tds-rate"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={formData.tdsRate}
                onChange={(e) => setFormData((prev) => ({ ...prev, tdsRate: e.target.value }))}
                className="ui-input ui-mono w-full"
                aria-label="TDS percentage"
                disabled={!formData.tdsLedgerId}
              />
              </div>
              <div>
                <span className="ui-label block">Amount</span>
                <output className="ui-input ui-sunken ui-money flex items-center justify-end" aria-label="TDS amount">
                  {formatMoney(tdsAmount, currentCompany)}
                </output>
              </div>
            </div>
            {formData.tdsLedgerId ? (
              <p className="ui-caption mt-1.5">
                TDS base: {formatMoney(tdsBaseAmount, currentCompany)} from {tdsApplicableLineCount} applicable expense {tdsApplicableLineCount === 1 ? 'line' : 'lines'}.
              </p>
            ) : null}
          </div>
          {tdsAmount > 0 ? <div className="ui-total-row border-t pt-2">
            <span>Net Payable:</span>
            <span className="ui-money">{formatMoney(netPayable, currentCompany)}</span>
          </div> : null}
        </div>
      </div>

    </form>
  );
};

export const ItemsList = ({ db, setDb, currentCompany, warehouses = [], branches = [], onNavigate = null, priceEditedBy = '' }) => {
  const { can } = usePermissions();
  const canEditItem = can('MASTERS::Items::EDIT');
  /*
   * The item master takes the screen, the way a document does. `null`, or the
   * item being written — true for a new one.
   */
  const [itemForm, setItemForm] = useState(null);
  const [itemDetailId, setItemDetailId] = useState(null);
  const [itemActionId, setItemActionId] = useState(null);
  const itemActionAnchorRef = useRef(null);
  const items = db.items.filter((i) => i.companyId === currentCompany.id);
  const itemSearch = useListSearch(items, ['code', 'name', 'hsnSac', 'category', 'barcode']);
  const itemSearchFilters = useColumnFilters();
  const shownItems = itemSearchFilters.applyFilters(itemSearch.filtered, {
    code: (r) => r.code,
    name: (r) => r.name,
    type: (r) => r.type,
    hsn: (r) => r.hsnSac,
    gst: (r) => r.gstRate,
    price: (r) => r.salePrice,
    purchasePrice: (r) => r.purchasePrice,
  });
  const inventoryByItemId = useMemo(() => {
    return computeInventorySummaryByItemId({ db, companyId: currentCompany.id });
  }, [db, currentCompany.id]);

  const getItemReferences = (itemId) => {
    const idStr = String(itemId);
    const sources = [
      { key: 'invoices', label: 'Invoice' },
      { key: 'estimates', label: 'Quotation' },
      { key: 'creditNotes', label: 'Credit Note' },
      { key: 'purchaseOrders', label: 'Purchase Order' },
      { key: 'bills', label: 'Bill' },
      { key: 'debitNotes', label: 'Debit Note' },
    ];

    const refs = [];
    for (const src of sources) {
      const docs = Array.isArray(db[src.key]) ? db[src.key] : [];
      for (const doc of docs) {
        if (doc?.companyId !== currentCompany.id) continue;
        const lines = Array.isArray(doc?.items) ? doc.items : [];
        const used = lines.some((l) => String(l?.itemId || '') === idStr);
        if (!used) continue;
        const num = String(doc?.number || '').trim();
        refs.push(`${src.label}${num ? ` ${num}` : ''}`);
      }
    }
    return refs;
  };

  const onEdit = (item) => setItemForm(item);

  const onDelete = async (item) => {
    const refs = getItemReferences(item.id);
    if (refs.length) {
      const preview = refs.slice(0, 5).join(', ');
      notify.error(`Cannot delete this item because it is used in: ${preview}${refs.length > 5 ? '...' : ''}`);
      return;
    }

    const ok = await confirmDialog({ title: 'Please confirm', message: `Delete item "${String(item.name || '').trim() || String(item.code || '').trim() || 'this item'}"?`, confirmLabel: 'Yes, continue' });
    if (!ok) return;

    setDb({
      ...db,
      items: db.items.filter((i) => !(i.companyId === currentCompany.id && i.id === item.id)),
    });
  };

  const [itemFilter, setItemFilter] = useState('ALL');
  const ITEM_TABS = [
    { value: 'ALL', label: 'All', tone: 'all' },
    { value: 'GOODS', label: 'Goods', tone: 'paid' },
    { value: 'SERVICE', label: 'Service', tone: 'sent' },
    { value: 'CAPITAL_ASSET', label: 'Capital Asset', tone: 'partial' },
  ];
  const itemMatches = (it, tab) => {
    const isService = String(it.type || '').toLowerCase() === 'service';
    if (tab === 'GOODS') return String(it.type || '').toLowerCase() === 'goods';
    if (tab === 'SERVICE') return isService;
    if (tab === 'CAPITAL_ASSET') return String(it.type || '').toLowerCase().replace(/[_\s-]+/g, '') === 'capitalasset';
    return true;
  };
  const visibleItems = itemFilter === 'ALL' ? shownItems : shownItems.filter((it) => itemMatches(it, itemFilter));

  const itemStatusCounts = useMemo(() => {
    const counts = { ALL: shownItems.length };
    for (const t of ITEM_TABS) {
      if (t.value === 'ALL') continue;
      counts[t.value] = shownItems.filter((it) => itemMatches(it, t.value)).length;
    }
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownItems]);

  const itemExportColumns = [
    { key: 'code', label: 'Code' },
    { key: 'name', label: 'Name' },
    { key: 'type', label: 'Type' },
    { key: 'category', label: 'Category' },
    { key: 'hsnSac', label: 'HSN/SAC' },
    { key: 'gstRate', label: 'GST %', value: (r) => Number(r.gstRate || 0) },
    { key: 'salePrice', label: 'Sale Price', value: (r) => Number(r.salePrice || 0) },
    { key: 'purchasePrice', label: 'Purchase Price', value: (r) => Number(r.purchasePrice || 0) },
  ];

  const openNewItem = () => setItemForm(true);
  const detail = items.find((item) => item.id === itemDetailId);
  const detailIndex = visibleItems.findIndex((item) => item.id === itemDetailId);

  if (itemForm) {
    return (
      <ItemForm
        fullPage
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        warehouses={warehouses}
        branches={branches}
        onNavigate={onNavigate}
        initialData={itemForm === true ? null : itemForm}
        priceEditedBy={priceEditedBy}
        onClose={() => setItemForm(null)}
      />
    );
  }
  if (detail) return <ItemDetailPage key={detail.id} item={detail} db={db} currentCompany={currentCompany}
    branches={branches} warehouses={warehouses}
    onBack={() => setItemDetailId(null)} onEdit={canEditItem ? () => onEdit(detail) : undefined}
    onPrevious={detailIndex > 0 ? () => setItemDetailId(visibleItems[detailIndex - 1].id) : undefined}
    onNext={detailIndex >= 0 && detailIndex < visibleItems.length - 1 ? () => setItemDetailId(visibleItems[detailIndex + 1].id) : undefined} />;

  return (
    <DocumentListShell
      entity="items"
      title="Items"
      compact
      tight
      className="item-list-page"
      headerPortalId="master-items-header-slot"
      company={currentCompany}
      search={{
        value: itemSearch.query,
        onChange: itemSearch.setQuery,
        placeholder: 'Search items…',
        label: 'Search items',
      }}
      moreItems={[exportMenuItem('Export items')]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({
          format,
          title: 'Items',
          fileName: `Items_${currentCompany?.name || 'company'}`,
          label: 'item(s)',
          columns: itemExportColumns,
          rows: visibleItems,
        });
      }}
      primary={
        <button type="button" onClick={openNewItem} className="ui-btn ui-btn-primary">
          <Plus size={16} aria-hidden="true" /> New Item
        </button>
      }
      tabs={ITEM_TABS}
      tabsLabel="Item filter"
      statusValue={itemFilter}
      statusCounts={itemStatusCounts}
      onStatusChange={setItemFilter}
    >
      <div className="ui-table-scroll item-table-scroll">
        <table className={`ui-table ui-table-wide ui-table-sticky item-master-table sales-auto-table ${visibleItems.length ? '' : 'cash-bank-empty-table'}`}>
          <thead>
            <tr>
              <ColumnHeader label="Code" col="code" state={itemSearchFilters} />
              <ColumnHeader label="Name" col="name" state={itemSearchFilters} className="item-name-column" />
              <ColumnHeader label="Type" col="type" state={itemSearchFilters} />
              <ColumnHeader label="HSN/SAC" col="hsn" state={itemSearchFilters} />
              <ColumnHeader label="GST %" col="gst" state={itemSearchFilters} className="ui-num" align="right" />
              <ColumnHeader label="Sale price" col="price" state={itemSearchFilters} className="ui-num" align="right" />
              <ColumnHeader label="Purchase price" col="purchasePrice" state={itemSearchFilters} className="ui-num" align="right" />
              <th scope="col">Stock</th>
            </tr>
          </thead>
          <tbody className="ui-rows">
            {visibleItems.length === 0 ? (
              <tr>
                <td colSpan={8}>
                  <EmptyState
                    icon={Package}
                    kind="new"
      title={items.length ? 'No items match' : 'No items yet'}
                    description={items.length ? 'No items match the selected filter.' : 'Create an item to get started.'}
                    routes={
                      items.length
                        ? undefined
                        : [
                            {
                              label: 'Add one now',
                              description: 'Name, HSN or SAC, tax rate, price.',
                              onSelect: () => openNewItem(),
                            },
                          ]
                    }
                  />
                </td>
              </tr>
            ) : null}
            {visibleItems.map((item) => (
              <tr key={item.id} tabIndex={0} className="cursor-pointer" onClick={() => setItemDetailId(item.id)} onContextMenu={event => dispatchRowAction(event, (row, rect) => { itemActionAnchorRef.current = contextMenuAnchor(row, rect); setItemActionId(item.id); })} onKeyDown={event => dispatchRowAction(event, (row, rect) => { itemActionAnchorRef.current = contextMenuAnchor(row, rect); setItemActionId(item.id); })}>
                <td className="ui-col-id">{item.code}</td>
                <td className="ui-col-entity item-name-column"><button type="button" className="text-inherit text-left"
                  onClick={(event) => { event.stopPropagation(); setItemDetailId(item.id); }}>{item.name}</button></td>
                <td className="ui-col-meta">{item.type}</td>
                <td className="ui-col-id">{item.hsnSac || '-'}</td>
                <td className="ui-col-amount ui-mono">{Number.isFinite(Number(item.gstRate)) ? Number(item.gstRate) : 0}</td>
                <td className="ui-col-amount">{formatMoney(item.salePrice || 0, currentCompany)}</td>
                <td className="ui-col-amount">{formatMoney(item.purchasePrice || 0, currentCompany)}</td>
                <td className="ui-col-meta">
                  {isStockItem(item) ? (
                    <>
                      {(inventoryByItemId.get(String(item.id))?.closingQty ?? 0)} {item.unit}
                    </>
                  ) : (
                    '-'
                  )}
                </td>

              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {itemActionId != null ? <Popover anchorRef={itemActionAnchorRef} onClose={() => setItemActionId(null)} minWidth={150}>
        <div className="py-1" role="menu">
          <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm ui-hover-sunken" onClick={() => { const item = items.find((row) => row.id === itemActionId); setItemActionId(null); if (item && canEditItem) onEdit(item); }} disabled={!canEditItem}><Pencil size={15} /> Edit</button>
          <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-[rgb(var(--neg))] ui-hover-sunken" onClick={() => { const item = items.find((row) => row.id === itemActionId); setItemActionId(null); if (item) onDelete(item); }}><Trash2 size={15} /> Delete</button>
        </div>
      </Popover> : null}
      <TableTotals count={visibleItems.length} totalCount={items.length} noun="items" />
    </DocumentListShell>
  );
};

const NEW_CATEGORY_OPTION = '__new_item_category__';


export { ItemForm };

const StockAdjustment = () => {
  return (
    <div className="ui-surface rounded-xl shadow-sm p-6 border">
      <h3 className="ui-t-sec mb-4">Stock Adjustment</h3>
      <p className="ui-muted">Adjust inventory stock levels</p>
    </div>
  );
};

const InventoryOverview = ({ db, currentCompany }) => {
  const items = db.items.filter((i) => i.companyId === currentCompany.id);

  const byItemId = useMemo(() => computeInventorySummaryByItemId({ db, companyId: currentCompany.id }), [db, currentCompany.id]);
  const totalValue = items.reduce((sum, i) => {
    if (!isStockItem(i)) return sum;
    const qty = Number(byItemId.get(String(i.id))?.closingQty ?? 0);
    return sum + qty * Number(i.purchasePrice ?? 0);
  }, 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-6">
        <div className="ui-surface rounded-xl shadow-sm p-6 border">
          <h4 className="text-sm ui-muted mb-2">Total Items</h4>
          <p className="ui-money-lg">{items.length}</p>
        </div>
        <div className="ui-surface rounded-xl shadow-sm p-6 border">
          <h4 className="text-sm ui-muted mb-2">Inventory Value</h4>
          <p className="ui-money-lg">{formatMoney(totalValue, currentCompany)}</p>
        </div>
      </div>
    </div>
  );
};

export const ChartOfAccounts = ({ db, setDb, openModal, currentCompany, onOpenLedger = null, canCreate = true, canEdit = true, canDelete = true }) => {
  const companyAccountGroups = (Array.isArray(db.accountGroups) ? db.accountGroups : []).filter(
    (group) => group.companyId === currentCompany.id
  );
  const accounts = db.chartOfAccounts.filter(
    (account) =>
      account.companyId === currentCompany.id &&
      (!account.hiddenFromChart || Boolean(tdsGroupSide(companyAccountGroups, account.groupId)))
  );
  const [coaView, setCoaView] = useState('ledgers');
  /*
   * The ledger master opens as a screen, not a dialog.
   *
   * A ledger has five tabs behind it — bank, statutory, TDS, addresses, the
   * people who answer about it — and a dialog gave all of that a scrolling box
   * with the list greyed out behind it. `null`, or the ledger being written.
   */
  const [ledgerForm, setLedgerForm] = useState(null);
  const [openMenu, setOpenMenu] = useState(null);
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [groupLedgerSearch, setGroupLedgerSearch] = useState('');
  const menuRef = useRef(null);
  const menuTriggerRef = useRef(null);
  const coaImportInputRef = useRef(null);

  const MENU_WIDTH = 192; // w-48
  const MENU_HEIGHT_ESTIMATE = 160;

  const downloadChartTemplate = () => {
    downloadCsvTemplate({
      fileName: 'Chart_of_Accounts_Import_Template',
      columns: [
        { key: 'Record Type', label: 'Record Type' },
        { key: 'Name', label: 'Name' },
        { key: 'Parent', label: 'Parent' },
        { key: 'Code', label: 'Code' },
        { key: 'Opening Balance', label: 'Opening Balance' },
      ],
      sample: [
        {
          'Record Type': 'GROUP',
          Name: 'Digital Banks',
          Parent: 'Bank Accounts',
          Code: '',
          'Opening Balance': '',
        },
        {
          'Record Type': 'LEDGER',
          Name: 'HDFC Current Account',
          Parent: 'Digital Banks',
          Code: 'BANK-001',
          'Opening Balance': '0',
        },
      ],
    });
    notify.success('Chart of Accounts import template downloaded. Use GROUP or LEDGER in Record Type.');
  };

  const exportChart = (format) => {
    const groups = accountGroups.map((group) => ({
      recordType: 'GROUP',
      name: group.name,
      parent:
        accountGroups.find((parent) => String(parent.id) === String(group.parentGroupId))?.name ||
        typeById.get(String(group.typeId))?.name ||
        '',
      code: '',
      openingBalance: '',
    }));
    const ledgers = accounts.map((account) => ({
      recordType: 'LEDGER',
      name: account.name,
      parent: groupById.get(String(account.groupId))?.name || '',
      code: account.code || '',
      openingBalance: Number(account.openingBalance || 0),
    }));
    runListExport({
      format,
      title: 'Chart of Accounts',
      fileName: `Chart_of_Accounts_${currentCompany?.name || 'company'}`,
      label: 'account row(s)',
      columns: [
        { key: 'recordType', label: 'Record Type' },
        { key: 'name', label: 'Name' },
        { key: 'parent', label: 'Parent' },
        { key: 'code', label: 'Code' },
        { key: 'openingBalance', label: 'Opening Balance' },
      ],
      rows: [...groups, ...ledgers],
    });
  };

  const importChart = async (file) => {
    try {
      const { rows } = parseCsv(await readFileText(file));
      if (!rows.length) return notify.error('That file has no data rows.');

      const nextGroups = [...(Array.isArray(db.accountGroups) ? db.accountGroups : [])];
      const nextAccounts = [...(Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : [])];
      const companyTypes = (Array.isArray(db.accountTypes) ? db.accountTypes : []).filter(
        (type) => type.companyId === currentCompany.id && !type.isLegacy
      );
      let nextGroupId = nextGroups.reduce((max, row) => Math.max(max, Number(row?.id || 0)), 0) + 1;
      let nextAccountId = nextAccounts.reduce((max, row) => Math.max(max, Number(row?.id || 0)), 0) + 1;
      const problems = [];
      let createdGroups = 0;
      let createdLedgers = 0;
      const lower = (value) => String(value || '').trim().toLowerCase();
      const findGroup = (name) => nextGroups.find(
        (group) => group.companyId === currentCompany.id && !group.isLegacy && lower(group.name) === lower(name)
      );
      const findType = (name) => companyTypes.find((type) => lower(type.name) === lower(name));

      for (const [index, row] of rows.entries()) {
        if (lower(row['Record Type']) !== 'group') continue;
        const name = String(row.Name || '').trim();
        const parentName = String(row.Parent || '').trim();
        if (!name || !parentName) {
          problems.push(`Row ${index + 2}: group Name and Parent are required.`);
          continue;
        }
        if (findGroup(name)) continue;
        const parentGroup = findGroup(parentName);
        const parentType = findType(parentName);
        if (!parentGroup && !parentType) {
          problems.push(`Row ${index + 2}: parent “${parentName}” was not found.`);
          continue;
        }
        nextGroups.push({
          id: nextGroupId++,
          companyId: currentCompany.id,
          typeId: Number(parentGroup?.typeId ?? parentType.id),
          name,
          parentGroupId: parentGroup?.id ?? null,
          groupCategory: String(parentGroup?.groupCategory || 'General').trim() || 'General',
          isUserDefined: true,
          createdAt: new Date().toISOString(),
        });
        createdGroups += 1;
      }

      for (const [index, row] of rows.entries()) {
        if (lower(row['Record Type']) !== 'ledger') continue;
        const name = String(row.Name || '').trim();
        const parentName = String(row.Parent || '').trim();
        const parent = findGroup(parentName);
        if (!name || !parent) {
          problems.push(`Row ${index + 2}: ledger Name and a valid Parent group are required.`);
          continue;
        }
        const duplicate = nextAccounts.some(
          (account) => account.companyId === currentCompany.id && !account.hiddenFromChart && lower(account.name) === lower(name)
        );
        if (duplicate) continue;
        const type = companyTypes.find((item) => String(item.id) === String(parent.typeId));
        const openingBalance = String(type?.main || '').trim() === 'P&L' ? 0 : (Number(row['Opening Balance'] || 0) || 0);
        nextAccounts.push({
          id: nextAccountId++,
          companyId: currentCompany.id,
          code: String(row.Code || '').trim(),
          name,
          groupId: parent.id,
          ledgerCategory: String(parent.groupCategory || 'General').trim() || 'General',
          type: String(type?.accountClass || 'Asset'),
          subType: String(type?.name || ''),
          main: String(type?.main || 'Balance Sheet'),
          openingBalance,
          balance: openingBalance,
          isUserDefined: true,
          hiddenFromChart: false,
          createdAt: new Date().toISOString(),
        });
        createdLedgers += 1;
      }

      if (!createdGroups && !createdLedgers) {
        return notify.error(problems[0] || 'No new groups or ledgers were found in the file.');
      }
      setDb({ ...db, accountGroups: nextGroups, chartOfAccounts: nextAccounts });
      notify.success(`Imported ${createdGroups} group(s) and ${createdLedgers} ledger(s).${problems.length ? ` ${problems.length} row(s) skipped.` : ''}`);
    } catch (error) {
      notify.error(error?.message || 'Unable to import the Chart of Accounts file.');
    }
  };

  const LedgerCreateChooser = ({ onClose }) => {
    /*
     * Every door out of the chooser opens a screen.
     *
     * A customer and a vendor are masters with five tabs behind them, the same
     * as a ledger. In a dialog the form's own bar sat under the dialog's title
     * — two headings saying "New Customer" — and the tabs scrolled inside a box
     * with the list greyed out behind it.
     */
    const openCustomerCreate = () => {
      openModal(null);
      setLedgerForm({ mode: 'newCustomer' });
    };

    const openVendorCreate = () => {
      openModal(null);
      setLedgerForm({ mode: 'newVendor' });
    };

    const openOtherLedgerCreate = () => {
      openModal(null);
      setLedgerForm({ mode: 'new' });
    };

    return (
      <div className="space-y-6">
        <div className="text-sm ui-muted">Choose what you want to create:</div>

        <div className="grid grid-cols-1 gap-3">
          <button
            type="button"
            onClick={openVendorCreate}
            className="w-full text-left px-4 py-3 rounded-lg border ui-surface ui-hover-sunken ui-border-c"
          >
            <div className="font-semibold">1. Vendor</div>
            <div className="text-xs ui-muted">Opens vendor creation form</div>
          </button>

          <button
            type="button"
            onClick={openCustomerCreate}
            className="w-full text-left px-4 py-3 rounded-lg border ui-surface ui-hover-sunken ui-border-c"
          >
            <div className="font-semibold">2. Customer</div>
            <div className="text-xs ui-muted">Opens customer creation form</div>
          </button>

          <button
            type="button"
            onClick={openOtherLedgerCreate}
            className="w-full text-left px-4 py-3 rounded-lg border ui-surface ui-hover-sunken ui-border-c"
          >
            <div className="font-semibold">3. Others</div>
            <div className="text-xs ui-muted">Create any ledger other than Vendor/Customer ledgers</div>
          </button>
        </div>

        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border ui-hover-sunken">
            Cancel
          </button>
        </div>
      </div>
    );
  };

  const accountTypes = (Array.isArray(db.accountTypes) ? db.accountTypes : [])
    .filter((t) => t.companyId === currentCompany.id)
    .filter((t) => !t.isLegacy)
    .slice()
    .sort((a, b) => {
      const am = String(a.main || '');
      const bm = String(b.main || '');
      if (am !== bm) return am.localeCompare(bm);
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

  const accountGroups = (Array.isArray(db.accountGroups) ? db.accountGroups : [])
    .filter((g) => g.companyId === currentCompany.id)
    .filter((g) => !g.isLegacy)
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  const typeById = useMemo(() => {
    const m = new Map();
    for (const t of accountTypes) m.set(String(t.id), t);
    return m;
  }, [accountTypes]);

  const groupById = useMemo(() => {
    const m = new Map();
    for (const g of accountGroups) m.set(String(g.id), g);
    return m;
  }, [accountGroups]);

  const typeRowToParent = (t) => {
    const main = String(t?.main || '').trim();
    const cls = String(t?.accountClass || '').trim();
    if (main === 'P&L') {
      if (cls === 'Expense') return 'Expenses';
      return 'Income';
    }
    if (cls === 'Liability' || cls === 'Equity') return 'Liabilities';
    return 'Assets';
  };

  useEffect(() => {
    if (!openMenu?.id) return;

    const onMouseDown = (e) => {
      if (menuRef.current && menuRef.current.contains(e.target)) return;
      setOpenMenu(null);
    };

    const onScrollOrResize = () => setOpenMenu(null);
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpenMenu(null);
      menuTriggerRef.current?.focus({ preventScroll: true });
    };
    menuRef.current?.querySelector('button:not([disabled])')?.focus({ preventScroll: true });

    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);

    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [openMenu?.id]);

  const openRowMenu = (kind, id, rect) => {
    if (!rect) return;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8));
    const top = Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - MENU_HEIGHT_ESTIMATE - 8));
    setOpenMenu({ kind, id, left, top });
  };

  const accountRowActions = (kind, id) => rowActionProps((row, rect) => {
    menuTriggerRef.current = row;
    openRowMenu(kind, id, rect);
  });

  const ledgerRows = useMemo(() => {
    return accounts
      .map((a) => {
        const group = a?.groupId ? groupById.get(String(a.groupId)) : null;
        const typeRow = group ? typeById.get(String(group.typeId)) : null;
        return {
          ...a,
          _groupName: group?.name || '',
          _parent: typeRow
            ? typeRowToParent(typeRow)
            : String(a.main || '').trim() === 'P&L'
              ? (String(a.type || '').trim() === 'Expense' ? 'Expenses' : 'Income')
              : String(a.type || '').trim() === 'Liability' || String(a.type || '').trim() === 'Equity'
                ? 'Liabilities'
                : 'Assets',
        };
      })
      .sort((x, y) => {
        const pa = String(x._parent || '');
        const pb = String(y._parent || '');
        if (pa !== pb) return pa.localeCompare(pb);
        const ga = String(x._groupName || '');
        const gb = String(y._groupName || '');
        if (ga !== gb) return ga.localeCompare(gb);
        return String(x.name || '').localeCompare(String(y.name || ''));
      });
  }, [accounts, groupById, typeById]);

  const visibleLedgerRows = useMemo(() => {
    const q = String(ledgerSearch || '').trim().toLowerCase();
    if (!q) return ledgerRows;
    return ledgerRows.filter((a) => {
      const hay = `${String(a?.name || '')} ${String(a?.code || '')} ${String(a?._groupName || '')} ${String(a?._parent || '')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [ledgerRows, ledgerSearch]);

  const groupRows = useMemo(() => {
    return accountGroups
      .map((g) => {
        const typeRow = g?.typeId ? typeById.get(String(g.typeId)) : null;
        return {
          ...g,
          _parent: groupById.get(String(g.parentGroupId))?.name || (typeRow ? typeRowToParent(typeRow) : '-'),
        };
      })
      .sort((a, b) => {
        const pa = String(a._parent || '');
        const pb = String(b._parent || '');
        if (pa !== pb) return pa.localeCompare(pb);
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
  }, [accountGroups, groupById, typeById]);

  const visibleGroupRows = useMemo(() => {
    const q = String(groupSearch || '').trim().toLowerCase();
    if (!q) return groupRows;
    return groupRows.filter((g) => {
      const hay = `${String(g?.name || '')} ${String(g?._parent || '')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [groupRows, groupSearch]);

  const selectedGroup = groupRows.find((group) => String(group.id) === String(selectedGroupId)) || null;
  const selectedGroupLedgerRows = useMemo(() => {
    if (!selectedGroupId) return [];
    const included = new Set([String(selectedGroupId)]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const group of accountGroups) {
        if (included.has(String(group.parentGroupId || '')) && !included.has(String(group.id))) {
          included.add(String(group.id));
          changed = true;
        }
      }
    }
    const query = String(groupLedgerSearch || '').trim().toLowerCase();
    return ledgerRows.filter((ledger) => {
      if (!included.has(String(ledger.groupId || ''))) return false;
      if (!query) return true;
      return `${ledger.name || ''} ${ledger.code || ''} ${ledger._groupName || ''}`.toLowerCase().includes(query);
    });
  }, [selectedGroupId, groupLedgerSearch, accountGroups, ledgerRows]);

  const openNewLedger = () => {
    if (!canCreate) return;
    openModal(<LedgerCreateChooser onClose={() => openModal(null)} />, { title: 'Create', maxWidthClass: 'max-w-lg' });
  };

  const openNewGroup = () => { if (canCreate) setLedgerForm({ mode: 'newGroup' }); };

  const openEditLedger = (ledger) => { if (canEdit) setLedgerForm({ mode: 'edit', ledger }); };
  const openLedgerName = (ledger) => {
    if (canEdit) openEditLedger(ledger);
    else onOpenLedger?.(String(ledger.id));
  };

  const openEditGroup = (group) => {
    if (!canEdit) return;
    if (group?.isSystem) {
      notify.error('Default ledger groups cannot be edited.');
      return;
    }
    setLedgerForm({ mode: 'editGroup', group });
  };

  const canDeleteLedger = (ledgerId) => {
    const id = String(ledgerId || '').trim();
    if (!id) return { ok: false, reason: 'Invalid ledger.' };

    const ledger = accounts.find((account) => String(account?.id) === id);
    if (ledger?.isSystem) return { ok: false, reason: 'Default ledgers cannot be deleted.' };

    const usedInJournal = (Array.isArray(db.journalEntries) ? db.journalEntries : [])
      .filter((j) => j.companyId === currentCompany.id)
      .some((j) => (Array.isArray(j.lines) ? j.lines : []).some((l) => String(l?.accountId || '').trim() === id));
    if (usedInJournal) return { ok: false, reason: 'Ledger is used in Journal Entries.' };

    const linkedCustomer = (Array.isArray(db.customers) ? db.customers : [])
      .filter((c) => c.companyId === currentCompany.id)
      .some((c) => String(c?.accountId || '').trim() === id);
    if (linkedCustomer) return { ok: false, reason: 'Ledger is linked to a Customer.' };

    const linkedVendor = (Array.isArray(db.vendors) ? db.vendors : [])
      .filter((v) => v.companyId === currentCompany.id)
      .some((v) => String(v?.accountId || '').trim() === id);
    if (linkedVendor) return { ok: false, reason: 'Ledger is linked to a Vendor.' };

    return { ok: true, reason: '' };
  };

  const deleteLedger = async (ledger) => {
    const check = canDeleteLedger(ledger?.id);
    if (!check.ok) {
      notify.error(check.reason === 'Default ledgers cannot be deleted.' ? check.reason : `Cannot delete this ledger. ${check.reason}`);
      return;
    }

    const ok = await confirmDialog({ title: 'Please confirm', message: `Delete ledger "${String(ledger?.name || '').trim() || 'this ledger'}"?`, confirmLabel: 'Yes, continue' });
    if (!ok) return;

    setDb({
      ...db,
      chartOfAccounts: (Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : []).filter(
        (a) => !(a.companyId === currentCompany.id && String(a.id) === String(ledger.id))
      ),
    });
  };

  /*
   * A ledger that has been posted to cannot be deleted — the entries would
   * point at nothing. Retiring it is the answer the spec gives: it keeps its
   * history and its balance on the reports, and stops being offered for new
   * entries. Nothing is lost and nothing else has to be corrected.
   */
  const setLedgerActive = (ledger, active) => {
    setDb({
      ...db,
      chartOfAccounts: (Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : []).map((a) =>
        a.companyId === currentCompany.id && String(a.id) === String(ledger.id) ? { ...a, active } : a
      ),
    });
    notify.success(active ? `"${ledger.name}" is active again.` : `"${ledger.name}" will not be offered for new entries.`);
  };

  const canDeleteGroup = (groupId) => {
    const id = String(groupId || '').trim();
    if (!id) return { ok: false, reason: 'Invalid group.' };

    const usedByChildGroup = accountGroups.some(
      (g) => String(g?.parentGroupId || '').trim() === id
    );
    if (usedByChildGroup) return { ok: false, reason: 'Group contains one or more child groups.' };

    const usedByLedger = accounts.some((a) => String(a?.groupId || '').trim() === id);
    if (usedByLedger) return { ok: false, reason: 'Group is used by one or more ledgers.' };

    return { ok: true, reason: '' };
  };

  const deleteGroup = async (group) => {
    if (group?.isSystem) {
      notify.error('Default ledger groups cannot be deleted.');
      return;
    }
    const check = canDeleteGroup(group?.id);
    if (!check.ok) {
      notify.error(`Cannot delete this group. ${check.reason}`);
      return;
    }

    const ok = await confirmDialog({ title: 'Please confirm', message: `Delete group "${String(group?.name || '').trim() || 'this group'}"?`, confirmLabel: 'Yes, continue' });
    if (!ok) return;

    const deletedDefaults = new Set(
      Array.isArray(currentCompany?.docSettings?.deletedDefaultAccountGroups)
        ? currentCompany.docSettings.deletedDefaultAccountGroups.map((name) => String(name || '').trim().toLowerCase())
        : []
    );
    if (group?.isSystem) deletedDefaults.add(String(group?.name || '').trim().toLowerCase());
    const companies = (Array.isArray(db.companies) ? db.companies : []).map((company) =>
      company.id === currentCompany.id
        ? {
            ...company,
            docSettings: {
              ...(company.docSettings || {}),
              deletedDefaultAccountGroups: [...deletedDefaults],
            },
          }
        : company
    );

    setDb({
      ...db,
      companies,
      accountGroups: (Array.isArray(db.accountGroups) ? db.accountGroups : []).filter(
        (g) => !(g.companyId === currentCompany.id && String(g.id) === String(group.id))
      ),
    });
  };

  /*
   * The form takes the screen, the way the customer and vendor masters do. Back
   * and Cancel in its own bar return here; there is no dialog to dismiss.
   */
  if (canEdit && ledgerForm?.mode === 'editGroup') {
    return (
      <AccountGroupForm
        fullPage
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        initialData={ledgerForm.group}
        onClose={() => setLedgerForm(null)}
      />
    );
  }

  if (canCreate && ledgerForm?.mode === 'newGroup') {
    return (
      <AccountGroupForm
        fullPage
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        onClose={() => setLedgerForm(null)}
      />
    );
  }

  if (canCreate && (ledgerForm?.mode === 'newCustomer' || ledgerForm?.mode === 'newVendor')) {
    const PartyForm = ledgerForm.mode === 'newCustomer' ? CustomerForm : VendorForm;
    return (
      <div className="space-y-6">
        <PartyForm db={db} setDb={setDb} currentCompany={currentCompany} onClose={() => setLedgerForm(null)} />
      </div>
    );
  }

  if (ledgerForm && (ledgerForm.mode === 'edit' ? canEdit : canCreate)) {
    return (
      <div className="space-y-6">
        <ChartAccountForm
          fullPage
          db={db}
          setDb={setDb}
          currentCompany={currentCompany}
          openModal={openModal}
          initialData={ledgerForm.mode === 'edit' ? ledgerForm.ledger : null}
          excludeGroupCategories={ledgerForm.mode === 'edit' ? [] : ['Customer', 'Vendor']}
          onClose={() => setLedgerForm(null)}
        />
      </div>
    );
  }

  const rowMenu = openMenu?.id ? (
        <div
          ref={menuRef}
          className="fixed w-48 ui-surface border ui-border-c rounded-xl shadow-lg overflow-hidden"
          style={{ left: openMenu.left, top: openMenu.top, zIndex: 'var(--z-popover)' }}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          data-coa-menu
          role="menu"
          aria-label="Account actions"
        >
          {(() => {
            if (openMenu.kind === 'ledger') {
              const ledger = ledgerRows.find((x) => String(x.id) === String(openMenu.id));
              if (!ledger) return null;
              return (
                <>
                  {onOpenLedger && (
                    <button
                      role="menuitem"
                      type="button"
                      className="w-full px-4 py-2 text-left text-sm ui-hover-sunken"
                      onClick={() => {
                        setOpenMenu(null);
                        onOpenLedger(String(ledger.id));
                      }}
                    >
                      View transactions
                    </button>
                  )}
                  {canEdit ? <button role="menuitem"
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      openEditLedger(ledger);
                    }}
                    className="w-full px-4 py-2 text-left text-sm ui-hover-sunken flex items-center gap-2"
                  >
                    <span className="ui-muted">Edit</span>
                  </button> : null}

                  {canEdit ? <button role="menuitem"
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      setLedgerActive(ledger, ledger.active === false);
                    }}
                    className="w-full px-4 py-2 text-left text-sm ui-hover-sunken flex items-center gap-2"
                  >
                    <span>{ledger.active === false ? 'Reactivate' : 'Make inactive'}</span>
                  </button> : null}

                  {canDelete ? <button role="menuitem"
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      deleteLedger(ledger);
                    }}
                    className="w-full px-4 py-2 text-left text-sm ui-hover-sunken flex items-center gap-2 text-[rgb(var(--neg))]"
                  >
                    <span>Delete</span>
                  </button> : null}
                </>
              );
            }

            const group = groupRows.find((x) => String(x.id) === String(openMenu.id));
            if (!group) return null;

            if (group.isSystem || (!canEdit && !canDelete)) return null;

            const editDisabled = false;
            const canDel = canDeleteGroup(group?.id);
            const deleteDisabled = !canDel.ok;

            return (
              <>
                {canEdit ? <button role="menuitem"
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    openEditGroup(group);
                  }}
                  disabled={editDisabled}
                  className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${ editDisabled ? 'ui-subtle cursor-not-allowed ui-surface' : 'ui-hover-sunken'
                  }`}
                >
                  <span>Edit</span>
                </button> : null}

                {canDelete ? <button role="menuitem"
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    deleteGroup(group);
                  }}
                  disabled={deleteDisabled}
                  className={`w-full px-4 py-2 text-left text-sm flex items-center gap-2 ${ deleteDisabled ? 'ui-subtle cursor-not-allowed ui-surface' : 'ui-hover-sunken text-[rgb(var(--neg))]'
                  }`}
      title={deleteDisabled ? canDel.reason : ''}
                >
                  <span>Delete</span>
                </button> : null}
              </>
            );
          })()}
        </div>
      ) : null;

  if (selectedGroup) {
    return (
      <div className="space-y-3">
        <div className="ui-page-heading ui-card flex flex-wrap items-center justify-between gap-3 mb-2 px-3 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              className="ui-btn ui-btn-secondary"
              onClick={() => {
                setOpenMenu(null);
                setSelectedGroupId('');
                setGroupLedgerSearch('');
              }}
            >
              <ArrowLeft size={16} aria-hidden="true" /> Back
            </button>
            <div className="min-w-0">
              <h1 className="ui-t-page">{selectedGroup.name}</h1>
              <p className="ui-muted ui-t-body mt-1">
                {selectedGroupLedgerRows.length} ledger{selectedGroupLedgerRows.length === 1 ? '' : 's'} under this group
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="relative">
              <Search size={16} className="ui-muted pointer-events-none absolute start-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                className="ui-input w-64 ps-9"
                value={groupLedgerSearch}
                onChange={(event) => setGroupLedgerSearch(event.target.value)}
                placeholder="Search ledgers…"
                aria-label="Search ledgers in group"
              />
            </div>
            <button type="button" className="ui-btn ui-btn-primary" onClick={openNewLedger} disabled={!canCreate}>
              <Plus size={16} aria-hidden="true" /> New Ledger
            </button>
          </div>
        </div>

        <div className="ui-card overflow-hidden">
          <div className="ui-table-scroll">
            <table className="ui-table ui-table-wide ui-table-sticky coa-table">
              <thead>
                <tr>
                  <th scope="col">Ledger</th>
                  <th scope="col">Code</th>
                  <th scope="col">Group</th>
                  <th scope="col" className="text-right">Opening Balance</th>
                </tr>
              </thead>
              <tbody className="ui-rows">
                {selectedGroupLedgerRows.length ? selectedGroupLedgerRows.map((ledger) => (
                  <tr key={ledger.id} {...accountRowActions('ledger', ledger.id)}>
                    <td className="ui-col-entity">
                      <button
                        type="button"
                        className="font-semibold text-left text-[rgb(var(--brand))] hover:underline"
                        onClick={() => openLedgerName(ledger)}
                      >
                        {ledger.name}
                      </button>
                      <button type="button" className="ui-icon-btn ml-2" aria-haspopup="menu" aria-label={'Actions for ' + ledger.name}
                        onClick={event => { menuTriggerRef.current = event.currentTarget; openRowMenu('ledger', ledger.id, event.currentTarget.getBoundingClientRect()); }}>⋯</button>
                      {ledger.active === false ? <span className="ui-chip ml-2">Inactive</span> : null}
                    </td>
                    <td className="ui-col-meta ui-mono">{ledger.code || '—'}</td>
                    <td className="ui-col-meta ui-fg">{ledger._groupName || selectedGroup.name}</td>
                    <td className="ui-col-amount text-right">{formatMoney(Number(ledger.openingBalance || 0), currentCompany)}</td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan="4">
                      <EmptyState
                        icon={BookOpen}
                        kind="new"
                        title={groupLedgerSearch ? 'No ledgers match' : 'No ledgers in this group'}
                        description={groupLedgerSearch ? 'Try another ledger name or code.' : 'Create a ledger and assign it to this group.'}
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        {rowMenu}
      </div>
    );
  }

  return (
    <DocumentListShell
      entity="chartOfAccounts"
      title="Chart of Accounts"
      className="coa-list-page"
      company={currentCompany}
      search={
        coaView === 'ledgers'
          ? { value: ledgerSearch, onChange: setLedgerSearch, placeholder: 'Search ledgers…', label: 'Search ledgers' }
          : { value: groupSearch, onChange: setGroupSearch, placeholder: 'Search groups…', label: 'Search groups' }
      }
      moreItems={[
        ...(canCreate ? [{ key: 'coa-import', label: 'Import Chart of Accounts', Icon: Upload }] : []),
        { key: 'coa-template', label: 'Download import template', Icon: FileText },
        exportMenuItem('Export Chart of Accounts'),
      ]}
      onMoreSelect={(k) => {
        if (k === 'coa-import') {
          if (!canCreate) return;
          coaImportInputRef.current?.click();
          return;
        }
        if (k === 'coa-template') {
          downloadChartTemplate();
          return;
        }
        const format = exportFormatFromKey(k);
        if (!format) return;
        exportChart(format);
      }}
      primary={
        coaView === 'ledgers' ? (
          <button type="button" onClick={openNewLedger} disabled={!canCreate} className="ui-btn ui-btn-primary">
            <Plus size={16} aria-hidden="true" /> New Ledger
          </button>
        ) : (
          <button type="button" onClick={openNewGroup} disabled={!canCreate} className="ui-btn ui-btn-primary">
            <Plus size={16} aria-hidden="true" /> New Group
          </button>
        )
      }
      tabs={[
        { value: 'ledgers', label: 'Ledgers', tone: 'all' },
        { value: 'groups', label: 'Groups', tone: 'sent' },
      ]}
      tabsLabel="Chart of Accounts view"
      statusInHeader
      statusValue={coaView}
      statusCounts={{ ledgers: ledgerRows.length, groups: groupRows.length }}
      onStatusChange={(value) => {
        setOpenMenu(null);
        setCoaView(value);
      }}
      above={
        <input
          ref={coaImportInputRef}
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0] || null;
            event.target.value = '';
            if (file) importChart(file);
          }}
        />
      }
      tip={{
        storageKey: 'neev.tip.chartOfAccounts',
        Icon: BookOpen,
        text: 'A ledger belongs to a group, and the group decides which statement it lands on — the chart is what makes the reports add up.',
      }}
    >
      <div className="coa-list-body">
        {coaView === 'ledgers' ? (
          <div className="ui-table-scroll">
            <table className="ui-table ui-table-wide ui-table-sticky coa-table">
              <colgroup>
                <col style={{ width: '44%' }} />
                <col style={{ width: '30%' }} />
                <col style={{ width: '26%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Ledger</th>
                  <th scope="col">Group</th>
                  <th scope="col">Parent</th>
                </tr>
              </thead>
              <tbody className="ui-rows">
                {visibleLedgerRows.length === 0 ? (
                  <tr>
                    <td colSpan="3">
                      <EmptyState
                        icon={BookOpen}
                        kind="new"
      title={ledgerRows.length ? 'No ledgers match' : 'No ledgers yet'}
                        description={
                          ledgerRows.length
                            ? 'Nothing in this chart matches that search.'
                            : 'A ledger is what a posting lands in. Setting up the company creates the usual ones; add the rest as you need them.'
                        }
                        routes={
                          ledgerRows.length || !canCreate
                            ? undefined
                            : [
                                {
                                  label: 'Add a ledger',
                                  description: 'Name it and put it in the group it reports under.',
                                  onSelect: () => openNewLedger(),
                                },
                              ]
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  visibleLedgerRows.map((a) => {
                    return (
                      <tr key={a.id} {...accountRowActions('ledger', a.id)}>
                        <td className="ui-col-entity">
                          <button
                            type="button"
                            onClick={() => openLedgerName(a)}
                            className="font-semibold text-left text-[rgb(var(--brand))] hover:underline"
                          >
                            {a.name}
                          </button>
                          <button type="button" className="ui-icon-btn ml-2" aria-haspopup="menu" aria-label={'Actions for ' + a.name}
                        onClick={event => { menuTriggerRef.current = event.currentTarget; openRowMenu('ledger', a.id, event.currentTarget.getBoundingClientRect()); }}>⋯</button>
                      {a.active === false ? <span className="ui-chip ml-2">Inactive</span> : null}
                        </td>
                        <td className="ui-col-meta ui-fg">{a._groupName || '-'}</td>
                        <td className="ui-col-meta ui-fg">{a._parent || '-'}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="ui-table-scroll">
            <table className="ui-table ui-table-wide ui-table-sticky coa-table">
              <colgroup>
                <col style={{ width: '52%' }} />
                <col style={{ width: '48%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Group</th>
                  <th scope="col">Parent</th>
                </tr>
              </thead>
              <tbody className="ui-rows">
                {visibleGroupRows.length === 0 ? (
                  <tr>
                    <td colSpan="2">
                      <EmptyState
                        icon={FolderTree}
                        kind="new"
      title={groupRows.length ? 'No groups match' : 'No groups yet'}
                        description={
                          groupRows.length
                            ? 'Nothing in this chart matches that search.'
                            : 'A group decides which statement its ledgers land on — Sundry Debtors on the balance sheet, Indirect Expenses on the P&L.'
                        }
                        routes={
                          groupRows.length || !canCreate
                            ? undefined
                            : [
                                {
                                  label: 'Add a group',
                                  description: 'Name it and say which parent it rolls up to.',
                                  onSelect: () => openNewGroup(),
                                },
                              ]
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  visibleGroupRows.map((g) => {
                    return (
                      <tr key={g.id} {...g.isSystem ? {} : accountRowActions('group', g.id)}>
                        <td className="ui-col-entity">
                          <button
                            type="button"
                            className="ui-cell-ref text-left hover:underline"
                            onClick={() => {
                              setOpenMenu(null);
                              setSelectedGroupId(String(g.id));
                              setGroupLedgerSearch('');
                            }}
                          >
                            {g.name}
                          </button>
                          {g.isSystem ? <span className="ui-chip ml-2">Default</span> : null}
                        </td>
                        <td className="ui-col-meta ui-fg">{g._parent || '-'}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {rowMenu}
    </DocumentListShell>
  );
};

export const ChartAccountForm = ({
  db,
  setDb,
  currentCompany,
  openModal,
  onClose,
  initialData = null,
  initialName = '',
  onCreated,
  excludeGroupCategories = [],
  includeGroupIds = null,
}) => {
  const excludedCats = new Set((Array.isArray(excludeGroupCategories) ? excludeGroupCategories : []).map((x) => String(x || '').trim()));
  const includeIds = includeGroupIds ? new Set((Array.isArray(includeGroupIds) ? includeGroupIds : []).map((x) => String(x))) : null;

  const groups = (Array.isArray(db.accountGroups) ? db.accountGroups : [])
    .filter((g) => g.companyId === currentCompany.id)
    .filter((g) => !g.isLegacy)
    .filter((g) => !excludedCats.has(String(g.groupCategory || '').trim()))
    .filter((g) => (includeIds ? includeIds.has(String(g.id)) : true))
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  const types = (Array.isArray(db.accountTypes) ? db.accountTypes : [])
    .filter((t) => t.companyId === currentCompany.id)
    .filter((t) => !t.isLegacy)
    .slice();

  const typeById = useMemo(() => {
    const m = new Map();
    for (const t of types) m.set(String(t.id), t);
    return m;
  }, [db.accountTypes, currentCompany.id]);

  const groupById = useMemo(() => {
    const m = new Map();
    for (const g of groups) m.set(String(g.id), g);
    return m;
  }, [db.accountGroups, currentCompany.id]);

  const isUnderNamedRoot = useMemo(() => {
    return (groupId, rootLowerName) => {
      let cur = groupById.get(String(groupId || '')) || null;
      const seen = new Set();
      while (cur && !seen.has(String(cur.id))) {
        seen.add(String(cur.id));
        const nm = String(cur.name || '').trim().toLowerCase();
        if (nm === rootLowerName) return true;
        const pid = cur.parentGroupId;
        if (pid === null || pid === undefined || pid === '') return false;
        cur = groupById.get(String(pid)) || null;
      }
      return false;
    };
  }, [groupById]);

  const groupByNameLower = useMemo(() => {
    const m = new Map();
    for (const g of groups) m.set(String(g.name || '').trim().toLowerCase(), g);
    return m;
  }, [groups]);

  /*
   * The chart is a tree, and the tree is the thing being chosen from: "TDS
   * Payable" means one thing under Duties & Taxes and another on its own. So
   * the list is offered in tree order with each level indented, rather than as
   * an alphabetical run in which a child sits nowhere near its parent.
   *
   * Search still matches the plain name — the indent is on the label, and a
   * group whose parent is missing (a chart that only half loaded) is listed at
   * the root rather than dropped.
   */
  const groupOptions = useMemo(() => {
    const childrenOf = new Map();
    const present = new Set(groups.map((g) => String(g.id)));
    for (const g of groups) {
      const parent = String(g.parentGroupId ?? '').trim();
      const key = parent && present.has(parent) ? parent : '';
      if (!childrenOf.has(key)) childrenOf.set(key, []);
      childrenOf.get(key).push(g);
    }

    const out = [];
    const walk = (key, depth) => {
      const kids = (childrenOf.get(key) || []).slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      for (const g of kids) {
        const name = String(g.name || '').trim();
        out.push({ value: String(g.id), label: depth ? `${'\u2007'.repeat(depth * 3)}${name}` : name, searchText: name });
        walk(String(g.id), depth + 1);
      }
    };
    walk('', 0);
    return out;
  }, [groups]);

  const isEdit = Boolean(initialData && (initialData.id !== null && initialData.id !== undefined && String(initialData.id) !== ''));
  const [ledgerFormat, setLedgerFormat] = useState(() => partyCodeFormat(currentCompany, 'ledger'));
  const [enteredCode, setEnteredCode] = useState('');
  const [savingLedger, setSavingLedger] = useState(false);
  const creationKey = useRef('');
  const [loadingCode, setLoadingCode] = useState(!isEdit && hasDocsApiSession());
  useEffect(() => {
    if (isEdit || !hasDocsApiSession()) return;
    let live = true;
    getLedgerCodeFormat().then(({ format }) => {
      if (live) setLedgerFormat(format);
    }).catch(error => {
      if (live) notify.error(error.message || 'Could not load the ledger code format.');
    }).finally(() => { if (live) setLoadingCode(false); });
    return () => { live = false; };
  }, [currentCompany.id, isEdit]);
  const automaticCode = isEdit || ledgerFormat.mode === 'manual' ? ''
    : nextPartyCode(db.chartOfAccounts, currentCompany, 'ledger', ledgerFormat);
  const ledgerCode = isEdit ? initialData.code || '' : enteredCode || automaticCode;
  const { isEnabled: ledgerFeatureEnabled } = useFeatures();
  const ledgerBaseCurrency = String(currentCompany?.currency || currentCompany?.baseCurrency || 'INR').toUpperCase();
  const ledgerMultiCurrencyEnabled = ledgerFeatureEnabled('multiCurrency');
  const { options: ledgerCurrencyOptions } = useEnabledCurrencies(currentCompany);
  const defaultGroupForEdit = isEdit ? String(initialData?.groupId ?? '').trim() : '';

  const getDefaultGroupId = (category) => {
    const c = String(category || '').trim();
    if (c === 'Customer') {
      const g = groups.find((x) => String(x.name || '').trim().toLowerCase() === 'sundry debtors');
      return g ? String(g.id) : '';
    }
    if (c === 'Vendor') {
      const g = groups.find((x) => String(x.name || '').trim().toLowerCase() === 'sundry creditors');
      return g ? String(g.id) : '';
    }
    if (c === 'Expense') {
      const g = groups.find((x) => String(x.name || '').trim().toLowerCase() === 'indirect expenses');
      return g ? String(g.id) : '';
    }
    /* Generic ledgers must not silently become cash or bank ledgers. Start
       with no classification so the creator explicitly chooses any available
       chart group; this is especially important from payment allocations. */
    return '';
  };

  const groupCategoryToLedgerCategory = (groupCategory) => {
    const c = String(groupCategory || '').trim();
    if (c === 'Customer') return 'Customer';
    if (c === 'Vendor') return 'Vendor';
    if (c === 'Expense') return 'Expense';
    return 'General';
  };

  const [formData, setFormData] = useState({
    name: isEdit ? String(initialData?.name || '').trim() : String(initialName || '').trim(),
    // When the caller restricts the groups (creating an expense ledger from the
    // expense voucher, say), the default has to be one of those — the usual
    // Cash-in-Hand default is not on the list and would render as blank.
    groupId: isEdit
      ? defaultGroupForEdit
      : includeIds
        ? String(
            groups.find((g) => String(g.name || '').trim().toLowerCase() === 'indirect expenses')?.id ??
              groups[0]?.id ??
              ''
          )
        : getDefaultGroupId('General'),
    openingBalance: isEdit ? Number(initialData?.openingBalance ?? initialData?.balance ?? 0) : 0,
    bankName: isEdit ? String(initialData?.bankDetails?.bankName || '').trim() : '',
    bankAccountNumber: isEdit ? String(initialData?.bankDetails?.accountNumber || '').trim() : '',
    bankBranch: isEdit ? String(initialData?.bankDetails?.branch || '').trim() : '',
    bankIfsc: isEdit ? String(initialData?.bankDetails?.ifsc || '').trim() : '',
    gstRate: isEdit ? String(initialData?.gstRate ?? '') : '',

    /*
     * The rest of the ledger master. Everything here is optional and none of it
     * changes how a ledger posts — the group still decides that. It is the
     * information a bank ledger, a TDS ledger or a statutory ledger needs
     * carried with it, which previously had nowhere to live.
     */
    currency: ledgerMultiCurrencyEnabled && isEdit ? String(initialData?.currency || ledgerBaseCurrency) : ledgerBaseCurrency,
    exchangeRate: isEdit ? String(initialData?.exchangeRate || '') : '',
    openingBalanceType: isEdit ? String(initialData?.openingBalanceType || 'Dr') : 'Dr',
    bankAccountType: isEdit ? String(initialData?.bankDetails?.accountType || 'Current Account') : 'Current Account',
    bankHolderName: isEdit ? String(initialData?.bankDetails?.holderName || '') : '',
    bankUpiId: isEdit ? String(initialData?.bankDetails?.upiId || '') : '',
    bankBranchAddress: isEdit ? String(initialData?.bankDetails?.branchAddress || '') : '',
    pan: isEdit ? String(initialData?.pan || '') : '',
    gstin: isEdit ? String(initialData?.gstin || '') : '',
    tdsSection: isEdit ? String(initialData?.tdsSection || '') : '',
    /* Rows written before natures existed carry only a section; the nature is
       read back from it so an old ledger keeps working and is saved forward. */
    tdsNatureCode: isEdit
      ? String(initialData?.tdsNatureCode || natureForSection(initialData?.tdsSection)?.code || '')
      : '',
    tdsRate: isEdit ? String(initialData?.tdsRate ?? '') : '',
    tdsApplicable: isEdit ? initialData?.tdsApplicable === true : false,
    /* Availability on transactions — an inactive ledger stays in the chart
       with its history, and out of every picker. */
    isActive: isEdit ? initialData?.isActive !== false : true,
    addresses: Array.isArray(initialData?.addresses) ? initialData.addresses : [],
    contacts: Array.isArray(initialData?.contacts) ? initialData.contacts : [],
  });

  const [ledgerTab, setLedgerTab] = useState('');
  const [gstinFetching, setGstinFetching] = useState(false);
  /*
   * Dr or Cr follows the group's accounting nature until somebody says
   * otherwise — a bank overdraft is a real credit balance on an asset group.
   * Once they have chosen a side, changing the group must not take it back.
   */
  const [openingTypeTouched, setOpeningTypeTouched] = useState(isEdit);

  /*
   * A ledger with entries against it keeps its group. Re-filing it moves every
   * figure it holds onto another statement, and nothing in the entries records
   * that it happened. The name stays editable: a rename changes no total.
   */
  const groupLocked = useMemo(
    () => isEdit && ledgerHasPostings({ journalEntries: db.journalEntries, companyId: currentCompany.id, ledgerId: initialData?.id }),
    [isEdit, db.journalEntries, currentCompany.id, initialData?.id]
  );

  const applyGroup = (groupId) => {
    setFormData((p) => {
      const next = { ...p, groupId: String(groupId || '') };
      const group = groupById.get(String(groupId || '').trim());
      const type = group ? typeById.get(String(group.typeId)) : null;
      if (String(type?.main || '').trim() === 'P&L') {
        next.openingBalance = 0;
        next.openingBalanceType = openingTypeForNature(type?.accountClass);
      }
      if (!openingTypeTouched) {
        next.openingBalanceType = openingTypeForNature(type?.accountClass);
      }
      return next;
    });
  };

  const isBankGroupSelected = useMemo(() => {
    const gid = String(formData.groupId || '').trim();
    if (!gid) return false;
    return isUnderNamedRoot(gid, 'bank accounts');
  }, [formData.groupId, isUnderNamedRoot]);

  const isCashGroupSelected = useMemo(() => {
    const gid = String(formData.groupId || '').trim();
    if (!gid) return false;
    return isUnderNamedRoot(gid, 'cash-in-hand');
  }, [formData.groupId, isUnderNamedRoot]);

  // Expense ledgers carry a default GST rate: expense booking reads it so an
  // operator picking "Office Rent" gets its 18% without remembering it.
  const isExpenseGroupSelected = useMemo(() => {
    const g = groupById.get(String(formData.groupId || '').trim());
    return String(g?.groupCategory || '').trim() === 'Expense';
  }, [formData.groupId, groupById]);

  const isProfitLossGroupSelected = useMemo(() => {
    const group = groupById.get(String(formData.groupId || '').trim());
    const type = group ? typeById.get(String(group.typeId)) : null;
    return String(type?.main || '').trim() === 'P&L';
  }, [formData.groupId, groupById, typeById]);

  /*
   * Which tabs this ledger shows, decided by the group it is under.
   *
   * "One form, dynamic behaviour": the group is the accounting context, so it
   * is the group that says whether a ledger needs bank fields, a TDS section or
   * a statutory identifier. A tab the group does not call for is not shown —
   * an Indirect Expenses ledger should not offer somewhere to type an IFSC.
   */
  const isTdsGroupSelected = useMemo(() => {
    const gid = String(formData.groupId || '').trim();
    if (!gid) return false;
    const name = String(groupById.get(gid)?.name || '').toLowerCase();
    return /\btds\b/.test(name) || isUnderNamedRoot(gid, 'duties & taxes') && /\btds\b/.test(name);
  }, [formData.groupId, groupById, isUnderNamedRoot]);

  const isTcsGroupSelected = useMemo(() => {
    const gid = String(formData.groupId || '').trim();
    if (!gid) return false;
    return /\btcs\b/.test(String(groupById.get(gid)?.name || '').toLowerCase());
  }, [formData.groupId, groupById]);

  const isDutiesGroupSelected = useMemo(() => {
    const gid = String(formData.groupId || '').trim();
    return gid ? isUnderNamedRoot(gid, 'duties & taxes') : false;
  }, [formData.groupId, isUnderNamedRoot]);

  const ledgerTabs = useMemo(() => {
    const tabs = [];
    if (isBankGroupSelected) tabs.push({ key: 'bank', label: 'Bank Details' });
    if (isTdsGroupSelected) tabs.push({ key: 'tds', label: 'TDS Mapping' });
    if (isTcsGroupSelected) tabs.push({ key: 'tcs', label: 'TCS Details' });
    if (isDutiesGroupSelected && !isTdsGroupSelected && !isTcsGroupSelected) tabs.push({ key: 'gst', label: 'GST Details' });
    if (isExpenseGroupSelected) tabs.push({ key: 'gst', label: 'GST Details' });
    tabs.push({ key: 'statutory', label: 'Statutory Details' });
    tabs.push({ key: 'address', label: 'Address' });
    tabs.push({ key: 'contacts', label: 'Contact Persons' });
    return tabs;
  }, [isBankGroupSelected, isTdsGroupSelected, isTcsGroupSelected, isDutiesGroupSelected, isExpenseGroupSelected]);

  /* Changing the group can remove the tab that was open. */
  const activeLedgerTab = ledgerTabs.some((t) => t.key === ledgerTab) ? ledgerTab : ledgerTabs[0]?.key || '';

  const controlKind = isBankGroupSelected ? 'BANK' : isCashGroupSelected ? 'CASH' : undefined;
  const syncLedger = async (row, creating) => {
    const accountType = String(row.type || '').toUpperCase();
    const { account } = await createLedgerAccount({
      name: row.name,
      accountType: ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'].includes(accountType) ? accountType : 'ASSET',
      controlKind,
      sourceKey: row.ledgerSourceKey || 'coa-' + currentCompany.id + '-' + row.id,
      useLedgerSeries: creating,
      // Older chart rows can exist only in this browser until their first posting.
      unavailableCodes: creating && !enteredCode ? (db.chartOfAccounts || [])
        .filter(account => account.companyId === currentCompany.id && account.code && !account.serverLedgerAccountId)
        .map(account => String(account.code).trim().toUpperCase()) : undefined,
      code: creating ? enteredCode.trim() || undefined : undefined,
    });
    if (!account?.id || !account.code) throw new Error('Ledger could not be saved.');
    return account;
  };

  const openCreateGroupFromPicker = (typedName) => {
    openModal(
      <SimpleAccountGroupCreateForm
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        initialName={String(typedName || '').trim()}
        onCreated={(g) => {
          if (g?.id !== null && g?.id !== undefined) {
            setFormData((p) => ({ ...p, groupId: String(g.id) }));
          }
        }}
        onClose={() => openModal(null)}
      />,
      { title: 'New Group', maxWidthClass: 'max-w-2xl' }
    );
  };

  /*
   * Which of the two saves the menu asked for. A ref, not state: the menu item
   * submits the form in the same click, and a state update would not have
   * landed by the time this reads it.
   */
  const saveAndNewRef = useRef(false);

  const handleSubmit = async (e, mode = 'close') => {
    e.preventDefault();
    // Quick-create is rendered in a portal owned by a document form. React
    // events still bubble through that component tree, so without this the
    // same click also submits and closes the expense/bill/journal underneath.
    e.stopPropagation();
    if (savingLedger || loadingCode) return;
    if (saveAndNewRef.current) {
      saveAndNewRef.current = false;
      mode = 'new';
    }

    const name = String(formData.name || '').trim();
    const openingBalance = isProfitLossGroupSelected ? 0 : round2(Number(formData.openingBalance || 0));

    const groupValue = String(formData.groupId || '').trim();
    const groupRow = groupValue ? groupById.get(groupValue) || null : null;

    /*
     * Everything the master refuses, in one place and in the order a person
     * meets it: the name, the group, an identifier that cannot be what it
     * claims to be. The tab a bad field sits on is opened rather than the
     * message pointing at somewhere invisible.
     */
    const complaint = validateLedger({
      values: formData,
      group: groupRow,
      ledgers: db.chartOfAccounts,
      companyId: currentCompany.id,
      isEdit,
      ledgerId: initialData?.id,
      needsBank: isBankGroupSelected,
      needsTds: isTdsGroupSelected,
    });
    if (complaint) {
      const tabForField = { bankName: 'bank', bankAccountNumber: 'bank', bankIfsc: 'bank', pan: 'statutory', gstin: 'statutory', tdsSection: 'tds' };
      if (tabForField[complaint.field]) setLedgerTab(tabForField[complaint.field]);
      notify.error(complaint.message);
      return;
    }

    const typeRow = groupRow ? typeById.get(String(groupRow.typeId)) : null;
    if (!typeRow) {
      notify.error('Parent mapping not found for selected group');
      return;
    }

    const derivedType = String(typeRow.accountClass || '').trim();
    const derivedSubType = String(typeRow.name || '').trim();
    const derivedMain = String(typeRow.main || '').trim();

    const derivedLedgerCategory = groupCategoryToLedgerCategory(groupRow?.groupCategory);

    let bankDetails = undefined;
    if (isBankGroupSelected) {
      const bankName = String(formData.bankName || '').trim();
      const accountNumber = String(formData.bankAccountNumber || '').trim();
      const branch = String(formData.bankBranch || '').trim();
      const ifsc = String(formData.bankIfsc || '').trim().toUpperCase();

      bankDetails = {
        bankName,
        accountNumber,
        branch,
        ifsc,
        accountType: String(formData.bankAccountType || '').trim() || undefined,
        holderName: String(formData.bankHolderName || '').trim() || undefined,
        upiId: String(formData.bankUpiId || '').trim() || undefined,
        branchAddress: String(formData.bankBranchAddress || '').trim() || undefined,
      };
    }

    /*
     * The rest of the master, carried on the ledger. None of it changes how the
     * ledger posts — the group still decides that — so it is assembled here and
     * spread onto the row rather than threaded through the posting logic.
     */
    const ledgerExtras = {
      currency: ledgerMultiCurrencyEnabled ? String(formData.currency || ledgerBaseCurrency) : ledgerBaseCurrency,
      exchangeRate: ledgerMultiCurrencyEnabled && String(formData.currency).toUpperCase() !== ledgerBaseCurrency ? Number(formData.exchangeRate || 0) : 1,
      openingBalanceType: isProfitLossGroupSelected ? undefined : String(formData.openingBalanceType || 'Dr'),
      pan: String(formData.pan || '').trim().toUpperCase() || undefined,
      gstin: String(formData.gstin || '').trim().toUpperCase() || undefined,
      tdsSection: String(formData.tdsSection || '').trim() || undefined,
      tdsNatureCode: String(formData.tdsNatureCode || '').trim() || undefined,
      /* Which side this ledger accumulates, decided by its group — the
         transaction engine offers a payable deduction only payable ledgers. */
      tdsSide: isTdsGroupSelected
        ? String(tdsLedgerNature(groupById.get(String(formData.groupId || '').trim())) || '').toUpperCase()
        : undefined,
      tdsRate: String(formData.tdsRate ?? '').trim() === '' ? undefined : Number(formData.tdsRate),
      tdsApplicable: isExpenseGroupSelected ? formData.tdsApplicable === true : undefined,
      isActive: formData.isActive !== false,
      addresses: (formData.addresses || []).filter((a) => String(a?.label || '').trim()),
      contacts: (formData.contacts || []).filter((c) => String(c?.name || '').trim()),
    };

    const existingCodes = new Set(
      (Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : [])
        .filter((a) => a.companyId === currentCompany.id)
        .map((a) => String(a.code || '').trim().toLowerCase())
    );

    if (isEdit) {
      const existing = (Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : []).find(
        (a) => a.companyId === currentCompany.id && String(a.id) === String(initialData.id)
      );
      if (!existing) {
        notify.error('Ledger not found');
        return;
      }

      const updated = {
        ...existing,
        name,
        ledgerCategory: derivedLedgerCategory,
        groupId: Number(groupRow.id),
        type: derivedType,
        subType: derivedSubType,
        main: derivedMain,
        openingBalance: Number.isFinite(openingBalance) ? openingBalance : 0,
        balance: Number.isFinite(openingBalance) ? openingBalance : 0,
        bankDetails,
        ...ledgerExtras,
        gstRate: isExpenseGroupSelected && String(formData.gstRate || '').trim() !== '' ? Number(formData.gstRate) : null,
        updatedAt: new Date().toISOString(),
      };

      if (hasDocsApiSession() && (existing.ledgerSourceKey || controlKind)) {
        setSavingLedger(true);
        try {
          const account = await syncLedger(updated, false);
          updated.serverLedgerAccountId = account.id;
        } catch (error) {
          notify.error(error.message || 'Could not update the ledger.');
          return;
        } finally { setSavingLedger(false); }
      }

      const updatedJournalEntries = (Array.isArray(db.journalEntries) ? db.journalEntries : []).map((j) => {
        if (j.companyId !== currentCompany.id) return j;
        const nextLines = (Array.isArray(j.lines) ? j.lines : []).map((l) => {
          if (String(l?.accountId || '').trim() !== String(updated.id)) return l;
          return { ...l, accountName: updated.name, accountCode: updated.code };
        });
        return { ...j, lines: nextLines };
      });

      const nextDb = {
        ...db,
        chartOfAccounts: (Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : []).map((a) =>
          a.companyId === currentCompany.id && String(a.id) === String(updated.id) ? updated : a
        ),
        journalEntries: updatedJournalEntries,
      };
      setDb(linkTdsPayableLedger(nextDb, currentCompany.id, updated, existing));

      onCreated?.(updated);
      onClose?.();
      return;
    }

    const nextId = (Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : []).reduce((m, a) => Math.max(m, Number(a?.id || 0)), 0) + 1;
    const code = ledgerCode.trim().toUpperCase();
    if (!code || code.length > 40 || !isValidPartyCode(code)) {
      notify.error(!code && ledgerFormat.mode !== 'manual' ? 'No numbers remain in this ledger series.' : 'Enter a valid ledger code with at most 10 digits.');
      return;
    }
    if (existingCodes.has(code.toLowerCase())) {
      notify.error('This ledger code is already in use.');
      return;
    }

    const newAccount = {
      id: nextId,
      companyId: currentCompany.id,
      code,
      name,
      ledgerCategory: derivedLedgerCategory,
      groupId: Number(groupRow.id),
      type: derivedType,
      subType: derivedSubType,
      main: derivedMain,
      openingBalance: Number.isFinite(openingBalance) ? openingBalance : 0,
      balance: Number.isFinite(openingBalance) ? openingBalance : 0,
      bankDetails,
      ...ledgerExtras,
      gstRate: isExpenseGroupSelected && String(formData.gstRate || '').trim() !== '' ? Number(formData.gstRate) : null,
      createdAt: new Date().toISOString(),
    };

    if (hasDocsApiSession()) {
      setSavingLedger(true);
      try {
        creationKey.current ||= 'coa-' + crypto.randomUUID();
        newAccount.ledgerSourceKey = creationKey.current;
        const account = await syncLedger(newAccount, true);
        newAccount.code = account.code;
        newAccount.serverLedgerAccountId = account.id;
        creationKey.current = '';
      } catch (error) {
        notify.error(error.message || 'Could not create the ledger.');
        return;
      } finally { setSavingLedger(false); }
    }

    const nextDb = {
      ...db,
      chartOfAccounts: [...(Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : []), newAccount],
    };
    setDb(linkTdsPayableLedger(nextDb, currentCompany.id, newAccount));

    setEnteredCode('');
    onCreated?.(newAccount);

    /*
     * "Save and New" is for the person entering the chart in one sitting. The
     * group stays — the next ledger is almost always a sibling of the one just
     * saved — and everything that describes this particular ledger is cleared.
     */
    if (mode === 'new') {
      setFormData((p) => ({
        ...p,
        name: '',
        openingBalance: 0,
        bankName: '',
        bankAccountNumber: '',
        bankBranch: '',
        bankIfsc: '',
        bankHolderName: '',
        bankUpiId: '',
        bankBranchAddress: '',
        pan: '',
        gstin: '',
        tdsSection: '',
        tdsNatureCode: '',
        tdsRate: '',
        tdsApplicable: false,
        addresses: [],
        contacts: [],
      }));
      notify.success(`Ledger "${name}" created. Next one.`);
      return;
    }

    onClose?.();
  };

  /*
   * The identity of the ledger, in the two columns the party masters use: what
   * it is called and what it opens with on the left, and on the right the three
   * settings that each have one obvious answer.
   */
  const basicDetails = (
    <div className="ui-form-cols"><div>
      <PartyFormRow className="lg:col-start-1 lg:row-start-1" label="Ledger Name" required htmlFor="ledger-name" hint="What this ledger is called in the books and on every posting to it.">
        <input
          id="ledger-name"
          type="text"
          value={formData.name}
          onChange={(e) => setFormData((p) => ({ ...p, name: e.target.value }))}
          className="ui-input w-full"
          placeholder="e.g., HDFC Bank - Current Account"
          required
        />
      </PartyFormRow>



      <PartyFormRow className="lg:col-start-1 lg:row-start-2" label="Opening Balance" htmlFor="ledger-opening" hint={isProfitLossGroupSelected ? 'Not applicable to Profit & Loss ledgers.' : 'What this ledger already held on the day the books begin.'}>
        <div className="ui-money-centred !w-1/2">
        <span className="ui-money-symbol pointer-events-none">₹</span>
        <input
          id="ledger-opening"
          type="number"
          value={isProfitLossGroupSelected ? 0 : formData.openingBalance}
          onChange={(e) => setFormData((p) => ({ ...p, openingBalance: e.target.value }))}
          className="ui-input ui-money"
          step="0.01"
          disabled={isProfitLossGroupSelected}
        />
        </div>
      </PartyFormRow>

      <PartyFormRow className="lg:col-start-1 lg:row-start-3" label="Balance Type" hint="Which side the balance opens on. It follows the group's nature until you choose otherwise.">
        {/* Under the balance it qualifies, as on the party masters. */}
        <div className="flex items-center gap-6 pt-1.5">
          {[{ v: 'Dr', l: 'Dr (Default)' }, { v: 'Cr', l: 'Cr' }].map((o) => (
            <label key={o.v} className={`inline-flex items-center gap-2 text-sm ${isProfitLossGroupSelected ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
              <input
                type="radio"
                name="ledgerOpeningType"
                className="ui-radio"
                checked={formData.openingBalanceType === o.v}
                disabled={isProfitLossGroupSelected}
                onChange={() => {
                  setOpeningTypeTouched(true);
                  setFormData((p) => ({ ...p, openingBalanceType: o.v }));
                }}
              />
              {o.l}
            </label>
          ))}
        </div>
      </PartyFormRow>

      {/* The other half is the same shape as this one — a name beside its
          control — on the grid's own rows, so the two cannot drift apart. */}
      <PartyFormRow className="lg:col-start-2 lg:row-start-1" label="Ledger Group" required hint="The group decides which statement this ledger lands on, and which tabs the form offers.">
        <PopupSelect
          label={null}
          ariaLabel="Ledger Group *" icon={null}
          value={formData.groupId}
          disabled={groupLocked}
          onChange={(val) => {
            const raw = String(val || '').trim();
            if (!raw) {
              applyGroup('');
              return;
            }

            const byId = groupById.get(raw);
            if (byId) {
              applyGroup(String(byId.id));
              return;
            }

            const byName = groupByNameLower.get(raw.toLowerCase());
            applyGroup(byName ? String(byName.id) : '');
          }}
          options={groupOptions}
          placeholder="Select group"
          title="Select Group"
          showValueSubtext={false}
          maxWidthClass="max-w-2xl"
          allowCustom={!groupLocked}
          customActionText="Create new Group"
          onCustomAction={(typed) => openCreateGroupFromPicker(typed)}
        />
        {groupLocked ? (
          <p className="ui-caption mt-1">
            Entries have been posted to this ledger, so its group is fixed — moving it would move those figures onto another statement.
          </p>
        ) : null}
      </PartyFormRow>

      {ledgerMultiCurrencyEnabled ? <PartyFormRow className="lg:col-start-2 lg:row-start-2" label="Currency" required htmlFor="ledger-currency" hint="The currency this ledger is kept in. The books are reported in the company's base currency.">
        <select
          id="ledger-currency"
          value={formData.currency}
          onChange={(e) => setFormData((p) => ({ ...p, currency: e.target.value }))}
          className="ui-select !w-1/2"
        >
          {ledgerCurrencyOptions.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
      </PartyFormRow> : null}

      <PartyFormRow label="Ledger Code" htmlFor="ledger-code" required={!isEdit && ledgerFormat.mode === 'manual'}>
        <div className="flex min-w-0 items-center gap-2">
          <input id="ledger-code" aria-label="Ledger Code" className="ui-input ui-mono min-w-0 flex-1"
            value={loadingCode ? '' : ledgerCode} placeholder={loadingCode ? 'Loading…' : 'Enter ledger code'}
            maxLength={40} readOnly={isEdit || loadingCode || ledgerFormat.mode === 'automatic'}
            onChange={event => setEnteredCode(event.target.value.toUpperCase())} />
          {!isEdit && !loadingCode && <PartyCodeSettingsButton db={db} setDb={setDb} currentCompany={currentCompany}
            kind="ledger" onSaved={(kind, format) => {
              if (kind === 'ledger') { setLedgerFormat(format); setEnteredCode(''); }
            }} />}
        </div>
      </PartyFormRow>

      {ledgerMultiCurrencyEnabled && String(formData.currency || '').toUpperCase() !== ledgerBaseCurrency ? (
        <PartyFormRow className="lg:col-start-2 lg:row-start-3" label={`Conversion rate to ${ledgerBaseCurrency}`} required htmlFor="ledger-exchange-rate">
          <input id="ledger-exchange-rate" type="number" min="0.000001" step="0.000001" value={formData.exchangeRate} onChange={(event) => setFormData((previous) => ({ ...previous, exchangeRate: event.target.value }))} className="ui-input w-full" required />
        </PartyFormRow>
      ) : null}

      {isExpenseGroupSelected ? (
        <PartyFormRow
          className="lg:col-start-2 lg:row-start-3"
          label="TDS Applicable"
          htmlFor="ledger-tds-applicable"
          hint="Only applicable expense ledgers are included when TDS is calculated on an expense voucher."
        >
          <select
            id="ledger-tds-applicable"
            value={formData.tdsApplicable ? 'yes' : 'no'}
            onChange={(e) => setFormData((p) => ({ ...p, tdsApplicable: e.target.value === 'yes' }))}
            className="ui-select w-full"
          >
            <option value="no">No</option>
            <option value="yes">Yes</option>
          </select>
        </PartyFormRow>
      ) : null}
    </div></div>
  );

  const detailTabs = ledgerTabs.length ? (
    <>
      {/*
        One form, dynamic behaviour. The group is the accounting context, so it
        decides which tabs exist — a bank ledger gets Bank Details, a ledger
        under a TDS group gets TDS Details, and an Indirect Expenses ledger gets
        neither. Statutory, Address and Contact Persons apply to any ledger.
      */}
          <div className="ui-tabs" role="tablist" aria-label="Ledger details">
            {ledgerTabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={activeLedgerTab === t.key}
                onClick={() => setLedgerTab(t.key)}
                className={`ui-tab ${activeLedgerTab === t.key ? 'is-active' : ''}`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="pt-2">
            {activeLedgerTab === 'bank' ? (
              <>
                <h4 className="ui-t-sec mb-3">Bank Details</h4>
                <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
                  <PartyFormRow label="Bank Name" required htmlFor="ledger-bank-name">
                    <input id="ledger-bank-name" value={formData.bankName} onChange={(e) => setFormData((p) => ({ ...p, bankName: e.target.value }))} className="ui-input w-full" />
                  </PartyFormRow>
                  <PartyFormRow label="Account Holder Name" htmlFor="ledger-bank-holder">
                    <input id="ledger-bank-holder" value={formData.bankHolderName} onChange={(e) => setFormData((p) => ({ ...p, bankHolderName: e.target.value }))} className="ui-input w-full" />
                  </PartyFormRow>
                  <PartyFormRow label="Account Number" required htmlFor="ledger-bank-acct">
                    <input id="ledger-bank-acct" value={formData.bankAccountNumber} onChange={(e) => setFormData((p) => ({ ...p, bankAccountNumber: e.target.value }))} className="ui-input ui-mono w-full" />
                  </PartyFormRow>
                  <PartyFormRow label="UPI ID" htmlFor="ledger-bank-upi">
                    <input id="ledger-bank-upi" value={formData.bankUpiId} onChange={(e) => setFormData((p) => ({ ...p, bankUpiId: e.target.value }))} className="ui-input w-full" placeholder="Enter UPI ID (optional)" />
                  </PartyFormRow>
                  <PartyFormRow label="Account Type" htmlFor="ledger-bank-type">
                    <select id="ledger-bank-type" value={formData.bankAccountType} onChange={(e) => setFormData((p) => ({ ...p, bankAccountType: e.target.value }))} className="ui-select w-full">
                      {['Current Account', 'Savings Account', 'Overdraft', 'Cash Credit', 'Other'].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </PartyFormRow>
                  <PartyFormRow label="IFSC Code" required htmlFor="ledger-bank-ifsc" hint="Four letters, a zero, then six characters — HDFC0001234.">
                    <input id="ledger-bank-ifsc" value={formData.bankIfsc} onChange={(e) => setFormData((p) => ({ ...p, bankIfsc: e.target.value.toUpperCase() }))} className="ui-input ui-mono w-full" maxLength={11} />
                  </PartyFormRow>
                  <PartyFormRow label="Branch Address" htmlFor="ledger-bank-braddr">
                    <textarea id="ledger-bank-braddr" rows={3} maxLength={250} value={formData.bankBranchAddress} onChange={(e) => setFormData((p) => ({ ...p, bankBranchAddress: e.target.value }))} className="ui-input w-full" />
                    <p className="ui-caption mt-1 text-right">{String(formData.bankBranchAddress || '').length}/250</p>
                  </PartyFormRow>
                  <PartyFormRow label="Branch Name" htmlFor="ledger-bank-branch">
                    <input id="ledger-bank-branch" value={formData.bankBranch} onChange={(e) => setFormData((p) => ({ ...p, bankBranch: e.target.value }))} className="ui-input w-full" />
                  </PartyFormRow>
                </div>
              </>
            ) : null}

            {activeLedgerTab === 'statutory' ? (
              <>
                <h4 className="ui-t-sec mb-3">Statutory Details</h4>
                <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
                <PartyFormRow label="PAN" htmlFor="ledger-pan" hint="Five letters, four digits, one letter — AABCU9603R.">
                  <input id="ledger-pan" value={formData.pan} onChange={(e) => setFormData((p) => ({ ...p, pan: e.target.value.toUpperCase() }))} className="ui-input ui-mono w-full" maxLength={10} />
                </PartyFormRow>
                <PartyFormRow label="GSTIN" htmlFor="ledger-gstin" className="lg:col-span-2">
                  <div className="flex items-center gap-2">
                    <input id="ledger-gstin" value={formData.gstin} onChange={(e) => setFormData((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))} className="ui-input ui-mono min-w-0 flex-1" maxLength={15} placeholder="Enter 15 digit GSTIN" />
                    <button
                      type="button"
                      disabled={gstinFetching}
                      onClick={async () => {
                        const g = String(formData.gstin || '').trim().toUpperCase();
                        if (g.length !== 15) {
                          notify.error('Enter the 15-character GSTIN first.');
                          return;
                        }
                        setGstinFetching(true);
                        try {
                          const data = await lookupGstin(g);
                          setFormData((p) => ({ ...p, gstin: g, pan: p.pan || data?.pan || '' }));
                          notify.success(data?.source === 'derived' ? 'PAN filled from the GSTIN.' : 'Fetched from the GST portal.');
                        } catch (err) {
                          notify.error(String(err?.message || 'Could not fetch that GSTIN.'));
                        } finally {
                          setGstinFetching(false);
                        }
                      }}
                      className="ui-btn ui-btn-secondary shrink-0"
                      style={{ borderColor: 'rgb(var(--brand))', color: 'rgb(var(--brand))' }}
                    >
                      <Search size={14} aria-hidden="true" />
                      {gstinFetching ? 'Fetching…' : 'Fetch from GSTIN'}
                    </button>
                  </div>
                  <p className="ui-caption mt-1">Optional. A bank ledger does not need one — GST registration is not implied by the group.</p>
                </PartyFormRow>
                </div>
              </>
            ) : null}

            {activeLedgerTab === 'tds' ? (
              <>
                <h4 className="ui-t-sec mb-3">TDS Mapping</h4>
                <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
                {/*
                  A nature, not a section number.
                  The nature is what a ledger accumulates for ever — CONTRACTOR
                  stays CONTRACTOR whatever the Act renames it — and the
                  section, the rate and the threshold are then whatever the rule
                  in force says they are. Asking for a section here would freeze
                  one year's answer into the ledger master.
                */}
                <PartyFormRow label="TDS Nature" htmlFor="ledger-tds-nature" hint="What this ledger accumulates. The statutory reference and rate follow from the rule in force on each transaction's date.">
                  <select
                    id="ledger-tds-nature"
                    value={formData.tdsNatureCode}
                    onChange={(e) => {
                      const code = e.target.value;
                      const rule = code ? resolveRule(code, todayIso()) : null;
                      setFormData((p) => ({
                        ...p,
                        tdsNatureCode: code,
                        /* Kept in step for rows read by older code paths. */
                        tdsSection: rule?.sectionCode || '',
                        tdsRate: '',
                      }));
                    }}
                    className="ui-select w-full"
                  >
                    <option value="">— none —</option>
                    {TDS_NATURES.filter((n) => n.active !== false).map((n) => (
                      <option key={n.code} value={n.code}>{n.name}</option>
                    ))}
                  </select>
                </PartyFormRow>
                {/* Which side of the books this ledger is — read from the group
                    it was filed under, not asked for twice. */}
                <PartyFormRow label="Side">
                  <div className="ui-input ui-sunken flex items-center">
                    {tdsLedgerNature(groupById.get(String(formData.groupId || '').trim()))}
                  </div>
                </PartyFormRow>
                {/*
                  The ledger is the accounting destination, not the calculator.
                  Thresholds, deductee-type rates and the effective-date rules
                  live in the TDS section master the engine already reads; this
                  only says which section this ledger belongs to. They are shown
                  because somebody configuring the ledger needs to see the rule
                  they are pointing at — and shown read-only, because a second
                  copy of a rate is a second answer.
                */}
                {/*
                  Everything below is the Rule Master's answer, shown so the
                  person mapping the ledger can see the rule they are pointing
                  at — and shown READ-ONLY, because a second copy of a rate,
                  section or threshold is a second answer. Nothing here is
                  typed.
                */}
                {(() => {
                  const activeRule = formData.tdsNatureCode ? resolveRule(formData.tdsNatureCode, todayIso()) : null;
                  const summary = tdsSectionSummary(tdsSection(activeRule?.sectionCode || formData.tdsSection));
                  if (!activeRule) return null;
                  const rows = [
                    ['TDS Rule', String(activeRule.id || '—')],
                    ['Statutory Reference', ruleReference(activeRule) || '—'],
                    ['Default Rate', `${Number(activeRule.rate ?? 0)}%`],
                    ['Threshold', summary?.threshold || '—'],
                  ];
                  return (
                    <dl className="lg:col-span-2 grid gap-x-5 gap-y-1.5 sm:grid-cols-[minmax(8rem,12rem)_1fr]">
                      {rows.map(([k, v]) => (
                        <Fragment key={k}>
                          <dt className="ui-t-label">{k}</dt>
                          <dd className="text-sm">{v}</dd>
                        </Fragment>
                      ))}
                    </dl>
                  );
                })()}

                <PartyFormRow label="Active" htmlFor="ledger-tds-active" hint="Off: the ledger keeps its history and leaves every transaction picker.">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      id="ledger-tds-active"
                      type="checkbox"
                      className="ui-checkbox"
                      checked={formData.isActive !== false}
                      onChange={(e) => setFormData((p) => ({ ...p, isActive: e.target.checked }))}
                    />
                    Available on transactions
                  </label>
                </PartyFormRow>

                <p className="ui-caption lg:col-span-2">
                  {formData.tdsNatureCode
                    ? 'Section, rate and threshold come from the Rule Master and follow each transaction\u2019s date; the engine does the calculation.'
                    : 'Choose the nature this ledger accumulates. The rule, reference and rate resolve from the master.'}
                </p>
                </div>
              </>
            ) : null}

            {activeLedgerTab === 'tcs' ? (
              <p className="ui-caption">
                TCS on the sale of goods under 206C(1H) has not applied since 1 April 2025, so there is nothing to configure
                here. The ledger still accumulates whatever the TCS engine posts to it.
              </p>
            ) : null}

            {activeLedgerTab === 'gst' ? (
              <>
                <h4 className="ui-t-sec mb-3">GST Details</h4>
                <PartyFormRow label="Default GST rate" htmlFor="ledger-gst-rate" hint="Expense booking fills this rate when the ledger is picked.">
                <select
                  id="ledger-gst-rate"
                  value={String(formData.gstRate ?? '')}
                  onChange={(e) => setFormData((p) => ({ ...p, gstRate: e.target.value }))}
                  className="ui-select w-full"
                >
                  <option value="">— none —</option>
                  {[0, 0.25, 3, 5, 12, 18, 28].map((r) => (
                    <option key={r} value={String(r)}>{r}%</option>
                  ))}
                </select>
                </PartyFormRow>
              </>
            ) : null}

            {activeLedgerTab === 'address' ? (
              <AddressTab
                variant="table"
                rows={formData.addresses}
                states={LEDGER_STATES}
                caption="Where this ledger is. Registered office, a location, wherever a document has to name a place."

                onChange={(i, key, value) => setFormData((p) => ({ ...p, addresses: p.addresses.map((a, j) => (j === i ? { ...a, [key]: value } : a)) }))}
                onAdd={() =>
                  setFormData((p) => ({
                    ...p,
                    addresses: [...(p.addresses || []), { label: p.addresses.length ? `Address ${p.addresses.length + 1}` : 'Registered Office', line1: '', line2: '', city: '', district: '', state: '', pincode: '', country: 'India' }],
                  }))
                }
                onRemove={(i) => setFormData((p) => ({ ...p, addresses: p.addresses.filter((_, j) => j !== i) }))}
              />
            ) : null}

            {activeLedgerTab === 'contacts' ? (
              <ContactsTab
                rows={formData.contacts}
                heading="Contact Persons"
                caption="The people behind this ledger — a relationship manager at the bank, whoever answers about it."

                onChange={(i, key, value) => setFormData((p) => ({ ...p, contacts: p.contacts.map((c, j) => (j === i ? { ...c, [key]: value } : c)) }))}
                onAdd={() => setFormData((p) => ({ ...p, contacts: [...(p.contacts || []), { name: '', position: '', email: '', mobile: '' }] }))}
                onRemove={(i) => setFormData((p) => ({ ...p, contacts: p.contacts.filter((_, j) => j !== i) }))}
              />
            ) : null}
          </div>
    </>
  ) : null;

  return (
    <form onSubmit={handleSubmit} className="customer-create-form ledger-create-form flex min-h-0 flex-col">
      <DocFormActions
        ownCard
        sticky
        disabled={loadingCode || savingLedger}
        title={isEdit ? 'Edit Ledger' : 'New Ledger'}
        attachmentTarget={{ entityType: 'ledger', entityId: initialData?.backendLedgerId || initialData?.id, branchId: '*' }}
        onBack={onClose}
        backLabel="Back"
        secondaryLabel="Cancel"
        onSecondary={onClose}
        primaryLabel={isEdit ? 'Save changes' : 'Save'}
        primaryType="submit"
        menu={isEdit ? [] : [{ key: 'saveAndNew', label: 'Save and add another', submit: true, onSelect: () => { saveAndNewRef.current = true; } }]}
      />

      <div className="party-form-layout space-y-3">
        <section className="party-basic-card ui-card p-5 sm:p-6">
          <h3 className="party-section-title ui-t-sec">Basic Details</h3>
          <p className="party-section-copy ui-caption mt-0.5">Enter the primary information about this ledger.</p>
          <div className="party-basic-grid mt-5">{basicDetails}</div>
        </section>

        {detailTabs ? <section className="party-tabs-card ui-card p-5 sm:p-6">{detailTabs}</section> : null}
      </div>
    </form>
  );
};

const SimpleAccountGroupCreateForm = ({ db, setDb, currentCompany, initialName = '', onCreated, onClose, fullPage = false }) => {
  const groups = useMemo(() => {
    return (Array.isArray(db.accountGroups) ? db.accountGroups : [])
      .filter((g) => g.companyId === currentCompany.id)
      .filter((g) => !g.isLegacy)
      .slice()
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  }, [db.accountGroups, currentCompany.id]);

  const groupOptions = useMemo(() => {
    return groups.map((g) => ({ value: String(g.id), label: String(g.name || '').trim() }));
  }, [groups]);

  const [formData, setFormData] = useState(() => {
    const firstId = groups[0]?.id ? String(groups[0].id) : '';
    return {
      name: String(initialName || '').trim(),
      parentGroupId: firstId,
    };
  });

  // Groups load synchronously from the local store; if they ever appear a
  // render late, adjust during render rather than in an effect.
  if (!formData.parentGroupId && groups[0]?.id) {
    setFormData((p) => ({ ...p, parentGroupId: String(groups[0].id) }));
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    e.stopPropagation();

    const name = String(formData.name || '').trim();
    const parentGroupId = String(formData.parentGroupId || '').trim();

    if (!name) {
      notify.error('Group name is required');
      return;
    }

    if (!parentGroupId) {
      notify.error('Group is required');
      return;
    }

    const parent = groups.find((g) => String(g.id) === parentGroupId) || null;
    if (!parent) {
      notify.error('Please select a valid group.');
      return;
    }

    const clash = groups.some((g) => String(g.name || '').trim().toLowerCase() === name.toLowerCase());
    if (clash) {
      notify.error('Group already exists');
      return;
    }

    const nextId = groups.reduce((m, g) => Math.max(m, Number(g?.id || 0)), 0) + 1;
    const newGroup = {
      id: nextId,
      companyId: currentCompany.id,
      typeId: Number(parent.typeId),
      name,
      parentGroupId: Number(parentGroupId),
      groupCategory: String(parent.groupCategory || 'General').trim() || 'General',
      isUserDefined: true,
      createdAt: new Date().toISOString(),
    };

    // The chart of accounts is the book's own structure. Held in one browser,
    // a group somebody added existed for nobody else and every ledger filed
    // under it landed in a group the next person could not see.
    const serverPatch = await saveMaster('accountGroups', name, {
      typeId: newGroup.typeId,
      parentGroupId: newGroup.parentGroupId,
      groupCategory: newGroup.groupCategory,
      isUserDefined: true,
    });

    setDb({
      ...db,
      accountGroups: [...(Array.isArray(db.accountGroups) ? db.accountGroups : []), { ...newGroup, ...serverPatch }],
    });

    onCreated?.({ ...newGroup, ...serverPatch });
    onClose?.();
  };

  const fields = (
    <div className="space-y-4">
      <div>
        <label className="ui-label">Group Name</label>
        <input
          type="text"
          value={formData.name}
          onChange={(e) => setFormData((p) => ({ ...p, name: e.target.value }))}
          className="ui-input w-full"
          placeholder="e.g., Bank Charges"
          required
        />
      </div>

      <div>
        <PopupSelect
          label="Group"
          value={formData.parentGroupId}
          onChange={(val) => setFormData((p) => ({ ...p, parentGroupId: String(val || '').trim() }))}
          options={groupOptions}
          placeholder="Select group"
          title="Select Group"
          showValueSubtext={false}
          maxWidthClass="max-w-2xl"
        />
      </div>

      {/* On a screen the bar carries these; in a dialog they are the only
          way out and stay at the foot. */}
      {fullPage ? null : (
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => onClose?.()} className="px-4 py-2 rounded-lg border ui-hover-sunken">
            Cancel
          </button>
          <button type="submit" className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">
            Create
          </button>
        </div>
      )}
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className={fullPage ? '' : 'space-y-4'}>
      {fullPage ? (
        <MasterFormPage
          title="New Group"
          subtitle="A heading in the chart of accounts, and what it rolls up to."
          onBack={onClose}
          primaryLabel="Create"
          heading="Group Details"
          description="The parent decides which statement this group lands on."
        >
          {fields}
        </MasterFormPage>
      ) : (
        fields
      )}
    </form>
  );
};

export const JournalEntryForm = ({ db, setDb, currentCompany, openModal, onClose, initialData = null, branches = [] }) => {
  const formRef = useRef(null);
  const savingRef = useRef(false);
  const requestRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [dimensionData, setDimensionData] = useState({});
  useEffect(() => {
    if (!hasDocsApiSession()) return;
    let live = true;
    Promise.all(['COST_CENTRE', 'PROFIT_CENTRE'].map(async (kind) => [kind, await listDimensions(kind)]))
      .then((rows) => { if (live) setDimensionData(Object.fromEntries(rows)); })
      .catch((error) => notify.error(`Could not load centre settings: ${String(error?.message || error)}`));
    return () => { live = false; };
  }, [currentCompany.id]);
  const accounts = db.chartOfAccounts.filter((a) => a.companyId === currentCompany.id);

  const accountOptions = useMemo(() => {
    const editedLines = Array.isArray(initialData?.lines) ? initialData.lines : [];
    const alreadyUsed = new Set(editedLines.map((l) => String(l?.accountId || '').trim()));
    return accounts
      /* A retired ledger is not offered for a new entry — but an entry that
         already names one must still open and show it, or editing the old
         voucher silently drops the line. */
      .filter((a) => a.active !== false || alreadyUsed.has(String(a.id)))
      .slice()
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
      .map((a) => ({ value: String(a.id), label: String(a.name || '').trim() }));
  }, [accounts, initialData]);

  const activeBranchId = normalizeId(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '');
  const companyBranches = (Array.isArray(branches) ? branches : []).filter((row) => !row?.companyId || Number(row.companyId) === Number(currentCompany.id));
  const [selectedBranchId, setSelectedBranchId] = useState(() => String(initialData?.branchId || activeBranchId || companyBranches[0]?.id || '').trim());
  const journalBranchId = companyBranches.some((row) => String(row.id) === selectedBranchId) ? selectedBranchId : String(companyBranches[0]?.id || '').trim();
  const jvDocSettings = getDocSettings(db, currentCompany, { branchId: journalBranchId || null });
  const jvNumbering = jvDocSettings?.numbering?.journalEntry;
  const isJvAuto = String(jvNumbering?.mode || '').toLowerCase() === 'auto';
  const lockJvNumber = isJvAuto && !jvNumbering?.allowManualOverride;
  const generatedJvNumber = nextFreeVoucherNumber({db, company: currentCompany, voucherKey: 'journalEntry', branchId: journalBranchId || null, takenNumbers: (db.journalEntries || []).filter((x) => x.companyId === currentCompany.id).map((x) => String(x.number || '').trim()) });

  const isEdit = Boolean(initialData && initialData.id);

  const [formData, setFormData] = useState(() => ({
    number: isEdit ? String(initialData?.number || '').trim() : generatedJvNumber || `JV-${Date.now()}`,
    date: (isEdit && initialData?.date) || localDateIso(),
    narration: isEdit ? (initialData?.narration || '') : '',
    refNo: String(initialData?.refNo || ''),
    refDate: String(initialData?.refDate || '').slice(0, 10),
    lines:
      isEdit && Array.isArray(initialData?.lines) && initialData.lines.length
        ? initialData.lines.map((l) => ({
            accountId: String(l?.accountId || '').trim(),
            description: String(l?.description || ''),
            debit: Number(l?.debit || 0),
            credit: Number(l?.credit || 0),
            side: Number(l?.credit || 0) > 0 ? 'Cr' : 'Dr',
            dimensions: Array.isArray(l?.dimensions) ? l.dimensions : [],
          }))
        : [
            { accountId: '', description: '', debit: 0, credit: 0, side: 'Dr', dimensions: [] },
            { accountId: '', description: '', debit: 0, credit: 0, side: 'Cr', dimensions: [] },
          ],
  }));
  useGeneratedNumber(setFormData, journalBranchId, generatedJvNumber, initialData?.id);


  const addLine = () => {
    setFormData((p) => ({ ...p, lines: [...p.lines, { accountId: '', description: '', debit: 0, credit: 0, side: 'Dr', dimensions: [] }] }));
  };

  const removeLine = (index) => {
    setFormData((p) => ({ ...p, lines: p.lines.filter((_, i) => i !== index) }));
  };

  const updateLine = (index, field, value) => {
    setFormData((p) => {
      const nextLines = [...p.lines];
      const next = { ...nextLines[index], [field]: value };

      if (field === 'accountId') {
        const selected = accounts.find((account) => String(account.id) === String(value));
        if (!['income', 'expense'].includes(String(selected?.type || '').toLowerCase())) next.dimensions = [];
      }

      if (field === 'side' || field === 'amount') {
        const side = field === 'side' ? value : (next.side || 'Dr');
        const rawAmount = field === 'amount' ? value : (Number(next.debit || 0) || Number(next.credit || 0));
        const amount = Number(rawAmount || 0);
        next.side = side;
        next.debit = side === 'Dr' && Number.isFinite(amount) ? amount : 0;
        next.credit = side === 'Cr' && Number.isFinite(amount) ? amount : 0;
      }

      nextLines[index] = next;
      return { ...p, lines: nextLines };
    });
  };

  const openCreateLedgerForLine = (lineIndex, initialName) => {
    if (typeof openModal !== 'function') {
      notify.error('Unable to open ledger creation.');
      return;
    }

    openModal(
      <ChartAccountForm
        db={db}
        setDb={setDb}
        currentCompany={currentCompany}
        openModal={openModal}
        initialName={String(initialName || '').trim()}
        onCreated={(ledger) => {
          if (!ledger?.id && ledger?.id !== 0) return;
          updateLine(lineIndex, 'accountId', String(ledger.id));
        }}
        onClose={() => openModal(null)}
      />,
      { title: 'New Ledger', maxWidthClass: 'max-w-5xl' }
    );
  };

  const totalDebit = round2((formData.lines || []).reduce((sum, l) => sum + Number(l.debit || 0), 0));
  const totalCredit = round2((formData.lines || []).reduce((sum, l) => sum + Number(l.credit || 0), 0));
  const difference = round2(totalDebit - totalCredit);
  const isBalanced = Math.abs(difference) < 0.005 && totalDebit > 0;

  /*
   * A journal that moves TDS is a TDS event.
   *
   * Adjustments happen: a deduction made at the wrong rate, a short deposit
   * squared off, an opening balance brought in. They are written as journals,
   * and until now they moved the ledger without ever reaching the register —
   * so the TDS Payable balance and the return disagreed, and the difference
   * was invisible until somebody totalled both by hand.
   *
   * The line tells us which nature and which side; only the party cannot be
   * inferred, because a journal has none. So that is the one thing asked for,
   * and only when a TDS ledger is actually on the entry.
   */
  const tdsGroups = useMemo(
    () => (db.accountGroups || []).filter((g) => Number(g?.companyId) === Number(currentCompany.id)),
    [db.accountGroups, currentCompany.id]
  );

  const tdsLine = useMemo(() => {
    for (const line of formData.lines || []) {
      const account = accounts.find((a) => String(a.id) === String(line.accountId || ''));
      if (!account) continue;
      const side = String(account.tdsSide || '').toUpperCase() || tdsGroupSide(tdsGroups, account.groupId);
      if (!side) continue;
      const amount = round2(Number(line.debit || 0) || Number(line.credit || 0));
      if (amount <= 0) continue;
      return {
        account,
        side,
        amount,
        /* Credit raises a payable; debit raises a receivable — and a debit to
           a payable ledger is the adjustment reducing one, which the register
           records as a negative event rather than a new deduction. */
        signed: side === 'PAYABLE'
          ? round2(Number(line.credit || 0) - Number(line.debit || 0))
          : round2(Number(line.debit || 0) - Number(line.credit || 0)),
        natureCode:
          String(account.tdsNatureCode || '').trim() || natureForSection(account.tdsSection)?.code || '',
      };
    }
    return null;
  }, [formData.lines, accounts, tdsGroups]);

  const tdsParties = useMemo(() => {
    if (!tdsLine) return [];
    const list = tdsLine.side === 'RECEIVABLE' ? db.customers : db.vendors;
    return (Array.isArray(list) ? list : [])
      .filter((p) => Number(p?.companyId) === Number(currentCompany.id))
      .slice()
      .sort((a, b) => String(a?.displayName || a?.name || '').localeCompare(String(b?.displayName || b?.name || '')));
  }, [tdsLine, db.customers, db.vendors, currentCompany.id]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (savingRef.current) return;
    setSaveError('');

    if (!journalBranchId) { notify.error('Select a location before posting this journal.'); return; }

    const closed = blockIfClosed(db, currentCompany.id, initialData?.date, 'This journal entry') ||
      blockIfClosed(db, currentCompany.id, formData.date, 'This journal entry');
    if (closed) { notify.error(closed); return; }

    let jvNumber = String(formData.number || '').trim();
    if (isJvAuto) {
      if (lockJvNumber) jvNumber = String(generatedJvNumber || '').trim();
      else if (!jvNumber) jvNumber = String(generatedJvNumber || '').trim();
    }
    if (!jvNumber) {
      notify.error('Journal number is required');
      return;
    }

    const manualNumber = !isEdit && (!isJvAuto || (!lockJvNumber && jvNumber !== generatedJvNumber)) ? jvNumber : undefined;
    const numberClash = manualNumber && db.journalEntries.some(
      (j) =>
        j.companyId === currentCompany.id &&
        String(j.number || '').trim() === jvNumber &&
        (!isEdit || String(j.id) !== String(initialData.id))
    );
    if (numberClash) {
      notify.error('Journal number already exists. Please change the number or update numbering settings in Company Profile.');
      return;
    }

    const cleanLines = (formData.lines || [])
      .map((l) => ({
        accountId: String(l.accountId || '').trim(),
        description: String(l.description || '').trim(),
        debit: round2(Number(l.debit || 0)),
        credit: round2(Number(l.credit || 0)),
        dimensions: Array.isArray(l.dimensions) ? l.dimensions : [],
      }))
      .filter((l) => l.debit > 0 || l.credit > 0);

    if (cleanLines.length < 2) {
      notify.error('Please add at least two lines with amounts.');
      return;
    }
    if (cleanLines.some((l) => !l.accountId)) {
      notify.error('Account is required for each line.');
      return;
    }

    const debitSum = round2(cleanLines.reduce((sum, l) => sum + l.debit, 0));
    const creditSum = round2(cleanLines.reduce((sum, l) => sum + l.credit, 0));
    if (debitSum <= 0 || creditSum <= 0) {
      notify.error('Both total debit and total credit must be greater than 0.');
      return;
    }
    if (debitSum !== creditSum) {
      notify.error('Journal entry must be balanced (Total Debit = Total Credit).');
      return;
    }

    const resolveLines = cleanLines.map((l) => {
      const acc = accounts.find((a) => String(a.id) === String(l.accountId));
      return {
        ...l,
        accountName: acc?.name || '',
        accountCode: acc?.code || '',
      };
    });

    const request = {
      date: formData.date,
      narration: formData.narration,
      lines: resolveLines,
      branchId: journalBranchId,
      replacesEntryId: initialData?.backendEntryId || undefined,
      entryNo: manualNumber,
      seriesId: !manualNumber && !isEdit ? jvNumbering?.serverId : undefined,
      refNo: formData.refNo.trim(),
      refDate: formData.refDate,
    };
    const signature = JSON.stringify(request);
    if (requestRef.current?.signature !== signature) {
      requestRef.current = { signature, id: globalThis.crypto.randomUUID() };
    }
    savingRef.current = true;
    setSaving(true);
    let ledgerPatch;
    try {
      ledgerPatch = await saveManualJournal({
        chartRows: accounts,
        entry: { ...request, requestId: requestRef.current.id },
      });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
    if (ledgerPatch.error || (!ledgerPatch.backendEntryId && !ledgerPatch.pendingApprovalDocId)) {
      setSaveError(ledgerPatch.error ? `Journal not saved. ${ledgerPatch.error}` : 'Books could not confirm this journal. Try saving it again.');
      return;
    }
    if (ledgerPatch.pendingApprovalDocId) {
      setDb(previous => ({ ...previous, companies: bumpCompanyNextNumber({ db: previous, companyId: currentCompany.id, voucherKey: 'journalEntry', usedNumber: ledgerPatch.number, branchId: journalBranchId }) }));
      onClose?.();
      return;
    }
    jvNumber = ledgerPatch.number;
    const { journalFields, postedLines, updatedChart } = applyJournalLedgers(ledgerPatch, resolveLines, currentCompany.id);

    if (isEdit) {
      const updated = {
        ...initialData,
        ...journalFields,
        number: jvNumber,
        branchId: journalBranchId,
        date: formData.date,
        narration: formData.narration,
        refNo: formData.refNo.trim(),
        refDate: formData.refDate,
        lines: postedLines,
        totalDebit: debitSum,
        totalCredit: creditSum,
        updatedAt: new Date().toISOString(),
      };

      const tdsEventRows = Array.isArray(db.tdsTransactions) ? db.tdsTransactions : [];
      const existingTdsEvent = tdsEventRows.find(
        (event) =>
          Number(event?.companyId) === Number(currentCompany.id) &&
          String(event?.sourceType) === 'journal' &&
          String(event?.sourceId) === String(initialData.id) &&
          String(event?.status).toLowerCase() === 'posted' &&
          !event?.reversalOfId
      );
      const remainingTdsEvents = existingTdsEvent
        ? tdsEventRows.filter((event) => event !== existingTdsEvent)
        : tdsEventRows;
      const tdsParty = tdsLine
        ? (tdsLine.side === 'RECEIVABLE' ? db.customers : db.vendors)?.find(
            (party) => String(party.id) === String(formData.tdsPartyId || '')
          )
        : null;
      const tdsRule = tdsLine?.natureCode ? resolveRule(tdsLine.natureCode, formData.date) : null;
      const nextTdsEvent = tdsLine && tdsParty && tdsLine.natureCode && Math.abs(tdsLine.signed) > 0.005
        ? {
            id: existingTdsEvent?.id
              ?? (tdsEventRows.reduce((max, event) => Math.max(max, Number(event?.id) || 0), 0) + 1),
            ...tdsEventFrom(
              {
                natureCode: tdsLine.natureCode,
                ruleVersionId: tdsRule?.id || '',
                statutoryReference: ruleReference(tdsRule),
                sectionCode: tdsRule?.sectionCode || '',
                baseAmount: 0,
                rate: 0,
                tdsAmount: round2(tdsLine.signed),
                ledgerId: String(tdsLine.account.id),
                side: tdsLine.side,
              },
              {
                company: currentCompany,
                party: tdsParty,
                source: { type: 'journal', id: initialData.id, number: jvNumber },
                branchId: journalBranchId,
                date: formData.date,
              }
            ),
            ...(existingTdsEvent
              ? {
                  createdAt: existingTdsEvent.createdAt,
                  createdBy: existingTdsEvent.createdBy,
                  modifiedAt: new Date().toISOString(),
                }
              : {}),
          }
        : null;

      setDb(previous => ({
        ...previous,
        chartOfAccounts: updatedChart(previous.chartOfAccounts),
        tdsTransactions: nextTdsEvent ? [...remainingTdsEvents, nextTdsEvent] : remainingTdsEvents,
        journalEntries: (previous.journalEntries || []).map((j) =>
          j.companyId === currentCompany.id && String(j.id) === String(initialData.id) ? updated : j
        ),
      }));

      onClose?.();
      return;
    }

    setDb((previous) => {
      if ((previous.journalEntries || []).some((journal) => journal.backendEntryId === ledgerPatch.backendEntryId)) return previous;
      const nextId = (Array.isArray(previous.journalEntries) ? previous.journalEntries : []).reduce((m, j) => Math.max(m, Number(j?.id || 0)), 0) + 1;

      const newJv = {
        id: nextId,
        companyId: currentCompany.id,
        branchId: journalBranchId,
        number: jvNumber,
        date: formData.date,
        narration: formData.narration,
        refNo: formData.refNo.trim(),
        refDate: formData.refDate,
        lines: postedLines,
        totalDebit: debitSum,
        totalCredit: creditSum,
        createdAt: new Date().toISOString(),
        ...journalFields,
      };

      /*
       * The adjustment, in the register as well as the ledger.
       *
       * Only where a party was named and the ledger carries a nature: without
       * either, the return has nothing to say about it, and a row that cannot be
       * filed is worse in the register than absent from it. A reversal is stored
       * as a negative amount against the same nature rather than as a deletion,
       * so the audit trail keeps both halves.
       */
      const tdsEventRows = Array.isArray(previous.tdsTransactions) ? previous.tdsTransactions : [];
      const tdsParty = tdsLine
        ? (tdsLine.side === 'RECEIVABLE' ? db.customers : db.vendors)?.find(
            (p) => String(p.id) === String(formData.tdsPartyId || '')
          )
        : null;
      const tdsRule = tdsLine?.natureCode ? resolveRule(tdsLine.natureCode, formData.date) : null;
      const tdsEvent =
        tdsLine && tdsParty && tdsLine.natureCode && Math.abs(tdsLine.signed) > 0.005
          ? {
              id: tdsEventRows.reduce((m, t) => Math.max(m, Number(t?.id) || 0), 0) + 1,
              ...tdsEventFrom(
                {
                  natureCode: tdsLine.natureCode,
                  ruleVersionId: tdsRule?.id || '',
                  statutoryReference: ruleReference(tdsRule),
                  sectionCode: tdsRule?.sectionCode || '',
                  baseAmount: 0,
                  rate: 0,
                  tdsAmount: round2(tdsLine.signed),
                  ledgerId: String(tdsLine.account.id),
                  side: tdsLine.side,
                },
                {
                  company: currentCompany,
                  party: tdsParty,
                  source: { type: 'journal', id: nextId, number: jvNumber },
                  branchId: journalBranchId,
                  date: formData.date,
                }
              ),
            }
          : null;

      return {
        ...previous,
        chartOfAccounts: updatedChart(previous.chartOfAccounts),
        tdsTransactions: tdsEvent ? [...tdsEventRows, tdsEvent] : previous.tdsTransactions,
        journalEntries: [...(Array.isArray(previous.journalEntries) ? previous.journalEntries : []), newJv],
        companies: bumpCompanyNextNumber({ db: previous, companyId: currentCompany.id, voucherKey: 'journalEntry', usedNumber: jvNumber, branchId: journalBranchId }),
      };
    });

    onClose?.();
  };

  // The shared document contract, so a journal answers to the same keys as
  // every other document: Ctrl+S saves, Enter moves on, Ctrl+= adds a line,
  // Ctrl+D duplicates it, Ctrl+Delete removes it.
  const onFormKeyDown = useDocumentFormKeys({
    formRef,
    lineCount: formData.lines.length,
    addLine,
    removeLine,
  });

  return (
    <form ref={formRef} onSubmit={handleSubmit} onKeyDown={onFormKeyDown} className="ui-creation-form journal-entry-form space-y-3">
      <DocFormActions
        title={isEdit ? 'Edit Journal Entry' : 'New Journal Entry'}
        attachmentTarget={{ entityType: 'journal', entityId: initialData?.backendEntryId || initialData?.id, branchId: initialData?.branchId || selectedBranchId }}
        onBack={onClose}
        ownCard
        sticky
        primaryLabel={isEdit ? 'Update Entry' : 'Create Entry'}
        disabled={!isBalanced || saving}
      />
      {saveError ? <p role="alert" className="ui-card p-3 text-sm">{saveError}</p> : null}

      <div className="ui-card journal-entry-meta">
        <div className="journal-entry-branch"><BranchField value={journalBranchId} options={isEdit ? companyBranches.filter((row) => String(row.id) === journalBranchId) : companyBranches} onChange={(branchId) => {
          if (isEdit) return;
          setSelectedBranchId(branchId);
          const nextNumber = nextFreeVoucherNumber({ db, company: currentCompany, voucherKey: 'journalEntry', branchId, takenNumbers: (db.journalEntries || []).filter((row) => row.companyId === currentCompany.id).map((row) => String(row.number || '').trim()) });
          setFormData((previous) => ({ ...previous, number: nextNumber || previous.number }));
        }} /></div>
        <DocHeaderStrip
          numberLabel="Journal No."
          number={formData.number}
          onNumberChange={(v) => setFormData((p) => ({ ...p, number: v }))}
          numberLocked={lockJvNumber}
          numbering={{
            voucherKey: 'journalEntry',
            seriesInHeader: !isEdit,
            title: 'Journal numbering',
            sampleLabel: 'Next entry will be',
            manualLabel: 'Typed on each entry',
            branchId: journalBranchId || null,
            settings: jvNumbering,
            db,
            setDb,
            currentCompany,
          }}
          date={formData.date}
          onDateChange={(v) => setFormData((p) => ({ ...p, date: v }))}
          extra={<>
            <div>
              <label className="ui-label" htmlFor="journal-ref-no">Ref No.</label>
              <input id="journal-ref-no" type="text" maxLength={200} className="ui-input w-full" value={formData.refNo} onChange={(event) => setFormData((previous) => ({ ...previous, refNo: event.target.value }))} placeholder="Optional" />
            </div>
            <div>
              <label className="ui-label" htmlFor="journal-ref-date">Ref Date</label>
              <input id="journal-ref-date" type="date" className="ui-input w-full" value={formData.refDate} onChange={(event) => setFormData((previous) => ({ ...previous, refDate: event.target.value }))} />
            </div>
          </>}
        />
        <div className="journal-entry-narration">
          <label className="ui-label" htmlFor="journal-narration">Narration</label>
          <input
            id="journal-narration"
            type="text"
            value={formData.narration}
            onChange={(e) => setFormData((p) => ({ ...p, narration: e.target.value }))}
            className="ui-input w-full"
            placeholder="Optional"
          />
        </div>
      </div>
      {tdsLine ? (
        <div className="ui-card p-3">
          <div className="ui-t-label">TDS adjustment</div>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="ui-label" htmlFor="jv-tds-party">
                {tdsLine.side === 'RECEIVABLE' ? 'Customer' : 'Vendor'}
              </label>
              <select
                id="jv-tds-party"
                className="ui-select w-full"
                value={formData.tdsPartyId || ''}
                onChange={(e) => setFormData((p) => ({ ...p, tdsPartyId: e.target.value }))}
              >
                <option value="">— not reported —</option>
                {tdsParties.map((party) => (
                  <option key={party.id} value={String(party.id)}>
                    {party.displayName || party.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="self-end">
              <p className="ui-caption">
                {tdsLine.natureCode
                  ? `${natureByCode(tdsLine.natureCode)?.name || tdsLine.natureCode} · ${formatMoney(Math.abs(tdsLine.signed), currentCompany)}${tdsLine.signed < 0 ? ' (reversal)' : ''}`
                  : 'TDS nature not mapped'}
              </p>
            </div>
          </div>
        </div>
      ) : null}


      <div>
        <div className="journal-lines-heading"><h3 className="ui-t-sec">Line Items</h3></div>

        <div className="border rounded-lg overflow-visible">
          <table className="ui-grid-dense w-full">
            <colgroup><col style={{ width: '31%' }} /><col style={{ width: '37%' }} /><col style={{ width: '11%' }} /><col style={{ width: '17%' }} /><col style={{ width: '4%' }} /></colgroup>
            <thead className="ui-sunken">
              <tr>
                <th className="px-2 py-1.5 text-left text-xs font-medium">Ledger</th>
                <th className="px-2 py-1.5 text-left text-xs font-medium">Description</th>
                <th className="px-2 py-1.5 text-left text-xs font-medium">Dr / Cr</th>
                <th className="px-2 py-1.5 text-right text-xs font-medium">Amount</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {formData.lines.map((line, idx) => (
                <tr key={idx} className="border-t" data-line-row={idx}>
                  <td className="ui-col-meta px-2 py-1">
                    <PopupSelect
                      label={null}
                      ariaLabel={`Ledger, line ${idx + 1}`}
                      icon={null}
                      value={line.accountId}
                      onChange={(val) => updateLine(idx, 'accountId', String(val || '').trim())}
                      options={accountOptions}
                      placeholder="Select ledger"
                      title="Select Ledger"
                      showValueSubtext={false}
                      maxWidthClass="max-w-2xl"
                      allowCustom
                      customActionText="Create new Ledger"
                      onCustomAction={(typed) => openCreateLedgerForLine(idx, typed)}
                    />
                  </td>
                  <td className="px-2 py-1">
                    <input type="text" value={line.description || ''} onChange={(e) => updateLine(idx, 'description', e.target.value)} className="ui-input w-full min-w-0" placeholder="Line description" maxLength={300} aria-label={`Description, line ${idx + 1}`} />
                    {['income', 'expense'].includes(String(accounts.find((account) => String(account.id) === String(line.accountId))?.type || '').toLowerCase()) && ['COST_CENTRE', 'PROFIT_CENTRE'].map((kind) => <DimensionLineAllocation key={kind} kind={kind} title={kind === 'COST_CENTRE' ? 'Cost' : 'Profit'} setting={dimensionData[kind]?.settings} centres={dimensionData[kind]?.centres || []} group={(line.dimensions || []).find((group) => group.kind === kind)} amount={Number(line.debit || 0) || Number(line.credit || 0)} onChange={(next) => setFormData((previous) => ({ ...previous, lines: previous.lines.map((row, i) => i === idx ? { ...row, dimensions: [...(row.dimensions || []).filter((group) => group.kind !== kind), ...(next ? [next] : [])] } : row) }))} />)}
                  </td>
                  <td className="px-2 py-1">
                    <select className="ui-select w-full min-w-0" value={line.side || (Number(line.credit || 0) > 0 ? 'Cr' : 'Dr')} onChange={(e) => updateLine(idx, 'side', e.target.value)} aria-label={`Debit or credit, line ${idx + 1}`}>
                      <option value="Dr">Dr</option>
                      <option value="Cr">Cr</option>
                    </select>
                  </td>
                  <td className="px-2 py-1 text-right">
                    <input
                      type="number"
                      value={Number(line.debit || 0) || Number(line.credit || 0) || ''}
                      onChange={(e) => updateLine(idx, 'amount', e.target.value)}
                      className="ui-input w-full min-w-0 px-2 py-1 text-right"
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      aria-label={`Amount, line ${idx + 1}`}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => removeLine(idx)}
                      className="text-[rgb(var(--neg))] hover:text-[rgb(var(--neg))]"
                      disabled={formData.lines.length <= 2}
      title={formData.lines.length <= 2 ? 'Minimum 2 lines' : 'Remove line'}
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <button type="button" onClick={addLine} className="ui-btn ui-btn-secondary mt-2 flex items-center gap-1">
          <Plus size={16} /> Add Line
        </button>

        <div className="mt-3 flex justify-end">
          <div className="journal-entry-totals ui-card p-3 w-80" aria-live="polite">
            <div className="flex justify-between text-sm">
              <span className="ui-muted">Total Dr</span>
              <span className="ui-amount">{formatMoney(totalDebit, currentCompany)}</span>
            </div>
            <div className="flex justify-between text-sm mt-1">
              <span className="ui-muted">Total Cr</span>
              <span className="ui-amount">{formatMoney(totalCredit, currentCompany)}</span>
            </div>
            <div
              className="flex justify-between text-sm mt-2 pt-2"
              style={{ borderTop: '1px solid rgb(var(--border))' }}
            >
              <span className="ui-muted">Difference</span>
              <span className={`ui-amount ${isBalanced ? 'ui-amount-pos' : 'ui-amount-neg'}`}>
                {formatMoney(Math.abs(difference), currentCompany)}
                {difference > 0 ? ' Dr' : difference < 0 ? ' Cr' : ''}
              </span>
            </div>
            <div className="mt-2">
              {isBalanced ? (
                <span className="ui-pill ui-pill-pos">Dr = Cr</span>
              ) : (
                <span className="ui-pill ui-pill-neg">
                  {totalDebit === 0 && totalCredit === 0 ? 'Nothing entered yet' : 'Does not balance'}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

    </form>
  );
};

const TrialBalance = ({ db, currentCompany, onOpenLedger }) => {
  const accounts = db.chartOfAccounts.filter((a) => a.companyId === currentCompany.id);
  const groups = db.accountGroups.filter((g) => g.companyId === currentCompany.id);
  const isDebitNature = (type) => ['Asset', 'Expense'].includes(String(type || '').trim());

  const rows = useMemo(() => {
    const groupById = new Map(groups.map((g) => [String(g.id), g]));
    return accounts.map((account) => {
      const bal = Number(account?.balance ?? 0);
      const debitNature = isDebitNature(account?.type);

      const debit = debitNature ? Math.max(0, bal) : Math.max(0, -bal);
      const credit = debitNature ? Math.max(0, -bal) : Math.max(0, bal);

      const groupName = account?.groupId ? String(groupById.get(String(account.groupId))?.name || '') : '';

      return {
        ...account,
        _group: groupName,
        _debit: round2(debit),
        _credit: round2(credit),
      };
    });
  }, [accounts, groups]);

  const totalDebit = rows.reduce((sum, r) => sum + Number(r._debit ?? 0), 0);
  const totalCredit = rows.reduce((sum, r) => sum + Number(r._credit ?? 0), 0);

  return (
    <div className="space-y-6">
      <h3 className="ui-t-sec">Trial Balance</h3>

      <div className="ui-surface rounded-xl shadow-sm overflow-hidden border">
        <table className="ui-table w-full">
          <thead className="ui-sunken border-b">
            <tr>
              <th className="ui-th">Account</th>
              <th className="ui-th">Group</th>
              <th className="ui-th ui-num">Debit</th>
              <th className="ui-th ui-num">Credit</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((account) => (
              <tr key={account.id} className="ui-hover-sunken">
                <td className="px-4 py-2.5 ui-col-meta">
                  <button
                    type="button"
                    onClick={() => onOpenLedger && onOpenLedger(account.id)}
                    className="font-medium text-left hover:underline"
                  >
                    {account.name}
                  </button>
                </td>
                <td className="ui-col-meta px-4 py-2.5 ui-muted">{account._group || '-'}</td>
                <td className="ui-col-amount px-4 py-2.5 text-right">
                  {account._debit > 0 ? formatMoney(account._debit, currentCompany) : '-'}
                </td>
                <td className="ui-col-amount px-4 py-2.5 text-right">
                  {account._credit > 0 ? formatMoney(account._credit, currentCompany) : '-'}
                </td>
              </tr>
            ))}
            <tr className="ui-sunken font-bold border-t-2">
              <td className="px-4 py-2.5 ui-col-meta">TOTAL</td>
              <td className="ui-col-amount px-4 py-2.5" />
              <td className="ui-money px-4 py-2.5 text-right">{formatMoney(totalDebit, currentCompany)}</td>
              <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(totalCredit, currentCompany)}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className={`p-4 rounded-lg ${Math.abs(totalDebit - totalCredit) < 0.01 ? 'bg-[rgb(var(--pos-soft))]' : 'bg-[rgb(var(--neg-soft))]'}`}>
        <p className={`font-medium ${Math.abs(totalDebit - totalCredit) < 0.01 ? 'text-[rgb(var(--pos))]' : 'text-[rgb(var(--neg))]'}`}>
          {Math.abs(totalDebit - totalCredit) < 0.01 ? '✓ Trial Balance is balanced' : '✗ Trial Balance is not balanced'}
        </p>
      </div>
    </div>
  );
};

// warehouses/activeWarehouseId are needed by the invoice, bill and note editors
// this view opens from a ledger row. They were referenced below without ever
// being props, so opening any of those editors from a ledger threw
// "warehouses is not defined" and the modal never appeared.
const LedgerView = ({
  db,
  setDb,
  currentCompany,
  ledgerId,
  onBack,
  openModal,
  warehouses = [],
  /* Carried through to the document forms opened from a row: both ask which
     branch the document belongs to, and a form handed none offers a branch
     list with nothing on it. */
  branches = [],
  activeWarehouseId = '',
}) => {
  const { can } = usePermissions();
  const LEDGER_COLUMN_DEFS = [
    { key: 'date', label: 'Date', align: 'left' },
    { key: 'particulars', label: 'Particulars', align: 'left' },
    { key: 'voucherType', label: 'Vch Type', align: 'left' },
    { key: 'voucherNo', label: 'Vch No', align: 'left' },
    { key: 'narration', label: 'Narration', align: 'left' },
    { key: 'partyName', label: 'Party', align: 'left' },
    { key: 'partyGstin', label: 'GSTIN', align: 'left' },
    { key: 'partyPan', label: 'PAN', align: 'left' },
    { key: 'partyBillingAddress', label: 'Billing Address', align: 'left' },
    { key: 'partyShippingAddress', label: 'Shipping Address', align: 'left' },
    { key: 'placeOfSupply', label: 'Place of Supply', align: 'left' },
    { key: 'itemsSummary', label: 'Items', align: 'left' },
    { key: 'reference', label: 'Ref No', align: 'left' },
    { key: 'cashBank', label: 'Cash/Bank', align: 'left' },
    { key: 'taxable', label: 'Taxable', align: 'right' },
    { key: 'cgst', label: 'CGST', align: 'right' },
    { key: 'sgst', label: 'SGST', align: 'right' },
    { key: 'igst', label: 'IGST', align: 'right' },
    { key: 'total', label: 'Total', align: 'right' },
    { key: 'debit', label: 'Debit', align: 'right' },
    { key: 'credit', label: 'Credit', align: 'right' },
    { key: 'runningBalance', label: 'Balance', align: 'right' },
  ];

  const DEFAULT_LEDGER_COLUMNS = ['date', 'particulars', 'voucherType', 'voucherNo', 'debit', 'credit', 'runningBalance'];

  const companyLedgerView =
    currentCompany?.docSettings?.ledgerView && typeof currentCompany.docSettings.ledgerView === 'object'
      ? currentCompany.docSettings.ledgerView
      : {};
  const columnsByLedgerId =
    companyLedgerView?.columnsByLedgerId && typeof companyLedgerView.columnsByLedgerId === 'object'
      ? companyLedgerView.columnsByLedgerId
      : {};

  const selectedColumnKeys = useMemo(() => {
    const raw = columnsByLedgerId?.[String(ledgerId)] || null;
    const keys = Array.isArray(raw) ? raw.map((k) => String(k || '').trim()).filter(Boolean) : [];
    return keys.length ? keys : DEFAULT_LEDGER_COLUMNS;
  }, [columnsByLedgerId, ledgerId]);

  const columnDefsByKey = useMemo(() => new Map(LEDGER_COLUMN_DEFS.map((c) => [c.key, c])), []);
  const visibleColumns = useMemo(() => {
    return selectedColumnKeys.map((k) => columnDefsByKey.get(k)).filter(Boolean);
  }, [selectedColumnKeys, columnDefsByKey]);

  const renderCell = (row, key) => {
    const r = row || {};
    const k = String(key || '').trim();

    const money = (n) => (Number(n ?? 0) ? formatMoney(Number(n ?? 0), currentCompany) : '-');

    /* The stored ISO date, read as this country writes it. Building a Date
       first parsed it as UTC midnight and rendered the day before west of
       Greenwich; the string never needed a Date at all. */
    if (k === 'date') return r?.date ? formatDateIn(r.date, currentCompany) : '-';
    if (k === 'particulars') {
      const showNarrationInline = !selectedColumnKeys.includes('narration');
      const showItemsInline = !selectedColumnKeys.includes('itemsSummary');
      return (
        <div>
          <div className="text-sm ui-fg">{r?.particulars || '-'}</div>
          {showNarrationInline && r?.narration ? <div className="text-xs ui-muted">{r.narration}</div> : null}
          {showItemsInline && r?.itemsSummary ? <div className="text-xs ui-muted">{r.itemsSummary}</div> : null}
        </div>
      );
    }
    if (k === 'voucherType') return r?.voucherType || '-';
    if (k === 'voucherNo') return r?.voucherNo || '-';
    if (k === 'narration') return r?.narration || '-';
    if (k === 'partyName') return r?.partyName || '-';
    if (k === 'partyGstin') return r?.partyGstin || '-';
    if (k === 'partyPan') return r?.partyPan || '-';
    if (k === 'partyBillingAddress') return r?.partyBillingAddress || '-';
    if (k === 'partyShippingAddress') return r?.partyShippingAddress || '-';
    if (k === 'placeOfSupply') return r?.placeOfSupply || '-';
    if (k === 'itemsSummary') return r?.itemsSummary || '-';
    if (k === 'reference') return r?.reference || '-';
    if (k === 'cashBank') return r?.cashBank || '-';

    if (['taxable', 'cgst', 'sgst', 'igst', 'total'].includes(k)) return money(r?.[k]);
    if (k === 'debit') return money(r?.debit);
    if (k === 'credit') return money(r?.credit);
    if (k === 'runningBalance') return formatMoney(Number(r?.runningBalance ?? 0), currentCompany);

    return r?.[k] !== undefined && r?.[k] !== null && String(r?.[k]).trim() ? String(r?.[k]) : '-';
  };
  // Row action will be shown via modal when a row is clicked

  const openRowActions = (row) => {
    if (!openModal) {
      const choice = window.prompt('Action: type view, edit or delete', 'view');
      const c = String(choice || '').trim().toLowerCase();
      if (c === 'view') return handleView(row);
      if (c === 'edit') return handleEdit(row);
      if (c === 'delete') return handleDelete(row);
      return;
    }

    openModal(
      <div className="space-y-4">
        <div className="text-sm ui-muted">Choose action for this entry.</div>
        <div className="flex flex-col">
          <button type="button" onClick={() => { openModal(null); handleView(row); }} className="text-left px-3 py-2 ui-hover-sunken">View</button>
          <button type="button" onClick={() => { openModal(null); handleEdit(row); }} className="text-left px-3 py-2 ui-hover-sunken">Edit</button>
          <button type="button" onClick={() => { openModal(null); handleDelete(row); }} className="text-left px-3 py-2 ui-hover-sunken text-[rgb(var(--neg))]">Delete</button>
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={() => openModal(null)} className="ui-btn ui-btn-secondary">Close</button>
        </div>
      </div>
    );
  };

  const handleView = (row) => {
    if (!openModal) return notify.error('No modal handler available');
    const { document, collection } = statementSource(db, currentCompany.id, row);
    const type = { invoices: 'invoice', bills: 'bill', expenses: 'expense', creditNotes: 'creditNote', debitNotes: 'debitNote', payments: String(document?.direction).toLowerCase() === 'in' ? 'receipt' : 'payment' }[collection];
    if (document && collection === 'invoices') return openModal(<InvoiceDetailPage invoice={document} db={db} currentCompany={currentCompany} onBack={() => openModal(null)} />, { title: document.number || 'Invoice', maxWidthClass: 'max-w-6xl' });
    if (document && type) return openModal(<TransactionDetailPage document={document} documentType={type} db={db} setDb={setDb} currentCompany={currentCompany} onBack={() => openModal(null)} />, { title: document.number || 'Entry details', maxWidthClass: 'max-w-6xl' });
    if (document && collection === 'journalEntries') return openModal(<JournalEntryDetail entry={document} db={db} company={currentCompany} onBack={() => openModal(null)} />, { title: document.number || 'Journal entry' });
    openModal(
      <div className="space-y-4">
        <h4 className="ui-t-sec">Entry details</h4>
        <div className="text-sm ui-fg">
          <pre className="whitespace-pre-wrap text-xs">{JSON.stringify(row, null, 2)}</pre>
        </div>
        <div className="flex justify-end">
          <button type="button" onClick={() => openModal(null)} className="ui-btn ui-btn-secondary">
            Close
          </button>
        </div>
      </div>
    );
  };

  const handleEdit = (row) => {
    const meta = row?.meta || {};
    const key = String(meta.voucherKey || '').trim();
    const id = meta.voucherId ?? meta.voucherId;
    if (!key || !id) {
      // If underlying voucher is not available, open a generic row editor that allows
      // editing the ledger row or creating a journal entry.
      if (!openModal) {
        const txt = window.prompt('Edit entry JSON', JSON.stringify(row || {}, null, 2));
        if (!txt) return;
        try {
          const parsed = JSON.parse(txt);
          // try to create a journal entry from parsed
          const debit = Number(parsed.debit || parsed.amount || 0);
          const credit = Number(parsed.credit || 0);
          const date = parsed.date || new Date().toISOString().slice(0, 10);
          const narration = parsed.particulars || parsed.narration || 'Edited entry';
          const nextId = ((Array.isArray(db.journalEntries) ? db.journalEntries : []).reduce((m, x) => Math.max(m, Number(x?.id || 0)), 0) || 0) + 1;
          const branchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
          if (!branchId) { notify.error('Select a location before saving an entry.'); return; }
          const je = { id: nextId, companyId: currentCompany.id, branchId, date, narration, lines: [{ accountId: String(ledgerId), debit, credit }], createdAt: new Date().toISOString() };
          setDb((prev) => ({ ...prev, journalEntries: [...(Array.isArray(prev.journalEntries) ? prev.journalEntries : []), je] }));
        } catch {
          notify.error('Invalid JSON');
        }
        return;
      }
      const GenericRowEditor = ({ initial, onClose }) => {
        const [useForm, setUseForm] = useState(true);
        const [txt, setTxt] = useState(JSON.stringify(initial || {}, null, 2));
        const [form, setForm] = useState({
          date: initial?.date || new Date().toISOString().slice(0, 10),
          particulars: initial?.particulars || initial?.narration || '',
          debit: initial?.debit ?? 0,
          credit: initial?.credit ?? 0,
        });

        const save = () => {
          try {
            let parsed = null;
            if (useForm) {
              parsed = { ...initial, date: form.date, particulars: form.particulars, debit: Number(form.debit || 0), credit: Number(form.credit || 0) };
            } else {
              parsed = JSON.parse(txt);
            }

            // If parsed contains voucherKey/listKey/id then update that voucher
            const pKey = String(parsed?.meta?.voucherKey || parsed?.voucherKey || '').trim();
            const pId = parsed?.meta?.voucherId ?? parsed?.voucherId;
            const def = pKey ? getVoucherDef(pKey) : null;
            const listKey = def?.listKey || null;
            if (listKey && pId) {
              setDb((prev) => {
                const next = { ...prev };
                next[listKey] = (prev[listKey] || []).map((it) => (String(it?.id) === String(pId) ? { ...it, ...parsed } : it));
                return next;
              });
              onClose && onClose();
              return;
            }

            // Otherwise create a journal entry representing this row
            const debit = Number(parsed.debit || parsed.amount || 0);
            const credit = Number(parsed.credit || 0);
            const date = parsed.date || new Date().toISOString().slice(0, 10);
            const narration = parsed.particulars || parsed.narration || 'Edited entry';
            const nextId = ((Array.isArray(db.journalEntries) ? db.journalEntries : []).reduce((m, x) => Math.max(m, Number(x?.id || 0)), 0) || 0) + 1;
            const branchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
            if (!branchId) { notify.error('Select a location before saving an entry.'); return; }
            const je = { id: nextId, companyId: currentCompany.id, branchId, date, narration, lines: [{ accountId: String(ledgerId), debit, credit }], createdAt: new Date().toISOString() };
            setDb((prev) => ({ ...prev, journalEntries: [...(Array.isArray(prev.journalEntries) ? prev.journalEntries : []), je] }));
            onClose && onClose();
          } catch (e) {
            notify.error('Invalid JSON: ' + e.message);
          }
        };

        return (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div className="text-sm ui-muted">Edit entry — simple form or JSON.</div>
              <div>
                <label className="text-xs ui-muted mr-2">Raw JSON</label>
                <input type="checkbox" checked={!useForm} onChange={() => setUseForm((v) => !v)} />
              </div>
            </div>
            {useForm ? (
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="ui-label">Date</label>
                  <input type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Particulars</label>
                  <input value={form.particulars} onChange={(e) => setForm((p) => ({ ...p, particulars: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Debit</label>
                  <input value={form.debit} onChange={(e) => setForm((p) => ({ ...p, debit: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Credit</label>
                  <input value={form.credit} onChange={(e) => setForm((p) => ({ ...p, credit: e.target.value }))} className="ui-input w-full" />
                </div>
              </div>
            ) : (
              <textarea value={txt} onChange={(e) => setTxt(e.target.value)} className="ui-input w-full h-64 p-2 text-xs font-mono" />
            )}
            <div className="flex gap-2">
              <button type="button" onClick={() => { onClose && onClose(); }} className="ui-btn ui-btn-secondary">Cancel</button>
              <button type="button" onClick={save} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">Save</button>
            </div>
          </div>
        );
      };

      openModal(<GenericRowEditor initial={row} onClose={() => openModal(null)} />);
      return;
    }
    const def = getVoucherDef(key);
    const listKey = def?.listKey || null;

    // If a dedicated form component exists, use it.
    if (key === 'invoice') {
      const inv = (Array.isArray(db.invoices) ? db.invoices : []).find((x) => String(x?.id) === String(id));
      openModal(
        <InvoiceForm
          db={db}
          setDb={setDb}
          currentCompany={currentCompany}
          initialData={inv}
          warehouses={warehouses}
          branches={branches}
          defaultWarehouseId={activeWarehouseId}
          onClose={() => openModal(null)}
        />
      );
      return;
    }
    if (key === 'bill') {
      const b = (Array.isArray(db.bills) ? db.bills : []).find((x) => String(x?.id) === String(id));
      openModal(
        <BillForm
          db={db}
          setDb={setDb}
          currentCompany={currentCompany}
          initialData={b}
          warehouses={warehouses}
          branches={branches}
          defaultWarehouseId={activeWarehouseId}
          onClose={() => openModal(null)}
        />
      );
      return;
    }
    if (key === 'creditNote') {
      const cn = (Array.isArray(db.creditNotes) ? db.creditNotes : []).find((x) => String(x?.id) === String(id));
      openModal(
        <CreditNoteForm
          db={db}
          setDb={setDb}
          currentCompany={currentCompany}
          initialData={cn}
          warehouses={warehouses}
          defaultWarehouseId={activeWarehouseId}
          onClose={() => openModal(null)}
        />
      );
      return;
    }
    if (key === 'debitNote') {
      const dn = (Array.isArray(db.debitNotes) ? db.debitNotes : []).find((x) => String(x?.id) === String(id));
      openModal(
        <DebitNoteForm
          db={db}
          setDb={setDb}
          currentCompany={currentCompany}
          initialData={dn}
          warehouses={warehouses}
          branches={branches}
          defaultWarehouseId={activeWarehouseId}
          onClose={() => openModal(null)}
        />
      );
      return;
    }
    if (key === 'estimate') {
      const est = (Array.isArray(db.estimates) ? db.estimates : []).find((x) => String(x?.id) === String(id));
      openModal(<EstimateForm db={db} setDb={setDb} currentCompany={currentCompany} initialData={est} onClose={() => openModal(null)} />);
      return;
    }
    if (key === 'purchaseOrder') {
      const po = (Array.isArray(db.purchaseOrders) ? db.purchaseOrders : []).find((x) => String(x?.id) === String(id));
      openModal(<PurchaseOrderForm db={db} setDb={setDb} currentCompany={currentCompany} initialData={po} onClose={() => openModal(null)} />);
      return;
    }
    if (key === 'expense') {
      const ex = (Array.isArray(db.expenses) ? db.expenses : []).find((x) => String(x?.id) === String(id));
      openModal(<ExpenseForm db={db} setDb={setDb} currentCompany={currentCompany} branches={branches} openModal={openModal} onClose={() => openModal(null)} initialData={ex} />);
      return;
    }
    if (key === 'journalEntry') {
      if (!can('ACCOUNTING::Journal Entries::CREATE') || !can('ACCOUNTING::Journal Entries::EDIT')) {
        handleView(row);
        return;
      }
      const je = (Array.isArray(db.journalEntries) ? db.journalEntries : []).find((x) => String(x?.id) === String(id));
      openModal(<JournalEntryForm db={db} setDb={setDb} currentCompany={currentCompany} branches={branches} initialData={je} onClose={() => openModal(null)} />);
      return;
    }

    // Generic editor fallback: edit raw JSON for any voucher list
    if (listKey && Array.isArray(db[listKey])) {
      const existing = db[listKey].find((x) => String(x?.id) === String(id)) || null;
      const GenericVoucherEditor = ({ initial, onClose }) => {
        const [useForm, setUseForm] = useState(true);
        const [txt, setTxt] = useState(JSON.stringify(initial || {}, null, 2));
        const [form, setForm] = useState({
          date: initial?.date || initial?.issueDate || '',
          number: initial?.number || initial?.voucherNo || '',
          total: initial?.total ?? initial?.amount ?? initial?.grandTotal ?? '',
        });

        const save = () => {
          try {
            let parsed = null;
            if (useForm) {
              parsed = { ...initial, date: form.date, number: form.number };
              if (form.total !== undefined && form.total !== '') parsed.total = Number(form.total);
            } else {
              parsed = JSON.parse(txt);
            }
            setDb((prev) => {
              const next = { ...prev };
              next[listKey] = (prev[listKey] || []).map((it) => (String(it?.id) === String(id) ? parsed : it));
              return next;
            });
            onClose && onClose();
          } catch (e) {
            notify.error('Invalid JSON: ' + e.message);
          }
        };

        return (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div className="text-sm ui-muted">Edit voucher — simple form or JSON.</div>
              <div>
                <label className="text-xs ui-muted mr-2">Raw JSON</label>
                <input type="checkbox" checked={!useForm} onChange={() => setUseForm((v) => !v)} />
              </div>
            </div>
            {useForm ? (
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="ui-label">Date</label>
                  <input type="date" value={form.date} onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Number</label>
                  <input value={form.number} onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Total</label>
                  <input value={form.total} onChange={(e) => setForm((p) => ({ ...p, total: e.target.value }))} className="ui-input w-full" />
                </div>
              </div>
            ) : (
              <textarea value={txt} onChange={(e) => setTxt(e.target.value)} className="ui-input w-full h-64 p-2 text-xs font-mono" />
            )}
            <div className="flex gap-2">
              <button type="button" onClick={() => { onClose && onClose(); }} className="ui-btn ui-btn-secondary">Cancel</button>
              <button type="button" onClick={save} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">Save</button>
            </div>
          </div>
        );
      };

      openModal(<GenericVoucherEditor initial={existing} onClose={() => openModal(null)} />);
      return;
    }

    // fallback: view details
    handleView(row);
  };

  const handleDelete = async (row) => {
    const meta = row?.meta || {};
    const key = String(meta.voucherKey || '').trim();
    const id = meta.voucherId ?? meta.voucherId;
    if (!key || !id) return notify.error('Cannot delete this entry');
    const ok = await confirmDialog({ title: 'Please confirm', message: 'Delete this voucher? This action cannot be undone.', confirmLabel: 'Yes, continue' });
    if (!ok) return;

    const def = getVoucherDef(key);
    const listKey = def?.listKey || null;
    if (!listKey) return notify.error('Delete not supported for this voucher type');

    setDb((prev) => {
      const next = { ...prev };
      const deleted = (Array.isArray(prev[listKey]) ? prev[listKey] : []).find((x) => String(x?.id) === String(id)) || null;
      next[listKey] = (Array.isArray(prev[listKey]) ? prev[listKey] : []).filter((x) => String(x?.id) !== String(id));
      // show undo modal
      setTimeout(() => {
        if (!openModal) return;
        openModal(
          <div className="space-y-4">
            <div className="text-sm ui-fg">Deleted voucher.</div>
            <div className="flex gap-2">
              <button type="button" onClick={() => openModal(null)} className="ui-btn ui-btn-secondary">Close</button>
              <button type="button" onClick={() => {
                // restore
                setDb((prev2) => {
                  const next2 = { ...prev2 };
                  next2[listKey] = [...(Array.isArray(prev2[listKey]) ? prev2[listKey] : []), deleted].filter(Boolean);
                  return next2;
                });
                openModal(null);
              }} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">Undo</button>
            </div>
          </div>
        );
      }, 50);
      return next;
    });
  };
  const statement = useMemo(() => {
    return buildLedgerStatement(db, currentCompany.id, ledgerId);
  }, [db, currentCompany.id, ledgerId]);

  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [expandedGroups, setExpandedGroups] = useState(new Set());
  // persist expanded groups per ledger in localStorage
  useEffect(() => {
    try {
      const key = `ledger_expanded_${String(ledgerId || '')}`;
      const raw = localStorage.getItem(key);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) setExpandedGroups(new Set(arr));
      }
    } catch {
      // ignore
    }
  }, [ledgerId]);

  useEffect(() => {
    try {
      const key = `ledger_expanded_${String(ledgerId || '')}`;
      localStorage.setItem(key, JSON.stringify(Array.from(expandedGroups)));
    } catch {
      // ignore
    }
  }, [expandedGroups, ledgerId]);

  const account = statement?.account || null;
  const rows = Array.isArray(statement?.rows) ? statement.rows : [];
  const opening = Number(statement?.openingBalance ?? 0);

  // Apply period filter (from/to) to the rows while keeping running balances computed earlier
  const filteredRows = useMemo(() => {
    if (!filterFrom && !filterTo) return rows;
    const f = filterFrom ? new Date(filterFrom) : null;
    const t = filterTo ? new Date(filterTo) : null;
    if ((f && Number.isNaN(f.getTime())) || (t && Number.isNaN(t.getTime()))) return rows;
    return rows.filter((r) => {
      if (!r?.date) return false;
      const d = new Date(r.date);
      if (Number.isNaN(d.getTime())) return false;
      if (f && d.getTime() < f.getTime()) return false;
      if (t && d.getTime() > t.getTime()) return false;
      return true;
    });
  }, [rows, filterFrom, filterTo]);

  // Opening balance to show for the filtered view should be the running balance just before the first filtered row
  const openingForFiltered = useMemo(() => {
    if (!filterFrom) return opening;
    const from = new Date(filterFrom).getTime();
    // A period without movements still carries the previous closing balance.
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (rows[i].date && new Date(rows[i].date).getTime() < from) {
        return Number(rows[i].runningBalance ?? opening);
      }
    }
    return opening;
  }, [filterFrom, rows, opening]);

  // Must sit above the `!account` early return below: a hook skipped on the
  // "ledger not found" render changes the hook order, and React then throws
  // "rendered fewer hooks than expected" as soon as a ledger does resolve.
  const periodLabel = useMemo(() => {
    if (!filterFrom && !filterTo) return 'Period';
    /* `formatDateIn` is total — it hands back whatever it cannot parse — so the
       try/catch that guarded `new Date()` has nothing left to catch. */
    const fmt = (s) => (s ? formatDateIn(s, currentCompany) : '');
    if (filterFrom && filterTo) return `${fmt(filterFrom)} → ${fmt(filterTo)}`;
    if (filterFrom) return `From ${fmt(filterFrom)}`;
    return `To ${fmt(filterTo)}`;
  }, [filterFrom, filterTo]);

  if (!account) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <h3 className="ui-t-sec">Ledger</h3>
          <button type="button" onClick={onBack} className="ui-btn ui-btn-secondary">
            Back
          </button>
        </div>
        <div className="ui-surface border rounded-xl p-6 text-sm ui-muted">Ledger not found.</div>
      </div>
    );
  }

  // Use filtered rows (date filter applied) for display, totals and exports/print
  const displayRows = filteredRows;
  const totalDebit = displayRows.reduce((s, r) => s + Number(r?.debit ?? 0), 0);
  const totalCredit = displayRows.reduce((s, r) => s + Number(r?.credit ?? 0), 0);

  const closingForFiltered = displayRows.length ? Number(displayRows[displayRows.length - 1]?.runningBalance ?? 0) : openingForFiltered;
  const companyProfile = currentCompany?.profile?.companySettings || {};
  const companyAddressForLedger = [
    currentCompany?.address || companyProfile.regAddress1,
    companyProfile.regAddress2,
    currentCompany?.city || companyProfile.regCity,
    currentCompany?.state || companyProfile.regStateName,
    currentCompany?.pincode || companyProfile.regPincode,
    currentCompany?.country || companyProfile.regCountry,
  ].map((value) => String(value || '').trim()).filter(Boolean).join(', ');
  const ledgerPeriodFrom = filterFrom || displayRows[0]?.date || '';
  const ledgerPeriodTo = filterTo || displayRows.at(-1)?.date || '';

  const doExport = (format) => {
    const payload = {
      companyName: companyProfile.legalName || currentCompany?.name || '',
      companyAddress: companyAddressForLedger,
      ledgerName: account?.name || '',
      periodFrom: ledgerPeriodFrom,
      periodTo: ledgerPeriodTo,
      openingBalance: openingForFiltered,
      closingBalance: closingForFiltered,
      rows: displayRows,
      columns: visibleColumns.map((c) => ({ key: c.key, label: c.label })),
    };

    if (format === 'pdf') {
      exportLedgerToPdf({ ...payload, fileName: `${account?.name || 'ledger'}.pdf` });
    } else if (format === 'excel') {
      exportLedgerToExcel({ ...payload, fileName: `${account?.name || 'ledger'}.xlsx` });
    }
  };

  const openExportChooser = () => {
    if (!openModal) {
      const choice = window.prompt('Export format: type PDF or Excel', 'PDF');
      const c = String(choice || '').trim().toLowerCase();
      if (c === 'pdf') doExport('pdf');
      else if (c === 'excel' || c === 'xlsx') doExport('excel');
      return;
    }

    openModal(
      <div className="space-y-4">
        <div className="text-sm ui-muted">Choose export format for this ledger.</div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => {
              openModal(null);
              doExport('pdf');
            }}
            className="px-4 py-2 rounded-lg ui-btn ui-btn-primary"
          >
            PDF
          </button>
          <button
            type="button"
            onClick={() => {
              openModal(null);
              doExport('excel');
            }}
            className="ui-btn ui-btn-secondary"
          >
            Excel
          </button>
          <button
            type="button"
            onClick={() => openModal(null)}
            className="ml-auto ui-btn ui-btn-secondary"
          >
            Cancel
          </button>
        </div>
      </div>,
      { title: 'Export Ledger', maxWidthClass: 'max-w-md' }
    );
  };

  const openPeriodModal = () => {
    if (!openModal) {
      const from = window.prompt('From date (YYYY-MM-DD)', filterFrom || '');
      const to = window.prompt('To date (YYYY-MM-DD)', filterTo || '');
      if (from !== null) setFilterFrom(String(from || ''));
      if (to !== null) setFilterTo(String(to || ''));
      return;
    }

    const PeriodModal = () => {
      const [draftFrom, setDraftFrom] = useState(filterFrom || '');
      const [draftTo, setDraftTo] = useState(filterTo || '');

      return (
        <div className="space-y-6">
          <div className="text-sm ui-muted">Select period for ledger entries.</div>
          <div className="flex gap-2">
            <div className="flex-1">
              <label className="ui-label">From</label>
              <input type="date" value={draftFrom} onChange={(e) => setDraftFrom(e.target.value)} className="ui-input w-full" />
            </div>
            <div className="flex-1">
              <label className="ui-label">To</label>
              <input type="date" value={draftTo} onChange={(e) => setDraftTo(e.target.value)} className="ui-input w-full" />
            </div>
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={() => openModal(null)} className="ui-btn ui-btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setFilterFrom(draftFrom);
                setFilterTo(draftTo);
                openModal(null);
              }}
              className="px-4 py-2 rounded-lg ui-btn ui-btn-primary"
            >
              Apply
            </button>
            <button
              type="button"
              onClick={() => {
                setDraftFrom('');
                setDraftTo('');
                setFilterFrom('');
                setFilterTo('');
                openModal(null);
              }}
              className="ml-auto ui-btn ui-btn-secondary"
            >
              Clear
            </button>
          </div>
        </div>
      );
    };

    openModal(<PeriodModal />, { title: 'Period', maxWidthClass: 'max-w-md' });
  };

  return (
    <div className="ledger-statement-page space-y-3 px-3 py-2">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b ui-border-c pb-2">
        <div>
          <div className="text-sm font-semibold">{companyProfile.legalName || currentCompany?.name || 'Company'}</div>
          {companyAddressForLedger ? <div className="mt-0.5 text-xs ui-muted">{companyAddressForLedger}</div> : null}
          <h3 className="ui-t-sec mt-2">Ledger Statement of {account.name}</h3>
          <div className="mt-0.5 text-xs ui-muted">Period: {ledgerPeriodFrom ? formatDateIn(ledgerPeriodFrom, currentCompany) : 'Beginning'} to {ledgerPeriodTo ? formatDateIn(ledgerPeriodTo, currentCompany) : formatDateIn(localDateIso(), currentCompany)}</div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={onBack} className="ui-btn ui-btn-secondary ui-btn-sm">
            Back
          </button>
          <button
            type="button"
            onClick={openPeriodModal}
            className="ui-btn ui-btn-secondary ui-btn-sm"
            title="Select period"
          >
            {periodLabel}
          </button>

          <button
            type="button"
            onClick={openExportChooser}
            className="ui-btn ui-btn-secondary ui-btn-sm"
          >
            <Download size={14} /> Export
          </button>

          <button
            type="button"
            onClick={() =>
              printLedger({
                companyName: companyProfile.legalName || currentCompany?.name || '',
                companyAddress: companyAddressForLedger,
                ledgerName: account?.name || '',
                periodFrom: ledgerPeriodFrom,
                periodTo: ledgerPeriodTo,
                openingBalance: openingForFiltered,
                closingBalance: closingForFiltered,
                rows: displayRows,
                columns: visibleColumns.map((c) => ({ key: c.key, label: c.label })),
              })
            }
            className="ui-btn ui-btn-secondary ui-btn-sm"
          >
            Print
          </button>
        </div>
      </div>

      <div className="ui-surface rounded-xl shadow-sm overflow-hidden border">
        <table className="ui-table w-full">
          <thead className="ui-sunken border-b">
            <tr>
              {visibleColumns.map((c) => (
                <th
                  key={c.key}
                  className={`px-4 py-3 text-xs font-medium ui-muted uppercase ${c.align === 'right' ? 'text-right' : 'text-left'}`}
                >
                  {c.label}
                </th>
              ))}
              {/* actions moved to row click modal */}
            </tr>
          </thead>
          <tbody className="divide-y">
            <tr className="ui-sunken">
              {visibleColumns.map((c) => {
                let content = '-';
                if (c.key === 'particulars') content = 'Opening Balance';
                if (c.key === 'runningBalance') content = formatMoney(openingForFiltered, currentCompany);
                return (
                  <td
                    key={c.key}
                    className={`px-4 py-3 text-sm ${c.align === 'right' ? 'text-right' : 'text-left'} ui-muted`}
                  >
                    {content}
                  </td>
                );
              })}
            </tr>
            {(() => {
              // Group ledger rows by voucher number (Vch No) primarily, with voucher type as context.
              // Fallback to meta.voucherKey:voucherId when voucherNo is missing.
              const groupsMap = new Map();
              displayRows.forEach((r, i) => {
                const meta = r?.meta || {};
                const vno = r?.voucherNo ? String(r.voucherNo).trim() : (meta.voucherNo ? String(meta.voucherNo).trim() : '');
                const vtype = r?.voucherType ? String(r.voucherType).trim() : (meta.voucherType ? String(meta.voucherType).trim() : '');
                let key;
                if (vno) key = `${vtype || 'v'}:${vno}`;
                else key = `${String(meta.voucherKey || 'row')}:${String(meta.voucherId ?? meta.reference ?? i)}`;
                if (!groupsMap.has(key)) groupsMap.set(key, []);
                groupsMap.get(key).push(r);
              });

              const groups = Array.from(groupsMap.entries()).map(([key, rows]) => {
                // Choose a representative row for the summary: pick the row with largest absolute amount (debit-credit)
                const representative = rows.reduce((best, x) => {
                  if (!best) return x;
                  const valX = Math.abs(Number(x.debit || 0) - Number(x.credit || 0));
                  const valBest = Math.abs(Number(best.debit || 0) - Number(best.credit || 0));
                  return valX > valBest ? x : best;
                }, rows[0]);
                const last = rows[rows.length - 1];
                const debit = rows.reduce((s, x) => s + Number(x.debit || 0), 0);
                const credit = rows.reduce((s, x) => s + Number(x.credit || 0), 0);
                return {
                  key,
                  rows,
                  date: representative?.date || rows[0]?.date,
                  particulars: representative?.particulars || rows[0]?.particulars,
                  voucherType: representative?.voucherType || rows[0]?.voucherType,
                  voucherNo: representative?.voucherNo || rows[0]?.voucherNo,
                  debit,
                  credit,
                  runningBalance: last.runningBalance,
                  meta: representative?.meta || rows[0]?.meta || {},
                };
              });

              return groups.map((g) => {
                const isExpanded = expandedGroups.has(g.key);
                return (
                  <React.Fragment key={g.key}>
                    <tr
                      className="ui-hover-sunken cursor-pointer"
                      onClick={() => {
                        const next = new Set(expandedGroups);
                        if (next.has(g.key)) next.delete(g.key);
                        else next.add(g.key);
                        setExpandedGroups(next);
                      }}
                      onDoubleClick={() => openRowActions(g.rows[0])}
                    >
                      {visibleColumns.map((c) => {
                        let content = '-';
                        if (c.key === 'date') content = g.date || '-';
                        else if (c.key === 'particulars') {
                          const party = g.particulars || '';
                          content = (
                            <div className="flex items-center gap-2">
                              <span className="text-xs px-2 py-1 rounded-lg border ui-surface ui-muted" aria-hidden>
                                {isExpanded ? '▾' : '▸'}
                              </span>
                              <div className="truncate">{party}</div>
                            </div>
                          );
                        } else if (c.key === 'voucherType') content = `${g.voucherType || ''}`;
                        else if (c.key === 'debit') content = formatMoney(g.debit || 0, currentCompany);
                        else if (c.key === 'credit') content = formatMoney(g.credit || 0, currentCompany);
                        else if (c.key === 'runningBalance') content = formatMoney(Number(g.runningBalance ?? 0), currentCompany);
                        else content = renderCell(g.rows[0], c.key);

                        return (
                          <td key={c.key} className={`px-4 py-3 ${c.align === 'right' ? 'text-right' : 'text-left'} text-sm ui-fg`}>
                            {content}
                          </td>
                        );
                      })}
                    </tr>
                    {isExpanded && (() => {
                      // Aggregate expanded rows by particulars so each account (Sales/CGST/SGST etc.) shows once
                      const aggMap = new Map();
                      g.rows.forEach((r) => {
                        const key = String(r.detailParticulars || r.particulars || (r.meta && (r.meta.accountName || r.meta.account)) || 'line').trim();
                        if (!aggMap.has(key)) aggMap.set(key, []);
                        aggMap.get(key).push(r);
                      });

                      const aggs = Array.from(aggMap.entries()).map(([particulars, rows]) => {
                        const rep = rows[0];
                        const debit = rows.reduce((s, x) => s + Number(x.debit || 0), 0);
                        const credit = rows.reduce((s, x) => s + Number(x.credit || 0), 0);
                        const runningBalance = rows[rows.length - 1]?.runningBalance ?? rep.runningBalance ?? null;
                        return { particulars, rows, rep, debit, credit, runningBalance };
                      });

                      return aggs.map((a, ai) => (
                        <tr key={`${g.key}:agg:${ai}`} className="ui-sunken" data-entering="true">
                          {visibleColumns.map((c) => {
                            if (c.key === 'particulars') {
                              return (
                                <td key={c.key} className={`px-4 py-2 ${c.align === 'right' ? 'text-right' : 'text-left'} text-sm ui-muted pl-6`}>
                                  <div>{a.particulars}</div>
                                </td>
                              );
                            }

                            if (c.key === 'debit') {
                              return (
                                <td key={c.key} className={`ui-money px-4 py-2 text-sm ui-muted text-right`}>{formatMoney(a.debit || 0, currentCompany)}</td>
                              );
                            }

                            if (c.key === 'credit') {
                              return (
                                <td key={c.key} className={`ui-money px-4 py-2 text-sm ui-muted text-right`}>{formatMoney(a.credit || 0, currentCompany)}</td>
                              );
                            }

                            if (c.key === 'runningBalance') {
                              return (
                                <td key={c.key} className={`ui-money px-4 py-2 text-sm ui-muted text-right`}>{a.runningBalance != null ? formatMoney(Number(a.runningBalance), currentCompany) : '-'}</td>
                              );
                            }

                            // For other columns, prefer representative row but strip item/narration details
                            const repRow = { ...(a.rep || {}), itemsSummary: undefined, narration: undefined };
                            return (
                              <td key={c.key} className={`px-4 py-2 ${c.align === 'right' ? 'text-right' : 'text-left'} text-sm ui-muted pl-6`}>
                                {renderCell(repRow, c.key)}
                              </td>
                            );
                          })}
                        </tr>
                      ));
                    })()}
                  </React.Fragment>
                );
              });
            })()}
            <tr className="ui-sunken font-medium border-t-2">
              {visibleColumns.map((c, idx) => {
                if (c.key === 'debit') {
                  return (
                    <td key={c.key} className="ui-col-amount px-4 py-3 text-right">
                      {formatMoney(totalDebit, currentCompany)}
                    </td>
                  );
                }
                if (c.key === 'credit') {
                  return (
                    <td key={c.key} className="ui-col-amount px-4 py-3 text-right">
                      {formatMoney(totalCredit, currentCompany)}
                    </td>
                  );
                }
                if (c.key === 'runningBalance') {
                  return (
                    <td key={c.key} className="ui-col-amount px-4 py-3 text-right">
                      {formatMoney(closingForFiltered, currentCompany)}
                    </td>
                  );
                }
                if (idx === 0) {
                  return (
                    <td key={c.key} className="ui-col-meta px-4 py-3">
                      TOTAL
                    </td>
                  );
                }
                return <td key={c.key} className={`px-4 py-3 ${c.align === 'right' ? 'text-right' : 'text-left'}`} />;
              })}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

const AccountingOverview = () => {
  return (
    <div className="ui-surface rounded-xl shadow-sm p-6 border">
      <h3 className="ui-t-sec mb-4">Accounting Module</h3>
      <p className="ui-muted">Select a sub-module from the sidebar</p>
    </div>
  );
};

const BalanceSheet = ({ db, currentCompany, onOpenLedger }) => {
  const accounts = db.chartOfAccounts.filter((a) => a.companyId === currentCompany.id);
  const groups = (Array.isArray(db.accountGroups) ? db.accountGroups : []).filter((g) => g.companyId === currentCompany.id);
  const types = (Array.isArray(db.accountTypes) ? db.accountTypes : []).filter((t) => t.companyId === currentCompany.id);

  const typeById = useMemo(() => {
    const m = new Map();
    for (const t of types) m.set(String(t.id), t);
    return m;
  }, [db.accountTypes, currentCompany.id]);

  const groupById = useMemo(() => {
    const m = new Map();
    for (const g of groups) m.set(String(g.id), g);
    return m;
  }, [db.accountGroups, currentCompany.id]);

  const withDerived = useMemo(() => {
    return accounts.map((a) => {
      const group = a?.groupId ? groupById.get(String(a.groupId)) : null;
      const typeRow = group?.typeId ? typeById.get(String(group.typeId)) : null;
      const derivedMain = String(typeRow?.main || a?.main || '').trim() || (['Income', 'Expense'].includes(String(a?.type || '').trim()) ? 'P&L' : 'Balance Sheet');
      const derivedClass = String(typeRow?.accountClass || a?.type || '').trim();
      return {
        ...a,
        _derivedMain: derivedMain,
        _derivedClass: derivedClass,
      };
    });
  }, [accounts, groupById, typeById]);

  const balanceSheetAccounts = withDerived.filter((a) => String(a._derivedMain || '').trim() === 'Balance Sheet');
  const pnlAccounts = withDerived.filter((a) => String(a._derivedMain || '').trim() === 'P&L');

  const assets = balanceSheetAccounts.filter((a) => a._derivedClass === 'Asset').reduce((sum, a) => sum + Number(a.balance || 0), 0);
  const liabilities = balanceSheetAccounts.filter((a) => a._derivedClass === 'Liability').reduce((sum, a) => sum + Number(a.balance || 0), 0);
  const equity = balanceSheetAccounts.filter((a) => a._derivedClass === 'Equity').reduce((sum, a) => sum + Number(a.balance || 0), 0);
  const income = pnlAccounts.filter((a) => a._derivedClass === 'Income').reduce((sum, a) => sum + Number(a.balance || 0), 0);
  const expenses = pnlAccounts.filter((a) => a._derivedClass === 'Expense').reduce((sum, a) => sum + Number(a.balance || 0), 0);
  const netProfit = income - expenses;

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="ui-t-sec">Balance Sheet</h3>
        <button className="flex items-center gap-2 px-4 py-2 border rounded-lg ui-hover-sunken">
          <Download size={16} /> Export PDF
        </button>
      </div>

      <div className="ui-surface rounded-xl shadow-sm p-6 border">
        <div className="text-center mb-6">
          <h4 className="ui-t-sec">{currentCompany.name}</h4>
          <p className="text-sm ui-muted">Balance Sheet</p>
          <p className="text-sm ui-muted">As of {formatDateIn(localDateIso(), currentCompany)}</p>
        </div>

        <div className="grid grid-cols-2 gap-8">
          <div>
            <h5 className="font-bold ui-fg mb-3">ASSETS</h5>
            {balanceSheetAccounts
              .filter((a) => a._derivedClass === 'Asset')
              .map((account) => (
                <div key={account.id} className="flex justify-between py-1 pl-4">
                  <button type="button" onClick={() => onOpenLedger && onOpenLedger(account.id)} className="ui-muted text-left hover:underline">
                    {account.name}
                  </button>
                  <span className="ui-money">{formatMoney(account.balance || 0, currentCompany)}</span>
                </div>
              ))}
            <div className="flex justify-between font-semibold border-t mt-2 pt-2">
              <span>Total Assets</span>
              <span className="ui-money">{formatMoney(assets, currentCompany)}</span>
            </div>
          </div>

          <div>
            <div className="mb-6">
              <h5 className="font-bold ui-fg mb-3">LIABILITIES</h5>
              {balanceSheetAccounts
                .filter((a) => a._derivedClass === 'Liability')
                .map((account) => (
                  <div key={account.id} className="flex justify-between py-1 pl-4">
                    <button type="button" onClick={() => onOpenLedger && onOpenLedger(account.id)} className="ui-muted text-left hover:underline">
                      {account.name}
                    </button>
                    <span className="ui-money">{formatMoney(account.balance || 0, currentCompany)}</span>
                  </div>
                ))}
              <div className="flex justify-between font-semibold border-t mt-2 pt-2">
                <span>Total Liabilities</span>
                <span className="ui-money">{formatMoney(liabilities, currentCompany)}</span>
              </div>
            </div>

            <div>
              <h5 className="font-bold ui-fg mb-3">EQUITY</h5>
              {balanceSheetAccounts
                .filter((a) => a._derivedClass === 'Equity')
                .map((account) => (
                  <div key={account.id} className="flex justify-between py-1 pl-4">
                    <button type="button" onClick={() => onOpenLedger && onOpenLedger(account.id)} className="ui-muted text-left hover:underline">
                      {account.name}
                    </button>
                    <span className="ui-money">{formatMoney(account.balance || 0, currentCompany)}</span>
                  </div>
                ))}
              <div className="flex justify-between py-1 pl-4">
                <span className="ui-muted">Current Year Profit / (Loss)</span>
                <span className={netProfit >= 0 ? 'text-[rgb(var(--pos))]' : 'text-[rgb(var(--neg))]'}>
                  {formatMoney(netProfit, currentCompany)}
                </span>
              </div>
              <div className="flex justify-between font-semibold border-t mt-2 pt-2">
                <span>Total Equity</span>
                <span className="ui-money">{formatMoney(equity + netProfit, currentCompany)}</span>
              </div>
            </div>

            <div className="ui-total-row border-t-2 mt-4 pt-2">
              <span>Total Liabilities & Equity</span>
              <span className="ui-money">{formatMoney(liabilities + equity + netProfit, currentCompany)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const CashFlowStatement = ({ db, currentCompany }) => {
  const payments = (Array.isArray(db.payments) ? db.payments : []).filter((p) => p.companyId === currentCompany.id);

  const totals = useMemo(() => {
    const byKey = new Map();
    const add = (key, amount) => {
      const cur = Number(byKey.get(key) ?? 0);
      byKey.set(key, round2(cur + (Number.isFinite(amount) ? amount : 0)));
    };

    let inflow = 0;
    let outflow = 0;

    for (const p of payments) {
      const dir = String(p?.direction || '').trim().toUpperCase();
      const vt = String(p?.voucherType || '').trim().toLowerCase();
      const amt = Number(p?.amount ?? 0);
      if (!Number.isFinite(amt) || amt === 0) continue;

      if (dir === 'IN') {
        inflow += amt;
        add(vt === 'receipt' ? 'Receipts' : 'Customer Collections', amt);
      } else if (dir === 'OUT') {
        outflow += amt;
        if (vt === 'payment') add('Payments to Vendors', amt);
        else if (vt === 'expense') add('Payments for Expenses', amt);
        else if (vt === 'bill') add('Payments for Bills', amt);
        else add('Other Payments', amt);
      }
    }

    return {
      inflow: round2(inflow),
      outflow: round2(outflow),
      net: round2(inflow - outflow),
      lines: [...byKey.entries()].map(([label, amount]) => ({ label, amount })),
    };
  }, [payments]);

  const positiveLines = totals.lines.filter((l) => Number(l.amount ?? 0) > 0).sort((a, b) => a.label.localeCompare(b.label));

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="ui-t-sec">Cash Flow Statement</h3>
        <button className="flex items-center gap-2 px-4 py-2 border rounded-lg ui-hover-sunken">
          <Download size={16} /> Export PDF
        </button>
      </div>

      <div className="ui-surface rounded-xl shadow-sm p-6 border">
        <div className="text-center mb-6">
          <h4 className="ui-t-sec">{currentCompany.name}</h4>
          <p className="text-sm ui-muted">Cash Flow Statement</p>
          <p className="text-sm ui-muted">As of {formatDateIn(localDateIso(), currentCompany)}</p>
          <p className="text-xs ui-muted mt-2">
            Based on recorded Receipts/Payments transactions.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <h5 className="font-bold ui-fg mb-2">CASH INFLOWS</h5>
            {positiveLines
              .filter((l) => l.label === 'Receipts' || l.label === 'Customer Collections')
              .map((l) => (
                <div key={l.label} className="flex justify-between py-1 pl-4">
                  <span className="ui-muted">{l.label}</span>
                  <span className="ui-money">{formatMoney(l.amount, currentCompany)}</span>
                </div>
              ))}
            <div className="flex justify-between font-semibold border-t mt-2 pt-2">
              <span>Total Inflows</span>
              <span className="ui-money">{formatMoney(totals.inflow, currentCompany)}</span>
            </div>
          </div>

          <div>
            <h5 className="font-bold ui-fg mb-2">CASH OUTFLOWS</h5>
            {positiveLines
              .filter((l) => !['Receipts', 'Customer Collections'].includes(l.label))
              .map((l) => (
                <div key={l.label} className="flex justify-between py-1 pl-4">
                  <span className="ui-muted">{l.label}</span>
                  <span className="ui-money">{formatMoney(l.amount, currentCompany)}</span>
                </div>
              ))}
            <div className="flex justify-between font-semibold border-t mt-2 pt-2">
              <span>Total Outflows</span>
              <span className="ui-money">{formatMoney(totals.outflow, currentCompany)}</span>
            </div>
          </div>

          <div className={`ui-total-row border-t-2 pt-4 ${totals.net >= 0 ? 'text-[rgb(var(--pos))]' : 'text-[rgb(var(--neg))]'}`}>
            <span>NET CASH FLOW</span>
            <span className="ui-money">{formatMoney(totals.net, currentCompany)}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

const SalesReports = ({ db, currentCompany }) => {
  const invoices = db.invoices.filter((i) => i.companyId === currentCompany.id);

  return (
    <div className="space-y-6">
      <h3 className="ui-t-sec">Sales Reports</h3>

      <div className="grid grid-cols-2 gap-6">
        <div className="ui-surface rounded-xl shadow-sm p-6 border">
          <h4 className="font-bold mb-4">Sales by Status</h4>
          <div className="space-y-2">
            <div className="flex justify-between">
              <span>Draft</span>
              <span className="font-medium">{invoices.filter((i) => i.status === 'Draft').length}</span>
            </div>
            <div className="flex justify-between">
              <span>Paid</span>
              <span className="font-medium">{invoices.filter((i) => i.status === 'Paid').length}</span>
            </div>
            <div className="flex justify-between">
              <span>Unpaid</span>
              <span className="font-medium">{invoices.filter((i) => i.status === 'Unpaid').length}</span>
            </div>
          </div>
        </div>

        <div className="ui-surface rounded-xl shadow-sm p-6 border">
          <h4 className="font-bold mb-4">Total Sales</h4>
          <p className="ui-money-lg ui-amount-pos">{formatMoney(invoices.reduce((sum, i) => sum + i.total, 0), currentCompany)}</p>
        </div>
      </div>
    </div>
  );
};

/**
 * The reports hub, in the product's card language.
 *
 * Was a bare master-detail of text rows — the thinnest screen in the app
 * sitting on the richest data. Now every report is a tile: icon, name, and
 * one line saying what question it answers, grouped by category. Tiles are
 * clickable cards, so they take the hover lift.
 */
const ReportsOverview = ({ db, currentCompany, onNavigate, onExit, isEnabled, canView, branches = [], warehouses = [], defaultBranchId = '', defaultWarehouseId = '', embedded = false, navigation = null, onLoadSamples, onLoadInventorySamples }) => (
  <ReportsWorkspace
    persistLocation
    db={db}
    currentCompany={currentCompany}
    onNavigate={onNavigate}
    onExit={onExit}
    isEnabled={isEnabled}
    canView={canView}
    branches={branches}
    warehouses={warehouses}
    defaultBranchId={defaultBranchId}
    defaultWarehouseId={defaultWarehouseId}
    embedded={embedded}
    navigation={navigation}
    onLoadSamples={onLoadSamples}
    onLoadInventorySamples={onLoadInventorySamples}
  />
);

const TemplatePreview = ({ companyName, voucherLabel, templateId, accentBarClass }) => {
  const title = `${voucherLabel} Preview`;
  const header = (
    <div className="border rounded-lg overflow-hidden">
      <div className={`h-2 ${accentBarClass}`} />
      <div className="p-4 flex items-start justify-between">
        <div>
          <div className="ui-t-sec ui-fg">{companyName}</div>
          <div className="text-xs ui-muted">Document Template Preview</div>
        </div>
        <div className="text-right">
          <div className="text-sm font-medium">{voucherLabel}</div>
          <div className="text-xs ui-muted">No: {voucherLabel.toUpperCase().slice(0, 3)}-0001</div>
          <div className="text-xs ui-muted">Date: {new Date().toISOString().slice(0, 10)}</div>
        </div>
      </div>
    </div>
  );

  const rows = (
    <div className="border rounded-lg overflow-hidden">
      <table className="ui-table w-full">
        <thead className="ui-sunken border-b">
          <tr>
            <th className="ui-th">Item</th>
            <th className="ui-th ui-num">Qty</th>
            <th className="ui-th ui-num">Rate</th>
            <th className="ui-th ui-num">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          <tr>
            <td className="px-3 py-2">Sample Item A</td>
            <td className="ui-col-meta px-3 py-2 text-right">1</td>
            <td className="ui-col-meta px-3 py-2 text-right">₹1,000</td>
            <td className="ui-col-meta px-3 py-2 text-right font-medium">₹1,000</td>
          </tr>
          <tr>
            <td className="ui-col-meta px-3 py-2">Sample Item B</td>
            <td className="ui-col-meta px-3 py-2 text-right">2</td>
            <td className="ui-col-meta px-3 py-2 text-right">₹500</td>
            <td className="ui-col-meta px-3 py-2 text-right font-medium">₹1,000</td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  const totals = (
    <div className="border rounded-lg p-4 text-sm">
      <div className="flex justify-between">
        <span className="ui-muted">Subtotal</span>
        <span className="font-medium">₹2,000</span>
      </div>
      <div className="flex justify-between">
        <span className="ui-muted">GST</span>
        <span className="font-medium">₹360</span>
      </div>
      <div className="flex justify-between border-t mt-2 pt-2 font-bold">
        <span>Total</span>
        <span>₹2,360</span>
      </div>
    </div>
  );

  if (templateId === 'modern') {
    return (
      <div className="space-y-3">
        <div className="flex items-stretch gap-3">
          <div className={`w-2 rounded-lg ${accentBarClass}`} />
          <div className="flex-1 min-w-0">
            <div className="text-xs ui-muted">{title}</div>
            <div className="ui-title text-xl ui-fg">{voucherLabel}</div>
            <div className="text-sm ui-muted">{companyName}</div>
          </div>
          <div className="text-right text-sm ui-muted">
            <div>No: {voucherLabel.toUpperCase().slice(0, 3)}-0001</div>
            <div>Date: {new Date().toISOString().slice(0, 10)}</div>
          </div>
        </div>
        {rows}
        {totals}
      </div>
    );
  }

  if (templateId === 'minimal') {
    return (
      <div className="space-y-3">
        <div className="border rounded-lg p-4">
          <div className="flex justify-between">
            <div>
              <div className="text-xs ui-muted">{companyName}</div>
              <div className="ui-t-sec">{voucherLabel}</div>
            </div>
            <div className="text-right text-xs ui-muted">
              <div>No: {voucherLabel.toUpperCase().slice(0, 3)}-0001</div>
              <div>Date: {new Date().toISOString().slice(0, 10)}</div>
            </div>
          </div>
        </div>
        {rows}
        {totals}
      </div>
    );
  }

  if (templateId === 'compact') {
    return (
      <div className="space-y-2">
        <div className="border rounded-lg overflow-hidden">
          <div className={`h-2 ${accentBarClass}`} />
          <div className="p-3 flex items-start justify-between">
            <div>
              <div className="text-sm font-medium ui-fg">{companyName}</div>
              <div className="text-xs ui-muted">{title}</div>
            </div>
            <div className="text-right text-xs ui-muted">
              <div className="font-medium ui-fg">{voucherLabel}</div>
              <div>No: {voucherLabel.toUpperCase().slice(0, 3)}-0001</div>
              <div>Date: {new Date().toISOString().slice(0, 10)}</div>
            </div>
          </div>
        </div>
        {rows}
        {totals}
      </div>
    );
  }

  if (templateId === 'bold') {
    return (
      <div className="space-y-3">
        <div className={`rounded-lg p-4 text-white ${accentBarClass}`}>
          <div className="flex items-start justify-between">
            <div>
              <div className="ui-t-sec">{companyName}</div>
              <div className="text-xs opacity-90">{title}</div>
            </div>
            <div className="text-right text-xs opacity-95">
              <div className="text-sm font-medium">{voucherLabel}</div>
              <div>No: {voucherLabel.toUpperCase().slice(0, 3)}-0001</div>
              <div>Date: {new Date().toISOString().slice(0, 10)}</div>
            </div>
          </div>
        </div>
        {rows}
        {totals}
      </div>
    );
  }

  if (templateId === 'a5') {
    return (
      <div className="max-w-[620px] mx-auto text-[11px] leading-4 ui-fg">
        <div className="border border-gray-900">
          <div className="p-3 border-b border-gray-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-base font-medium">{companyName}</div>
                <div className="text-[10px] ui-fg">(Sample address line 1, city, state - pincode)</div>
                <div className="text-[10px] ui-fg">GSTIN: 27ABCDE1234F1Z5</div>
              </div>
              <div className="text-right">
                <div className="text-lg font-extrabold tracking-wide">TAX INVOICE</div>
                <div className="text-[10px] font-semibold">ORIGINAL FOR RECIPIENT</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3">
            <div className="p-3 border-r border-gray-900">
              <div className="font-semibold">M/S</div>
              <div className="font-semibold">Customer Name</div>
              <div className="text-[10px] ui-fg">Address line…</div>
              <div className="text-[10px] ui-fg">GSTIN: 29ABCDE1234F1Z5</div>
              <div className="text-[10px] ui-fg">Place of Supply: Kerala (32)</div>
            </div>
            <div className="p-3 border-r border-gray-900">
              <div className="grid grid-cols-2 gap-x-2">
                <div className="font-semibold">Invoice No.</div>
                <div>GST-0001</div>
                <div className="font-semibold">Challan No</div>
                <div>—</div>
                <div className="font-semibold">E-Way Bill No.</div>
                <div>—</div>
                <div className="font-semibold">Transport</div>
                <div>—</div>
              </div>
            </div>
            <div className="p-3">
              <div className="grid grid-cols-2 gap-x-2">
                <div className="font-semibold">Invoice Date</div>
                <div>{new Date().toISOString().slice(0, 10)}</div>
                <div className="font-semibold">Challan Date</div>
                <div>—</div>
              </div>
            </div>
          </div>

          <div className="border-t border-gray-900">
            <table className="ui-table w-full border-collapse">
              <thead>
                <tr className="border-b border-gray-900">
                  <th className="p-1 border-r border-gray-900">Sr</th>
                  <th className="p-1 border-r border-gray-900">Name of Product / Service</th>
                  <th className="p-1 border-r border-gray-900">HSN/SAC</th>
                  <th className="p-1 border-r border-gray-900">Qty</th>
                  <th className="p-1 border-r border-gray-900">Rate</th>
                  <th className="p-1 border-r border-gray-900">Taxable</th>
                  <th className="p-1 border-r border-gray-900">GST %</th>
                  <th className="p-1 border-r border-gray-900">GST Amt</th>
                  <th className="p-1">Total</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">1</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900">Sample Item A</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">8302</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">1</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-right">₹1,000</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-right">₹1,000</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">18</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-right">₹180</td>
                  <td className="ui-col-meta p-1 text-right">₹1,180</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-3 border-t border-gray-900">
            <div className="p-3 col-span-2 border-r border-gray-900">
              <div className="font-semibold">Terms and Conditions</div>
              <div className="text-[10px] ui-fg">This is a sample A5 template preview.</div>
              <div className="mt-8 font-semibold">Customer Signature</div>
            </div>
            <div className="p-3">
              <div className="flex justify-between font-semibold">
                <span>Taxable Amount</span>
                <span>₹2,000</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>Total Tax</span>
                <span>₹360</span>
              </div>
              <div className="flex justify-between font-extrabold border-t border-gray-900 mt-2 pt-2">
                <span>Total Amount</span>
                <span>₹2,360</span>
              </div>
              <div className="mt-6 text-[10px] ui-fg">This is a computer generated invoice.</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (templateId === 'a5Compact') {
    return (
      <div className="max-w-[620px] mx-auto text-[10px] leading-4 ui-fg">
        <div className="border border-gray-900">
          <div className="p-2 border-b border-gray-900">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-medium">{companyName}</div>
                <div className="text-[10px] ui-fg">GSTIN: 27ABCDE1234F1Z5</div>
              </div>
              <div className="text-right">
                <div className="text-base font-extrabold">TAX INVOICE</div>
                <div className="text-[10px] font-semibold">A5 Compact</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2">
            <div className="p-2 border-r border-gray-900">
              <div className="font-semibold">M/S Customer Name</div>
              <div className="text-[10px] ui-fg">GSTIN: 29ABCDE1234F1Z5</div>
              <div className="text-[10px] ui-fg">Place of Supply: Kerala (32)</div>
            </div>
            <div className="p-2">
              <div className="grid grid-cols-2 gap-x-2">
                <div className="font-semibold">Invoice No.</div>
                <div>GST-0001</div>
                <div className="font-semibold">Invoice Date</div>
                <div>{new Date().toISOString().slice(0, 10)}</div>
              </div>
            </div>
          </div>

          <div className="border-t border-gray-900">
            <table className="ui-table w-full border-collapse">
              <thead>
                <tr className="border-b border-gray-900">
                  <th className="p-1 border-r border-gray-900">Sr</th>
                  <th className="p-1 border-r border-gray-900">Item</th>
                  <th className="p-1 border-r border-gray-900">Qty</th>
                  <th className="p-1 border-r border-gray-900">Taxable</th>
                  <th className="p-1 border-r border-gray-900">GST%</th>
                  <th className="p-1">Total</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">1</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900">Sample Item A</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">1</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-right">₹1,000</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">18</td>
                  <td className="ui-col-meta p-1 text-right">₹1,180</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-2 border-t border-gray-900">
            <div className="p-2 border-r border-gray-900">
              <div className="font-semibold">Terms</div>
              <div className="text-[10px] ui-fg">Computer generated invoice.</div>
            </div>
            <div className="p-2">
              <div className="flex justify-between font-semibold">
                <span>Taxable</span>
                <span>₹2,000</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>Tax</span>
                <span>₹360</span>
              </div>
              <div className="flex justify-between font-extrabold border-t border-gray-900 mt-1 pt-1">
                <span>Total</span>
                <span>₹2,360</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (templateId === 'a5Clean') {
    return (
      <div className="max-w-[620px] mx-auto text-[11px] leading-4 ui-fg">
        <div className="border border-gray-900">
          <div className={`h-2 ${accentBarClass}`} />
          <div className="p-3 border-b border-gray-900">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-base font-medium">{companyName}</div>
                <div className="text-[10px] ui-fg">GSTIN: 27ABCDE1234F1Z5</div>
              </div>
              <div className="text-right">
                <div className="text-lg font-extrabold tracking-wide">TAX INVOICE</div>
                <div className="text-[10px] font-semibold">A5 Clean</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3">
            <div className="p-3 border-r border-gray-900">
              <div className="font-semibold">M/S</div>
              <div className="font-semibold">Customer Name</div>
              <div className="text-[10px] ui-fg">GSTIN: 29ABCDE1234F1Z5</div>
            </div>
            <div className="p-3 border-r border-gray-900">
              <div className="grid grid-cols-2 gap-x-2">
                <div className="font-semibold">Invoice No.</div>
                <div>GST-0001</div>
                <div className="font-semibold">Invoice Date</div>
                <div>{new Date().toISOString().slice(0, 10)}</div>
              </div>
            </div>
            <div className="p-3">
              <div className="grid grid-cols-2 gap-x-2">
                <div className="font-semibold">Place of Supply</div>
                <div>Kerala (32)</div>
              </div>
            </div>
          </div>

          <div className="border-t border-gray-900">
            <table className="ui-table w-full border-collapse">
              <thead>
                <tr className="border-b border-gray-900">
                  <th className="p-1 border-r border-gray-900">Sr</th>
                  <th className="p-1 border-r border-gray-900">Name</th>
                  <th className="p-1 border-r border-gray-900">HSN</th>
                  <th className="p-1 border-r border-gray-900">Qty</th>
                  <th className="p-1 border-r border-gray-900">Taxable</th>
                  <th className="p-1 border-r border-gray-900">GST%</th>
                  <th className="p-1">Total</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">1</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900">Sample Item A</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">8302</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">1</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-right">₹1,000</td>
                  <td className="ui-col-meta p-1 border-r border-gray-900 text-center">18</td>
                  <td className="ui-col-meta p-1 text-right">₹1,180</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-3 border-t border-gray-900">
            <div className="p-3 col-span-2 border-r border-gray-900">
              <div className="font-semibold">Customer Signature</div>
              <div className="mt-10" />
            </div>
            <div className="p-3">
              <div className="flex justify-between font-semibold">
                <span>Taxable</span>
                <span>₹2,000</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>Tax</span>
                <span>₹360</span>
              </div>
              <div className="flex justify-between font-extrabold border-t border-gray-900 mt-2 pt-2">
                <span>Total</span>
                <span>₹2,360</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (templateId === 'a5Boxed') {
    return (
      <div className="max-w-[620px] mx-auto text-[11px] leading-4 ui-fg">
        <div className="border-2 border-gray-900">
          <div className="p-3 border-b-2 border-gray-900">
            <div className="flex items-center justify-between">
              <div className="text-base font-medium">{companyName}</div>
              <div className="text-center">
                <div className="text-lg font-extrabold">TAX INVOICE</div>
                <div className="text-[10px] font-semibold">A5 Boxed</div>
              </div>
              <div className="text-right text-[10px]">
                <div className="font-semibold">GSTIN: 27ABCDE1234F1Z5</div>
                <div>Date: {new Date().toISOString().slice(0, 10)}</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 border-b-2 border-gray-900">
            <div className="p-3 border-r-2 border-gray-900">
              <div className="font-semibold">Bill To</div>
              <div className="font-semibold">Customer Name</div>
              <div className="text-[10px] ui-fg">GSTIN: 29ABCDE1234F1Z5</div>
              <div className="text-[10px] ui-fg">Place of Supply: Kerala (32)</div>
            </div>
            <div className="p-3">
              <div className="grid grid-cols-2 gap-x-2">
                <div className="font-semibold">Invoice No.</div>
                <div>GST-0001</div>
                <div className="font-semibold">Challan No.</div>
                <div>—</div>
              </div>
            </div>
          </div>

          <div>
            <table className="ui-table w-full border-collapse">
              <thead>
                <tr className="border-b-2 border-gray-900">
                  <th className="p-1 border-r-2 border-gray-900">Sr</th>
                  <th className="p-1 border-r-2 border-gray-900">Product / Service</th>
                  <th className="p-1 border-r-2 border-gray-900">HSN</th>
                  <th className="p-1 border-r-2 border-gray-900">Qty</th>
                  <th className="p-1 border-r-2 border-gray-900">Taxable</th>
                  <th className="p-1 border-r-2 border-gray-900">GST%</th>
                  <th className="p-1">Total</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="ui-col-meta p-1 border-r-2 border-gray-900 text-center">1</td>
                  <td className="ui-col-meta p-1 border-r-2 border-gray-900">Sample Item A</td>
                  <td className="ui-col-meta p-1 border-r-2 border-gray-900 text-center">8302</td>
                  <td className="ui-col-meta p-1 border-r-2 border-gray-900 text-center">1</td>
                  <td className="ui-col-meta p-1 border-r-2 border-gray-900 text-right">₹1,000</td>
                  <td className="ui-col-meta p-1 border-r-2 border-gray-900 text-center">18</td>
                  <td className="ui-col-meta p-1 text-right">₹1,180</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-3 border-t-2 border-gray-900">
            <div className="p-3 col-span-2 border-r-2 border-gray-900">
              <div className="font-semibold">Terms</div>
              <div className="text-[10px] ui-fg">Subject to jurisdiction.</div>
              <div className="mt-8 font-semibold">Customer Signature</div>
            </div>
            <div className="p-3">
              <div className="flex justify-between font-semibold">
                <span>Taxable</span>
                <span>₹2,000</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span>Tax</span>
                <span>₹360</span>
              </div>
              <div className="flex justify-between font-extrabold border-t-2 border-gray-900 mt-2 pt-2">
                <span>Total</span>
                <span>₹2,360</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (templateId === 'a4Modern') {
    return (
      <div className="max-w-[980px] mx-auto text-sm ui-fg">
        <div className="border rounded-lg overflow-hidden">
          <div className={`h-2 ${accentBarClass}`} />
          <div className="p-6">
            <div className="flex items-start justify-between gap-6">
              <div>
                <div className="text-2xl font-extrabold">{companyName}</div>
                <div className="text-xs ui-muted">(Sample address line 1, city, state - pincode)</div>
                <div className="text-xs ui-muted">GSTIN: 27ABCDE1234F1Z5</div>
              </div>
              <div className="text-right">
                <div className="text-3xl font-extrabold tracking-wide">TAX INVOICE</div>
                <div className="text-xs font-semibold ui-fg">A4 Modern</div>
                <div className="mt-2 text-xs ui-muted">Invoice No: GST-0001</div>
                <div className="text-xs ui-muted">Date: {new Date().toISOString().slice(0, 10)}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 mt-6">
              <div className="border rounded-lg p-4">
                <div className="text-xs font-semibold ui-fg uppercase">Bill To</div>
                <div className="mt-1 font-semibold">Customer Name</div>
                <div className="text-xs ui-muted">GSTIN: 29ABCDE1234F1Z5</div>
                <div className="text-xs ui-muted">Place of Supply: Kerala (32)</div>
              </div>
              <div className="border rounded-lg p-4">
                <div className="text-xs font-semibold ui-fg uppercase">Summary</div>
                <div className="mt-2 flex justify-between text-sm">
                  <span className="ui-muted">Taxable</span>
                  <span className="font-semibold">₹2,000</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="ui-muted">GST</span>
                  <span className="font-semibold">₹360</span>
                </div>
                <div className="flex justify-between text-sm border-t mt-2 pt-2">
                  <span className="font-bold">Total</span>
                  <span className="font-bold">₹2,360</span>
                </div>
              </div>
            </div>

            <div className="border rounded-lg overflow-hidden mt-6">
              <table className="ui-table w-full">
                <thead className="ui-sunken border-b">
                  <tr>
                    <th className="ui-th">Sr</th>
                    <th className="ui-th">Product / Service</th>
                    <th className="ui-th">HSN/SAC</th>
                    <th className="ui-th ui-num">Qty</th>
                    <th className="ui-th ui-num">Rate</th>
                    <th className="ui-th ui-num">Taxable</th>
                    <th className="ui-th ui-num">GST%</th>
                    <th className="ui-th ui-num">GST Amt</th>
                    <th className="ui-th ui-num">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  <tr>
                    <td className="ui-col-meta px-3 py-2">1</td>
                    <td className="ui-col-meta px-3 py-2">Sample Item A</td>
                    <td className="ui-col-meta px-3 py-2">8302</td>
                    <td className="ui-col-meta px-3 py-2 text-right">1</td>
                    <td className="ui-col-meta px-3 py-2 text-right">₹1,000</td>
                    <td className="ui-col-meta px-3 py-2 text-right">₹1,000</td>
                    <td className="ui-col-meta px-3 py-2 text-right">18</td>
                    <td className="ui-col-meta px-3 py-2 text-right">₹180</td>
                    <td className="ui-col-meta px-3 py-2 text-right font-semibold">₹1,180</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 gap-4 mt-6">
              <div className="border rounded-lg p-4">
                <div className="text-xs font-semibold ui-fg uppercase">Terms</div>
                <div className="text-xs ui-muted mt-2">This is a computer generated invoice. Signature not required.</div>
              </div>
              <div className="border rounded-lg p-4">
                <div className="text-xs font-semibold ui-fg uppercase">For {companyName}</div>
                <div className="mt-10 text-xs ui-muted">(Authorized Signatory)</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (templateId === 'a4BoxedGst') {
    return (
      <div className="max-w-[980px] mx-auto text-sm ui-fg">
        <div className="border-2 border-gray-900 ui-surface">
          <div className={`h-2 ${accentBarClass}`} />
          <div className="p-6 border-b-2 border-gray-900">
            <div className="flex items-start justify-between gap-6">
              <div>
                <div className="text-2xl font-extrabold">{companyName}</div>
                <div className="text-xs ui-muted">(Sample address line 1, city, state - pincode)</div>
                <div className="text-xs ui-muted">GSTIN: 27ABCDE1234F1Z5</div>
              </div>
              <div className="text-right">
                <div className="text-3xl font-extrabold tracking-wide">TAX INVOICE</div>
                <div className="text-xs font-semibold ui-fg">A4 Boxed GST Split</div>
                <div className="mt-2 text-xs ui-muted">Invoice No: GST-0001</div>
                <div className="text-xs ui-muted">Date: {new Date().toISOString().slice(0, 10)}</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 border-b-2 border-gray-900">
            <div className="p-4 border-r-2 border-gray-900">
              <div className="text-xs font-semibold uppercase">Bill To</div>
              <div className="font-semibold mt-1">Customer Name</div>
              <div className="text-xs ui-muted">GSTIN: 29ABCDE1234F1Z5</div>
              <div className="text-xs ui-muted">Place of Supply: Kerala (32)</div>
            </div>
            <div className="p-4">
              <div className="text-xs font-semibold uppercase">Totals</div>
              <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                <div className="ui-muted">Taxable</div>
                <div className="text-right font-semibold">₹2,000</div>
                <div className="ui-muted">CGST</div>
                <div className="text-right font-semibold">₹180</div>
                <div className="ui-muted">SGST</div>
                <div className="text-right font-semibold">₹180</div>
                <div className="ui-muted">Total</div>
                <div className="text-right font-bold">₹2,360</div>
              </div>
            </div>
          </div>

          <div className="p-6">
            <div className="border-2 border-gray-900 overflow-hidden">
              <table className="ui-table w-full">
                <thead className="ui-sunken border-b-2 border-gray-900">
                  <tr>
                    <th className="px-2 py-2 text-left text-xs font-semibold border-r-2 border-gray-900">Sr</th>
                    <th className="px-2 py-2 text-left text-xs font-semibold border-r-2 border-gray-900">Item</th>
                    <th className="px-2 py-2 text-left text-xs font-semibold border-r-2 border-gray-900">HSN</th>
                    <th className="px-2 py-2 text-right text-xs font-semibold border-r-2 border-gray-900">Qty</th>
                    <th className="px-2 py-2 text-right text-xs font-semibold border-r-2 border-gray-900">Rate</th>
                    <th className="px-2 py-2 text-right text-xs font-semibold border-r-2 border-gray-900">Taxable</th>
                    <th className="px-2 py-2 text-right text-xs font-semibold border-r-2 border-gray-900">GST%</th>
                    <th className="px-2 py-2 text-right text-xs font-semibold border-r-2 border-gray-900">CGST</th>
                    <th className="px-2 py-2 text-right text-xs font-semibold border-r-2 border-gray-900">SGST</th>
                    <th className="px-2 py-2 text-right text-xs font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  <tr>
                    <td className="ui-col-meta px-2 py-2 border-r-2 border-gray-900">1</td>
                    <td className="ui-col-meta px-2 py-2 border-r-2 border-gray-900">Sample Item A</td>
                    <td className="ui-col-meta px-2 py-2 border-r-2 border-gray-900">8302</td>
                    <td className="ui-col-meta px-2 py-2 text-right border-r-2 border-gray-900">1</td>
                    <td className="ui-col-meta px-2 py-2 text-right border-r-2 border-gray-900">₹1,000</td>
                    <td className="ui-col-meta px-2 py-2 text-right border-r-2 border-gray-900">₹1,000</td>
                    <td className="ui-col-meta px-2 py-2 text-right border-r-2 border-gray-900">18</td>
                    <td className="ui-col-meta px-2 py-2 text-right border-r-2 border-gray-900">₹90</td>
                    <td className="ui-col-meta px-2 py-2 text-right border-r-2 border-gray-900">₹90</td>
                    <td className="ui-col-meta px-2 py-2 text-right font-semibold">₹1,180</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 gap-4 mt-6">
              <div className="border-2 border-gray-900 p-4">
                <div className="text-xs font-semibold uppercase">Terms</div>
                <div className="text-xs ui-muted mt-2">Subject to jurisdiction.</div>
              </div>
              <div className="border-2 border-gray-900 p-4">
                <div className="text-xs font-semibold uppercase">For {companyName}</div>
                <div className="mt-10 text-xs ui-muted">(Authorized Signatory)</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (templateId === 'a4Letterhead') {
    return (
      <div className="max-w-[980px] mx-auto text-sm ui-fg">
        <div className="ui-surface border rounded-lg overflow-hidden">
          <div className={`p-6 ${accentBarClass} text-white`}>
            <div className="flex items-start justify-between gap-6">
              <div>
                <div className="text-2xl font-extrabold">{companyName}</div>
                <div className="text-xs opacity-95">(Sample address line 1, city, state - pincode)</div>
                <div className="text-xs opacity-95">GSTIN: 27ABCDE1234F1Z5</div>
              </div>
              <div className="text-right">
                <div className="text-3xl font-extrabold tracking-wide">TAX INVOICE</div>
                <div className="text-xs font-semibold opacity-95">A4 Letterhead</div>
                <div className="mt-2 text-xs opacity-95">Invoice No: GST-0001</div>
                <div className="text-xs opacity-95">Date: {new Date().toISOString().slice(0, 10)}</div>
              </div>
            </div>
          </div>

          <div className="p-6 space-y-6">
            <div className="grid grid-cols-2 gap-4">
              <div className="border rounded-lg p-4">
                <div className="text-xs font-semibold ui-fg uppercase">Bill To</div>
                <div className="mt-1 font-semibold">Customer Name</div>
                <div className="text-xs ui-muted">GSTIN: 29ABCDE1234F1Z5</div>
                <div className="text-xs ui-muted">Place of Supply: Kerala (32)</div>
              </div>
              <div className="border rounded-lg p-4">
                <div className="text-xs font-semibold ui-fg uppercase">Summary</div>
                <div className="mt-2 flex justify-between text-sm">
                  <span className="ui-muted">Taxable</span>
                  <span className="font-semibold">₹2,000</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="ui-muted">GST</span>
                  <span className="font-semibold">₹360</span>
                </div>
                <div className="flex justify-between text-sm border-t mt-2 pt-2">
                  <span className="font-bold">Total</span>
                  <span className="font-bold">₹2,360</span>
                </div>
              </div>
            </div>

            <div className="border rounded-lg overflow-hidden">
              <table className="ui-table w-full">
                <thead className="ui-sunken border-b">
                  <tr>
                    <th className="ui-th">Sr</th>
                    <th className="ui-th">Product / Service</th>
                    <th className="ui-th ui-num">Qty</th>
                    <th className="ui-th ui-num">Taxable</th>
                    <th className="ui-th ui-num">GST%</th>
                    <th className="ui-th ui-num">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  <tr>
                    <td className="ui-col-meta px-3 py-2">1</td>
                    <td className="ui-col-meta px-3 py-2">Sample Item A</td>
                    <td className="ui-col-meta px-3 py-2 text-right">1</td>
                    <td className="ui-col-meta px-3 py-2 text-right">₹1,000</td>
                    <td className="ui-col-meta px-3 py-2 text-right">18</td>
                    <td className="ui-col-meta px-3 py-2 text-right font-semibold">₹1,180</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="border rounded-lg p-4">
                <div className="text-xs font-semibold ui-fg uppercase">Notes</div>
                <div className="text-xs ui-muted mt-2">This is a computer generated invoice. Signature not required.</div>
              </div>
              <div className="border rounded-lg p-4">
                <div className="text-xs font-semibold ui-fg uppercase">For {companyName}</div>
                <div className="mt-10 text-xs ui-muted">(Authorized Signatory)</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {header}
      {rows}
      {totals}
    </div>
  );
};

const MdmOverview = () => {
  return (
    <div className="ui-surface rounded-xl shadow-sm p-6 border">
      <h3 className="ui-t-sec mb-2">Master Data (MDM)</h3>
      <p className="ui-muted">Choose a master from Master Data navigation</p>
    </div>
  );
};

export const UomsList = ({ db, setDb, currentCompany }) => {
  const { can, loading: permissionsLoading } = usePermissions();
  const canCreateUnit = can('MASTERS::Masters::CREATE');
  const canEditUnit = can('MASTERS::Masters::EDIT');
  const canDeleteUnit = can('MASTERS::Masters::DELETE');
  const uoms = (db.uoms || [])
    .filter((u) => u.companyId === currentCompany.id)
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  const seededCompanyRef = useRef(null);
  const [drawer, setDrawer] = useState(null);
  const [unitActionId, setUnitActionId] = useState(null);
  const unitActionAnchorRef = useRef(null);
  const [draft, setDraft] = useState({ name: '', code: '', category: 'Count', decimalPlaces: '0', description: '' });
  const [saving, setSaving] = useState(false);
  const uomSearch = useListSearch(uoms, ['name', 'code', 'category', 'description']);
  const visibleUoms = uomSearch.filtered;

  useEffect(() => {
    if (!currentCompany?.id || seededCompanyRef.current === currentCompany.id || (hasDocsApiSession() && permissionsLoading)) return;
    seededCompanyRef.current = currentCompany.id;
    const existing = new Set(uoms.flatMap((u) => [u.name, u.code]).map((v) => String(v || '').trim().toLowerCase()).filter(Boolean));
    const missing = COMMON_UOMS.filter((u) => !existing.has(u.name.toLowerCase()) && !existing.has(u.code.toLowerCase()));
    let nextId = Math.max(0, ...(db.uoms || []).map((u) => Number(u.id) || 0));
    const added = missing.map((u) => ({ ...u, id: ++nextId, companyId: currentCompany.id, description: '', preset: true }));
    if (added.length) setDb((prev) => ({ ...prev, uoms: [...(prev.uoms || []), ...added] }));
    if (!hasDocsApiSession()) return;
    let cancelled = false;
    const reconcile = async () => {
      let serverUnits;
      try {
        serverUnits = (await listOrgMasters(['UOM']))?.masters || [];
      } catch {
        return;
      }
      if (cancelled) return;
      const key = (value) => String(value || '').trim().toLowerCase();
      const serverMatch = (unit, rows) => rows.find((row) => key(row.name) === key(unit.name) || (unit.code && key(row.data?.code) === key(unit.code)));
      const attachServerIds = (rows) => setDb((prev) => ({ ...prev, uoms: (prev.uoms || []).map((unit) => {
        if (unit.companyId !== currentCompany.id || unit.backendMasterId) return unit;
        const match = serverMatch(unit, rows);
        return match ? { ...unit, backendMasterId: match.id, name: match.name, ...match.data } : unit;
      }) }));
      attachServerIds(serverUnits);
      if (!canCreateUnit) return;
      for (const unit of COMMON_UOMS) {
        if (serverMatch(unit, serverUnits)) continue;
        try {
          const created = (await createOrgMaster('UOM', unit.name, { code: unit.code, category: unit.category, description: '', preset: true }))?.master;
          if (created) serverUnits.push(created);
        } catch (error) {
          if (error?.status === 409) continue;
          if (error?.status !== 403) notify.error(`Could not sync units: ${error?.message || error}`);
          break;
        }
      }
      if (!cancelled) {
        try { attachServerIds((await listOrgMasters(['UOM']))?.masters || serverUnits); } catch { attachServerIds(serverUnits); }
      }
    };
    reconcile();
    return () => { cancelled = true; };
  }, [currentCompany?.id, permissionsLoading, canCreateUnit]);

  const openCreate = () => {
    setDraft({ name: '', code: '', category: 'Count', decimalPlaces: '0', description: '' });
    setDrawer({ mode: 'create' });
  };

  const openEdit = (row) => {
    setDraft({
      name: String(row.name || ''),
      code: String(row.code || ''),
      category: String(row.category || 'Other'),
      decimalPlaces: UOM_DECIMAL_PLACES.includes(row.decimalPlaces) ? String(row.decimalPlaces) : '',
      description: String(row.description || ''),
    });
    setDrawer({ mode: 'edit', row });
  };

  const closeDrawer = () => { setDrawer(null); setSaving(false); };

  const saveUom = async () => {
    const name = String(draft.name || '').trim();
    const code = String(draft.code || '').trim().toUpperCase();
    if (!name) {
      notify.error('Unit name is required.');
      return;
    }
    if (!code) {
      notify.error('Unit code is required.');
      return;
    }
    const editingId = drawer?.row?.id;
    const exists = uoms.some((u) => Number(u.id) !== Number(editingId) && (
      String(u.name || '').trim().toLowerCase() === name.toLowerCase() ||
      String(u.code || '').trim().toLowerCase() === code.toLowerCase()
    ));
    if (exists) {
      notify.error('Another unit already has this name or code.');
      return;
    }
    setSaving(true);
    const data = { code, decimalPlaces: draft.decimalPlaces === '' ? null : Number(draft.decimalPlaces), category: String(draft.category || 'Other'), description: String(draft.description || '').trim() };
    if (drawer?.mode === 'edit') {
      const before = drawer.row;
      const oldName = String(before.name || '').trim();
      await pushMaster({ ...before, name, ...data });
      setDb((prev) => ({
        ...prev,
        uoms: (prev.uoms || []).map((u) => Number(u.id) === Number(before.id) ? { ...u, name, ...data } : u),
        items: (prev.items || []).map((item) => item.companyId === currentCompany.id && String(item.unit || '').trim().toLowerCase() === oldName.toLowerCase() ? { ...item, unit: name } : item),
      }));
      notify.success(`Unit "${name}" updated.`);
    } else {
      const serverPatch = await saveMaster('uoms', name, data);
      setDb((prev) => {
        const nextId = Math.max(0, ...(prev.uoms || []).map((u) => Number(u.id) || 0)) + 1;
        return { ...prev, uoms: [...(prev.uoms || []), { id: nextId, companyId: currentCompany.id, name, ...data, ...serverPatch }] };
      });
      notify.success(`Unit "${name}" created.`);
    }
    closeDrawer();
  };

  const usageCount = (row) => (db.items || []).filter((item) =>
    item.companyId === currentCompany.id &&
    [row.name, row.code].some((value) => String(item.unit || '').trim().toLowerCase() === String(value || '').trim().toLowerCase())
  ).length;

  const deleteUom = async (row) => {
    const used = usageCount(row);
    if (used) {
      notify.error(`Cannot delete "${row.name}" because ${used} item${used === 1 ? '' : 's'} use it.`);
      return;
    }
    const ok = await confirmDialog({ title: 'Delete unit?', message: `Delete "${row.name}" from the unit master?`, confirmLabel: 'Delete' });
    if (!ok) return;
    await removeMaster(row);
    setDb((prev) => ({ ...prev, uoms: (prev.uoms || []).filter((u) => Number(u.id) !== Number(row.id)) }));
    notify.success(`Unit "${row.name}" deleted.`);
  };

  return (
    <DocumentListShell
      entity="items"
      title="Units of Measure"
      compact
      tight
      className="master-item-list-page uom-list-page"
      headerPortalId="master-uoms-header-slot"
      company={currentCompany}
      search={{ value: uomSearch.query, onChange: uomSearch.setQuery, placeholder: 'Search units…', label: 'Search units' }}
      primary={canCreateUnit ? <button type="button" onClick={openCreate} className="ui-btn ui-btn-primary"><Plus size={15} /> Add unit</button> : null}
    >
        <div className="ui-table-scroll master-item-table-scroll">
          <table className={`ui-table ui-table-wide ui-table-sticky master-auto-table uom-master-table ${visibleUoms.length ? '' : 'cash-bank-empty-table'}`}>
            <thead>
              <tr>
                <th>Code</th>
                <th className="master-grow-column">Unit</th>
                <th>Type</th>
                <th className="ui-num">Decimals</th>
                <th className="ui-num">Used by</th>

              </tr>
            </thead>
            <tbody className="ui-rows">
              {visibleUoms.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-10 text-center ui-muted">
                    {uoms.length ? 'No units match' : 'No units yet'}
                  </td>
                </tr>
              ) : (
                visibleUoms.map((u) => (
                  <tr key={u.id} tabIndex={((canEditUnit || canDeleteUnit)) ? 0 : undefined} onContextMenu={event => ((canEditUnit || canDeleteUnit)) && dispatchRowAction(event, (row, rect) => { unitActionAnchorRef.current = contextMenuAnchor(row, rect); setUnitActionId(u.id); })} onKeyDown={event => ((canEditUnit || canDeleteUnit)) && dispatchRowAction(event, (row, rect) => { unitActionAnchorRef.current = contextMenuAnchor(row, rect); setUnitActionId(u.id); })} className="ui-hover-sunken">
                    <td className="px-4 py-2.5 ui-mono">{u.code || '—'}</td>
                    <td className="px-4 py-2.5 ui-col-entity master-grow-column">{u.name}</td>
                    <td className="px-4 py-2.5 ui-muted">{u.category || 'Other'}</td>
                    <td className="px-4 py-2.5 ui-num">{UOM_DECIMAL_PLACES.includes(u.decimalPlaces) ? u.decimalPlaces : 0}</td>
                    <td className="px-4 py-2.5 ui-num">{usageCount(u)}</td>

                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      {unitActionId != null && (canEditUnit || canDeleteUnit) ? <Popover anchorRef={unitActionAnchorRef} onClose={() => setUnitActionId(null)} minWidth={150}>
        <div className="py-1" role="menu">
          {canEditUnit ? <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm ui-hover-sunken" onClick={() => { const row = uoms.find((u) => u.id === unitActionId); setUnitActionId(null); if (row) openEdit(row); }}><Pencil size={15} /> Edit</button> : null}
          {canDeleteUnit ? <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-[rgb(var(--neg))] ui-hover-sunken" onClick={() => { const row = uoms.find((u) => u.id === unitActionId); setUnitActionId(null); if (row) deleteUom(row); }}><Trash2 size={15} /> Delete</button> : null}
        </div>
      </Popover> : null}
      <Drawer
        open={Boolean(drawer)}
        onClose={closeDrawer}
        title={drawer?.mode === 'edit' ? 'Edit unit' : 'Add unit'}
        description="Units saved here are available throughout item and document entry."
        widthClass="w-[min(26rem,92vw)]"
        actions={<button type="button" onClick={saveUom} disabled={saving} className="ui-btn ui-btn-primary">{saving ? 'Saving…' : 'Save'}</button>}
      >
        <div className="space-y-4">
          <div><label className="ui-label" htmlFor="uom-name">Unit name *</label><input id="uom-name" autoFocus value={draft.name} onChange={(e) => setDraft((v) => ({ ...v, name: e.target.value }))} className="ui-input mt-1 w-full" placeholder="e.g. Pieces" /></div>
          <div><label className="ui-label" htmlFor="uom-code">Code *</label><input id="uom-code" value={draft.code} maxLength={8} onChange={(e) => setDraft((v) => ({ ...v, code: e.target.value.toUpperCase() }))} className="ui-input ui-mono mt-1 w-full" placeholder="e.g. PCS" /></div>
          <div><label className="ui-label" htmlFor="uom-category">Type</label><select id="uom-category" value={draft.category} onChange={(e) => setDraft((v) => ({ ...v, category: e.target.value }))} className="ui-select mt-1 w-full">{[...new Set([...UOM_TYPES, draft.category])].map((value) => <option key={value}>{value}</option>)}</select></div>
          <div><label className="ui-label" htmlFor="uom-decimals">Decimal places</label><select id="uom-decimals" value={draft.decimalPlaces} onChange={(e) => setDraft((v) => ({ ...v, decimalPlaces: e.target.value }))} className="ui-select mt-1 w-full">{drawer?.mode === 'edit' && <option value="">Unrestricted</option>}{UOM_DECIMAL_PLACES.map((value) => <option key={value} value={value}>{value}</option>)}</select></div>
          <div><label className="ui-label" htmlFor="uom-description">Description</label><textarea id="uom-description" rows={3} value={draft.description} onChange={(e) => setDraft((v) => ({ ...v, description: e.target.value }))} className="ui-input mt-1 w-full resize-none" placeholder="Optional" /></div>
        </div>
      </Drawer>
    </DocumentListShell>
  );
};

/**
 * Item categories — the master behind the Category field on an item.
 *
 * Categories used to be typed free-hand on each item, so the same shelf could
 * be spelled three ways and a category-level discount would miss two of them.
 * They live here now; the item form picks from this list (and can add to it).
 * Categories already typed on items are imported once, so nothing is lost.
 */
export const ItemCategoriesList = ({ db, setDb, currentCompany }) => {
  const categories = (db.itemCategories || [])
    .filter((c) => c.companyId === currentCompany.id)
    .slice()
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

  const items = (db.items || []).filter((i) => i.companyId === currentCompany.id);

  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null); // { id, name, description }
  const [categoryActionId, setCategoryActionId] = useState(null);
  const categoryActionAnchorRef = useRef(null);

  const catSearch = useListSearch(categories, ['name', 'description']);
  const catFilters = useColumnFilters();

  const countFor = (name) => {
    const key = String(name || '').trim().toLowerCase();
    return items.filter((i) => String(i.category || '').trim().toLowerCase() === key).length;
  };

  const rows = catFilters.apply(catSearch.filtered, {
    name: (c) => c.name,
    description: (c) => c.description || '',
    items: (c) => countFor(c.name),
  });

  // One-time import of whatever was already typed on items.
  const orphans = [
    ...new Set(
      items
        .map((i) => String(i.category || '').trim())
        .filter(Boolean)
        .filter((name) => !categories.some((c) => String(c.name || '').trim().toLowerCase() === name.toLowerCase()))
    ),
  ];

  const importOrphans = () => {
    if (!orphans.length) return;
    let nextId = Math.max(0, ...(db.itemCategories || []).map((c) => Number(c.id) || 0));
    const added = orphans.map((name) => ({ id: ++nextId, companyId: currentCompany.id, name, description: '' }));
    // Written one at a time: a name that clashes on the server is refused on
    // its own rather than taking the whole import down with it.
    Promise.all(added.map((c) => saveMaster('itemCategories', c.name, { description: '' }))).then((patches) =>
      setDb((prev) => ({
        ...prev,
        itemCategories: (prev.itemCategories || []).map((c) => {
          const at = added.findIndex((a) => a.id === c.id);
          return at === -1 ? c : { ...c, ...patches[at] };
        }),
      }))
    );
    setDb({ ...db, itemCategories: [...(db.itemCategories || []), ...added] });
    notify.success(`${added.length} categor${added.length === 1 ? 'y' : 'ies'} imported from items.`);
  };

  const addCategory = async () => {
    const name = String(newName || '').trim();
    if (!name) {
      notify.error('Category name is required.');
      return;
    }
    if (categories.some((c) => String(c.name || '').trim().toLowerCase() === name.toLowerCase())) {
      notify.error('That category already exists.');
      return;
    }
    const nextId = Math.max(0, ...(db.itemCategories || []).map((c) => Number(c.id) || 0)) + 1;
    const description = String(newDescription || '').trim();
    const serverPatch = await saveMaster('itemCategories', name, { description });
    setDb({
      ...db,
      itemCategories: [
        ...(db.itemCategories || []),
        { id: nextId, companyId: currentCompany.id, name, description, ...serverPatch },
      ],
    });
    setNewName('');
    setNewDescription('');
    setCreating(false);
    notify.success(`Category "${name}" created.`);
  };

  const saveEdit = () => {
    const name = String(editing?.name || '').trim();
    if (!name) {
      notify.error('Category name is required.');
      return;
    }
    const clash = categories.some(
      (c) => Number(c.id) !== Number(editing.id) && String(c.name || '').trim().toLowerCase() === name.toLowerCase()
    );
    if (clash) {
      notify.error('Another category already has that name.');
      return;
    }
    const before = categories.find((c) => Number(c.id) === Number(editing.id));
    const oldName = String(before?.name || '').trim();
    if (before) pushMaster({ ...before, name, description: String(editing.description || '').trim() });

    setDb({
      ...db,
      itemCategories: (db.itemCategories || []).map((c) =>
        Number(c.id) === Number(editing.id) ? { ...c, name, description: String(editing.description || '').trim() } : c
      ),
      // Items carry the category by name, so a rename has to follow through.
      items: (db.items || []).map((i) =>
        i.companyId === currentCompany.id && String(i.category || '').trim().toLowerCase() === oldName.toLowerCase()
          ? { ...i, category: name }
          : i
      ),
    });
    setEditing(null);
    notify.success('Category updated.');
  };

  const deleteCategory = async (cat) => {
    const used = countFor(cat.name);
    const ok = await confirmDialog({
      title: 'Delete category',
      message: used
        ? `${used} item(s) use "${cat.name}". They keep the name on the item, but it will no longer be offered here.`
        : `Delete category "${cat.name}"?`,
      confirmLabel: 'Yes, delete',
    });
    if (!ok) return;
    await removeMaster(cat);
    setDb({ ...db, itemCategories: (db.itemCategories || []).filter((c) => Number(c.id) !== Number(cat.id)) });
  };

  return (
    <DocumentListShell
      entity="category"
      title="Item Categories"
      compact
      tight
      className="master-item-list-page"
      headerPortalId="master-itemCategories-header-slot"
      company={currentCompany}
      search={{
        value: catSearch.query,
        onChange: catSearch.setQuery,
        placeholder: 'Search categories…',
        label: 'Search categories',
      }}
      moreItems={[exportMenuItem('Export categories')]}
      onMoreSelect={(k) => {
        const format = exportFormatFromKey(k);
        if (!format) return;
        runListExport({
          format,
          title: 'Item categories',
          fileName: `ItemCategories_${currentCompany?.name || 'company'}`,
          label: 'categor(y/ies)',
          columns: [
            { key: 'name', label: 'Category' },
            { key: 'description', label: 'Description' },
            { key: 'items', label: 'Items', value: (c) => countFor(c.name) },
          ],
          rows,
        });
      }}
      primary={
        <button type="button" onClick={() => setCreating((value) => !value)} className="ui-btn ui-btn-primary">
          <Plus size={16} aria-hidden="true" /> Add category
        </button>
      }
      above={
        <>
          {orphans.length ? (
            <div className="rounded-xl border p-4 bg-[rgb(var(--warn-soft))] flex items-center justify-between gap-3 flex-wrap">
              <div className="text-sm text-[rgb(var(--warn-ink))]">
                {orphans.length} categor{orphans.length === 1 ? 'y is' : 'ies are'} typed on items but not in this master:{' '}
                {orphans.slice(0, 5).join(', ')}
                {orphans.length > 5 ? '…' : ''}
              </div>
              <button type="button" onClick={importOrphans} className="ui-btn ui-btn-primary ui-btn-sm text-xs">
                Import them
              </button>
            </div>
          ) : null}
        </>
      }
    >
      {/* Adding one is two fields and a button, so it lives at the top of the
          list it adds to rather than behind a form somewhere else. */}
      {creating ? <div className="grid grid-cols-1 md:grid-cols-6 gap-2 px-3 py-2" style={{ borderBottom: '1px solid rgb(var(--border))' }}>
        <div className="md:col-span-2">
          <label className="ui-label" htmlFor="cat-name">Category name</label>
          <input
            id="cat-name"
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            className="ui-input w-full"
            placeholder="e.g. Beverages, Spare Parts"
          />
        </div>
        <div className="md:col-span-3">
          <label className="ui-label" htmlFor="cat-description">Description</label>
          <input
            id="cat-description"
            type="text"
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
            className="ui-input w-full"
            placeholder="Optional"
          />
        </div>
        <div className="flex items-end">
          <button type="button" onClick={addCategory} className="ui-btn ui-btn-secondary w-full">
            Add
          </button>
        </div>
      </div> : null}

        <div className="ui-table-scroll master-item-table-scroll">
          <table className={`ui-table ui-table-wide ui-table-sticky master-auto-table category-master-table ${rows.length ? '' : 'cash-bank-empty-table'}`}>
            <thead>
              <tr>
                <ColumnHeader label="Category" col="name" state={catFilters} />
                <ColumnHeader label="Description" col="description" state={catFilters} className="master-grow-column" />
                <ColumnHeader label="Items" col="items" state={catFilters} className="ui-num" align="right" />
              </tr>
            </thead>
            <tbody className="ui-rows">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan="3">
                    <EmptyState
                      icon={Tags}
                      kind="new"
      title="No categories yet"
                      description="Name the groups you sort your catalogue into — items pick from this list, and discount rules match on it."
                    />
                  </td>
                </tr>
              ) : (
                rows.map((c) => {
                  const isEditing = Number(editing?.id) === Number(c.id);
                  return (
                    <tr key={c.id} tabIndex={(!isEditing) ? 0 : undefined} onContextMenu={event => (!isEditing) && dispatchRowAction(event, (row, rect) => { categoryActionAnchorRef.current = contextMenuAnchor(row, rect); setCategoryActionId(c.id); })} onKeyDown={event => (!isEditing) && dispatchRowAction(event, (row, rect) => { categoryActionAnchorRef.current = contextMenuAnchor(row, rect); setCategoryActionId(c.id); })} className="ui-hover-sunken">
                      <td className="px-4 py-2.5 ui-col-entity">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editing.name}
                            onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                            className="ui-input w-full px-2 ui-ctl-compact"
                          />
                        ) : (
                          <span>{c.name}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 ui-col-meta master-grow-column">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editing.description}
                            onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                            className="ui-input w-full px-2 ui-ctl-compact"
                          />
                        ) : (
                          <span className="ui-muted">{c.description || '—'}</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right ui-num">{countFor(c.name)}{isEditing ? <div className="mt-2 flex gap-2"><button type="button" onClick={saveEdit} className="ui-btn ui-btn-primary ui-btn-sm">Save</button><button type="button" onClick={() => setEditing(null)} className="ui-btn ui-btn-secondary ui-btn-sm">Cancel</button></div> : null}</td>

                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      {categoryActionId != null ? <Popover anchorRef={categoryActionAnchorRef} onClose={() => setCategoryActionId(null)} minWidth={150}>
        <div className="py-1" role="menu">
          <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm ui-hover-sunken" onClick={() => { const row = categories.find((c) => c.id === categoryActionId); setCategoryActionId(null); if (row) setEditing({ id: row.id, name: row.name, description: row.description || '' }); }}><Pencil size={15} /> Edit</button>
          <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-[rgb(var(--neg))] ui-hover-sunken" onClick={() => { const row = categories.find((c) => c.id === categoryActionId); setCategoryActionId(null); if (row) deleteCategory(row); }}><Trash2 size={15} /> Delete</button>
        </div>
      </Popover> : null}
      <TableTotals count={rows.length} totalCount={rows.length} noun="categories" />
    </DocumentListShell>
  );
};

export const GstRatesList = ({ db, setDb, currentCompany }) => {
  const gstRates = (db.gstRates || [])
    .filter((r) => r.companyId === currentCompany.id)
    .slice()
    .sort((a, b) => Number(a.rate) - Number(b.rate));

  const [drawer, setDrawer] = useState(null);
  const [actionId, setActionId] = useState(null);
  const actionAnchorRef = useRef(null);
  const activeActionRate = gstRates.find((rate) => rate.id === actionId) || null;

  const saveRate = async (event) => {
    event.preventDefault();
    const draft = drawer?.draft || {};
    const existing = drawer.index != null ? gstRates.find((r) => r.id === drawer.index) : null;
    const rate = existing ? Number(existing.rate) : Number(draft.rate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      notify.error('Please enter a valid GST rate (0 to 100).');
      return;
    }

    const exists = !existing && gstRates.some((r) => Number(r.rate) === rate);
    if (exists) {
      notify.error('This GST rate already exists.');
      return;
    }

    const name = String(draft.name || '').trim() || `GST ${rate}%`;

    if (existing) {
      const updated = { ...existing, name };
      await patchMaster(updated, { name });
      setDb({ ...db, gstRates: (db.gstRates || []).map((r) => r.id === drawer.index ? updated : r) });
      setDrawer(null);
      notify.success(`${name} updated.`);
      return;
    }

    const nextId = Math.max(0, ...(db.gstRates || []).map((r) => Number(r.id) || 0)) + 1;
    const next = {
      id: nextId,
      companyId: currentCompany.id,
      rate,
      name,
      active: true,
    };

    // The named rate becomes a ledger of its own, so tax collected under it
    // is visible in the chart of accounts, not just inside document totals.
    const coa = Array.isArray(db.chartOfAccounts) ? db.chartOfAccounts : [];
    const ledgerExists = coa.some(
      (a) => a.companyId === currentCompany.id && String(a.name || '').trim().toLowerCase() === name.toLowerCase()
    );
    const nextCoaId = coa.reduce((m, a) => Math.max(m, Number(a.id) || 0), 0) + 1;
    const dutiesGroup = (db.accountGroups || []).find(
      (g) => g.companyId === currentCompany.id && /duties|taxes/i.test(String(g.name || ''))
    );
    const rateLedger = ledgerExists
      ? null
      : {
          id: nextCoaId,
          companyId: currentCompany.id,
          code: `GST-${String(rate).replace('.', '_')}`,
          name,
          ledgerCategory: 'Tax',
          groupId: dutiesGroup?.id ?? null,
          type: 'Liability',
          subType: 'Duties & Taxes',
          main: 'Balance Sheet',
          balance: 0,
          gstRate: rate,
          createdAt: new Date().toISOString(),
        };

    // The rate is a reference list like any other: an invoice raised on
    // another machine has to be able to charge a rate this company added.
    const patch = await saveMaster('gstRates', name, { rate });

    setDb({
      ...db,
      gstRates: [...(db.gstRates || []), { ...next, ...patch }],
      ...(rateLedger ? { chartOfAccounts: [...coa, rateLedger] } : {}),
    });
    setDrawer(null);
    notify.success(rateLedger ? `${name} added — ledger created under Duties & Taxes.` : `${name} added.`);
  };

  const toggleRate = async (row) => {
    const updated = { ...row, active: row.active === false };
    await patchMaster(updated, { name: updated.name, data: { rate: updated.rate, active: updated.active } });
    setDb({ ...db, gstRates: (db.gstRates || []).map((r) => r.id === row.id ? updated : r) });
    setActionId(null);
    notify.success(`${updated.name || `GST ${updated.rate}%`} ${updated.active ? 'enabled' : 'disabled'}.`);
  };

  return (
    <DocumentListShell
      entity="gst"
      title="GST Rates"
      company={currentCompany}
      description=""
      className="gst-rates-page"
      primary={<button type="button" onClick={() => setDrawer({ index: null, draft: { rate: '', name: '' } })} className="ui-btn ui-btn-primary"><Plus size={15} /> Add rate</button>}
    >
        <div className="gst-rates-table-wrap">
          <table className="ui-table ui-table-wide ui-table-sticky w-full">
            <thead>
              <tr>
                <th>Rate</th>
                <th>Name</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody className="ui-rows">
              {gstRates.length === 0 ? (
                <tr>
                  <td colSpan="3" className="px-6 py-10 text-center ui-muted">
                    No GST rates found
                  </td>
                </tr>
              ) : (
                gstRates.map((r) => (
                  <tr key={r.id} tabIndex={0} onContextMenu={event => dispatchRowAction(event, (row, rect) => { actionAnchorRef.current = contextMenuAnchor(row, rect); setActionId(r.id); })} onKeyDown={event => dispatchRowAction(event, (row, rect) => { actionAnchorRef.current = contextMenuAnchor(row, rect); setActionId(r.id); })} className="ui-hover-sunken">
                    <td className="px-4 py-2.5 ui-col-entity">{Number(r.rate)}%</td>
                    <td className="px-4 py-2.5 ui-col-meta">{r.name || `GST ${Number(r.rate)}%`}</td>
                    <td className="px-4 py-2.5"><span className="ui-status-pill" data-tone={r.active === false ? 'muted' : 'positive'}>{r.active === false ? 'Inactive' : 'Active'}</span></td>

                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {activeActionRate ? <Popover anchorRef={actionAnchorRef} onClose={() => setActionId(null)} minWidth={148}>
          <div className="py-1" role="menu">
            <button type="button" role="menuitem" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-[rgb(var(--surface-2))]" onClick={() => { setDrawer({ index: activeActionRate.id, draft: { rate: activeActionRate.rate, name: activeActionRate.name || `GST ${Number(activeActionRate.rate)}%` } }); setActionId(null); }}><Pencil size={14} className="mr-2 inline" /> Edit name</button>
            <button type="button" role="menuitem" className="block w-full rounded px-3 py-2 text-left text-sm hover:bg-[rgb(var(--surface-2))]" onClick={() => toggleRate(activeActionRate)}>{activeActionRate.active === false ? <><ToggleRight size={14} className="mr-2 inline" /> Enable</> : <><ToggleLeft size={14} className="mr-2 inline" /> Disable</>}</button>
          </div>
        </Popover> : null}

        <Drawer open={Boolean(drawer)} onClose={() => setDrawer(null)} title={drawer?.index == null ? 'Add GST rate' : 'Edit GST rate name'} description={drawer?.index == null ? 'Set the percentage and display name for this rate.' : 'The saved GST percentage cannot be changed.'} widthClass="w-[min(26rem,92vw)]">
          {drawer ? <form className="space-y-4" onSubmit={saveRate}>
            <label className="ui-label block">Rate (%) *<input autoFocus type="number" min="0" max="100" step="0.01" required readOnly={drawer.index != null} className="ui-input w-full mt-1" value={drawer.draft.rate} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, rate: e.target.value } }))} placeholder="e.g. 18" /></label>
            <label className="ui-label block">{drawer.index == null ? 'Rate name' : 'Description / name'}<input className="ui-input w-full mt-1" value={drawer.draft.name} onChange={(e) => setDrawer((x) => ({ ...x, draft: { ...x.draft, name: e.target.value } }))} placeholder="e.g. GST 18%" /></label>
            <div className="flex justify-end gap-2 pt-2"><button type="button" className="ui-btn ui-btn-secondary" onClick={() => setDrawer(null)}>Cancel</button><button type="submit" className="ui-btn ui-btn-primary">Save rate</button></div>
          </form> : null}
        </Drawer>

    </DocumentListShell>
  );
};

const DocNumberingSettings = (props) => <NumberingDesigner key={props.currentCompany?.id || 'numbering'} {...props} />;

const DocTemplateSettings = ({ db, setDb, currentCompany }) => {
  const [docSettings, setDocSettings] = useState(() => getDocSettings(db, currentCompany));
  const [templatePreview, setTemplatePreview] = useState(null);

  useEffect(() => {
    setDocSettings(getDocSettings(db, currentCompany));
  }, [db, currentCompany]);

  const updateTemplateSetting = (voucherKey, patch) => {
    setDocSettings((prev) => ({
      ...prev,
      templates: {
        ...prev.templates,
        [voucherKey]: {
          ...prev.templates[voucherKey],
          ...patch,
        },
      },
    }));
  };

  const handleSave = () => {
    setDb({
      ...db,
      companies: db.companies.map((c) =>
        c.id === currentCompany.id
          ? {
              ...c,
              docSettings,
            }
          : c
      ),
    });
    notify.success('Template settings saved.');
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="ui-t-sec">Templates</h3>
        <button onClick={handleSave} className="px-4 py-2 ui-btn ui-btn-primary rounded-lg">
          Save
        </button>
      </div>

      <div className="ui-surface rounded-xl shadow-sm p-6 border space-y-4">
        <div>
          <h4 className="font-bold">Document Templates</h4>
          <p className="text-sm ui-muted">Choose a template and accent color for each voucher print layout.</p>
        </div>

        <div className="space-y-3">
          {VOUCHER_DEFS.map((v) => {
            const cfg = docSettings?.templates?.[v.key];
            const accent = ACCENT_OPTIONS.find((a) => a.id === cfg?.accentId) || ACCENT_OPTIONS[0];
            const templateName = TEMPLATE_OPTIONS.find((t) => t.id === cfg?.templateId)?.name || 'Classic';
            return (
              <div key={v.key} className="border rounded-lg p-4">
                <div className="flex items-center justify-between">
                  <div className="font-medium">{v.label}</div>
                  <div className="flex items-center gap-2">
                    <div className="text-sm ui-muted">{templateName}</div>
                    <button
                      type="button"
                      onClick={() =>
                        setTemplatePreview({
                          voucherLabel: v.label,
                          templateId: cfg?.templateId || 'classic',
                          accentBarClass: accent.barClass,
                        })
                      }
                      className="px-3 py-1.5 border rounded-lg text-sm ui-hover-sunken"
                    >
                      Preview
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 mt-3">
                  <div>
                    <label className="ui-label">Template</label>
                    <select
                      value={cfg?.templateId || 'classic'}
                      onChange={(e) => updateTemplateSetting(v.key, { templateId: e.target.value })}
                      className="ui-select w-full px-2 py-2"
                    >
                      {TEMPLATE_OPTIONS.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="ui-label">Accent Color</label>
                    <select
                      value={cfg?.accentId || 'blue'}
                      onChange={(e) => updateTemplateSetting(v.key, { accentId: e.target.value })}
                      className="ui-select w-full px-2 py-2"
                    >
                      {ACCENT_OPTIONS.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end">
                    <div className="w-full border rounded-lg overflow-hidden">
                      <div className={`h-2 ${accent.barClass}`} />
                      <div className="p-2 text-xs ui-muted">Preview header bar</div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {templatePreview && (
        <Modal onClose={() => setTemplatePreview(null)} title={`${templatePreview.voucherLabel} Template`} maxWidthClass="max-w-3xl">
          <TemplatePreview
            companyName={currentCompany?.name || ''}
            voucherLabel={templatePreview.voucherLabel}
            templateId={templatePreview.templateId}
            accentBarClass={templatePreview.accentBarClass}
          />
        </Modal>
      )}
    </div>
  );
};

const InvoiceTemplateSettings = (props) => <InvoiceTemplateDesigner key={props.currentCompany?.id || 'invoice-template'} {...props} />;

const CompanyProfile = ({ db, setDb, currentCompany }) => {
  const companyGstEnabled = isCompanyGstEnabled(currentCompany);
  const stateOptions = [
    'Andaman & Nicobar Islands',
    'Andhra Pradesh',
    'Arunachal Pradesh',
    'Assam',
    'Bihar',
    'Chandigarh',
    'Chhattisgarh',
    'Dadra & Nagar Haveli',
    'Daman & Diu',
    'Delhi',
    'Goa',
    'Gujarat',
    'Haryana',
    'Himachal Pradesh',
    'Jammu & Kashmir',
    'Jharkhand',
    'Karnataka',
    'Kerala',
    'Ladakh',
    'Lakshadweep',
    'Madhya Pradesh',
    'Maharashtra',
    'Manipur',
    'Meghalaya',
    'Mizoram',
    'Nagaland',
    'Odisha',
    'Puducherry',
    'Punjab',
    'Rajasthan',
    'Sikkim',
    'Tamil Nadu',
    'Telangana',
    'Tripura',
    'Uttar Pradesh',
    'Uttarakhand',
    'West Bengal',
  ];

  const codeForStateName = (name) => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return '';
    for (const [code, stateName] of Object.entries(GST_STATE_BY_CODE || {})) {
      if (String(stateName || '').trim().toLowerCase() === trimmed.toLowerCase()) return code;
    }
    return '';
  };

  const seedCompanyForm = () => {
    const profile = getCompanyGstProfile(currentCompany);
    return {
      name: currentCompany?.name || '',
      currency: 'INR',
      gstRegistration: companyGstEnabled && String(profile.gstRegistration || '').toLowerCase() === 'unregistered' ? 'Registered' : (profile.gstRegistration || 'Registered'),
      gstin: profile.gstin || '',
      state: profile.state || '',
    };
  };

  // Keyed to the company and reset during render on a switch — the effect
  // that re-seeded it also wiped in-progress edits whenever anything in db
  // changed, which was a bug, not a feature.
  const [companyForm, setCompanyForm] = useState(() => ({ key: currentCompany?.id, value: seedCompanyForm() }));
  if (companyForm.key !== currentCompany?.id) {
    setCompanyForm({ key: currentCompany?.id, value: seedCompanyForm() });
  }
  const formData = companyForm.value;
  const setFormData = (updater) =>
    setCompanyForm((p) => ({ ...p, value: typeof updater === 'function' ? updater(p.value) : updater }));

  const handleSave = () => {
    const gstinNormalized = String(formData.gstin || '').trim().toUpperCase();
    if (companyGstEnabled && !gstinNormalized) return notify.error('GSTIN is mandatory while GST is enabled.');
    const stateFromGstin = getGstStateFromGstin(gstinNormalized);
    const nextState = stateFromGstin || String(formData.state || '').trim();

    setDb({
      ...db,
      companies: db.companies.map((c) =>
        c.id === currentCompany.id
          ? {
              ...c,
              name: formData.name,
              currency: 'INR',
              gstRegistration: formData.gstRegistration,
              gstin: gstinNormalized,
              state: nextState,
              country: c.country || 'India',
            }
          : c
      ),
    });

    notify.success('Company profile saved.');
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="ui-t-sec">Company Profile</h3>
        <button onClick={handleSave} className="px-4 py-2 ui-btn ui-btn-primary rounded-lg">
          Save
        </button>
      </div>

      <div className="ui-surface rounded-xl shadow-sm p-6 border">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="ui-label">Company Name</label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData((p) => ({ ...p, name: e.target.value }))}
              className="ui-input w-full"
            />
          </div>

          <div>
            <label className="ui-label">Currency</label>
            <input
              type="text"
              value={formData.currency}
              readOnly
              className="ui-input w-full ui-sunken"
            />
          </div>

          <div>
            <label className="ui-label">GST Registration</label>
            <select
              value={formData.gstRegistration}
              onChange={(e) => setFormData((p) => ({ ...p, gstRegistration: e.target.value }))}
              className="ui-select w-full"
            >
              <option value="Registered">Registered</option>
              {!companyGstEnabled ? <option value="Unregistered">Unregistered</option> : null}
              <option value="Composition">Composition</option>
              <option value="SEZ">SEZ</option>
            </select>
          </div>

          <div>
            <label className="ui-label">GSTIN</label>
            <input
              type="text"
              value={formData.gstin}
              onChange={(e) => {
                const nextGstin = e.target.value;
                const stateFromGstin = getGstStateFromGstin(nextGstin);
                setFormData((p) => ({
                  ...p,
                  gstin: nextGstin,
                  state: stateFromGstin ? stateFromGstin : p.state,
                }));
              }}
              className="ui-input w-full"
              placeholder="e.g. 29ABCDE1234F1Z5"
            />
          </div>

          <div>
            <label className="ui-label">State</label>
            <PopupSelect
              label={null}
      title="Select State"
              value={formData.state}
              onChange={(next) => setFormData((p) => ({ ...p, state: next }))}
              options={stateOptions.map((s) => ({ value: s, label: s, code: codeForStateName(s) }))}
              placeholder="Select State"
            />
          </div>

          <div className="flex items-end">
            <div className="w-full text-sm ui-muted ui-sunken border rounded-lg px-3 py-2">
              Effective GST: {String(formData.state || '').trim() ? `${formData.state}` : 'Set state'}
            </div>
          </div>
        </div>
      </div>

    </div>
  );
};

const TaxCompliancesView = ({ db, setDb, currentCompany }) => {
  const [saving, setSaving] = useState(false);

  const savedProfile = (currentCompany?.profile && typeof currentCompany.profile === 'object') ? currentCompany.profile : {};
  const savedTax = (savedProfile?.taxCompliances && typeof savedProfile.taxCompliances === 'object') ? savedProfile.taxCompliances : {};

  const stateOptions = Array.from(
    new Set(Object.values(GST_STATE_BY_CODE || {}).map((s) => String(s || '').trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const codeForStateName = (name) => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return '';
    for (const [code, stateName] of Object.entries(GST_STATE_BY_CODE || {})) {
      if (String(stateName || '').trim().toLowerCase() === trimmed.toLowerCase()) return code;
    }
    return '';
  };

  const [gstEnabled, setGstEnabled] = useState(() => isCompanyGstEnabled(currentCompany));
  const [tdsEnabled, setTdsEnabled] = useState(() => Boolean(savedTax?.tds?.enabled ?? false));
  const [tcsEnabled, setTcsEnabled] = useState(() => Boolean(savedTax?.tcs?.enabled ?? false));

  const [gst, setGst] = useState(() => {
    const profile = getCompanyGstProfile(currentCompany);
    return {
      gstRegistration: profile.gstRegistration || 'Registered',
      gstin: profile.gstin || '',
      state: profile.state || '',
    };
  });

  const [tds, setTds] = useState(() => {
    const t = (savedTax?.tds && typeof savedTax.tds === 'object') ? savedTax.tds : {};
    return {
      registrationType: t.registrationType || 'Applicable',
      tan: t.tan || '',
      state: t.state || '',
      deductorName: t.deductorName || '',
      deductorType: t.deductorType || '',
      defaultNatureCode: t.defaultNatureCode || '',
    };
  });

  const [tcs, setTcs] = useState(() => {
    const t = (savedTax?.tcs && typeof savedTax.tcs === 'object') ? savedTax.tcs : {};
    return {
      registrationType: t.registrationType || 'Applicable',
      tan: t.tan || '',
      state: t.state || '',
    };
  });

  useEffect(() => {
    const profile = getCompanyGstProfile(currentCompany);
    const nextSavedProfile = (currentCompany?.profile && typeof currentCompany.profile === 'object') ? currentCompany.profile : {};
    const nextSavedTax = (nextSavedProfile?.taxCompliances && typeof nextSavedProfile.taxCompliances === 'object') ? nextSavedProfile.taxCompliances : {};
    setGst({
      gstRegistration: profile.gstRegistration || 'Registered',
      gstin: profile.gstin || '',
      state: profile.state || '',
    });
    setGstEnabled(isCompanyGstEnabled(currentCompany));
    setTdsEnabled(Boolean(nextSavedTax?.tds?.enabled ?? false));
    setTcsEnabled(Boolean(nextSavedTax?.tcs?.enabled ?? false));
    setTds({
      registrationType: nextSavedTax?.tds?.registrationType || 'Applicable',
      tan: nextSavedTax?.tds?.tan || '',
      state: nextSavedTax?.tds?.state || '',
    });
    setTcs({
      registrationType: nextSavedTax?.tcs?.registrationType || 'Applicable',
      tan: nextSavedTax?.tcs?.tan || '',
      state: nextSavedTax?.tcs?.state || '',
    });
  }, [currentCompany, db]);

  const saveAll = async () => {
    const gstReg = String(gst.gstRegistration || 'Registered').trim() || 'Registered';
    const gstinNormalized = String(gst.gstin || '').trim().toUpperCase();
    const stateFromGstin = getGstStateFromGstin(gstinNormalized);
    const nextGstState = stateFromGstin || String(gst.state || '').trim();

    const normalizedTdsTan = String(tds.tan || '').trim().toUpperCase();
    const normalizedTcsTan = String(tcs.tan || '').trim().toUpperCase();
    const nextTdsState = String(tds.state || '').trim();
    const nextTcsState = String(tcs.state || '').trim();

    if (gstEnabled) {
      if (!nextGstState) return notify.error('GST State is required when GST is enabled.');
      if (gstReg !== 'Unregistered' && !gstinNormalized) return notify.error('GSTIN is required for the selected GST Registration type.');
    }
    if (tdsEnabled) {
      if (!normalizedTdsTan) return notify.error('TDS TAN Number is required when TDS is enabled.');
      if (!nextTdsState) return notify.error('TDS State is required when TDS is enabled.');
    }
    if (tcsEnabled) {
      if (!normalizedTcsTan) return notify.error('TCS TAN Number is required when TCS is enabled.');
      if (!nextTcsState) return notify.error('TCS State is required when TCS is enabled.');
    }

    const nextTax = {
      ...(savedTax || {}),
      gstEnabled: Boolean(gstEnabled),
      tds: {
        enabled: Boolean(tdsEnabled),
        registrationType: String(tds.registrationType || 'Applicable').trim() || 'Applicable',
        tan: normalizedTdsTan,
        state: nextTdsState,
        /* The deductor, as the challan and the return need it named. */
        deductorName: String(tds.deductorName || '').trim(),
        deductorType: String(tds.deductorType || '').trim(),
        defaultNatureCode: String(tds.defaultNatureCode || '').trim().toUpperCase(),
      },
      tcs: {
        enabled: Boolean(tcsEnabled),
        registrationType: String(tcs.registrationType || 'Applicable').trim() || 'Applicable',
        tan: normalizedTcsTan,
        state: nextTcsState,
      },
    };

    setSaving(true);
    try {
      setDb({
        ...db,
        companies: (db.companies || []).map((c) =>
          c.id === currentCompany.id
            ? {
                ...c,
                gstEnabled: Boolean(gstEnabled),
                gstRegistration: gstReg,
                gstin: gstEnabled ? gstinNormalized : c.gstin,
                state: gstEnabled ? nextGstState : c.state,
                country: c.country || 'India',
                profile: {
                  ...(c?.profile && typeof c.profile === 'object' ? c.profile : {}),
                  taxCompliances: nextTax,
                },
              }
            : c
        ),
      });

      // NOTE: tax & compliance settings are stored locally only. The old
      // PUT /api/profile/company call was removed with the unused Sequelize
      // backend that served it; the live API has no such route, so the request
      // never reached a handler and its failure was never checked. A real
      // endpoint lands with the server-side company profile work.
      notify.success('Tax & compliances saved.');
      return;
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex items-center justify-between">
        <div>
          <div className="ui-t-sec">Tax & Compliances</div>
          <div className="text-sm ui-muted">GST, TDS and TCS settings</div>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={saveAll}
          className={`px-4 py-2 rounded-lg ${saving ? 'ui-sunken ui-subtle' : 'ui-btn ui-btn-primary '}`}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>
      </div>

      <div className="border rounded-xl p-5 shadow-sm ui-surface">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-semibold ui-fg">GST</div>
            <div className="text-xs ui-muted">Enable GST and keep registration details</div>
          </div>
          <label className="flex items-center gap-2 text-sm ui-fg select-none">
            <input
              type="checkbox"
              checked={gstEnabled}
              onChange={(e) => setGstEnabled(e.target.checked)}
              className="ui-checkbox"
            />
            <span>Enabled</span>
          </label>
        </div>

        {!gstEnabled ? (
          <div className="mt-4 text-sm ui-muted ui-sunken border rounded-lg px-3 py-3">
            GST is disabled.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
            <div>
              <label className="ui-label">GST Registration Type</label>
              <select
                value={gst.gstRegistration}
                onChange={(e) => setGst((p) => ({ ...p, gstRegistration: e.target.value }))}
                className="ui-select w-full ui-surface"
              >
                <option value="Registered">Registered</option>
                <option value="Unregistered">Unregistered</option>
                <option value="Composition">Composition</option>
                <option value="SEZ">SEZ</option>
              </select>
            </div>

            <div>
              <label className="ui-label">GST Number (GSTIN)</label>
              <input
                value={gst.gstin}
                onChange={(e) => {
                  const nextGstin = e.target.value;
                  const stateFromGstin = getGstStateFromGstin(nextGstin);
                  setGst((p) => ({
                    ...p,
                    gstin: nextGstin,
                    state: stateFromGstin ? stateFromGstin : p.state,
                  }));
                }}
                className="ui-input w-full"
                placeholder="e.g. 29ABCDE1234F1Z5"
              />
              <div className="text-xs ui-muted mt-1">State auto-fills from GSTIN (first 2 digits).</div>
            </div>

            <div>
              <label className="ui-label">State</label>
              <PopupSelect
                label={null}
      title="Select State"
                value={gst.state}
                onChange={(next) => setGst((p) => ({ ...p, state: next }))}
                options={stateOptions.map((s) => ({ value: s, label: s, code: codeForStateName(s) }))}
                placeholder="Select State"
              />
            </div>

            <div className="flex items-end">
              <div className="w-full text-sm ui-muted ui-sunken border rounded-lg px-3 py-2">
                Effective GST: {String(gst.state || '').trim() ? `${gst.state}` : 'Set state'}
              </div>
            </div>
          </div>
        )}
      </div>

      {gstEnabled ? <EInvoiceSettings currentCompany={currentCompany} /> : null}

      <div className="border rounded-xl p-5 shadow-sm ui-surface">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-semibold ui-fg">TDS</div>
            <div className="text-xs ui-muted">Enable TDS and keep TAN details</div>
          </div>
          <label className="flex items-center gap-2 text-sm ui-fg select-none">
            <input
              type="checkbox"
              checked={tdsEnabled}
              onChange={(e) => setTdsEnabled(e.target.checked)}
              className="ui-checkbox"
            />
            <span>Enabled</span>
          </label>
        </div>

        {!tdsEnabled ? (
          <div className="mt-4 text-sm ui-muted ui-sunken border rounded-lg px-3 py-3">
            TDS is disabled.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
            <div>
              <label className="ui-label">Registration Type</label>
              <select
                value={tds.registrationType}
                onChange={(e) => setTds((p) => ({ ...p, registrationType: e.target.value }))}
                className="ui-select w-full ui-surface"
              >
                <option value="Applicable">Applicable</option>
                <option value="Not Applicable">Not Applicable</option>
              </select>
            </div>
            <div>
              <label className="ui-label">TDS Number (TAN)</label>
              <input
                value={tds.tan}
                onChange={(e) => {
                  const next = e.target.value;
                  const maybeState = getGstStateFromGstin(next);
                  setTds((p) => ({ ...p, tan: next, state: maybeState ? maybeState : p.state }));
                }}
                className="ui-input w-full"
                placeholder="Enter TAN"
              />
            </div>
            <div>
              <label className="ui-label">State</label>
              <PopupSelect
                label={null}
      title="Select State"
                value={tds.state}
                onChange={(next) => setTds((p) => ({ ...p, state: next }))}
                options={stateOptions.map((s) => ({ value: s, label: s, code: codeForStateName(s) }))}
                placeholder="Select State"
              />
            </div>

            <div>
              <label className="ui-label" htmlFor="tds-deductor-name">Deductor name</label>
              <input
                id="tds-deductor-name"
                value={tds.deductorName}
                onChange={(e) => setTds((p) => ({ ...p, deductorName: e.target.value }))}
                className="ui-input w-full"
                placeholder={currentCompany?.name || 'As registered against the TAN'}
              />
              <div className="ui-caption mt-1">Printed on challans and carried into the quarterly return.</div>
            </div>

            <div>
              <label className="ui-label" htmlFor="tds-deductor-type">Deductor type</label>
              <select
                id="tds-deductor-type"
                value={tds.deductorType}
                onChange={(e) => setTds((p) => ({ ...p, deductorType: e.target.value }))}
                className="ui-select w-full ui-surface"
              >
                <option value="">Select</option>
                <option value="COMPANY">Company</option>
                <option value="FIRM">Firm / LLP</option>
                <option value="INDIVIDUAL_HUF">Individual or HUF</option>
                <option value="GOVERNMENT">Government</option>
                <option value="OTHER">Other</option>
              </select>
            </div>

            {/*
              A default nature, for the ordinary case.
              Most companies deduct under one section far more often than the
              rest; naming it here means a bill against a vendor nobody has
              configured still knows what it is. A nature on the vendor, or on
              the document, still wins over it.
            */}
            <div className="sm:col-span-2">
              <label className="ui-label" htmlFor="tds-default-nature">Default TDS nature</label>
              <select
                id="tds-default-nature"
                value={tds.defaultNatureCode}
                onChange={(e) => setTds((p) => ({ ...p, defaultNatureCode: e.target.value }))}
                className="ui-select w-full ui-surface"
              >
                <option value="">— none —</option>
                {TDS_NATURES.filter((n) => n.active !== false).map((n) => (
                  <option key={n.code} value={n.code}>{n.name}</option>
                ))}
              </select>
              <div className="ui-caption mt-1">
                Used only where neither the document nor the party names one. The section, rate and threshold come from
                the rule in force on each document’s own date.
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="border rounded-xl p-5 shadow-sm ui-surface">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="text-sm font-semibold ui-fg">TCS</div>
            <div className="text-xs ui-muted">Enable TCS and keep TAN details</div>
          </div>
          <label className="flex items-center gap-2 text-sm ui-fg select-none">
            <input
              type="checkbox"
              checked={tcsEnabled}
              onChange={(e) => setTcsEnabled(e.target.checked)}
              className="ui-checkbox"
            />
            <span>Enabled</span>
          </label>
        </div>

        {!tcsEnabled ? (
          <div className="mt-4 text-sm ui-muted ui-sunken border rounded-lg px-3 py-3">
            TCS is disabled.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
            <div>
              <label className="ui-label">Registration Type</label>
              <select
                value={tcs.registrationType}
                onChange={(e) => setTcs((p) => ({ ...p, registrationType: e.target.value }))}
                className="ui-select w-full ui-surface"
              >
                <option value="Applicable">Applicable</option>
                <option value="Not Applicable">Not Applicable</option>
              </select>
            </div>
            <div>
              <label className="ui-label">TCS Number (TAN)</label>
              <input
                value={tcs.tan}
                onChange={(e) => {
                  const next = e.target.value;
                  const maybeState = getGstStateFromGstin(next);
                  setTcs((p) => ({ ...p, tan: next, state: maybeState ? maybeState : p.state }));
                }}
                className="ui-input w-full"
                placeholder="Enter TAN"
              />
            </div>
            <div>
              <label className="ui-label">State</label>
              <PopupSelect
                label={null}
      title="Select State"
                value={tcs.state}
                onChange={(next) => setTcs((p) => ({ ...p, state: next }))}
                options={stateOptions.map((s) => ({ value: s, label: s, code: codeForStateName(s) }))}
                placeholder="Select State"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export const GstRegistrationsSettings = ({ db, setDb, currentCompany }) => {
  const permissions = usePermissions();
  const canEdit = permissions.permissions.size === 0 || permissions.can('SETTINGS::Tax Settings::EDIT');
  const profile = currentCompany?.profile && typeof currentCompany.profile === 'object' ? currentCompany.profile : {};
  const tax = profile?.taxCompliances && typeof profile.taxCompliances === 'object' ? profile.taxCompliances : {};
  const gstEnabled = isCompanyGstEnabled(currentCompany);
  const primarySeed = {
    id: 'primary',
    primary: true,
    status: gstEnabled ? 'Active' : 'Inactive',
    registrationType: String(currentCompany?.gstRegistration || '').toLowerCase() === 'unregistered' ? 'Regular' : (currentCompany?.gstRegistration || 'Regular'),
    gstin: currentCompany?.gstin || '',
    state: currentCompany?.state || '',
    assesseeOtherTerritory: false,
    periodicity: 'Monthly',
    username: '',
    filingMode: 'Not Applicable',
    eInvoiceApplicable: false,
  };
  const savedRows = Array.isArray(tax.gstRegistrations) && tax.gstRegistrations.length ? tax.gstRegistrations : (gstEnabled ? [primarySeed] : []);
  const [rows, setRows] = useState(savedRows);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [menuId, setMenuId] = useState('');

  useEffect(() => {
    const nextProfile = currentCompany?.profile && typeof currentCompany.profile === 'object' ? currentCompany.profile : {};
    const nextTax = nextProfile?.taxCompliances && typeof nextProfile.taxCompliances === 'object' ? nextProfile.taxCompliances : {};
    const nextEnabled = isCompanyGstEnabled(currentCompany);
    const nextRows = Array.isArray(nextTax.gstRegistrations) && nextTax.gstRegistrations.length
      ? nextTax.gstRegistrations
      : (nextEnabled ? [{ ...primarySeed, status: 'Active', gstin: currentCompany?.gstin || '', state: currentCompany?.state || '', registrationType: String(currentCompany?.gstRegistration || '').toLowerCase() === 'unregistered' ? 'Regular' : (currentCompany?.gstRegistration || 'Regular') }] : []);
    setRows(nextRows);
  }, [currentCompany?.id]);

  const stateOptions = useMemo(() => Array.from(new Set(Object.values(GST_STATE_BY_CODE || {}))).filter(Boolean).sort().map((state) => ({ value: state, label: state })), []);
  const visibleRows = rows.filter((row) => [row.gstin, row.state, row.registrationType, row.periodicity, row.status].some((value) => String(value || '').toLowerCase().includes(query.trim().toLowerCase())));
  const selected = rows.find((row) => String(row.id) === String(selectedId)) || null;

  const openRecord = (row, edit = false) => {
    if (edit && !canEdit) return;
    setSelectedId(String(row.id));
    setDraft({ ...row });
    setEditing(edit);
    setMenuId('');
  };
  const closeDrawer = () => { setSelectedId(''); setDraft(null); setEditing(false); };
  const addRegistration = () => {
    if (!canEdit) return;
    const row = { ...primarySeed, id: `gst-${Date.now()}`, primary: false, gstin: '', state: '', registrationType: 'Regular' };
    setSelectedId(row.id); setDraft(row); setEditing(true);
  };
  const enableGst = () => {
    if (!canEdit) return;
    const row = { ...primarySeed, id: 'primary', primary: true, status: 'Active', gstin: '', state: '', registrationType: 'Regular' };
    setSelectedId(row.id); setDraft(row); setEditing(true);
  };
  const persist = (nextRows) => {
    const primary = nextRows.find((row) => row.primary) || nextRows[0];
    setRows(nextRows);
    setDb({
      ...db,
      companies: (db.companies || []).map((company) => company.id === currentCompany.id ? {
        ...company,
        gstEnabled: true,
        gstRegistration: primary?.registrationType || company.gstRegistration,
        gstin: primary?.gstin || company.gstin,
        state: primary?.state || company.state,
        profile: { ...(company.profile || {}), taxCompliances: { ...((company.profile || {}).taxCompliances || {}), gstEnabled: true, gstRegistrations: nextRows } },
      } : company),
    });
  };
  const saveDraft = () => {
    if (!canEdit) return;
    const gstin = String(draft?.gstin || '').trim().toUpperCase();
    const state = getGstStateFromGstin(gstin) || String(draft?.state || '').trim();
    if (!gstin) return notify.error('GSTIN is mandatory to enable GST.');
    if (!/^\d{2}[A-Z0-9]{13}$/.test(gstin) || !getGstStateFromGstin(gstin)) return notify.error('Enter a valid 15-character GSTIN.');
    if (!state) return notify.error('State is required.');
    const saved = { ...draft, gstin, state };
    const exists = rows.some((row) => String(row.id) === String(saved.id));
    persist(exists ? rows.map((row) => String(row.id) === String(saved.id) ? saved : row) : [...rows, saved]);
    notify.success('GST registration saved.');
    setEditing(false); setDraft(saved);
  };
  const removeRegistration = async (row) => {
    if (!canEdit) return;
    setMenuId('');
    if (row.primary) return notify.error('The primary GST registration cannot be deleted.');
    if (!await confirmDialog({ title: 'Delete GST registration?', message: `Delete ${row.gstin || 'this registration'}?`, confirmLabel: 'Delete' })) return;
    persist(rows.filter((item) => String(item.id) !== String(row.id)));
    if (String(selectedId) === String(row.id)) closeDrawer();
  };

  return (
    <div className="settings-branches gst-registration-settings space-y-3">
      {!gstEnabled && !editing ? (
        <div className="ui-card p-5">
          <div className="ui-t-sec">GST is not enabled</div>
          <p className="ui-muted mt-1 text-sm">Enable GST and enter the Head Office registration details. The first registration becomes the default HO GST; additional registrations can be added here later.</p>
          <button type="button" className="ui-btn ui-btn-primary mt-4" disabled={!canEdit} onClick={enableGst}><Plus size={14} /> Enable GST</button>
        </div>
      ) : null}
      {gstEnabled ? <>
      <div className="branch-list-toolbar flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[rgb(var(--heading-bg))] px-3 py-2">
        <div><div className="ui-t-sec">GST Registrations</div><div className="ui-caption">{visibleRows.length} {visibleRows.length === 1 ? 'registration' : 'registrations'}</div></div>
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          <div className="relative w-full max-w-xs"><Search size={14} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 ui-muted" /><input value={query} onChange={(event) => setQuery(event.target.value)} className="ui-input w-full bg-[rgb(var(--surface))] ps-8" placeholder="Search GST registrations" /></div>
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => exportRows({ fileName: 'GST Registrations', label: 'registration(s)', columns: [{ key: 'gstin', label: 'GSTIN' }, { key: 'state', label: 'State' }, { key: 'registrationType', label: 'Registration Type' }, { key: 'periodicity', label: 'Periodicity' }, { key: 'status', label: 'Status' }], rows: visibleRows })}><Download size={14} /> Export</button>
          <button type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={!canEdit} onClick={addRegistration}><Plus size={14} /> Add Other GST</button>
        </div>
      </div>
      <div className="branch-table-wrap ui-surface border rounded-lg overflow-hidden">
        <table className="branch-table ui-table w-full table-fixed ui-settled">
          <colgroup><col style={{ width: '26%' }} /><col style={{ width: '20%' }} /><col style={{ width: '20%' }} /><col style={{ width: '18%' }} /><col style={{ width: '16%' }} /></colgroup>
          <thead><tr><th className="ui-th">GSTIN</th><th className="ui-th">State</th><th className="ui-th">Registration Type</th><th className="ui-th">Periodicity</th><th className="ui-th">Status</th></tr></thead>
          <tbody>{visibleRows.map((row) => <tr key={row.id} className="cursor-pointer" onClick={() => openRecord(row, canEdit)}>
            <td className="ui-td ui-mono"><button type="button" className="hover:underline" onClick={(event) => { event.stopPropagation(); openRecord(row, canEdit); }}>{row.gstin || 'Add details'}</button></td>
            <td className="ui-td">{row.state || ''}</td><td className="ui-td">{row.registrationType || ''}</td><td className="ui-td">{row.periodicity || ''}</td>
            <td className="ui-td"><span className={row.status === 'Inactive' ? 'ui-pill ui-pill-neutral' : 'ui-pill ui-pill-pos'}>{row.status || 'Active'}</span></td>
          </tr>)}</tbody>
        </table>
      </div>
      </> : null}

      {selectedId ? <button type="button" className="settings-drawer-backdrop" aria-label="Close GST details" onClick={closeDrawer} /> : null}
      {selectedId && draft ? <aside className="settings-side-drawer branch-detail-card space-y-3">
        <div className="settings-drawer-heading flex items-center justify-between"><div><div className="ui-t-sec">{draft.primary ? 'GST Details' : 'Other GST Details'}</div><div className="ui-caption">Registration and filing information</div></div><button type="button" className="ui-btn ui-btn-ghost ui-btn-sm" onClick={closeDrawer}>Close</button></div>
        {editing && canEdit ? <div className="branch-editor-form space-y-3">
          <section className="branch-editor-section grid grid-cols-2 gap-3"><div className="branch-editor-section-title col-span-2">GST Registration Details</div>
            <div><label className="ui-label">Registration Status</label><select className="ui-select w-full" value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value })}><option>Active</option><option>Inactive</option></select></div>
            <div><label className="ui-label">Registration Type</label><select className="ui-select w-full" value={draft.registrationType} onChange={(event) => setDraft({ ...draft, registrationType: event.target.value })}><option>Regular</option><option>Composition</option><option>SEZ</option></select></div>
            <div><label className="ui-label">GSTIN/UIN</label><input className="ui-input ui-mono w-full" value={draft.gstin} maxLength={15} onChange={(event) => { const gstin = event.target.value.toUpperCase(); setDraft({ ...draft, gstin, state: getGstStateFromGstin(gstin) || draft.state }); }} /></div>
            <div><PopupSelect label="State" value={draft.state} onChange={(state) => setDraft({ ...draft, state })} options={stateOptions} placeholder="Select state" /></div>
            <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" className="ui-checkbox" checked={Boolean(draft.assesseeOtherTerritory)} onChange={(event) => setDraft({ ...draft, assesseeOtherTerritory: event.target.checked })} /> Assessee of Other Territory</label>
          </section>
          <section className="branch-editor-section grid grid-cols-2 gap-3"><div className="branch-editor-section-title col-span-2">Filing Details</div>
            <div><label className="ui-label">Periodicity of GSTR-1</label><select className="ui-select w-full" value={draft.periodicity} onChange={(event) => setDraft({ ...draft, periodicity: event.target.value })}><option>Monthly</option><option>Quarterly</option></select></div>
            <div><label className="ui-label">GST Username</label><input className="ui-input w-full" value={draft.username} onChange={(event) => setDraft({ ...draft, username: event.target.value })} /></div>
            <div><label className="ui-label">Mode of Filing</label><select className="ui-select w-full" value={draft.filingMode} onChange={(event) => setDraft({ ...draft, filingMode: event.target.value })}><option>Not Applicable</option><option>Online</option><option>Offline</option></select></div>
            <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" className="ui-checkbox" checked={Boolean(draft.eInvoiceApplicable)} onChange={(event) => setDraft({ ...draft, eInvoiceApplicable: event.target.checked })} /> e-Invoicing applicable</label>
          </section>
          <div className="flex justify-end gap-2"><button type="button" className="ui-btn ui-btn-secondary" onClick={closeDrawer}>Cancel</button><button type="button" className="ui-btn ui-btn-primary" disabled={!canEdit} onClick={saveDraft}>Save</button></div>
        </div> : <div className="grid grid-cols-2 gap-3">{[['Registration Status', draft.status], ['State', draft.state], ['Registration Type', draft.registrationType], ['GSTIN/UIN', draft.gstin], ['GSTR-1 Periodicity', draft.periodicity], ['GST Username', draft.username], ['Mode of Filing', draft.filingMode], ['e-Invoicing', draft.eInvoiceApplicable ? 'Yes' : 'No']].map(([label, value]) => <div key={label}><div className="ui-detail-label">{label}</div><div className="ui-detail-value">{value || ''}</div></div>)}</div>}
      </aside> : null}
    </div>
  );
};

export const SettingsView = ({ db, setDb, currentCompany, initialTab = 'company', showSidebar = true, onOpenCompanyList = null, onAddCompany = null }) => {
  const permissions = usePermissions();
  const mayEditCompany = Boolean(permissions?.can?.('SETTINGS::Company Profile::EDIT'));
  const [activeTab, setActiveTab] = useState(() => (String(initialTab || 'company') === 'tax' ? 'tax' : 'company'));
  /*
   * Company Profile sat permanently open as a form, while its two neighbours
   * under Organisation — Branches and Warehouses — show the record and put you
   * into a form only when you ask. Three screens describing the same kind of
   * thing behaved two different ways, and the one that mattered most was the
   * odd one out: a form that is always open is a screen you can change by
   * leaning on the keyboard.
   */
  const [editingCompany, setEditingCompany] = useState(false);
  const companyCount = (db?.companies || []).length;
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const next = String(initialTab || 'company');
    setActiveTab(next === 'tax' ? 'tax' : 'company');
  }, [initialTab]);

  const COMPANY_ENTITY_TYPES = ['Proprietorship', 'Partnership', 'Pvt Ltd', 'Ltd', 'LLP'];
  const INDUSTRY_OPTIONS = ['Retail', 'Manufacturing', 'Services'];
  const COUNTRY_OPTIONS = ['India'];
  const TZ_OPTIONS = ['Asia/Kolkata'];
  const CURRENCY_OPTIONS = CURRENCY_CATALOG.map((currency) => currency.code);

  const saved = (currentCompany && typeof currentCompany === 'object' ? currentCompany.profile : null) || {};
  const companySettings = (saved.companySettings && typeof saved.companySettings === 'object') ? saved.companySettings : {};

  const [form, setForm] = useState(() => ({
    companyName: companySettings.companyName || currentCompany?.name || '',
    legalName: companySettings.legalName || (currentCompany?.name || ''),
    tradeName: companySettings.tradeName || '',
    entityType: companySettings.entityType || 'Proprietorship',
    industries: Array.isArray(companySettings.industries) ? companySettings.industries : [],
    incorporationDate: companySettings.incorporationDate || '',
    financialYearStart: companySettings.financialYearStart || '',
    booksBeginDate: companySettings.booksBeginDate || '',
    baseCurrency: companySettings.baseCurrency || 'INR',
    country: companySettings.country || 'India',
    timeZone: companySettings.timeZone || 'Asia/Kolkata',

    officialEmail: companySettings.officialEmail || '',
    phone: companySettings.phone || '',
    website: companySettings.website || '',

    regAddress1: companySettings.regAddress1 || '',
    regAddress2: companySettings.regAddress2 || '',
    regCity: companySettings.regCity || '',
    regStateCode: getCompanyStateCode(currentCompany),
    regPincode: companySettings.regPincode || '',
    regCountry: companySettings.regCountry || 'India',
    cin: companySettings.cin || '',
    pan: companySettings.pan || '',
    gstin: companySettings.gstin || currentCompany?.gstin || '',
    numberFormat: companySettings.numberFormat || '12,34,567.89',
    decimalPlaces: companySettings.decimalPlaces ?? 2,
    dateFormat: companySettings.dateFormat || 'DD-MM-YYYY',
    logo: companySettings.logo || currentCompany?.logo || '',
  }));

  useEffect(() => {
    const nextSaved = (currentCompany && typeof currentCompany === 'object' ? currentCompany.profile : null) || {};
    const nextCompanySettings = (nextSaved.companySettings && typeof nextSaved.companySettings === 'object') ? nextSaved.companySettings : {};
    setForm({
      companyName: nextCompanySettings.companyName || currentCompany?.name || '',
      legalName: nextCompanySettings.legalName || (currentCompany?.name || ''),
      tradeName: nextCompanySettings.tradeName || '',
      entityType: nextCompanySettings.entityType || 'Proprietorship',
      industries: Array.isArray(nextCompanySettings.industries) ? nextCompanySettings.industries : [],
      incorporationDate: nextCompanySettings.incorporationDate || '',
      financialYearStart: nextCompanySettings.financialYearStart || '',
      booksBeginDate: nextCompanySettings.booksBeginDate || '',
      baseCurrency: nextCompanySettings.baseCurrency || 'INR',
      country: nextCompanySettings.country || 'India',
      timeZone: nextCompanySettings.timeZone || 'Asia/Kolkata',
      officialEmail: nextCompanySettings.officialEmail || '',
      phone: nextCompanySettings.phone || '',
      website: nextCompanySettings.website || '',
      regAddress1: nextCompanySettings.regAddress1 || '',
      regAddress2: nextCompanySettings.regAddress2 || '',
      regCity: nextCompanySettings.regCity || '',
      regStateCode: getCompanyStateCode(currentCompany),
      regPincode: nextCompanySettings.regPincode || '',
      regCountry: nextCompanySettings.regCountry || 'India',
      cin: nextCompanySettings.cin || '',
      pan: nextCompanySettings.pan || '',
      gstin: nextCompanySettings.gstin || currentCompany?.gstin || '',
      numberFormat: nextCompanySettings.numberFormat || '12,34,567.89',
      decimalPlaces: nextCompanySettings.decimalPlaces ?? 2,
      dateFormat: nextCompanySettings.dateFormat || 'DD-MM-YYYY',
      logo: nextCompanySettings.logo || currentCompany?.logo || '',
    });
  }, [currentCompany?.id]);

  const updateForm = async (patch) => setForm((p) => ({ ...p, ...patch }));

  const saveCompanySettings = async () => {
    if (!mayEditCompany) return false;
    const companyName = String(form.companyName || '').trim();
    const legalName = String(form.legalName || '').trim();
    const regAddress1 = String(form.regAddress1 || '').trim();
    const regCity = String(form.regCity || '').trim();
    const regStateCode = String(form.regStateCode || '').trim();
    const regPincode = String(form.regPincode || '').trim();
    const regCountry = String(form.regCountry || '').trim();

    if (!companyName) return notify.error('Company Name is required.');
    if (!legalName) return notify.error('Legal Name is required.');
    // Name the exact gap: "Registered Address is required" while the user is
    // looking at a filled address line reads as a broken form.
    const missing = [
      [!regAddress1, 'Address Line 1'],
      [!regCity, 'City'],
      [!regStateCode, 'State / UT'],
      [!regPincode, 'Pincode'],
      [!regCountry, 'Country'],
    ]
      .filter(([bad]) => bad)
      .map(([, label]) => label);
    if (missing.length) {
      return notify.error(`Registered address: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} still empty.`);
    }

    const stateName = (GST_STATE_BY_CODE && regStateCode && GST_STATE_BY_CODE[regStateCode]) ? GST_STATE_BY_CODE[regStateCode] : '';

    const payload = {
      companyName,
      legalName,
      tradeName: String(form.tradeName || '').trim(),
      entityType: String(form.entityType || '').trim(),
      industries: Array.isArray(form.industries) ? form.industries : [],
      incorporationDate: form.incorporationDate || '',
      financialYearStart: form.financialYearStart || '',
      booksBeginDate: form.booksBeginDate || '',
      baseCurrency: String(form.baseCurrency || 'INR').trim(),
      country: String(form.country || 'India').trim(),
      timeZone: String(form.timeZone || 'Asia/Kolkata').trim(),
      officialEmail: String(form.officialEmail || '').trim(),
      phone: String(form.phone || '').trim(),
      website: String(form.website || '').trim(),
      regAddress1,
      regAddress2: String(form.regAddress2 || '').trim(),
      regCity,
      regStateCode,
      regStateName: stateName,
      regPincode,
      regCountry,
      cin: String(form.cin || '').trim(),
      pan: String(form.pan || '').trim().toUpperCase(),
      gstin: String(form.gstin || '').trim().toUpperCase(),
      numberFormat: String(form.numberFormat || '12,34,567.89').trim(),
      decimalPlaces: Number(form.decimalPlaces ?? 2),
      dateFormat: String(form.dateFormat || 'DD-MM-YYYY').trim(),
      logo: String(form.logo || ''),
    };

    setSaving(true);
    try {
      const orgId = String(currentCompany?.profile?.backendCompanyId || '').trim();
      const activeOrg = String(localStorage.getItem('activeOrgId') || '').trim();
      if (localStorage.getItem('token') && !orgId) {
        throw new Error('Company details are still loading. Please try again.');
      }
      if (orgId && localStorage.getItem('token')) {
        const targetContext = await apiFetch('/auth/me', {
          skipBranchHeader: true,
          skipWarehouseHeader: true,
          headers: { 'x-org-id': orgId },
        });
        const allowedBranches = targetContext?.allowedBranchIds || [];
        const currentBranchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
        const targetBranchId = activeOrg === orgId && allowedBranches.some((id) => String(id) === currentBranchId)
          ? currentBranchId
          : String(allowedBranches[0] || '').trim();
        if (!targetBranchId) throw new Error('No accessible location was found for this company.');
        await apiFetch(`/orgs/${encodeURIComponent(orgId)}/profile`, {
          method: 'PATCH',
          skipWarehouseHeader: true,
          skipBranchHeader: true,
          headers: { 'x-org-id': orgId, 'x-branch-id': targetBranchId },
          body: { companyName, legalName, companySettings: payload },
        });
      }
      if (!orgId || orgId === activeOrg) {
        rememberCompanyDisplaySettings({ ...currentCompany, currency: payload.baseCurrency, profile: { ...currentCompany.profile, companySettings: payload } });
      }
      // Save to local DB
      setDb((prev) => {
        const companies = Array.isArray(prev?.companies) ? prev.companies : [];
        const nextCompanies = companies.map((c) => {
          if (String(c?.id) !== String(currentCompany?.id)) return c;
          const prevProfile = c?.profile && typeof c.profile === 'object' ? c.profile : {};
          return {
            ...c,
            name: companyName,
            legalName,
            // Mirror the fields every GST document reads. The profile blob is
            // the source of record for this page, but invoice/bill/note
            // creation checks company.state and company.gstin at the root —
            // saving here without mirroring left documents blocked on
            // "Company state not set" forever.
            state: stateName || c.state || '',
            // Same reason, and the rest of the address is not optional either.
            // The invoice and expense-voucher print blocks read these four keys
            // and nothing else, and the e-invoice payload falls back to the
            // literal '-' for Addr1 and 0 for Pin when they are blank — so a
            // company that filled this page in and saved it successfully was
            // still printing a GST invoice with no supplier address on it and
            // submitting a placeholder pincode to the IRP.
            address: [regAddress1, payload.regAddress2].filter(Boolean).join(', '),
            city: regCity,
            pincode: regPincode,
            country: regCountry,
            gstin: payload.gstin,
            pan: payload.pan,
            cin: payload.cin,
            phone: payload.phone,
            email: payload.officialEmail,
            website: payload.website,
            logo: payload.logo,
            currency: payload.baseCurrency,
            profile: {
              ...prevProfile,
              companySettings: payload,
            },
          };
        });
        return { ...prev, companies: nextCompanies };
      });

      notify.success('Company settings saved.');
      return true;
    } catch (error) {
      notify.error(String(error?.message || 'Failed to save company settings.'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const UsersRoles = () => {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const [users, setUsers] = useState([]);
    const [roles, setRoles] = useState([]);
    const [branches, setBranches] = useState([]);
    const [warehouses, setWarehouses] = useState([]);
    const [activeWarehouseId, setActiveWarehouseId] = useState(() => String(localStorage.getItem('activeWarehouseId') || ''));
    const [permCatalog, setPermCatalog] = useState([]);

    const [selectedUserId, setSelectedUserId] = useState(null);
    const [selectedRoleId, setSelectedRoleId] = useState(null);
    const [selectedBranchId, setSelectedBranchId] = useState(null);
    const [selectedWarehouseId, setSelectedWarehouseId] = useState(null);

    const [permSearch, setPermSearch] = useState('');
    const [activeSection, setActiveSection] = useState('users'); // users | roles | branches | warehouses

    const [newUser, setNewUser] = useState(() => ({
      email: '',
      name: '',
      mobile: '',
      password: '',
      roleId: '',
    }));

    const [userEdit, setUserEdit] = useState(() => ({
      name: '',
      mobile: '',
      roleId: '',
      branchIds: [],
      warehouseIds: [],
    }));

    const [newRole, setNewRole] = useState(() => ({
      label: '',
      description: '',
      permissions: [],
    }));

    const [roleEdit, setRoleEdit] = useState(() => ({
      label: '',
      description: '',
      permissions: [],
    }));

    const [newBranch, setNewBranch] = useState(() => ({
      name: '',
      code: '',
      address: '',
    }));

    const [branchEdit, setBranchEdit] = useState(() => ({
      name: '',
      code: '',
      address: '',
      isActive: true,
    }));

    const [newWarehouse, setNewWarehouse] = useState(() => ({
      name: '',
      code: '',
      location: '',
      address: '',
      branchId: '',
    }));

    const [warehouseEdit, setWarehouseEdit] = useState(() => ({
      name: '',
      code: '',
      location: '',
      address: '',
      branchId: '',
      isActive: true,
    }));

    const backendCompanyId = resolveServerOrgId(currentCompany) || '';
    const token = localStorage.getItem('token');
    const orgId = String(localStorage.getItem('activeOrgId') || '').trim();

    const authHeaders = useMemo(() => {
      return {
        Authorization: `Bearer ${token}`,
        'X-Company-Id': String(backendCompanyId),
        ...(orgId ? { 'x-org-id': orgId } : {}),
      };
    }, [token, backendCompanyId, orgId]);

    const loadAll = async () => {
      setLoading(true);
      setError('');
      try {
        const [uRes, rRes, bRes, wRes, pRes] = await Promise.all([
          fetch('/api/users/company', { headers: authHeaders }),
          fetch('/api/roles/company', { headers: authHeaders }),
          fetch('/api/branches/company', { headers: authHeaders }),
          fetch('/api/warehouses/company', { headers: authHeaders }),
          fetch('/api/roles/permissions', { headers: authHeaders }),
        ]);

        const readJson = async (res) => {
          const text = await res.text();
          return text ? JSON.parse(text) : null;
        };

        const [uData, rData, bData, wData, pData] = await Promise.all([
          readJson(uRes),
          readJson(rRes),
          readJson(bRes),
          readJson(wRes),
          readJson(pRes),
        ]);

        if (!uRes.ok) throw new Error((uData && uData.error) || `Users HTTP ${uRes.status}`);
        if (!rRes.ok) throw new Error((rData && rData.error) || `Roles HTTP ${rRes.status}`);
        if (!bRes.ok) throw new Error((bData && bData.error) || `Locations HTTP ${bRes.status}`);
        if (!wRes.ok) throw new Error((wData && wData.error) || `Warehouses HTTP ${wRes.status}`);
        if (!pRes.ok) throw new Error((pData && pData.error) || `Permissions HTTP ${pRes.status}`);

        setUsers(Array.isArray(uData?.users) ? uData.users : []);
        setRoles(Array.isArray(rData?.roles) ? rData.roles : []);
        setBranches(Array.isArray(bData?.branches) ? bData.branches : []);
        setWarehouses(Array.isArray(wData?.warehouses) ? wData.warehouses : []);
        setPermCatalog(Array.isArray(pData?.permissions) ? pData.permissions : []);
      } catch (e) {
        setError(String(e?.message || e));
      } finally {
        setLoading(false);
      }
    };

    useEffect(() => {
      if (!currentCompany?.id) return;
      loadAll();
    }, [currentCompany?.id]);

    const selectedUser = useMemo(() => {
      if (!selectedUserId) return null;
      return users.find((u) => String(u.userId) === String(selectedUserId)) || null;
    }, [users, selectedUserId]);

    const selectedRole = useMemo(() => {
      if (!selectedRoleId) return null;
      return roles.find((r) => String(r.id) === String(selectedRoleId)) || null;
    }, [roles, selectedRoleId]);

    useEffect(() => {
      if (!selectedUser) {
        setUserEdit({ name: '', mobile: '', roleId: '', branchIds: [], warehouseIds: [] });
        return;
      }

      setUserEdit({
        name: selectedUser?.name || '',
        mobile: selectedUser?.mobile || '',
        roleId: selectedUser?.roleId != null ? String(selectedUser.roleId) : '',
        branchIds: Array.isArray(selectedUser?.branchIds) ? selectedUser.branchIds : [],
        warehouseIds: Array.isArray(selectedUser?.warehouseIds) ? selectedUser.warehouseIds : [],
      });
    }, [selectedUserId]);

    useEffect(() => {
      if (!selectedRole) {
        setRoleEdit({ label: '', description: '', permissions: [] });
        return;
      }
      setRoleEdit({
        label: selectedRole?.label || '',
        description: selectedRole?.description || '',
        permissions: Array.isArray(selectedRole?.permissions) ? selectedRole.permissions : [],
      });
    }, [selectedRoleId]);

    const selectedBranch = useMemo(() => {
      if (!selectedBranchId) return null;
      return branches.find((b) => String(b.id) === String(selectedBranchId)) || null;
    }, [branches, selectedBranchId]);

    const selectedWarehouse = useMemo(() => {
      if (!selectedWarehouseId) return null;
      return warehouses.find((w) => String(w.id) === String(selectedWarehouseId)) || null;
    }, [warehouses, selectedWarehouseId]);

    const activeWarehouse = useMemo(() => {
      if (!activeWarehouseId) return null;
      return warehouses.find((w) => String(w.id) === String(activeWarehouseId)) || null;
    }, [warehouses, activeWarehouseId]);

    useEffect(() => {
      if (!selectedBranch) {
        setBranchEdit({ name: '', code: '', address: '', isActive: true });
        return;
      }
      setBranchEdit({
        name: selectedBranch?.name || '',
        code: selectedBranch?.code || '',
        address: selectedBranch?.address || '',
        isActive: selectedBranch?.isActive !== false,
      });
    }, [selectedBranchId]);

    useEffect(() => {
      if (!selectedWarehouse) {
        setWarehouseEdit({ name: '', code: '', location: '', address: '', branchId: '', isActive: true });
        return;
      }
      setWarehouseEdit({
        name: selectedWarehouse?.name || '',
        code: selectedWarehouse?.code || '',
        location: selectedWarehouse?.location || '',
        address: selectedWarehouse?.address || '',
        branchId: selectedWarehouse?.branchId ? String(selectedWarehouse.branchId) : '',
        isActive: selectedWarehouse?.isActive !== false,
      });
    }, [selectedWarehouseId]);

    const filteredPerms = useMemo(() => {
      const q = String(permSearch || '').trim().toLowerCase();
      const list = Array.isArray(permCatalog) ? permCatalog : [];
      if (!q) return list;
      return list.filter((p) => {
        const k = String(p?.key || '').toLowerCase();
        const l = String(p?.label || '').toLowerCase();
        return k.includes(q) || l.includes(q);
      });
    }, [permCatalog, permSearch]);

    const createUser = async () => {
      setError('');
      const email = String(newUser.email || '').trim();
      const password = String(newUser.password || '');
      if (!email) return notify.error('Email is required.');
      if (password && password.length < 8) return notify.error('Password must be at least 8 characters.');

      try {
        const res = await fetch('/api/users/company-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            email,
            name: String(newUser.name || '').trim(),
            mobile: String(newUser.mobile || '').trim(),
            password: password ? password : undefined,
            roleId: newUser.roleId ? Number(newUser.roleId) : undefined,
          }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        setNewUser({ email: '', name: '', mobile: '', password: '', roleId: '' });
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const saveUserBasics = async () => {
      if (!selectedUser) return;
      setError('');
      try {
        const res = await fetch(`/api/users/${encodeURIComponent(String(selectedUser.userId))}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ name: userEdit.name, mobile: userEdit.mobile }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const saveUserRole = async () => {
      if (!selectedUser) return;
      if (!userEdit.roleId) return notify.error('Select a role.');
      setError('');
      try {
        const res = await fetch(`/api/users/${encodeURIComponent(String(selectedUser.userId))}/role`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ roleId: Number(userEdit.roleId) }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const saveUserBranches = async () => {
      if (!selectedUser) return;
      setError('');
      try {
        const res = await fetch(`/api/users/${encodeURIComponent(String(selectedUser.userId))}/branches`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ branchIds: userEdit.branchIds }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const saveUserWarehouses = async () => {
      if (!selectedUser) return;
      setError('');
      try {
        const res = await fetch(`/api/users/${encodeURIComponent(String(selectedUser.userId))}/warehouses`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ warehouseIds: userEdit.warehouseIds }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const removeUser = async () => {
      if (!selectedUser) return;
      const ok = await confirmDialog({ title: 'Please confirm', message: `Remove ${selectedUser.email || 'this user'} from this company?`, confirmLabel: 'Yes, continue' });
      if (!ok) return;
      setError('');
      try {
        const res = await fetch(`/api/users/${encodeURIComponent(String(selectedUser.userId))}/company`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        setSelectedUserId(null);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const createRole = async () => {
      setError('');
      const label = String(newRole.label || '').trim();
      if (!label) return notify.error('Role name is required.');

      try {
        const res = await fetch('/api/roles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ label, description: newRole.description || '', permissions: newRole.permissions }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        setNewRole({ label: '', description: '', permissions: [] });
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const saveRole = async () => {
      if (!selectedRole) return;
      if (selectedRole.isSystem) return;
      setError('');
      const label = String(roleEdit.label || '').trim();
      if (!label) return notify.error('Role name is required.');
      try {
        const res = await fetch(`/api/roles/${encodeURIComponent(String(selectedRole.id))}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ label, description: roleEdit.description || '', permissions: roleEdit.permissions }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const deleteRole = async () => {
      if (!selectedRole) return;
      if (selectedRole.isSystem) return;
      const ok = await confirmDialog({ title: 'Please confirm', message: `Delete role "${selectedRole.label}"?`, confirmLabel: 'Yes, continue' });
      if (!ok) return;
      setError('');
      try {
        const res = await fetch(`/api/roles/${encodeURIComponent(String(selectedRole.id))}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        setSelectedRoleId(null);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    /* ---- Branch CRUD ---- */
    const createBranch = async () => {
      setError('');
      const name = String(newBranch.name || '').trim();
      if (!name) return notify.error('Location name is required.');
      try {
        const res = await fetch('/api/branches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            name,
            code: newBranch.code || '',
            address: newBranch.address || '',
          }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        setNewBranch({ name: '', code: '', address: '' });
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const saveBranch = async () => {
      if (!selectedBranch) return;
      setError('');
      const name = String(branchEdit.name || '').trim();
      if (!name) return notify.error('Location name is required.');
      try {
        const res = await fetch(`/api/branches/${encodeURIComponent(String(selectedBranch.id))}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            name,
            code: branchEdit.code || '',
            address: branchEdit.address || '',
            isActive: branchEdit.isActive,
          }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const deleteBranch = async () => {
      if (!selectedBranch) return;
      const ok = await confirmDialog({ title: 'Please confirm', message: `Delete branch "${selectedBranch.name}"?`, confirmLabel: 'Yes, continue' });
      if (!ok) return;
      setError('');
      try {
        const res = await fetch(`/api/branches/${encodeURIComponent(String(selectedBranch.id))}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        setSelectedBranchId(null);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    /* ---- Warehouse CRUD ---- */
    const createWarehouse = async () => {
      setError('');
      const name = String(newWarehouse.name || '').trim();
      if (!name) return notify.error('Warehouse name is required.');
      try {
        const res = await fetch('/api/warehouses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            name,
            code: newWarehouse.code || '',
            location: newWarehouse.location || '',
            address: newWarehouse.address || '',
            branchId: newWarehouse.branchId ? Number(newWarehouse.branchId) : null,
          }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        setNewWarehouse({ name: '', code: '', location: '', address: '', branchId: '' });
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const saveWarehouse = async () => {
      if (!selectedWarehouse) return;
      setError('');
      const name = String(warehouseEdit.name || '').trim();
      if (!name) return notify.error('Warehouse name is required.');
      try {
        const res = await fetch(`/api/warehouses/${encodeURIComponent(String(selectedWarehouse.id))}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            name,
            code: warehouseEdit.code || '',
            location: warehouseEdit.location || '',
            address: warehouseEdit.address || '',
            branchId: warehouseEdit.branchId ? Number(warehouseEdit.branchId) : null,
            isActive: warehouseEdit.isActive,
          }),
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const deleteWarehouse = async () => {
      if (!selectedWarehouse) return;
      const ok = await confirmDialog({ title: 'Please confirm', message: `Delete warehouse "${selectedWarehouse.name}"?`, confirmLabel: 'Yes, continue' });
      if (!ok) return;
      setError('');
      try {
        const res = await fetch(`/api/warehouses/${encodeURIComponent(String(selectedWarehouse.id))}`, {
          method: 'DELETE',
          headers: authHeaders,
        });
        const text = await res.text();
        const data = text ? JSON.parse(text) : null;
        if (!res.ok) throw new Error((data && (data.error || data.details)) || `HTTP ${res.status}`);
        setSelectedWarehouseId(null);
        await loadAll();
      } catch (e) {
        setError(String(e?.message || e));
      }
    };

    const setActiveWarehouse = (warehouseId) => {
      const id = warehouseId ? String(warehouseId) : '';
      if (!id) {
        localStorage.removeItem('activeWarehouseId');
        setActiveWarehouseId('');
        return;
      }
      localStorage.setItem('activeWarehouseId', id);
      setActiveWarehouseId(id);
    };

    const roleOptions = roles.map((r) => ({ value: String(r.id), label: r.label }));
    const branchOptions = branches.map((b) => ({ value: String(b.id), label: b.name + (b.code ? ` (${b.code})` : '') }));

    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <div className="ui-t-sec">Users, Roles, Locations & Warehouses</div>
            <div className="text-sm ui-muted">Manage users, roles, locations and warehouses</div>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border overflow-hidden">
              {['users', 'roles', 'branches', 'warehouses'].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setActiveSection(s)}
                  className={`px-3 py-2 text-sm capitalize ${activeSection === s ? 'ui-btn ui-btn-primary' : 'ui-surface ui-fg ui-hover-sunken'}`}
                >
                  {s}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadAll}
              className="ui-btn ui-btn-secondary"
            >
              Refresh
            </button>
          </div>
        </div>

        {error ? <div className="ui-surface border rounded-xl p-4 text-sm text-[rgb(var(--neg))]">{error}</div> : null}

        {error ? <div className="ui-surface border rounded-xl p-4 text-sm text-[rgb(var(--neg))]">{error}</div> : null}

        {activeSection === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Users column */}
          <div className="ui-surface border rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b ui-sunken">
              <div className="font-bold">Users</div>
              <div className="text-xs ui-muted">Company users and their assignments</div>
            </div>

            <div className="p-5 space-y-4">
              <div className="border rounded-xl p-4">
                <div className="text-sm font-semibold">Add / Attach User</div>
                <div className="text-xs ui-muted">If the email already exists, it will be attached to this company.</div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                  <div>
                    <label className="ui-label">Email</label>
                    <input
                      value={newUser.email}
                      onChange={(e) => setNewUser((p) => ({ ...p, email: e.target.value }))}
                      className="ui-input w-full"
                      placeholder="user@example.com"
                    />
                  </div>
                  <div>
                    <label className="ui-label">Name</label>
                    <input
                      value={newUser.name}
                      onChange={(e) => setNewUser((p) => ({ ...p, name: e.target.value }))}
                      className="ui-input w-full"
                      placeholder="Full name"
                    />
                  </div>
                  <div>
                    <label className="ui-label">Mobile</label>
                    <input
                      value={newUser.mobile}
                      onChange={(e) => setNewUser((p) => ({ ...p, mobile: e.target.value }))}
                      className="ui-input w-full"
                      placeholder="Optional"
                    />
                  </div>
                  <div>
                    <label className="ui-label">Password (new user)</label>
                    <input
                      type="password"
                      value={newUser.password}
                      onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))}
                      className="ui-input w-full"
                      placeholder="Min 8 chars"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="ui-label">Role</label>
                    <select
                      value={newUser.roleId}
                      onChange={(e) => setNewUser((p) => ({ ...p, roleId: e.target.value }))}
                      className="ui-select w-full ui-surface"
                    >
                      <option value="">Select role</option>
                      {roleOptions.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={createUser}
                    className={`px-4 py-2 rounded-lg ${loading ? 'ui-sunken ui-subtle' : 'ui-btn ui-btn-primary '}`}
                  >
                    Add User
                  </button>
                </div>
              </div>

              <div className="border rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b ui-sunken text-sm font-semibold">User List</div>
                <div className="max-h-64 overflow-auto">
                  <table className="ui-table w-full">
                    <thead className="ui-sunken border-b">
                      <tr>
                        <th className="ui-th">Name</th>
                        <th className="ui-th">Email</th>
                        <th className="ui-th">Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {loading ? (
                        <tr><td colSpan={3} className="px-4 py-6 text-sm ui-muted">Loading...</td></tr>
                      ) : users.length === 0 ? (
                        <tr><td colSpan={3} className="px-4 py-6 text-sm ui-muted">No users found.</td></tr>
                      ) : (
                        users.map((u) => {
                          const active = String(u.userId) === String(selectedUserId);
                          return (
                            <tr
                              key={String(u.userId)}
                              className={`cursor-pointer ${active ? 'ui-row-active' : 'ui-hover-sunken'}`}
                              onClick={() => setSelectedUserId(String(u.userId))}
                            >
                              <td className="ui-col-entity px-4 py-3 ui-fg">{u.name || '-'}</td>
                              <td className="ui-col-entity px-4 py-3 ui-fg">{u.email || '-'}</td>
                              <td className="ui-col-meta px-4 py-3 ui-fg">{u.roleLabel || u.roleKey || '-'}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="border rounded-xl p-4">
                <div className="text-sm font-semibold">Edit Selected User</div>
                {!selectedUser ? (
                  <div className="text-sm ui-muted mt-2">Select a user from the list to edit.</div>
                ) : (
                  <div className="space-y-3 mt-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="ui-label">Email</label>
                        <input value={selectedUser.email || ''} disabled className="ui-input w-full ui-sunken" />
                      </div>
                      <div>
                        <label className="ui-label">Role</label>
                        <select
                          value={userEdit.roleId}
                          onChange={(e) => setUserEdit((p) => ({ ...p, roleId: e.target.value }))}
                          className="ui-select w-full ui-surface"
                        >
                          <option value="">Select role</option>
                          {roleOptions.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                        <div className="mt-2 flex justify-end">
                          <button type="button" onClick={saveUserRole} className="px-3 py-2 rounded-lg ui-surface border ui-hover-sunken">
                            Save Role
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="ui-label">Name</label>
                        <input
                          value={userEdit.name}
                          onChange={(e) => setUserEdit((p) => ({ ...p, name: e.target.value }))}
                          className="ui-input w-full"
                        />
                      </div>
                      <div>
                        <label className="ui-label">Mobile</label>
                        <input
                          value={userEdit.mobile}
                          onChange={(e) => setUserEdit((p) => ({ ...p, mobile: e.target.value }))}
                          className="ui-input w-full"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={saveUserBasics} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">
                        Save User
                      </button>
                      <button type="button" onClick={removeUser} className="px-4 py-2 rounded-lg border ui-surface ui-hover-sunken">
                        Remove
                      </button>
                    </div>

                    <div className="border rounded-lg p-3">
                      <div className="text-sm font-semibold">Locations</div>
                      {branches.length === 0 ? (
                        <div className="text-sm ui-muted mt-2">No locations found.</div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                          {branches.map((b) => {
                            const checked = userEdit.branchIds.includes(b.id);
                            return (
                              <label key={b.id} className="flex items-center gap-2 text-sm ui-fg">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = new Set(userEdit.branchIds);
                                    if (e.target.checked) next.add(b.id);
                                    else next.delete(b.id);
                                    setUserEdit((p) => ({ ...p, branchIds: Array.from(next) }));
                                  }}
                                  className="ui-checkbox"
                                />
                                <span>{b.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <div className="mt-3 flex justify-end">
                        <button type="button" onClick={saveUserBranches} className="px-3 py-2 rounded-lg ui-surface border ui-hover-sunken">
                          Save Locations
                        </button>
                      </div>
                    </div>

                    <div className="border rounded-lg p-3">
                      <div className="text-sm font-semibold">Warehouses</div>
                      {warehouses.length === 0 ? (
                        <div className="text-sm ui-muted mt-2">No warehouses found.</div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                          {warehouses.map((w) => {
                            const checked = userEdit.warehouseIds.includes(w.id);
                            return (
                              <label key={w.id} className="flex items-center gap-2 text-sm ui-fg">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = new Set(userEdit.warehouseIds);
                                    if (e.target.checked) next.add(w.id);
                                    else next.delete(w.id);
                                    setUserEdit((p) => ({ ...p, warehouseIds: Array.from(next) }));
                                  }}
                                  className="ui-checkbox"
                                />
                                <span>{w.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                      <div className="mt-3 flex justify-end">
                        <button type="button" onClick={saveUserWarehouses} className="px-3 py-2 rounded-lg ui-surface border ui-hover-sunken">
                          Save Warehouses
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Roles column */}
          <div className="ui-surface border rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b ui-sunken">
              <div className="font-bold">Roles</div>
              <div className="text-xs ui-muted">Create roles and assign permissions (matrix)</div>
            </div>

            <div className="p-5 space-y-4">
              <div className="border rounded-xl p-4">
                <div className="text-sm font-semibold">Create Role</div>
                <div className="grid grid-cols-1 gap-3 mt-3">
                  <div>
                    <label className="ui-label">Role Name</label>
                    <input
                      value={newRole.label}
                      onChange={(e) => setNewRole((p) => ({ ...p, label: e.target.value }))}
                      className="ui-input w-full"
                      placeholder="e.g. Sales Executive"
                    />
                  </div>
                  <div>
                    <label className="ui-label">Permissions</label>
                    <input
                      value={permSearch}
                      onChange={(e) => setPermSearch(e.target.value)}
                      className="ui-input w-full"
                      placeholder="Search permissions"
                    />
                    <div className="mt-2 max-h-48 overflow-auto border rounded-lg p-2 ui-surface">
                      {filteredPerms.length === 0 ? (
                        <div className="text-sm ui-muted px-2 py-2">No permissions match.</div>
                      ) : (
                        <div className="space-y-1">
                          {filteredPerms.map((p) => {
                            const key = String(p?.key || '').trim();
                            if (!key) return null;
                            const checked = newRole.permissions.includes(key);
                            return (
                              <label key={key} className="flex items-start gap-2 text-sm ui-fg px-2 py-1 ui-hover-sunken rounded-lg">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const next = new Set(newRole.permissions);
                                    if (next.has(key)) next.delete(key);
                                    else next.add(key);
                                    setNewRole((prev) => ({ ...prev, permissions: Array.from(next) }));
                                  }}
                                  className="ui-checkbox mt-0.5"
                                />
                                <div>
                                  <div>{p.label || key}</div>
                                  <div className="text-xs ui-muted">{key}</div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={createRole}
                    className={`px-4 py-2 rounded-lg ${loading ? 'ui-sunken ui-subtle' : 'ui-btn ui-btn-primary '}`}
                  >
                    Create Role
                  </button>
                </div>
              </div>

              <div className="border rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b ui-sunken text-sm font-semibold">Role List</div>
                <div className="max-h-56 overflow-auto">
                  <table className="ui-table w-full">
                    <thead className="ui-sunken border-b">
                      <tr>
                        <th className="ui-th">Role</th>
                        <th className="ui-th">Type</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {roles.length === 0 ? (
                        <tr><td colSpan={2} className="px-4 py-6 text-sm ui-muted">No roles found.</td></tr>
                      ) : (
                        roles.map((r) => {
                          const active = String(r.id) === String(selectedRoleId);
                          return (
                            <tr
                              key={String(r.id)}
                              className={`cursor-pointer ${active ? 'ui-row-active' : 'ui-hover-sunken'}`}
                              onClick={() => setSelectedRoleId(String(r.id))}
                            >
                              <td className="ui-col-meta px-4 py-3 ui-fg">{r.label}</td>
                              <td className="ui-col-meta px-4 py-3 ui-fg">{r.isSystem ? 'System' : 'Custom'}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="border rounded-xl p-4">
                <div className="text-sm font-semibold">Edit Selected Role</div>
                {!selectedRole ? (
                  <div className="text-sm ui-muted mt-2">Select a role from the list to edit.</div>
                ) : selectedRole.isSystem ? (
                  <div className="text-sm ui-muted mt-2">System roles cannot be edited here.</div>
                ) : (
                  <div className="space-y-3 mt-3">
                    <div>
                      <label className="ui-label">Role Name</label>
                      <input
                        value={roleEdit.label}
                        onChange={(e) => setRoleEdit((p) => ({ ...p, label: e.target.value }))}
                        className="ui-input w-full"
                      />
                    </div>

                    <div>
                      <label className="ui-label">Permissions</label>
                      <div className="mt-2 max-h-56 overflow-auto border rounded-lg p-2 ui-surface">
                        {filteredPerms.length === 0 ? (
                          <div className="text-sm ui-muted px-2 py-2">No permissions match.</div>
                        ) : (
                          <div className="space-y-1">
                            {filteredPerms.map((p) => {
                              const key = String(p?.key || '').trim();
                              if (!key) return null;
                              const checked = roleEdit.permissions.includes(key);
                              return (
                                <label key={key} className="flex items-start gap-2 text-sm ui-fg px-2 py-1 ui-hover-sunken rounded-lg">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      const next = new Set(roleEdit.permissions);
                                      if (next.has(key)) next.delete(key);
                                      else next.add(key);
                                      setRoleEdit((prev) => ({ ...prev, permissions: Array.from(next) }));
                                    }}
                                    className="ui-checkbox mt-0.5"
                                  />
                                  <div>
                                    <div>{p.label || key}</div>
                                    <div className="text-xs ui-muted">{key}</div>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={saveRole} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">
                        Save Role
                      </button>
                      <button type="button" onClick={deleteRole} className="px-4 py-2 rounded-lg border ui-surface ui-hover-sunken">
                        Delete
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        )}

        {activeSection === 'roles' && (
        <div className="ui-surface border rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b ui-sunken">
            <div className="font-bold">Roles</div>
            <div className="text-xs ui-muted">Create and manage roles with permissions</div>
          </div>
          <div className="p-5 space-y-4">
            <div className="border rounded-xl p-4">
              <div className="text-sm font-semibold">Create Role</div>
              <div className="grid grid-cols-1 gap-3 mt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="ui-label">Role Name</label>
                    <input
                      value={newRole.label}
                      onChange={(e) => setNewRole((p) => ({ ...p, label: e.target.value }))}
                      className="ui-input w-full"
                      placeholder="e.g. Sales Executive"
                    />
                  </div>
                  <div>
                    <label className="ui-label">Description</label>
                    <input
                      value={newRole.description}
                      onChange={(e) => setNewRole((p) => ({ ...p, description: e.target.value }))}
                      className="ui-input w-full"
                      placeholder="Optional description"
                    />
                  </div>
                </div>
                <div>
                  <label className="ui-label">Permissions</label>
                  <input
                    value={permSearch}
                    onChange={(e) => setPermSearch(e.target.value)}
                    className="ui-input w-full"
                    placeholder="Search permissions"
                  />
                  <div className="mt-2 max-h-40 overflow-auto border rounded-lg p-2 ui-surface">
                    {filteredPerms.length === 0 ? (
                      <div className="text-sm ui-muted px-2 py-2">No permissions match.</div>
                    ) : (
                      <div className="space-y-1">
                        {filteredPerms.map((p) => {
                          const key = String(p?.key || '').trim();
                          if (!key) return null;
                          const checked = newRole.permissions.includes(key);
                          return (
                            <label key={key} className="flex items-start gap-2 text-sm ui-fg px-2 py-1 ui-hover-sunken rounded-lg">
                              <input type="checkbox" checked={checked} onChange={() => {
                                const next = new Set(newRole.permissions);
                                if (next.has(key)) next.delete(key); else next.add(key);
                                setNewRole((prev) => ({ ...prev, permissions: Array.from(next) }));
                              }} className="ui-checkbox mt-0.5" />
                              <div>
                                <div>{p.label || key}</div>
                                <div className="text-xs ui-muted">{key}</div>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <button type="button" disabled={loading} onClick={createRole} className={`px-4 py-2 rounded-lg ${loading ? 'ui-sunken ui-subtle' : 'ui-btn ui-btn-primary '}`}>
                  Create Role
                </button>
              </div>
            </div>
            <div className="border rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b ui-sunken text-sm font-semibold">Role List</div>
              <div className="max-h-56 overflow-auto">
                <table className="ui-table w-full">
                  <thead className="ui-sunken border-b">
                    <tr>
                      <th className="ui-th">Role</th>
                      <th className="ui-th">Description</th>
                      <th className="ui-th">Type</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {roles.length === 0 ? (
                      <tr><td colSpan={3} className="px-4 py-6 text-sm ui-muted">No roles found.</td></tr>
                    ) : (
                      roles.map((r) => {
                        const active = String(r.id) === String(selectedRoleId);
                        return (
                          <tr key={String(r.id)} className={`cursor-pointer ${active ? 'ui-row-active' : 'ui-hover-sunken'}`} onClick={() => setSelectedRoleId(String(r.id))}>
                            <td className="ui-col-meta px-4 py-3 ui-fg">{r.label}</td>
                            <td className="ui-col-meta px-4 py-3 ui-muted">{r.description || '-'}</td>
                            <td className="ui-col-meta px-4 py-3 ui-fg">{r.isSystem ? 'System' : 'Custom'}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            {selectedRole && !selectedRole.isSystem && (
            <div className="border rounded-xl p-4">
              <div className="text-sm font-semibold">Edit Role: {selectedRole.label}</div>
              <div className="space-y-3 mt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="ui-label">Role Name</label>
                    <input value={roleEdit.label} onChange={(e) => setRoleEdit((p) => ({ ...p, label: e.target.value }))} className="ui-input w-full" />
                  </div>
                  <div>
                    <label className="ui-label">Description</label>
                    <input value={roleEdit.description} onChange={(e) => setRoleEdit((p) => ({ ...p, description: e.target.value }))} className="ui-input w-full" />
                  </div>
                </div>
                <div>
                  <label className="ui-label">Permissions</label>
                  <div className="mt-2 max-h-48 overflow-auto border rounded-lg p-2 ui-surface">
                    {filteredPerms.map((p) => {
                      const key = String(p?.key || '').trim();
                      if (!key) return null;
                      const checked = roleEdit.permissions.includes(key);
                      return (
                        <label key={key} className="flex items-start gap-2 text-sm ui-fg px-2 py-1 ui-hover-sunken rounded-lg">
                          <input type="checkbox" checked={checked} onChange={() => {
                            const next = new Set(roleEdit.permissions);
                            if (next.has(key)) next.delete(key); else next.add(key);
                            setRoleEdit((prev) => ({ ...prev, permissions: Array.from(next) }));
                          }} className="ui-checkbox mt-0.5" />
                          <div>
                            <div>{p.label || key}</div>
                            <div className="text-xs ui-muted">{key}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={saveRole} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">Save Role</button>
                  <button type="button" onClick={deleteRole} className="px-4 py-2 rounded-lg border ui-surface ui-hover-sunken">Delete</button>
                </div>
              </div>
            </div>
            )}
          </div>
        </div>
        )}

        {activeSection === 'branches' && (
        <div className="ui-surface border rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b ui-sunken">
            <div className="font-bold">Locations</div>
            <div className="text-xs ui-muted">Create and manage company locations</div>
          </div>
          <div className="p-5 space-y-4">
            <div className="border rounded-xl p-4">
              <div className="text-sm font-semibold">Create Location</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
                <div>
                  <label className="ui-label">Location Name *</label>
                  <input value={newBranch.name} onChange={(e) => setNewBranch((p) => ({ ...p, name: e.target.value }))} className="ui-input w-full" placeholder="Main Location" />
                </div>
                <div>
                  <label className="ui-label">Code</label>
                  <input value={newBranch.code} onChange={(e) => setNewBranch((p) => ({ ...p, code: e.target.value }))} className="ui-input w-full" placeholder="MAIN" />
                </div>
                <div>
                  <label className="ui-label">Address</label>
                  <input value={newBranch.address} onChange={(e) => setNewBranch((p) => ({ ...p, address: e.target.value }))} className="ui-input w-full" placeholder="123 Street..." />
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <button type="button" disabled={loading} onClick={createBranch} className={`px-4 py-2 rounded-lg ${loading ? 'ui-sunken ui-subtle' : 'ui-btn ui-btn-primary '}`}>
                  Create Location
                </button>
              </div>
            </div>
            <div className="border rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b ui-sunken text-sm font-semibold">Location List</div>
              <div className="max-h-64 overflow-auto">
                <table className="ui-table w-full">
                  <thead className="ui-sunken border-b">
                    <tr>
                      <th className="ui-th">Name</th>
                      <th className="ui-th">Code</th>
                      <th className="ui-th">Address</th>
                      <th className="ui-th">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {branches.length === 0 ? (
                      <tr><td colSpan={4} className="px-4 py-6 text-sm ui-muted">No locations found.</td></tr>
                    ) : (
                      branches.map((b) => {
                        const active = String(b.id) === String(selectedBranchId);
                        return (
                          <tr key={String(b.id)} className={`cursor-pointer ${active ? 'ui-row-active' : 'ui-hover-sunken'}`} onClick={() => setSelectedBranchId(String(b.id))}>
                            <td className="ui-col-entity px-4 py-3 ui-fg">{b.name}</td>
                            <td className="ui-col-meta px-4 py-3 ui-fg">{b.code || '-'}</td>
                            <td className="ui-col-meta px-4 py-3 ui-muted">{b.address || '-'}</td>
                            <td className="ui-col-meta px-4 py-3">{b.isActive !== false ? <span className="text-[rgb(var(--pos))]">Active</span> : <span className="text-[rgb(var(--neg))]">Inactive</span>}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            {selectedBranch && (
            <div className="border rounded-xl p-4">
              <div className="text-sm font-semibold">Edit Location: {selectedBranch.name}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                <div>
                  <label className="ui-label">Location Name *</label>
                  <input value={branchEdit.name} onChange={(e) => setBranchEdit((p) => ({ ...p, name: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Code</label>
                  <input value={branchEdit.code} onChange={(e) => setBranchEdit((p) => ({ ...p, code: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Address</label>
                  <input value={branchEdit.address} onChange={(e) => setBranchEdit((p) => ({ ...p, address: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Status</label>
                  <select value={branchEdit.isActive ? 'active' : 'inactive'} onChange={(e) => setBranchEdit((p) => ({ ...p, isActive: e.target.value === 'active' }))} className="ui-select w-full ui-surface">
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" onClick={saveBranch} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">Save Location</button>
                <button type="button" onClick={deleteBranch} className="px-4 py-2 rounded-lg border ui-surface ui-hover-sunken">Delete</button>
              </div>
            </div>
            )}
          </div>
        </div>
        )}

        {activeSection === 'warehouses' && (
        <div className="ui-surface border rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b ui-sunken">
            <div className="font-bold">Warehouses</div>
            <div className="text-xs ui-muted">Create and manage warehouses (can be linked to locations)</div>
          </div>
          <div className="p-5 space-y-4">
            <div className="border rounded-xl p-4 ui-surface">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">Active Warehouse (request header)</div>
                  <div className="text-xs ui-muted">
                    {activeWarehouse ? `${activeWarehouse.name} (ID ${activeWarehouse.id})` : 'Not set; requests will omit x-warehouse-id.'}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!selectedWarehouse) {
                        notify.error('Select a warehouse from the list first.');
                        return;
                      }
                      setActiveWarehouse(selectedWarehouse.id);
                    }}
                    className="px-3 py-2 rounded-lg ui-btn ui-btn-primary"
                  >
                    Use selected
                  </button>
                  {activeWarehouseId ? (
                    <button
                      type="button"
                      onClick={() => setActiveWarehouse('')}
                      className="px-3 py-2 rounded-lg border ui-surface ui-hover-sunken"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
            <div className="border rounded-xl p-4">
              <div className="text-sm font-semibold">Create Warehouse</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
                <div>
                  <label className="ui-label">Warehouse Name *</label>
                  <input value={newWarehouse.name} onChange={(e) => setNewWarehouse((p) => ({ ...p, name: e.target.value }))} className="ui-input w-full" placeholder="Main Warehouse" />
                </div>
                <div>
                  <label className="ui-label">Code</label>
                  <input value={newWarehouse.code} onChange={(e) => setNewWarehouse((p) => ({ ...p, code: e.target.value }))} className="ui-input w-full" placeholder="WH-001" />
                </div>
                <div>
                  <label className="ui-label">Location</label>
                  <input value={newWarehouse.location} onChange={(e) => setNewWarehouse((p) => ({ ...p, location: e.target.value }))} className="ui-input w-full" placeholder="City, Zone..." />
                </div>
                <div>
                  <label className="ui-label">Address</label>
                  <input value={newWarehouse.address} onChange={(e) => setNewWarehouse((p) => ({ ...p, address: e.target.value }))} className="ui-input w-full" placeholder="123 Street..." />
                </div>
                <div>
                  <label className="ui-label">Location (optional)</label>
                  <select value={newWarehouse.branchId} onChange={(e) => setNewWarehouse((p) => ({ ...p, branchId: e.target.value }))} className="ui-select w-full ui-surface">
                    <option value="">No location</option>
                    {branchOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <button type="button" disabled={loading} onClick={createWarehouse} className={`px-4 py-2 rounded-lg ${loading ? 'ui-sunken ui-subtle' : 'ui-btn ui-btn-primary '}`}>
                  Create Warehouse
                </button>
              </div>
            </div>
            <div className="border rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b ui-sunken text-sm font-semibold">Warehouse List</div>
              <div className="max-h-64 overflow-auto">
                <table className="ui-table w-full">
                  <thead className="ui-sunken border-b">
                    <tr>
                      <th className="ui-th">Name</th>
                      <th className="ui-th">Code</th>
                      <th className="ui-th">Location</th>
                      <th className="ui-th">Location</th>
                      <th className="ui-th">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {warehouses.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-6 text-sm ui-muted">No warehouses found.</td></tr>
                    ) : (
                      warehouses.map((w) => {
                        const active = String(w.id) === String(selectedWarehouseId);
                        return (
                          <tr key={String(w.id)} className={`cursor-pointer ${active ? 'ui-row-active' : 'ui-hover-sunken'}`} onClick={() => setSelectedWarehouseId(String(w.id))}>
                            <td className="ui-col-entity px-4 py-3 ui-fg">{w.name}</td>
                            <td className="ui-col-meta px-4 py-3 ui-fg">{w.code || '-'}</td>
                            <td className="ui-col-meta px-4 py-3 ui-muted">{w.location || '-'}</td>
                            <td className="ui-col-meta px-4 py-3 ui-muted">{w.branchName || '-'}</td>
                            <td className="ui-col-meta px-4 py-3">{w.isActive !== false ? <span className="text-[rgb(var(--pos))]">Active</span> : <span className="text-[rgb(var(--neg))]">Inactive</span>}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            {selectedWarehouse && (
            <div className="border rounded-xl p-4">
              <div className="text-sm font-semibold">Edit Warehouse: {selectedWarehouse.name}</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-3">
                <div>
                  <label className="ui-label">Warehouse Name *</label>
                  <input value={warehouseEdit.name} onChange={(e) => setWarehouseEdit((p) => ({ ...p, name: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Code</label>
                  <input value={warehouseEdit.code} onChange={(e) => setWarehouseEdit((p) => ({ ...p, code: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Location</label>
                  <input value={warehouseEdit.location} onChange={(e) => setWarehouseEdit((p) => ({ ...p, location: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Address</label>
                  <input value={warehouseEdit.address} onChange={(e) => setWarehouseEdit((p) => ({ ...p, address: e.target.value }))} className="ui-input w-full" />
                </div>
                <div>
                  <label className="ui-label">Location</label>
                  <select value={warehouseEdit.branchId} onChange={(e) => setWarehouseEdit((p) => ({ ...p, branchId: e.target.value }))} className="ui-select w-full ui-surface">
                    <option value="">No location</option>
                    {branchOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="ui-label">Status</label>
                  <select value={warehouseEdit.isActive ? 'active' : 'inactive'} onChange={(e) => setWarehouseEdit((p) => ({ ...p, isActive: e.target.value === 'active' }))} className="ui-select w-full ui-surface">
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </div>
              </div>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" onClick={saveWarehouse} className="px-4 py-2 rounded-lg ui-btn ui-btn-primary">Save Warehouse</button>
                <button type="button" onClick={deleteWarehouse} className="px-4 py-2 rounded-lg border ui-surface ui-hover-sunken">Delete</button>
              </div>
            </div>
            )}
          </div>
        </div>
        )}
      </div>
    );
  };

  return (
    /*
     * The wrapper is chrome for the sidebar. Without one it is a card holding
     * cards, which is the framing noise DESIGN.md rules out.
     */
    <div className={showSidebar ? 'ui-surface border rounded-xl overflow-hidden' : ''}>
      <div className="flex">
        {showSidebar ? (
          <div className="w-64 border-r ui-surface p-4">
            <div className="space-y-1">
              {[{ key: 'company', title: 'Company' }, { key: 'tax', title: 'Tax & Compliances' }].map((s) => {
                const isActive = s.key === activeTab;
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setActiveTab(s.key)}
                    className={`w-full text-left px-3 py-2 rounded-lg border transition-colors ${ isActive ? 'ui-row-active ui-border-c ui-fg' : 'ui-surface border-transparent ui-fg ui-hover-sunken'
                    }`}
                  >
                    <div className="text-sm font-medium">{s.title}</div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className={showSidebar ? 'flex-1 p-6' : 'min-w-0 flex-1'}>
          {activeTab === 'company' ? (
            <div className="company-profile-view relative">
              <div className="company-profile-actions flex flex-wrap items-center justify-between gap-2">
                <h2 className="ui-t-sec">{currentCompany?.name || 'Company Profile'}</h2>
                {editingCompany && mayEditCompany ? (
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => setEditingCompany(false)} className="ui-btn ui-btn-ghost">
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        if (await saveCompanySettings()) setEditingCompany(false);
                      }}
                      className="ui-btn ui-btn-primary"
                    >
                      {saving ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                ) : mayEditCompany ? (
                  <button type="button" onClick={() => setEditingCompany(true)} className="ui-btn ui-btn-secondary">
                    <Pencil size={14} aria-hidden="true" /> Edit
                  </button>
                ) : null}
              </div>

              {editingCompany && mayEditCompany ? (
                <CompanyProfileForm
                  form={form}
                  updateForm={updateForm}
                  countryOptions={COUNTRY_OPTIONS}
                  currencyOptions={CURRENCY_OPTIONS}
                  states={Object.entries(GST_STATE_BY_CODE || {}).sort(([a], [b]) => a.localeCompare(b))}
                />
              ) : (
                <CompanyProfileDetails form={form} company={currentCompany} />
              )}
            </div>
          ) : (
            <GstRegistrationsSettings db={db} setDb={setDb} currentCompany={currentCompany} />
          )}
        </div>
      </div>
    </div>
  );
};

/**
 * Month picker + download for the portal-schema JSON. Lives beside the report
 * heading; the JSON is what the GST offline tool / portal imports.
 */
const GstrExportControl = ({ label, onExport }) => {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7)); // yyyy-mm
  return (
    <div className="flex items-center gap-2">
      <input
        type="month"
        value={month}
        onChange={(e) => setMonth(e.target.value)}
        className="ui-input w-auto text-sm"
        aria-label="Return period"
      />
      <button
        type="button"
        onClick={() => {
          const period = `${month.slice(5, 7)}${month.slice(0, 4)}`; // MMYYYY
          onExport(period);
        }}
        className="ui-btn ui-btn-primary"
      >
        <Download size={16} aria-hidden="true" /> {label}
      </button>
    </div>
  );
};

export const LegacyGstr1Report = ({ db, currentCompany }) => {
  const invoices = db.invoices.filter((i) => i.companyId === currentCompany.id);
  const creditNotes = db.creditNotes.filter((c) => c.companyId === currentCompany.id);

  const normalizeLine = (line, isIntra) => {
    const gstRate = Number(line.gstRate ?? 0);
    const taxableAmount = Number.isFinite(Number(line.taxableAmount))
      ? Number(line.taxableAmount)
      : Number.isFinite(Number(line.amount))
        ? Number(line.amount)
        : Number(line.quantity ?? 0) * Number(line.rate ?? 0);

    const hasSplit =
      Number.isFinite(Number(line.cgstAmount)) ||
      Number.isFinite(Number(line.sgstAmount)) ||
      Number.isFinite(Number(line.igstAmount)) ||
      Number.isFinite(Number(line.gstAmount));

    if (hasSplit) {
      return {
        gstRate,
        taxableAmount: round2(taxableAmount),
        cgstAmount: round2(Number(line.cgstAmount ?? 0)),
        sgstAmount: round2(Number(line.sgstAmount ?? 0)),
        igstAmount: round2(Number(line.igstAmount ?? 0)),
        gstAmount: round2(Number(line.gstAmount ?? 0)),
      };
    }

    const computed = computeGstForLine({
      quantity: Number(line.quantity ?? 1),
      rate: Number(line.rate ?? 0),
      gstRate,
      isIntra,
    });

    return {
      gstRate,
      taxableAmount: computed.taxableAmount,
      cgstAmount: computed.cgstAmount,
      sgstAmount: computed.sgstAmount,
      igstAmount: computed.igstAmount,
      gstAmount: computed.gstAmount,
    };
  };

  const addDocToSummary = (doc, sign, groups, totals) => {
    const isIntra = doc.taxType ? doc.taxType === 'CGST_SGST' : true;
    const lines = Array.isArray(doc.items) ? doc.items : [];

    lines.forEach((line) => {
      const nl = normalizeLine(line, isIntra);
      const gstRate = Number.isFinite(nl.gstRate) ? nl.gstRate : 0;
      const key = `${isIntra ? 'CGST_SGST' : 'IGST'}|${gstRate}`;

      const entry = groups.get(key) || {
        taxType: isIntra ? 'CGST/SGST' : 'IGST',
        gstRate,
        taxableAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        gstAmount: 0,
      };

      entry.taxableAmount = round2(entry.taxableAmount + sign * nl.taxableAmount);
      entry.cgstAmount = round2(entry.cgstAmount + sign * nl.cgstAmount);
      entry.sgstAmount = round2(entry.sgstAmount + sign * nl.sgstAmount);
      entry.igstAmount = round2(entry.igstAmount + sign * nl.igstAmount);
      entry.gstAmount = round2(entry.gstAmount + sign * nl.gstAmount);
      groups.set(key, entry);
    });

    totals.taxableAmount = round2(totals.taxableAmount + sign * Number(doc.subtotal ?? 0));
    totals.cgstAmount = round2(totals.cgstAmount + sign * Number(doc.cgstTotal ?? 0));
    totals.sgstAmount = round2(totals.sgstAmount + sign * Number(doc.sgstTotal ?? 0));
    totals.igstAmount = round2(totals.igstAmount + sign * Number(doc.igstTotal ?? 0));
    totals.gstAmount = round2(totals.gstAmount + sign * Number(doc.gstTotal ?? 0));
    totals.totalAmount = round2(totals.totalAmount + sign * Number(doc.total ?? 0));
  };

  const rateGroups = new Map();
  const totals = { taxableAmount: 0, cgstAmount: 0, sgstAmount: 0, igstAmount: 0, gstAmount: 0, totalAmount: 0 };

  invoices.forEach((inv) => addDocToSummary(inv, +1, rateGroups, totals));
  creditNotes.forEach((cn) => addDocToSummary(cn, -1, rateGroups, totals));

  const rateRows = Array.from(rateGroups.values()).sort((a, b) => {
    if (a.taxType !== b.taxType) return a.taxType.localeCompare(b.taxType);
    return a.gstRate - b.gstRate;
  });

  const docRows = [
    ...invoices.map((inv) => ({
      type: 'Invoice',
      number: inv.number,
      date: inv.date,
      partyName: inv.customerName,
      partyGstin: inv.customerGstin || '',
      placeOfSupply: inv.placeOfSupplyState || '',
      taxable: Number(inv.subtotal ?? 0),
      cgst: Number(inv.cgstTotal ?? 0),
      sgst: Number(inv.sgstTotal ?? 0),
      igst: Number(inv.igstTotal ?? 0),
      total: Number(inv.total ?? 0),
    })),
    ...creditNotes.map((cn) => ({
      type: 'Credit Note',
      number: cn.number,
      date: cn.date,
      partyName: cn.customerName,
      partyGstin: cn.customerGstin || '',
      placeOfSupply: cn.placeOfSupplyState || '',
      taxable: -Number(cn.subtotal ?? 0),
      cgst: -Number(cn.cgstTotal ?? 0),
      sgst: -Number(cn.sgstTotal ?? 0),
      igst: -Number(cn.igstTotal ?? 0),
      total: -Number(cn.total ?? 0),
    })),
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)));

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="ui-t-sec">GST - GSTR-1 (Summary)</h3>
        <GstrExportControl
          label="Portal JSON"
          onExport={(period) => {
            if (!String(currentCompany?.gstin || '').trim()) {
              notify.error('Set the company GSTIN in Company Profile before exporting a return.');
              return;
            }
            const json = buildGstr1Json({ invoices, creditNotes, items: db.items || [], company: currentCompany, period });
            downloadJson(`GSTR1_${currentCompany.gstin}_${period}.json`, json);
            notify.success(`GSTR-1 JSON for ${period} downloaded.`);
          }}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="ui-surface rounded-xl shadow-sm p-5 border">
          <div className="text-sm ui-muted">Taxable Value (Net)</div>
          <div className="ui-money-lg">{formatMoney(totals.taxableAmount, currentCompany)}</div>
        </div>
        <div className="ui-surface rounded-xl shadow-sm p-5 border">
          <div className="text-sm ui-muted">GST (Net)</div>
          <div className="ui-money-lg">{formatMoney(totals.gstAmount, currentCompany)}</div>
          <div className="text-xs ui-muted mt-1">
            CGST {formatMoney(totals.cgstAmount, currentCompany)} · SGST {formatMoney(totals.sgstAmount, currentCompany)} · IGST {formatMoney(totals.igstAmount, currentCompany)}
          </div>
        </div>
        <div className="ui-surface rounded-xl shadow-sm p-5 border">
          <div className="text-sm ui-muted">Total (Net)</div>
          <div className="ui-money-lg">{formatMoney(totals.totalAmount, currentCompany)}</div>
        </div>
      </div>

      <div className="ui-surface rounded-xl shadow-sm overflow-hidden border ui-border-c">
        <div className="px-6 py-4 border-b ui-sunken">
          <h4 className="font-bold">Rate-wise Summary</h4>
        </div>
        <table className="ui-table w-full">
          <thead className="ui-sunken border-b">
            <tr>
              <th className="ui-th">Tax Type</th>
              <th className="ui-th ui-num">GST %</th>
              <th className="ui-th ui-num">Taxable</th>
              <th className="ui-th ui-num">CGST</th>
              <th className="ui-th ui-num">SGST</th>
              <th className="ui-th ui-num">IGST</th>
              <th className="ui-th ui-num">GST</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[rgb(var(--border))]">
            {rateRows.length === 0 ? (
              <tr>
                <td colSpan="7" className="px-6 py-10 text-center ui-muted">
                  No GST transactions yet.
                </td>
              </tr>
            ) : (
              rateRows.map((r) => (
                <tr key={`${r.taxType}-${r.gstRate}`} className="ui-hover-sunken">
                  <td className="px-4 py-2.5 ui-col-meta">{r.taxType}</td>
                  <td className="ui-col-meta px-4 py-2.5 text-right">{Number(r.gstRate || 0).toFixed(2)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.taxableAmount || 0), currentCompany)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.cgstAmount || 0), currentCompany)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.sgstAmount || 0), currentCompany)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.igstAmount || 0), currentCompany)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.gstAmount || 0), currentCompany)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="ui-surface rounded-xl shadow-sm overflow-hidden border ui-border-c">
        <div className="px-6 py-4 border-b ui-sunken">
          <h4 className="font-bold">Document Summary (Invoices & Credit Notes)</h4>
        </div>
        <table className="ui-table w-full">
          <thead className="ui-sunken border-b">
            <tr>
              <th className="ui-th">Type</th>
              <th className="ui-th">Number</th>
              <th className="ui-th">Date</th>
              <th className="ui-th">Party</th>
              <th className="ui-th">GSTIN</th>
              <th className="ui-th">POS</th>
              <th className="ui-th ui-num">Taxable</th>
              <th className="ui-th ui-num">CGST</th>
              <th className="ui-th ui-num">SGST</th>
              <th className="ui-th ui-num">IGST</th>
              <th className="ui-th ui-num">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[rgb(var(--border))]">
            {docRows.length === 0 ? (
              <tr>
                <td colSpan="11" className="px-6 py-10 text-center ui-muted">
                  No invoices or credit notes found.
                </td>
              </tr>
            ) : (
              docRows.map((r, idx) => (
                <tr key={`${r.type}-${r.number}-${idx}`} className="ui-hover-sunken">
                  <td className="px-4 py-2.5 ui-col-meta">{r.type}</td>
                  <td className="px-4 py-2.5 ui-col-entity">{r.number}</td>
                  <td className="px-4 py-2.5 ui-col-meta">{formatDateIn(r.date, currentCompany)}</td>
                  <td className="px-4 py-2.5 ui-col-meta">{r.partyName}</td>
                  <td className="px-4 py-2.5 ui-col-meta">{r.partyGstin}</td>
                  <td className="px-4 py-2.5 ui-col-meta">{r.placeOfSupply}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.taxable || 0), currentCompany)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.cgst || 0), currentCompany)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.sgst || 0), currentCompany)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.igst || 0), currentCompany)}</td>
                  <td className="ui-col-amount px-4 py-2.5 text-right">{formatMoney(Number(r.total || 0), currentCompany)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const gstDocValues = (doc, sign = 1) => ({
  count: 1,
  taxable: sign * Number(doc?.subtotal ?? doc?.taxableTotal ?? 0),
  igst: sign * Number(doc?.igstTotal ?? 0),
  cgst: sign * Number(doc?.cgstTotal ?? 0),
  sgst: sign * Number(doc?.sgstTotal ?? 0),
  cess: sign * Number(doc?.cessTotal ?? 0),
  tax: sign * Number(doc?.gstTotal ?? 0),
  total: sign * Number(doc?.total ?? 0),
});

const addGstValues = (rows) => rows.reduce((sum, row) => ({
  count: sum.count + Number(row.values?.count || 0),
  taxable: sum.taxable + Number(row.values?.taxable || 0),
  igst: sum.igst + Number(row.values?.igst || 0),
  cgst: sum.cgst + Number(row.values?.cgst || 0),
  sgst: sum.sgst + Number(row.values?.sgst || 0),
  cess: sum.cess + Number(row.values?.cess || 0),
  tax: sum.tax + Number(row.values?.tax || 0),
  total: sum.total + Number(row.values?.total || 0),
}), { count: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, tax: 0, total: 0 });

const Gstr1Report = ({ db, currentCompany, search = '', onSearchChange, onDetailChange }) => {
  const [selectedSectionKey, setSelectedSectionKey] = useState('');
  useEffect(() => {
    onDetailChange?.(Boolean(selectedSectionKey));
  }, [onDetailChange, selectedSectionKey]);
  const companyId = currentCompany.id;
  const eligible = (row) => row?.companyId === companyId && !/draft|pending|cancel|reject/i.test(String(row?.status || ''));
  const invoices = (db.invoices || []).filter(eligible);
  const creditNotes = (db.creditNotes || []).filter(eligible);
  const receipts = (db.payments || []).filter((row) => row?.companyId === companyId && /receipt/i.test(String(row?.voucherType || row?.direction || row?.type || '')));
  const journals = (db.journalEntries || []).filter((row) => row?.companyId === companyId && !/draft|reversed|cancel/i.test(String(row?.status || '')));
  const gstinOf = (row) => String(row?.customerGstin || row?.partyGstin || row?.gstin || '').trim();
  const isNil = (row) => Number(row?.gstTotal || 0) === 0;
  const kindOf = gstr1Classifier({ invoices, items: db.items || [], customers: db.customers || [], company: currentCompany });
  const invoiceKind = new Map(invoices.map((row) => [row, kindOf(row)]));
  const zeroRated = (row) => ['EXP', 'SEZ'].includes(invoiceKind.get(row));
  const invoiceRow = (doc) => ({ doc, values: gstDocValues(doc, 1) });
  const noteRow = (doc) => ({ doc, values: gstDocValues(doc, -1) });

  const inSection = (...kinds) => (row) => kinds.includes(invoiceKind.get(row));
  const b2b = invoices.filter((row) => inSection('B2B', 'SEZ', 'DE')(row) && (!isNil(row) || zeroRated(row))).map(invoiceRow);
  const exports = invoices.filter(inSection('EXP')).map(invoiceRow);
  const nil = invoices.filter((row) => isNil(row) && !zeroRated(row)).map(invoiceRow);
  const b2cl = invoices.filter((row) => inSection('B2CL')(row) && !isNil(row)).map(invoiceRow);
  const b2cs = invoices.filter((row) => inSection('B2CS')(row) && !isNil(row)).map(invoiceRow);
  const cdnr = creditNotes.filter((row) => gstinOf(row)).map(noteRow);
  const cdnur = creditNotes.filter((row) => !gstinOf(row)).map(noteRow);
  const advanceRows = receipts.filter((row) => Number(row.advanceAmount || 0) > 0).map((doc) => ({ doc, values: { count: 1, taxable: Number(doc.advanceAmount || 0), igst: 0, cgst: 0, sgst: 0, cess: 0, tax: Number(doc.gstTotal || 0), total: Number(doc.advanceAmount || 0) } }));
  const adjustmentRows = journals.filter((entry) => (entry.lines || []).some((line) => /output\s*(igst|cgst|sgst|gst)|gst\s*output/i.test(String(line.ledgerName || line.accountName || line.description || '')))).map((doc) => {
    const outputLines = (doc.lines || []).filter((line) => /output\s*(igst|cgst|sgst|gst)|gst\s*output/i.test(String(line.ledgerName || line.accountName || line.description || '')));
    const tax = outputLines.reduce((sum, line) => sum + Number(line.credit || 0) - Number(line.debit || 0), 0);
    return { doc, values: { count: 1, taxable: Number(doc.taxableAmount || 0), igst: 0, cgst: 0, sgst: 0, cess: 0, tax, total: Number(doc.amount || tax) } };
  });
  const hsnDocs = [...invoices.map(invoiceRow), ...creditNotes.map(noteRow)];

  const sections = [
    ['b2b', '4A, 4B, 6B, 6C', 'B2B, SEZ and Deemed Export Invoices', b2b],
    ['b2cl', '5', 'B2C (Large) Invoices', b2cl],
    ['exports', '6A', 'Exports Invoices', exports],
    ['b2cs', '7', 'B2C (Others)', b2cs],
    ['nil', '8A, 8B, 8C, 8D', 'Nil Rated, Exempt and Non-GST Supplies', nil],
    ['cdnr', '9B', 'Credit / Debit Notes (Registered)', cdnr],
    ['cdnur', '9B', 'Credit / Debit Notes (Unregistered)', cdnur],
    ['advance', '11A(1), 11A(2)', 'Tax Liability on Advances Received', advanceRows],
    ['adjustments', '11B(1), 11B(2)', 'Adjustment of Advances / Journal Corrections', adjustmentRows],
    ['hsn', '12', 'HSN-wise Summary of Outward Supplies', hsnDocs],
    ['documents', '13', 'Documents Issued', [...invoices.map(invoiceRow), ...creditNotes.map(noteRow)]],
    ['eco', '14', 'Supplies made through E-Commerce Operators', invoices.filter((row) => row.ecommerceOperator || row.ecoGstin).map(invoiceRow)],
    ['section95', '15', 'Supplies under Section 9(5)', invoices.filter((row) => row.section9_5).map(invoiceRow)],
  ].map(([key, code, label, rows]) => ({ key, code, label, rows, values: addGstValues(rows) }));
  const selectedSection = sections.find((section) => section.key === selectedSectionKey) || null;
  const searchText = String(search || '').trim().toLowerCase();
  const displaySections = searchText ? sections.filter((section) => {
    if (`${section.code} ${section.label}`.toLowerCase().includes(searchText)) return true;
    return section.rows.some(({ doc }) => [doc.number, doc.receiptNo, doc.entryNo, doc.customerName, doc.partyName, doc.vendorName, gstinOf(doc)].some((value) => String(value || '').toLowerCase().includes(searchText)));
  }) : sections;

  const detailModel = (() => {
    if (!selectedSection) return { columns: [], rows: [] };
    if (selectedSection.key === 'hsn') {
      const itemById = new Map((db.items || []).map((item) => [String(item.id), item]));
      const grouped = new Map();
      for (const { doc, values } of selectedSection.rows) {
        const sign = values.total < 0 ? -1 : 1;
        for (const line of (doc.items || [])) {
          const item = itemById.get(String(line.itemId || '')) || {};
          const hsn = String(line.hsnSac || line.hsn || item.hsnSac || item.hsn || 'Unclassified');
          const rate = Number(line.gstRate ?? item.gstRate ?? 0);
          const key = `${hsn}|${rate}|${line.unit || item.unit || 'NOS'}`;
          const rawQuantity = Number(line.quantity || line.qty || 0);
          const quantity = sign * rawQuantity;
          const taxable = sign * Number(line.taxableAmount ?? line.amount ?? rawQuantity * Number(line.rate || 0));
          const current = grouped.get(key) || { hsn, description: line.description || line.name || item.name || '—', uqc: line.unit || item.unit || 'NOS', quantity: 0, rate, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 };
          current.quantity += quantity;
          current.taxable += taxable;
          current.igst += sign * Number(line.igstAmount || 0);
          current.cgst += sign * Number(line.cgstAmount || 0);
          current.sgst += sign * Number(line.sgstAmount || 0);
          current.cess += sign * Number(line.cessAmount || 0);
          grouped.set(key, current);
        }
      }
      return { columns: [['hsn','HSN/SAC'],['description','Description'],['uqc','UQC'],['quantity','Total Qty','number'],['rate','GST Rate','number'],['taxable','Taxable Value','money'],['igst','IGST','money'],['cgst','CGST','money'],['sgst','SGST/UTGST','money'],['cess','Cess','money']], rows: [...grouped.values()] };
    }
    if (selectedSection.key === 'documents') {
      const grouped = new Map();
      for (const { doc } of selectedSection.rows) {
        const type = creditNotes.includes(doc) ? 'Credit Notes' : 'Invoices';
        const current = grouped.get(type) || { type, from: doc.number || '', to: doc.number || '', total: 0, cancelled: 0, net: 0 };
        current.from = current.from || doc.number || '';
        current.to = doc.number || current.to;
        current.total += 1;
        if (/cancel/i.test(String(doc.status || ''))) current.cancelled += 1;
        current.net = current.total - current.cancelled;
        grouped.set(type, current);
      }
      return { columns: [['type','Document Type'],['from','Serial No. From'],['to','Serial No. To'],['total','Total Issued','number'],['cancelled','Cancelled','number'],['net','Net Issued','number']], rows: [...grouped.values()] };
    }
    if (['advance', 'adjustments'].includes(selectedSection.key)) return {
      columns: [['date','Date'],['number','Voucher No.'],['party','Party'],['place','Place of Supply'],['rate','GST Rate','number'],['taxable','Advance / Adjustment','money'],['igst','IGST','money'],['cgst','CGST','money'],['sgst','SGST/UTGST','money']],
      rows: selectedSection.rows.map(({ doc, values }) => ({ date: doc.date || '—', number: doc.number || doc.receiptNo || doc.entryNo || '—', party: doc.customerName || doc.partyName || '—', place: doc.placeOfSupplyState || '—', rate: Number(doc.gstRate || 0), ...values })),
    };
    return {
      columns: [['date','Date'],['number','Voucher No.'],['type','Type'],['party','Party'],['gstin','GSTIN'],['place','Place of Supply'],['taxable','Taxable Value','money'],['igst','IGST','money'],['cgst','CGST','money'],['sgst','SGST/UTGST','money'],['cess','Cess','money'],['total','Invoice Amount','money']],
      rows: selectedSection.rows.map(({ doc, values }) => ({ date: doc.date || '—', number: doc.number || doc.receiptNo || doc.entryNo || '—', type: doc.sourceDocType || (creditNotes.includes(doc) ? 'Credit Note' : 'Invoice'), party: doc.customerName || doc.partyName || doc.vendorName || '—', gstin: gstinOf(doc) || '—', place: doc.placeOfSupplyState || '—', ...values })),
    };
  })();

  if (selectedSection) return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3 border-b pb-3 ui-border-c">
      <div><h3 className="ui-t-sec whitespace-nowrap">{selectedSection.code} — {selectedSection.label}</h3><p className="ui-helper">GSTR-1 · {selectedSection.values.count} voucher{selectedSection.values.count === 1 ? '' : 's'}</p></div>
    </div>
    <div className="ui-table-shell overflow-auto" data-fill-viewport style={{ '--table-scroll-h': 'calc(100dvh - 12rem)' }}><table className="ui-table w-max min-w-full table-auto"><thead><tr>{detailModel.columns.map(([key, label, kind]) => <th key={key} className={`whitespace-nowrap ${kind ? 'text-right' : ''}`}>{label}</th>)}</tr></thead><tbody>{detailModel.rows.length ? detailModel.rows.map((row, index) => <tr key={`${row.number || row.hsn || row.type || 'row'}-${index}`}>{detailModel.columns.map(([key,,kind]) => <td key={key} className={`whitespace-nowrap ${kind ? 'ui-num' : ''} ${kind === 'money' ? 'ui-money' : ''}`}>{kind === 'money' ? formatMoney(row[key], currentCompany) : row[key] ?? '—'}</td>)}</tr>) : <tr><td colSpan={Math.max(1, detailModel.columns.length)} className="py-12 text-center ui-muted">No entries in this section for the selected period.</td></tr>}</tbody></table></div>
  </div>;

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="ui-t-sec">GSTR-1 Return View</h3><p className="ui-helper">Statutory sections calculated from posted vouchers for the selected period.</p></div><div className="relative"><Search size={15} className="ui-muted absolute start-3 top-1/2 -translate-y-1/2" /><input aria-label="Search GST report" className="ui-input w-64 ps-9" placeholder="Search section or voucher…" value={search} onChange={(event) => onSearchChange?.(event.target.value)} /></div></div>
    <div className="ui-table-shell overflow-auto" data-fill-viewport style={{ '--table-scroll-h': 'calc(100dvh - 15rem)' }}><table className="ui-table w-max min-w-full table-auto"><thead><tr><th className="whitespace-nowrap">Particulars</th><th className="whitespace-nowrap text-right">Vch Count</th><th className="whitespace-nowrap text-right">Taxable Amount</th><th className="whitespace-nowrap text-right">IGST</th><th className="whitespace-nowrap text-right">CGST</th><th className="whitespace-nowrap text-right">SGST/UTGST</th><th className="whitespace-nowrap text-right">Cess</th><th className="whitespace-nowrap text-right">Invoice Amount</th></tr></thead><tbody>{displaySections.map((section) => <tr key={section.key} className="cursor-pointer" onClick={() => setSelectedSectionKey(section.key)}><td className="whitespace-nowrap"><span className="ui-link font-semibold">{section.code} — {section.label}</span></td><td className="ui-num">{section.values.count}</td>{['taxable','igst','cgst','sgst','cess','total'].map((key) => <td key={key} className="ui-money ui-num whitespace-nowrap">{formatMoney(section.values[key], currentCompany)}</td>)}</tr>)}</tbody></table></div>
  </div>;
};

const Gstr3bReport = ({ db, currentCompany }) => {
  /* Drafts, documents awaiting approval and cancelled ones are not supplies: the 3B file leaves them out, so the screen does too (audit, 17 Nov 2026). */
  const inReturn = (row) => row?.companyId === currentCompany.id && !/draft|pending|cancel|reject/i.test(String(row?.status || ''));
  const invoices = (db.invoices || []).filter(inReturn);
  const creditNotes = (db.creditNotes || []).filter(inReturn);
  const bills = (db.bills || []).filter(inReturn);
  const expenses = (db.expenses || []).filter(inReturn);

  const sumDocs = (docs, sign) => {
    return docs.reduce(
      (acc, d) => {
        acc.taxable += sign * Number(d.subtotal ?? d.taxableTotal ?? 0);
        acc.cgst += sign * Number(d.cgstTotal ?? 0);
        acc.sgst += sign * Number(d.sgstTotal ?? 0);
        acc.igst += sign * Number(d.igstTotal ?? 0);
        acc.gst += sign * Number(d.gstTotal ?? 0);
        return acc;
      },
      { taxable: 0, cgst: 0, sgst: 0, igst: 0, gst: 0 }
    );
  };

  const outward = sumDocs(invoices, +1);
  const outwardCredit = sumDocs(creditNotes, -1);
  const outwardNet = {
    taxable: round2(outward.taxable + outwardCredit.taxable),
    cgst: round2(outward.cgst + outwardCredit.cgst),
    sgst: round2(outward.sgst + outwardCredit.sgst),
    igst: round2(outward.igst + outwardCredit.igst),
    gst: round2(outward.gst + outwardCredit.gst),
  };

  const inwardBills = sumDocs(bills, +1);
  const inwardExpenses = sumDocs(expenses, +1);
  const inwardItc = {
    taxable: round2(inwardBills.taxable + inwardExpenses.taxable),
    cgst: round2(inwardBills.cgst + inwardExpenses.cgst),
    sgst: round2(inwardBills.sgst + inwardExpenses.sgst),
    igst: round2(inwardBills.igst + inwardExpenses.igst),
    gst: round2(inwardBills.gst + inwardExpenses.gst),
  };

  const netPayable = {
    cgst: round2(outwardNet.cgst - inwardItc.cgst),
    sgst: round2(outwardNet.sgst - inwardItc.sgst),
    igst: round2(outwardNet.igst - inwardItc.igst),
    gst: round2(outwardNet.gst - inwardItc.gst),
  };

  return (
    <div className="space-y-6">
      <h3 className="ui-t-sec">GST - GSTR-3B (Summary)</h3>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="ui-surface rounded-xl shadow-sm p-5 border">
          <div className="text-sm ui-muted">Outward Supplies (Net)</div>
          <div className="ui-money-lg">{formatMoney(outwardNet.gst, currentCompany)}</div>
          <div className="text-xs ui-muted mt-1">
            Taxable {formatMoney(outwardNet.taxable, currentCompany)} · CGST {formatMoney(outwardNet.cgst, currentCompany)} · SGST {formatMoney(outwardNet.sgst, currentCompany)} · IGST {formatMoney(outwardNet.igst, currentCompany)}
          </div>
        </div>

        <div className="ui-surface rounded-xl shadow-sm p-5 border">
          <div className="text-sm ui-muted">ITC (Bills + Expenses)</div>
          <div className="ui-money-lg">{formatMoney(inwardItc.gst, currentCompany)}</div>
          <div className="text-xs ui-muted mt-1">
            Taxable {formatMoney(inwardItc.taxable, currentCompany)} · CGST {formatMoney(inwardItc.cgst, currentCompany)} · SGST {formatMoney(inwardItc.sgst, currentCompany)} · IGST {formatMoney(inwardItc.igst, currentCompany)}
          </div>
        </div>

        <div className="ui-surface rounded-xl shadow-sm p-5 border">
          <div className="text-sm ui-muted">Net Tax Payable (Proxy)</div>
          <div className="ui-money-lg">{formatMoney(netPayable.gst, currentCompany)}</div>
          <div className="text-xs ui-muted mt-1">
            CGST {formatMoney(netPayable.cgst, currentCompany)} · SGST {formatMoney(netPayable.sgst, currentCompany)} · IGST {formatMoney(netPayable.igst, currentCompany)}
          </div>
        </div>
      </div>

      <div className="ui-surface rounded-xl shadow-sm p-6 border">
        <h4 className="font-bold mb-3">What this report uses</h4>
        <div className="text-sm ui-muted space-y-1">
          <div>Outward: Invoices minus Credit Notes (based on saved GST totals).</div>
          <div>ITC: Bills and Expenses (based on saved GST totals).</div>
        </div>
      </div>
    </div>
  );
};

const GST_REPORT_OPTIONS = [
  ['gstr1', 'GSTR-1 (Outward Supplies)'],
  ['gstr3b', 'GSTR-3B'],
  ['itc', 'Input Tax Credit (ITC)'],
  ['reconciliation', 'GST Reconciliation'],
  ['einvoice', 'E-Invoice Register'],
  ['eway', 'E-Way Bill Register'],
];

const GstComplianceWorkspace = ({ db, currentCompany, branches = [], initialReport = 'gstr1', booksYear = '', onBack }) => {
  const [fyStart, setFyStart] = useState(() => returnYear());
  /* Opens on the year being filed, then follows the year chosen in the top bar. */
  const [seenYear, setSeenYear] = useState(booksYear);
  if (booksYear !== seenYear) {
    setSeenYear(booksYear);
    if (seenYear && booksYear) setFyStart(Number(booksYear.slice(0, 4)));
  }
  const [report, setReport] = useState(initialReport);
  const financialYear = financialYearLabel(fyStart);
  const [period, setPeriod] = useState('all');
  const gstinOptions = useMemo(() => {
    const found = [];
    const add = (gstin, label) => {
      const value = String(gstin || '').trim().toUpperCase();
      if (value && !found.some((item) => item.value === value)) found.push({ value, label: label ? `${value} · ${label}` : value });
    };
    add(currentCompany.gstin, currentCompany.name || 'Company');
    for (const branch of branches) add(branch.gstin || branch.gstIn || branch.registrationGstin, branch.name || branch.branchName);
    return found;
  }, [branches, currentCompany.gstin, currentCompany.name]);
  const [selectedGstin, setSelectedGstin] = useState(() => String(currentCompany.gstin || '').trim().toUpperCase());
  const [search, setSearch] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [gstr1DetailOpen, setGstr1DetailOpen] = useState(false);
  const [gstr1ReportKey, setGstr1ReportKey] = useState(0);

  /* This company's documents under the chosen GSTIN, whatever their date. */
  const inRegistration = useCallback((row) => {
    if (!row || row.companyId !== currentCompany.id) return false;
    if (selectedGstin) {
      const documentGstin = String(row.sellerGstin || row.companyGstin || row.registrationGstin || '').trim().toUpperCase();
      if (documentGstin && documentGstin !== selectedGstin) return false;
      const matchingBranchIds = branches.filter((branch) => String(branch.gstin || branch.gstIn || branch.registrationGstin || '').trim().toUpperCase() === selectedGstin).map((branch) => String(branch.id));
      if (matchingBranchIds.length && row.branchId && !matchingBranchIds.includes(String(row.branchId))) return false;
    }
    return true;
  }, [branches, currentCompany.id, selectedGstin]);
  const inScope = useCallback((row) => {
    if (!inRegistration(row)) return false;
    const date = String(row.date || row.invoiceDate || row.billDate || '');
    if (!date) return true;
    if (financialYearOf(date) !== fyStart) return false;
    return period === 'all' || date.slice(5, 7) === period;
  }, [fyStart, inRegistration, period]);
  const years = useMemo(() => returnYears(['invoices', 'creditNotes', 'bills', 'debitNotes', 'expenses'].flatMap((key) => (Array.isArray(db[key]) ? db[key] : []).filter(inRegistration))), [db, inRegistration]);

  const scopedDb = useMemo(() => {
    const next = { ...db };
    for (const key of ['invoices', 'creditNotes', 'bills', 'debitNotes', 'expenses', 'payments', 'journalEntries']) {
      next[key] = (Array.isArray(db[key]) ? db[key] : []).filter(inScope);
    }
    return next;
  }, [db, inScope]);

  const outwardDocs = useMemo(() => [
    ...(scopedDb.invoices || []).map((row) => ({ ...row, complianceType: 'Invoice', sign: 1 })),
    ...(scopedDb.creditNotes || []).map((row) => ({ ...row, complianceType: 'Credit Note', sign: -1 })),
  ], [scopedDb]);
  const inwardDocs = useMemo(() => [
    ...(scopedDb.bills || []).map((row) => ({ ...row, complianceType: 'Purchase Bill', sign: 1 })),
    ...(scopedDb.expenses || []).map((row) => ({ ...row, complianceType: 'Expense', sign: 1 })),
    ...(scopedDb.debitNotes || []).map((row) => ({ ...row, complianceType: 'Debit Note', sign: -1 })),
  ], [scopedDb]);

  const rows = report === 'itc' || report === 'reconciliation' ? inwardDocs : outwardDocs;
  const visibleRows = rows.filter((row) => !search || [row.number, row.invoiceNumber, row.billNumber, row.customerName, row.vendorName, row.reference].some((v) => String(v || '').toLowerCase().includes(search.toLowerCase())));
  const selectedLabel = GST_REPORT_OPTIONS.find(([key]) => key === report)?.[1] || 'GST Report';
  const reportColumns = report === 'itc' ? [
    { key: 'party', label: 'Party name', value: (row) => row.vendorName || row.partyName || row.customerName || '—' },
    { key: 'gstin', label: 'GSTN', value: (row) => row.vendorGstin || row.partyGstin || row.gstin || '—' },
    { key: 'number', label: 'Invoice number', value: (row) => row.refNo || row.invoiceNumber || row.billNumber || row.number || '—' },
    { key: 'date', label: 'Inv date', value: (row) => row.refDate || row.invoiceDate || row.billDate || row.date || '—' },
    { key: 'total', label: 'Inv Value', money: true, value: (row) => Number(row.total || 0) * row.sign },
    { key: 'taxable', label: 'Taxable value', money: true, value: (row) => Number(row.subtotal || row.taxableTotal || 0) * row.sign },
    { key: 'cgst', label: 'CGST', money: true, value: (row) => Number(row.cgstTotal || 0) * row.sign },
    { key: 'sgst', label: 'SGST', money: true, value: (row) => Number(row.sgstTotal || 0) * row.sign },
    { key: 'igst', label: 'IGST', money: true, value: (row) => Number(row.igstTotal || 0) * row.sign },
  ] : [
    { key: 'type', label: 'Type', value: (row) => row.complianceType },
    { key: 'number', label: 'Document No.', value: (row) => row.number || row.invoiceNumber || row.billNumber || '—' },
    { key: 'date', label: 'Date', value: (row) => row.date || '—' },
    { key: 'party', label: 'Party', value: (row) => row.customerName || row.vendorName || '—' },
    { key: 'gstin', label: 'GSTIN', value: (row) => row.customerGstin || row.vendorGstin || row.gstin || '—' },
    { key: 'taxable', label: 'Taxable Value', money: true, value: (row) => Number(row.subtotal || row.taxableTotal || 0) * row.sign },
    { key: 'gst', label: 'GST', money: true, value: (row) => Number(row.gstTotal || 0) * row.sign },
    { key: 'total', label: 'Total Amount', money: true, value: (row) => Number(row.total || 0) * row.sign },
  ];

  const exportCurrent = async () => {
    if (report === 'gstr1') {
      if (!selectedGstin) {
        notify.error('Select a GSTIN before exporting the GSTR-1 workbook.');
        return;
      }
      if (period === 'all') {
        notify.error('Select a filing month before exporting the GSTR-1 workbook.');
        return;
      }
      const month = Number(period);
      const filingYear = month >= 4 ? fyStart : fyStart + 1;
      const portalPeriod = `${period}${filingYear}`;
      const monthName = new Date(filingYear, month - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
      await exportGstr1Excel({ db: scopedDb, company: { ...currentCompany, gstin: selectedGstin }, gstin: selectedGstin, periodLabel: monthName, portalPeriod });
      return;
    }
    await exportListXlsx({
      fileName: selectedLabel.replace(/[^a-z0-9]+/gi, '-').toLowerCase(),
      sheetName: selectedLabel,
      subtitle: period === 'all' ? financialYear : `${period}-${Number(period) >= 4 ? fyStart : fyStart + 1}`,
      columns: reportColumns.map((column) => ({ key: column.key, label: column.label, type: column.money ? 'number' : 'text', align: column.money ? 'right' : 'left', value: column.value })),
      rows: visibleRows,
    });
  };

  const exportPortalJson = () => {
    if (!selectedGstin) {
      notify.error('Select a GSTIN before exporting GST Portal JSON.');
      return;
    }
    if (period === 'all') {
      notify.error('Select a filing month before exporting GST Portal JSON.');
      return;
    }
    if (report !== 'gstr1' && report !== 'gstr3b') {
      notify.error('GST Portal JSON is available for GSTR-1 and GSTR-3B.');
      return;
    }

    const month = Number(period);
    const filingYear = month >= 4 ? fyStart : fyStart + 1;
    const portalPeriod = `${period}${filingYear}`;
    const exportCompany = { ...currentCompany, gstin: selectedGstin };
    /* A credit note may correct an invoice of an earlier month or year, so the
       file is given every invoice; it takes only the month's own into the return. */
    const invoices = (db.invoices || []).filter(inRegistration);
    const json = report === 'gstr1'
      ? buildGstr1Json({
          invoices,
          creditNotes: scopedDb.creditNotes || [],
          items: db.items || [],
          customers: db.customers || [],
          company: exportCompany,
          period: portalPeriod,
        })
      : buildGstr3bJson({
          invoices,
          creditNotes: scopedDb.creditNotes || [],
          bills: scopedDb.bills || [],
          expenses: scopedDb.expenses || [],
          debitNotes: scopedDb.debitNotes || [],
          journalEntries: scopedDb.journalEntries || [],
          items: db.items || [],
          customers: db.customers || [],
          vendors: db.vendors || [],
          company: exportCompany,
          period: portalPeriod,
        });
    const returnName = report === 'gstr1' ? 'GSTR1' : 'GSTR3B';
    downloadJson(`${returnName}_${selectedGstin}_${portalPeriod}.json`, json);
    notify.success(`${returnName} GST Portal JSON downloaded.`);
  };

  if (!isCompanyGstEnabled(currentCompany)) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2 border-b bg-[rgb(var(--heading-bg))] px-3 py-2 ui-border-c">
          <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => onBack?.()}><ArrowLeft size={15} /> Back</button>
          <h1 className="ui-t-page">GST</h1>
        </div>
        <div className="ui-card p-6">
          <div className="ui-t-sec">GST is not enabled</div>
          <p className="ui-muted mt-2 text-sm">Enable GST in Features, then enter the Head Office GST registration details. GST reports and filing tools will become available after setup.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-[rgb(var(--heading-bg))] px-3 py-2 ui-border-c">
        <div className="flex min-w-0 items-center gap-2"><button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" onClick={() => { if (report === 'gstr1' && gstr1DetailOpen) setGstr1ReportKey((value) => value + 1); else onBack?.(); }}><ArrowLeft size={15} /> Back</button><h1 className="ui-t-page">GST</h1></div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <select id="gst-report-select" aria-label="Select report" className="ui-select ui-ctl-compact w-64 font-semibold" value={report} onChange={(e) => { setGstr1DetailOpen(false); setReport(e.target.value); }}>{GST_REPORT_OPTIONS.map(([key, label]) => <option key={key} value={key}>{`Select report · ${label}`}</option>)}</select>
          <select id="gst-year" aria-label="Return year" className="ui-select ui-ctl-compact w-40" value={fyStart} onChange={(e) => setFyStart(Number(e.target.value))}>{years.map((year) => <option key={year} value={year}>{`Year · ${financialYearLabel(year)}`}</option>)}</select>
          <select id="gst-period" aria-label="Period" className="ui-select ui-ctl-compact w-40" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="all">Period · All periods</option>
            {['April','May','June','July','August','September','October','November','December','January','February','March'].map((name, index) => {
              const month = ((index + 3) % 12) + 1;
              return <option key={name} value={String(month).padStart(2, '0')}>{`Period · ${name}`}</option>;
            })}
          </select>
          <select id="gst-gstin-select" aria-label="GSTIN" className="ui-select ui-ctl-compact ui-mono w-56" value={selectedGstin} onChange={(e) => setSelectedGstin(e.target.value)}>{gstinOptions.length ? gstinOptions.map((item) => <option key={item.value} value={item.value}>{`GSTIN · ${item.label}`}</option>) : <option value="">GSTIN · Not configured</option>}</select>
          <div className="relative">
            <button type="button" className="ui-btn ui-btn-secondary ui-btn-sm" aria-haspopup="menu" aria-expanded={exportOpen} onClick={() => setExportOpen((open) => !open)}><Download size={15} /> Export <ChevronDown size={14} /></button>
            {exportOpen ? <div role="menu" className="absolute end-0 top-[calc(100%+0.35rem)] z-40 w-56 overflow-hidden rounded-lg border bg-white p-1 shadow-lg ui-border-c">
              <button type="button" role="menuitem" className="w-full rounded-md px-3 py-2 text-start text-sm font-medium hover:bg-slate-100" onClick={() => { setExportOpen(false); exportCurrent(); }}>
                <span className="block">Export Excel</span><span className="block text-xs font-normal ui-muted">{report === 'gstr1' ? 'Complete multi-sheet filing workbook' : 'Current report data'}</span>
              </button>
              <button type="button" role="menuitem" className="w-full rounded-md px-3 py-2 text-start text-sm font-medium hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45" disabled={report !== 'gstr1' && report !== 'gstr3b'} title={report !== 'gstr1' && report !== 'gstr3b' ? 'Available for GSTR-1 and GSTR-3B' : 'GST Portal compatible JSON'} onClick={() => { setExportOpen(false); exportPortalJson(); }}>
                <span className="block">GST Portal JSON</span><span className="block text-xs font-normal ui-muted">GSTR-1 / GSTR-3B upload file</span>
              </button>
            </div> : null}
          </div>
        </div>
      </div>

      <section className="ui-card overflow-hidden">
        {report !== 'gstr1' ? <div className="flex flex-wrap items-center justify-between gap-2 border-b ui-border-c px-3 py-2">
          <div><h2 className="ui-t-sec">{selectedLabel}</h2><p className="text-xs ui-muted">Selected GST report for the current compliance period</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative"><Search size={15} className="ui-muted absolute start-3 top-1/2 -translate-y-1/2" /><input aria-label="Search GST report" className="ui-input w-64 ps-9" placeholder="Search number, party, reference…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
          </div>
        </div> : null}
        <div className="p-2">
          {report === 'gstr1' ? <Gstr1Report key={gstr1ReportKey} db={scopedDb} currentCompany={currentCompany} search={search} onSearchChange={setSearch} onDetailChange={setGstr1DetailOpen} /> : report === 'gstr3b' ? <Gstr3bReport db={scopedDb} currentCompany={currentCompany} /> : report === 'reconciliation' ? <Gstr2bReco db={scopedDb} currentCompany={currentCompany} /> : (
            <div className="ui-table-shell overflow-auto" data-fill-viewport style={{ '--table-scroll-h': 'calc(100dvh - 13rem)' }}><table className="ui-table w-max min-w-full table-auto"><thead><tr>{reportColumns.map((column) => <th key={column.key} className={`ui-th whitespace-nowrap ${column.money ? 'ui-num' : ''}`}>{column.label}</th>)}</tr></thead><tbody>{visibleRows.length ? visibleRows.map((row, index) => <tr key={`${row.id || row.number}-${index}`} className="ui-hover-sunken cursor-pointer">{reportColumns.map((column) => { const value = column.value(row); return <td key={column.key} className={`ui-td whitespace-nowrap ${column.money ? 'ui-num ui-money' : column.key === 'gstin' ? 'ui-mono' : ''}`}>{column.money ? formatMoney(value, currentCompany) : value}</td>; })}</tr>) : <tr><td colSpan={reportColumns.length} className="px-4 py-12 text-center ui-muted">No entries match this report and period.</td></tr>}</tbody></table></div>
          )}
        </div>
      </section>
    </div>
  );
};

export const MsmeComplianceWorkspace = ({ db, setDb, currentCompany }) => {
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [showRateHistory, setShowRateHistory] = useState(false);
  const [showAddRate, setShowAddRate] = useState(false);
  const [rateSaving, setRateSaving] = useState(false);
  const [rateError, setRateError] = useState('');
  const [editingRate, setEditingRate] = useState(null);
  const [rateForm, setRateForm] = useState({ effectiveFrom: todayIso(), bankRate: '' });
  const companyId = currentCompany.id;
  const today = todayIso();

  const connected = hasDocsApiSession();
  const [serverHistory, setServerHistory] = useState(null);
  useEffect(() => {
    if (!connected) return;
    let active = true;
    listOrgMasters(['MSME_BANK_RATE']).then(({ masters }) => {
      if (!active) return;
      setServerHistory({ companyId, rows: (masters || []).map((row) => ({
        id: row.id, effectiveFrom: row.name, bankRate: Number(row.data?.bankRate),
      })) });
      setRateError('');
    }).catch((error) => {
      if (active) setRateError(error.message || 'Could not load bank rates.');
    });
    return () => { active = false; };
  }, [companyId, connected]);

  const rateHistory = useMemo(() => {
    const rates = connected
      ? (serverHistory?.companyId === companyId ? serverHistory.rows : [])
      : (db.msmeBankRates || []).filter((row) => Number(row.companyId) === Number(companyId));
    return [...rates].sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)));
  }, [connected, serverHistory, db.msmeBankRates, companyId]);

  const currentBankRate = rateHistory.reduce(
    (rate, row) => String(row.effectiveFrom || '') <= today ? Number(row.bankRate) : rate,
    MSME_BANK_RATE
  );

  const validRate = rateForm.bankRate.trim() !== '' && Number.isFinite(Number(rateForm.bankRate))
    && Number(rateForm.bankRate) >= 0 && Number(rateForm.bankRate) <= 100;
  const openRateEditor = (row = null) => {
    setEditingRate(row);
    setRateForm({ effectiveFrom: row?.effectiveFrom || todayIso(), bankRate: row ? String(row.bankRate) : '' });
    setShowRateHistory(false);
    setShowAddRate(true);
  };
  const addBankRate = async () => {
    const effectiveFrom = rateForm.effectiveFrom;
    if (rateSaving || !validRate || !effectiveFrom) return;
    if (!editingRate && rateHistory.some((row) => row.effectiveFrom === effectiveFrom)) {
      notify.error('A Bank Rate already exists on this date. Use Correct rate in the history.');
      return;
    }
    const bankRate = Number(rateForm.bankRate);
    setRateSaving(true);
    try {
      if (connected) {
        const response = editingRate
          ? await updateOrgMaster(editingRate.id, { data: { bankRate } })
          : await createOrgMaster('MSME_BANK_RATE', effectiveFrom, { bankRate });
        if (!response.master?.id) throw new Error('Books could not confirm the rate.');
        const assigned = { id: response.master.id, effectiveFrom: response.master.name, bankRate: Number(response.master.data.bankRate) };
        setServerHistory({
          companyId,
          rows: [...rateHistory.filter((row) => row.id !== assigned.id), assigned],
        });
      } else {
        const entry = { id: editingRate?.id || `msme-rate-${companyId}-${effectiveFrom}`, companyId, effectiveFrom, bankRate };
        setDb((previous) => ({
          ...previous,
          msmeBankRates: [...(previous.msmeBankRates || []).filter((row) => row.id !== entry.id), entry],
        }));
      }
      setShowAddRate(false);
      setShowRateHistory(true);
      notify.success(`Bank Rate ${bankRate.toFixed(2)}% saved from ${formatDateIn(effectiveFrom, currentCompany)}.`);
    } catch (error) {
      notify.error(error.message || 'Could not save the bank rate.');
    } finally {
      setRateSaving(false);
    }
  };

  const registeredVendors = useMemo(
    () => (db.vendors || []).filter((vendor) =>
      Number(vendor.companyId) === Number(companyId)
      && (vendor.msmeRegistered || String(vendor.msmeNumber || '').trim())
    ),
    [db.vendors, companyId]
  );

  const vendorById = useMemo(
    () => new Map(registeredVendors.flatMap((vendor) => [vendor.id, vendor.backendPartyId].filter(Boolean).map((id) => [String(id), vendor]))),
    [registeredVendors]
  );

  const rows = useMemo(() => (db.bills || [])
    .filter((bill) => Number(bill.companyId) === Number(companyId))
    .filter((bill) => vendorById.has(String(bill.vendorId || bill.partyId)) || vendorById.has(String(bill.partyId)))
    .filter((bill) => !/draft|cancel/i.test(String(bill.status || '')))
    .map((bill) => {
      const vendor = vendorById.get(String(bill.vendorId || bill.partyId)) || vendorById.get(String(bill.partyId));
      const due = msmeDueDate(bill);
      const outstanding = payableOutstanding(bill, db.debitNotes || []).outstanding;
      const paymentDate = outstanding <= 0.005 ? allocatedPaymentDate(db.payments, bill) : '';
      const calculationDate = paymentDate || today;
      const overdueDays = daysAfter(due.date, calculationDate);
      const vendorObligation = Math.max(0, Number(bill.total || 0) - Number(bill.tdsAmount || 0));
      const interestBase = outstanding > 0.005 ? outstanding : Math.min(vendorObligation, Number(bill.paidAmount || vendorObligation));
      const interest = estimateMsmeInterestWithRates({
        principal: interestBase,
        dueDate: due.date,
        endDate: calculationDate,
        rates: rateHistory,
      });
      const status = outstanding > 0.005 ? (overdueDays > 0 ? 'OVERDUE' : 'DUE') : (overdueDays > 0 ? 'PAID_LATE' : 'PAID');
      return { bill, vendor, due, outstanding, paymentDate, overdueDays, interest, status };
    })
    .sort((a, b) => {
      if (a.status === 'OVERDUE' && b.status !== 'OVERDUE') return -1;
      if (b.status === 'OVERDUE' && a.status !== 'OVERDUE') return 1;
      return String(a.due.date).localeCompare(String(b.due.date));
    }), [db.bills, db.debitNotes, db.payments, companyId, vendorById, today, rateHistory]);

  const selectedVendorId = statusFilter.startsWith('VENDOR:') ? statusFilter.slice('VENDOR:'.length) : '';
  const selectedVendor = selectedVendorId ? vendorById.get(selectedVendorId) || null : null;
  const scopedRows = useMemo(
    () => selectedVendorId ? rows.filter((row) => String(row.vendor?.id) === selectedVendorId) : rows,
    [rows, selectedVendorId]
  );

  const visibleRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return scopedRows.filter((row) => {
      if (!selectedVendorId && statusFilter === 'OPEN' && row.outstanding <= 0.005) return false;
      if (!selectedVendorId && statusFilter === 'OVERDUE' && row.status !== 'OVERDUE') return false;
      if (query && ![
        row.vendor?.displayName,
        row.vendor?.name,
        row.vendor?.msmeNumber,
        row.bill?.number,
        row.bill?.refNo,
      ].some((value) => String(value || '').toLowerCase().includes(query))) return false;
      return true;
    });
  }, [scopedRows, search, statusFilter, selectedVendorId]);

  const totals = useMemo(() => scopedRows.reduce((sum, row) => ({
    outstanding: sum.outstanding + row.outstanding,
    overdue: sum.overdue + (row.status === 'OVERDUE' ? row.outstanding : 0),
    interest: sum.interest + row.interest,
  }), { outstanding: 0, overdue: 0, interest: 0 }), [scopedRows]);

  const statusLabel = (status) => ({
    OVERDUE: 'Overdue', DUE: 'Within time', PAID_LATE: 'Paid late', PAID: 'Paid on time',
  }[status] || status);

  const exportRows = visibleRows.map((row) => ({ ...row, vendorName: row.vendor?.displayName || row.vendor?.name || '', udyam: row.vendor?.msmeNumber || '', invoiceNumber: row.bill?.refNo || row.bill?.number || '', billDate: row.bill?.date || '', dueDate: row.due?.date || '', statusLabel: statusLabel(row.status) }));
  const exportMsme = (key) => {
    const format = exportFormatFromKey(key);
    if (!format) return;
    runListExport({
      format,
      title: selectedVendor ? `MSME invoices - ${selectedVendor.displayName || selectedVendor.name}` : 'MSME Compliance',
      fileName: selectedVendor ? `MSME_${selectedVendor.displayName || selectedVendor.name}` : 'MSME_Compliance',
      label: 'invoice(s)',
      rows: exportRows,
      columns: [
        { key: 'vendorName', label: 'Vendor' }, { key: 'udyam', label: 'Udyam Number' },
        { key: 'invoiceNumber', label: 'Vendor Invoice' }, { key: 'billDate', label: 'Bill Date' },
        { key: 'dueDate', label: 'Statutory Due' }, { key: 'outstanding', label: 'Outstanding' },
        { key: 'overdueDays', label: 'Overdue Days' }, { key: 'interest', label: 'Estimated Interest' },
        { key: 'statusLabel', label: 'Status' },
      ],
    });
  };

  return (
    <div className="msme-compliance-page flex h-full min-h-0 flex-col gap-2">
      <PageHeader
        entity="vendors"
        title={selectedVendor ? `MSME · ${selectedVendor.displayName || selectedVendor.name}` : 'MSME Compliance'}
        description={`Payment monitoring under MSMED Act sections 15–16 · current Bank Rate ${currentBankRate.toFixed(2)}% · statutory rate ${(currentBankRate * 3).toFixed(2)}% p.a.`}
        actions={<>
          <select className="ui-select ui-ctl-compact w-56" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="MSME invoice and vendor filter">
            <option value="ALL">All invoices</option>
            <option value="OPEN">Open invoices</option>
            <option value="OVERDUE">Overdue only</option>
            <optgroup label="MSME registered vendors">
              {registeredVendors.map((vendor) => <option key={vendor.id} value={`VENDOR:${vendor.id}`}>{vendor.displayName || vendor.name}</option>)}
            </optgroup>
          </select>
          <div className="relative">
            <Search size={15} className="ui-muted absolute start-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input className="ui-input ui-ctl-compact w-64 ps-9" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search vendor or invoice…" aria-label="Search MSME invoices" />
          </div>
          <MoreButton items={[exportMenuItem('Export MSME invoices')]} onSelect={exportMsme} />
          <button type="button" className="ui-btn ui-btn-secondary" onClick={() => setShowRateHistory(true)}>Bank rates</button>
        </>}
      />

      {selectedVendor ? (
        <section className="ui-card grid grid-cols-2 gap-3 px-3 py-2 lg:grid-cols-5" aria-label="Selected MSME vendor details">
          <div><div className="ui-t-label">Vendor</div><div className="ui-t-body font-semibold">{selectedVendor.displayName || selectedVendor.name}</div></div>
          <div><div className="ui-t-label">Udyam number</div><div className="ui-t-body ui-mono">{selectedVendor.msmeNumber || 'Missing'}</div></div>
          <div><div className="ui-t-label">PAN</div><div className="ui-t-body ui-mono">{selectedVendor.pan || '—'}</div></div>
          <div><div className="ui-t-label">GSTIN</div><div className="ui-t-body ui-mono">{selectedVendor.gstin || '—'}</div></div>
          <div><div className="ui-t-label">Invoices</div><div className="ui-t-body font-semibold">{scopedRows.length}</div></div>
        </section>
      ) : null}

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" aria-label="MSME compliance summary">
        <div className="ui-card px-3 py-2"><div className="ui-t-label">{selectedVendor ? 'Vendor invoices' : 'Invoices received'}</div><div className="ui-money-lg">{scopedRows.length}</div></div>
        <div className="ui-card px-3 py-2"><div className="ui-t-label">{selectedVendor ? 'Vendor outstanding' : 'Outstanding'}</div><div className="ui-money-lg">{formatMoney(totals.outstanding, currentCompany)}</div></div>
        <div className="ui-card px-3 py-2"><div className="ui-t-label">{selectedVendor ? 'Vendor overdue' : 'Overdue principal'}</div><div className="ui-money-lg ui-amount-neg">{formatMoney(totals.overdue, currentCompany)}</div></div>
        <div className="ui-card px-3 py-2"><div className="ui-t-label">{selectedVendor ? 'Vendor interest' : 'Estimated interest'}</div><div className="ui-money-lg ui-amount-neg">{formatMoney(totals.interest, currentCompany)}</div></div>
      </div>

      <div className="ui-card min-h-0 flex-1 overflow-hidden">
        <div className="ui-table-scroll h-full max-h-none overflow-x-hidden overflow-y-auto">
          <table className="ui-table ui-table-sticky w-full table-fixed">
            <colgroup><col style={{ width: '19%' }} /><col style={{ width: '13%' }} /><col style={{ width: '10%' }} /><col style={{ width: '14%' }} /><col style={{ width: '13%' }} /><col style={{ width: '9%' }} /><col style={{ width: '12%' }} /><col style={{ width: '10%' }} /></colgroup>
            <thead><tr><th>{selectedVendor ? 'MSME / Udyam' : 'Vendor'}</th><th>Vendor invoice</th><th>Bill date</th><th>Statutory due</th><th className="ui-num">Outstanding</th><th className="ui-num">Overdue days</th><th className="ui-num">Est. interest</th><th>Status</th></tr></thead>
            <tbody>
              {visibleRows.length ? visibleRows.map((row) => (
                <tr key={row.bill.id}>
                  <td className="ui-col-entity truncate" title={row.vendor.displayName || row.vendor.name}><div>{selectedVendor ? (row.vendor.msmeNumber || 'Udyam number missing') : (row.vendor.displayName || row.vendor.name)}</div><div className="ui-caption truncate">{selectedVendor ? (row.vendor.gstin || 'GSTIN missing') : (row.vendor.msmeNumber || 'Udyam number missing')}</div></td>
                  <td className="ui-col-doc truncate"><div>{row.bill.refNo || row.bill.number || '—'}</div>{row.bill.refNo ? <div className="ui-caption truncate">Book no. {row.bill.number}</div> : null}</td>
                  <td>{formatDateIn(row.bill.date, currentCompany)}</td>
                  <td title={row.due.basis}><div>{row.due.date ? formatDateIn(row.due.date, currentCompany) : '—'}</div><div className="ui-caption truncate">{row.due.basis}</div></td>
                  <td className="ui-col-amount">{formatMoney(row.outstanding, currentCompany)}</td>
                  <td className={`ui-col-amount ${row.overdueDays ? 'ui-amount-neg' : ''}`}>{row.overdueDays || '—'}</td>
                  <td className={`ui-col-amount ${row.interest ? 'ui-amount-neg' : ''}`}>{formatMoney(row.interest, currentCompany)}</td>
                  <td><span className={`ui-pill ${row.status === 'OVERDUE' || row.status === 'PAID_LATE' ? 'ui-pill-neg' : row.status === 'PAID' ? 'ui-pill-pos' : 'ui-pill-warn'}`}>{statusLabel(row.status)}</span></td>
                </tr>
              )) : (
                <tr><td colSpan="8"><EmptyState icon={Building2} title={registeredVendors.length ? 'No invoices match' : 'No MSME vendor invoices'} description={registeredVendors.length ? 'No purchase invoices match the selected status and search.' : 'Mark a vendor as MSME registered and record its purchase bill to monitor payment compliance.'} /></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="ui-caption px-1">Interest is an estimate using the recorded bill date as acceptance date. Each saved Bank Rate applies only from its applicable date; earlier periods retain their earlier rate.</p>

      <Drawer
        open={showRateHistory}
        onClose={() => setShowRateHistory(false)}
        title="MSME Bank Rate History"
        description="Effective-dated RBI Bank Rates used for delayed-payment interest"
        widthClass="w-[38rem] max-w-[calc(100vw-1rem)]"
        actions={<button type="button" className="ui-btn ui-btn-primary" disabled={connected && !serverHistory} onClick={() => openRateEditor()}><Plus size={15} /> Add</button>}
      >
        {rateError ? <p role="alert" className="ui-caption">{rateError}</p> : null}
        <div className="ui-card overflow-hidden">
          <table className="ui-table w-full">
            <thead><tr><th>Applicable from</th><th className="ui-num">Bank Rate</th><th className="ui-num">Statutory rate (3×)</th><th>Action</th></tr></thead>
            <tbody>{rateHistory.length ? rateHistory.slice().reverse().map((row) => (
              <tr key={row.id || row.effectiveFrom}><td>{formatDateIn(row.effectiveFrom, currentCompany)}</td><td className="ui-col-amount">{Number(row.bankRate).toFixed(2)}%</td><td className="ui-col-amount">{(Number(row.bankRate) * 3).toFixed(2)}%</td><td><button type="button" className="ui-link" onClick={() => openRateEditor(row)}>Correct rate</button></td></tr>
            )) : <tr><td colSpan="4" className="px-4 py-10 text-center ui-muted">No saved rate history. Add the first applicable rate.</td></tr>}</tbody>
          </table>
        </div>
      </Drawer>

      <Drawer
        open={showAddRate}
        onClose={() => setShowAddRate(false)}
        title={editingRate ? 'Correct MSME Bank Rate' : 'Add MSME Bank Rate'}
        description="The rate will apply from the selected date without changing earlier periods"
        widthClass="w-[32rem] max-w-[calc(100vw-1rem)]"
        actions={<><button type="button" className="ui-btn ui-btn-secondary" onClick={() => setShowAddRate(false)}>Cancel</button><button type="button" className="ui-btn ui-btn-primary" disabled={!validRate || !rateForm.effectiveFrom || rateSaving} onClick={addBankRate}>Save</button></>}
      >
        <div className="space-y-4">
          <div><label className="ui-label" htmlFor="msme-rate-date">Applicable from</label><input id="msme-rate-date" type="date" className="ui-input w-full" value={rateForm.effectiveFrom} readOnly={Boolean(editingRate)} onChange={(event) => setRateForm((previous) => ({ ...previous, effectiveFrom: event.target.value }))} required /></div>
          <div><label className="ui-label" htmlFor="msme-bank-rate">RBI Bank Rate (%)</label><input id="msme-bank-rate" type="number" min="0" max="100" step="0.01" className="ui-input w-full" value={rateForm.bankRate} onChange={(event) => setRateForm((previous) => ({ ...previous, bankRate: event.target.value }))} placeholder="e.g. 5.50" required /></div>
          <div className="ui-card p-3"><div className="ui-t-label">Statutory interest rate</div><div className="ui-money-lg">{Number.isFinite(Number(rateForm.bankRate)) && rateForm.bankRate !== '' ? `${(Number(rateForm.bankRate) * 3).toFixed(2)}% p.a.` : '—'}</div><div className="ui-caption">Three times the entered RBI Bank Rate</div></div>
        </div>
      </Drawer>
    </div>
  );
};

const AppShell = () => {
  const { can, loading: permsLoading } = usePermissions();
  const { isEnabled, loading: featuresLoading } = useFeatures();
  const branchesFeatureEnabled = isEnabled('branches');
  const warehousesFeatureEnabled = isEnabled('warehouses');
  const { density, set: setDensity } = useDensity();
  const [isAuthenticated, setIsAuthenticated] = useState(() => Boolean(localStorage.getItem('token')));
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountDrawerOpen, setAccountDrawerOpen] = useState(false);
  const [accountIdTab, setAccountIdTab] = useState('user');
  const accountMenuRef = useRef(null);
  /**
   * Where to draw the account menu.
   *
   * It has to leave the rail entirely. <main> runs a fade animation, and an
   * animation creates a stacking context — so a menu painted inside the
   * sidebar, at any z-index, still ends up underneath the page content. It was
   * being sliced down the middle by the content panel.
   *
   * Rendered to <body> at fixed coordinates measured off the trigger, opening
   * upward because downward from the foot of the rail is off the screen.
   */


  /**
   * How tall the rail can be.
   *
   * The account block is pinned to the foot of the rail, so the rail has to
   * reach the foot of the window — otherwise it ends wherever the icon list
   * ends and the avatar floats in the middle of the screen with nothing under
   * it.
   *
   * The height cannot be written as CSS arithmetic because the rail's top edge
   * moves: the unconfirmed-email banner sits above it and goes away once the
   * address is confirmed. So it is measured, and re-measured when the window
   * resizes or the banner comes and goes.
   */
  /*
   * The rail's height is CSS, not measurement.
   *
   * It used to read its own getBoundingClientRect().top every 800ms and set
   * its height from that. The rail is position: sticky, so its top moves as
   * the page scrolls — which changed the height, which moved the top, four
   * times a second, forever. The rail crept up the screen on its own with
   * nobody touching anything.
   *
   * The sticky offset is a constant (4.5rem) and so is the gap under it, so
   * the height is a constant too: one calc, no polling, no feedback loop.
   */
  const getDbStorageKey = () => {
    const token = String(localStorage.getItem('token') || '').trim();
    const authed = Boolean(token);
    const accountId = authed ? (String(localStorage.getItem('accountId') || 'unknown').trim() || 'unknown') : 'guest';
    const orgId = authed
      ? (String(localStorage.getItem('activeOrgId') || localStorage.getItem('orgId') || 'unknown').trim() || 'unknown')
      : 'default';
    return `accountingDB:${accountId}:${orgId}`;
  };

  /**
   * True when the stored book could not be read. While set, nothing is written
   * back — see the persist effect below.
   */
  const dbLoadFailedRef = useRef(false);

  /**
   * Reading the book must never be able to destroy it.
   *
   * This used to be a try/catch whose catch returned a normalised *empty*
   * book. So any throw inside normalizeDB — a bad migration, one malformed
   * record, a bug introduced in a release — silently replaced the company's
   * books with nothing, and the effect below immediately wrote that nothing
   * over the only copy. The failure that should have been "we cannot read
   * this" became "this no longer exists", with no warning and nothing to
   * recover from.
   *
   * It is not hypothetical: a scoping mistake of mine threw here and wiped a
   * test company's customers, items and receipts in exactly this way.
   *
   * Now a failure keeps the data instead. The raw text is copied aside, the
   * un-normalised book is handed back so the user can still see and export
   * what they have, and persistence is switched off so the damaged read
   * cannot overwrite the good record.
   */
  const loadDbFromStorage = useCallback(() => {
    const storageKey = getDbStorageKey();
    const token = String(localStorage.getItem('token') || '').trim();
    const authed = Boolean(token);

    let raw = null;
    try {
      raw = localStorage.getItem(storageKey);
    } catch {
      raw = null;
    }

    let parsed = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }

    try {
      const loaded = normalizeDB(parsed || (authed ? initEmptyDB() : initDB()));
      dbLoadFailedRef.current = false;
      return loaded;
    } catch (err) {
      // Nothing stored yet: starting empty is correct, not data loss.
      if (!parsed) {
        dbLoadFailedRef.current = false;
        try {
          return normalizeDB(authed ? initEmptyDB() : initDB());
        } catch {
          return authed ? initEmptyDB() : initDB();
        }
      }

      // There is a real book and we could not process it. Preserve it.
      dbLoadFailedRef.current = true;
      try {
        if (raw && !localStorage.getItem(`${storageKey}:recovery`)) {
          localStorage.setItem(`${storageKey}:recovery`, raw);
        }
      } catch {
        /* storage may be full; the original is still untouched */
      }
      console.error('normalizeDB failed; keeping the stored book and disabling saves.', err);
      notify.error('Your books could not be fully loaded, so saving is switched off to protect them. Reload, and tell support if this repeats.');
      return parsed;
    }
  }, []);

  const [dbStorageKey, setDbStorageKey] = useState(() => getDbStorageKey());
  const [db, _setDb] = useState(() => {
    return loadDbFromStorage();
  });
  const previousAttachmentDb = useRef(db);
  const activityActor = useRef({});

  useEffect(() => {
    const previous = previousAttachmentDb.current;
    previousAttachmentDb.current = db;
    const orgId = String(localStorage.getItem('activeOrgId') || '').trim();
    if (orgId && previous !== db) {
      attachDraftsForNewRecords(previous, db, orgId)
        .then((count) => { if (count) notify.success(`${count} document${count === 1 ? '' : 's'} attached.`); })
        .catch((error) => notify.error(`Entry saved, but documents could not be attached: ${error.message}`));
    }
  }, [db]);

  const setDb = useCallback(
    (nextOrUpdater) => {
      _setDb((prev) => booksAfterUpdate(prev, nextOrUpdater, activityActor.current));
    },
    [_setDb]
  );

  useEffect(() => {
    setDb((prev) => normalizeDB(prev));
  }, []);

  useEffect(() => {
    // Refuse to write a book we could not read. Overwriting here is what turns
    // a read failure into permanent data loss.
    if (dbLoadFailedRef.current) return;
    const nextKey = getDbStorageKey();
    setDbStorageKey(nextKey);
    const { payrollJournalEntries: _payrollJournals, ...book } = db;
    localStorage.setItem(nextKey, JSON.stringify(book));
  }, [db]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const nextKey = getDbStorageKey();
    if (nextKey === dbStorageKey) return;
    setDbStorageKey(nextKey);
    _setDb(loadDbFromStorage());
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;

    const orgId = String(localStorage.getItem('activeOrgId') || '').trim();
    if (!orgId) return;

    setDb((prev) => {
      const companies = Array.isArray(prev?.companies) ? prev.companies : [];
      const first = companies?.[0] || null;
      const companyId = Number(first?.id || 0);

      const existingMigrations = first?.docSettings?.migrations || {};
      if (existingMigrations.dummySeedV1Applied) return prev;

      // If tenant DB has no local company row yet (normal login path), create one.
      if (!companyId) {
        const nowIso = new Date().toISOString();
        const baseDoc = getDefaultDocSettings();
        const nextCompany = {
          id: 1,
          name: 'Company',
          address: '',
          city: '',
          state: '',
          country: 'India',
          taxId: '',
          gstRegistration: 'Unregistered',
          gstin: '',
          currency: 'INR',
          fiscalYearStart: '01-01',
          docSettings: {
            ...baseDoc,
            migrations: {
              ...(baseDoc.migrations || {}),
              disableDemoSeed: true,
            },
          },
          createdAt: nowIso,
        };

        // The company row is all a fresh tenant needs. It used to arrive with
        // seventy-five invented customers, vendors and items and a year of
        // invented transactions, which made the product impossible to evaluate
        // against real books — every list, total and chart was fiction.
        return { ...prev, companies: [nextCompany] };
      }

      return prev;
    });
  }, [isAuthenticated, dbStorageKey, setDb]);


  useEffect(() => {
    if (!accountMenuOpen) return undefined;
    const onDown = (e) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target)) setAccountMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [accountMenuOpen]);


  // A 401 from any API call means the session is over; drop back to sign-in
  // instead of rendering a shell with no permissions.
  useEffect(() => {
    const onExpired = () => setIsAuthenticated(false);
    window.addEventListener('auth:session-expired', onExpired);
    return () => window.removeEventListener('auth:session-expired', onExpired);
  }, []);

  const logout = async () => {
    // Tell the server first: without this the refresh token stays valid and
    // "sign out" only clears this browser.
    try {
      /*
       * No token in the body. The refresh token is an HttpOnly cookie the
       * browser sends when credentials are included, which is also what lets
       * the server clear it — a sign-out that cannot reach the credential is
       * not a sign-out.
       */
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
    } catch {
      // A failed call must not trap the user in a signed-in shell.
    }
    try {
      localStorage.removeItem('token');
      localStorage.removeItem('refreshToken');
    } catch {
      // ignore
    }
    setIsAuthenticated(false);
  };

  // The Companies page can switch which company the whole product operates
  // on; first-in-list remains the fallback so existing single-company data
  // behaves exactly as before.
  const activeOrgId = String(localStorage.getItem('activeOrgId') || '').trim();
  const companiesForSession = db.companies || [];
  const companyForOrg = activeOrgId
    ? companiesForSession.find((c) => String(c?.profile?.backendCompanyId || '') === activeOrgId)
    : null;
  const currentCompany = isAuthenticated && activeOrgId
    ? companyForOrg || { id: 0, name: 'Loading company…', currency: 'INR' }
    : companiesForSession.find((c) => c.id === db.activeCompanyId) ||
      companiesForSession[0] ||
      { id: 1, name: 'Accounting', currency: 'INR' };

  useEffect(() => {
    if (isAuthenticated && companyForOrg) rememberCompanyDisplaySettings(companyForOrg);
  }, [isAuthenticated, activeOrgId, companyForOrg?.id, companyForOrg?.currency, companyForOrg?.profile?.companySettings]);

  // Fresh browser, existing books: pull server documents into the local db.
  useServerDocSync({ enabled: isAuthenticated, currentCompanyId: currentCompany?.id, setDb });
  useEffect(() => {
    if (!isAuthenticated || !activeOrgId || !currentCompany?.id || featuresLoading || (!isEnabled('customerCodes') && !isEnabled('vendorCodes'))) return;
    let cancelled = false;
    const allPages = async (loader, field) => {
      const rows = [];
      for (let skip = 0; ; skip += 500) {
        const page = await loader('', { limit: 500, skip });
        const batch = Array.isArray(page?.[field]) ? page[field] : [];
        rows.push(...batch);
        if (batch.length < 500) return rows;
      }
    };
    Promise.all([
      isEnabled('customerCodes') ? allPages(listCustomers, 'customers') : Promise.resolve([]),
      isEnabled('vendorCodes') ? allPages(listVendors, 'vendors') : Promise.resolve([]),
    ]).then(([customers, vendors]) => {
      if (!cancelled && String(localStorage.getItem('activeOrgId') || '') === activeOrgId) {
        setDb((previous) => reconcilePartyCodes(previous, currentCompany.id, customers, vendors));
      }
    }).catch(() => { /* local master data remains available offline */ });
    return () => { cancelled = true; };
  }, [isAuthenticated, activeOrgId, currentCompany?.id, featuresLoading, isEnabled('customerCodes'), isEnabled('vendorCodes'), setDb]);
  /* The TDS compliance stores follow the same rule as every master: local
     is the working copy, the server is where every device meets. */
  useTdsSync(db, setDb, isAuthenticated ? currentCompany : null);
  useStockSync(db, setDb, isAuthenticated ? currentCompany : null);
  useEffect(() => {
    if (!isAuthenticated || !currentCompany?.id) return;
    setDb((previous) => reconcileExpenseTdsTransactions(previous, currentCompany));
  }, [
    isAuthenticated,
    currentCompany,
    db.expenses,
    db.vendors,
    db.chartOfAccounts,
    db.tdsTransactions,
    setDb,
  ]);

  const [onboardDismissed, setOnboardDismissed] = useState(false);
  // The guided setup belongs to the company-creation flow. Normal sign-in can
  // briefly look like an empty book while server data hydrates, which used to
  // reopen this wizard for established companies on every login.
  const [onboardingRequested, setOnboardingRequested] = useState(false);
  // Latch it. shouldOnboard asks whether there are no customers and no
  // invoices, and step two of the wizard creates a customer — so recomputing
  // this every render made the wizard close itself the moment somebody
  // completed a step, before the third step ("raise the first invoice", the
  // whole point of it) had ever been on screen. It also meant finish() never
  // ran, so the seen-it flag was never written and the wizard came back on the
  // next load. Whether to open is a question about the moment of arrival; once
  // open, only the user closes it.
  const [onboardLatched, setOnboardLatched] = useState(false);
  const onboardEligible =
    isAuthenticated && onboardingRequested && shouldOnboard(db, currentCompany);
  if (onboardEligible && !onboardLatched && !onboardDismissed) setOnboardLatched(true);
  const showOnboarding = isAuthenticated && !onboardDismissed && onboardLatched;

  /*
   * Recurring invoices are raised by the server, not here.
   *
   * This used to materialise the due drafts on sign-in, which meant a business
   * that took a fortnight off billed nobody, and two open tabs could raise the
   * same month twice. The schedules now live in a table and an hourly job on
   * the API raises them, keyed so one period can only ever be billed once.
   *
   * The hook is kept and no longer called from here: it still owns the local
   * templates a browser recorded before the migration, and the Recurring screen
   * offers Run now for anyone who does not want to wait for the hour.
   */

  useEffect(() => {
    if (!isAuthenticated) return;
    const existing = String(localStorage.getItem('activeBranchId') || '').trim();
    if (existing) return;
    const fallback = currentCompany?.profile?.backendBranchId;
    if (fallback) {
      localStorage.setItem('activeBranchId', String(fallback));
      localStorage.setItem('branchId', String(fallback));
      return;
    }

    // Some login flows don't provide backendBranchId but the backend still requires x-branch-id.
    // As a fallback, reuse the first selected dashboard branch (if any) so we can load branches/warehouses.
    try {
      const raw = String(localStorage.getItem('dashboardBranchIds') || '').trim();
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const first = Array.isArray(parsed) ? normalizeId(parsed[0]) : '';
      if (!first) return;
      localStorage.setItem('activeBranchId', String(first));
      localStorage.setItem('branchId', String(first));
    } catch {
      // ignore
    }
  }, [isAuthenticated, currentCompany?.profile?.backendBranchId]);

  const [activeWarehouseId, setActiveWarehouseId] = useState(() => String(localStorage.getItem('activeWarehouseId') || ''));
  const [activeBranchId, setActiveBranchId] = useState(() => String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || ''));
  const financialYearCollections = useMemo(() => [
    'invoices', 'creditNotes', 'bills', 'debitNotes', 'expenses', 'receipts', 'payments',
    'journalEntries', 'payrollJournalEntries', 'bankTransactions', 'estimates', 'purchaseOrders', 'salesOrders',
    'deliveryChallans', 'stockTransfers', 'stockAdjustments', 'tdsTransactions', 'tdsChallans',
  ], []);
  const fiscalYearStartMonth = useMemo(() => {
    const configured = String(currentCompany?.financialYearStart || currentCompany?.fiscalYearStart || '').trim();
    const month = Number(configured.slice(5, 7));
    return Number.isFinite(month) && month >= 1 && month <= 12 ? month : 4;
  }, [currentCompany?.financialYearStart, currentCompany?.fiscalYearStart]);
  const financialYearForDate = useCallback((value) => {
    const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return '';
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return '';
    const start = month >= fiscalYearStartMonth ? year : year - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
  }, [fiscalYearStartMonth]);
  const financialYearOptions = useMemo(() => {
    const years = new Set();
    financialYearCollections.forEach((collection) => {
      (Array.isArray(db?.[collection]) ? db[collection] : []).forEach((row) => {
        if (Number(row?.companyId) !== Number(currentCompany?.id)) return;
        const year = financialYearForDate(row?.date || row?.transactionDate || row?.voucherDate || row?.invoiceDate || row?.challanDate || row?.orderDate);
        if (year) years.add(year);
      });
    });
    return [...years].sort((a, b) => Number(b.slice(0, 4)) - Number(a.slice(0, 4)));
  }, [db, currentCompany?.id, financialYearCollections, financialYearForDate]);
  const [activeFinancialYear, setActiveFinancialYear] = useState(() => String(localStorage.getItem('activeFinancialYear') || ''));
  const displayedFinancialYear = financialYearOptions.includes(activeFinancialYear) ? activeFinancialYear : financialYearOptions[0] || '';
  useEffect(() => {
    if (!displayedFinancialYear || displayedFinancialYear === activeFinancialYear) return;
    setActiveFinancialYear(displayedFinancialYear);
    localStorage.setItem('activeFinancialYear', displayedFinancialYear);
  }, [displayedFinancialYear, activeFinancialYear]);
  const [warehouses, setWarehouses] = useState([]);
  const [warehousesLoading, setWarehousesLoading] = useState(false);
  const [warehousesError, setWarehousesError] = useState('');

  const [branches, setBranches] = useState([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchesError, setBranchesError] = useState('');
  const [branchesReloadKey, setBranchesReloadKey] = useState(0);
  // What the Companies screen should do on arrival: 'create' opens its form,
  // so "Add company" is one click rather than two screens.
  const [companiesIntent, setCompaniesIntent] = useState(null);

  const [authCtx, setAuthCtx] = useState({ loading: false, error: '', data: null });

  const [warehousesReloadKey, setWarehousesReloadKey] = useState(0);
  const reloadWarehouses = useCallback(() => setWarehousesReloadKey((x) => x + 1), []);

  // Load allowed branches for the logged-in user (active org). Intentionally skips x-branch-id.
  useEffect(() => {
    if (!isAuthenticated) return;
    const orgId = String(localStorage.getItem('activeOrgId') || '').trim();
    if (!orgId) return;

    let cancelled = false;
    const load = async () => {
      setAuthCtx({ loading: true, error: '', data: null });
      try {
        const data = await getMyAuthContext();
        if (cancelled) return;
        setAuthCtx({ loading: false, error: '', data });
      } catch (e) {
        if (cancelled) return;
        setAuthCtx({ loading: false, error: String(e?.message || e), data: null });
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, activeOrgId]);

  /*
   * Identity for the chrome. `/auth/me` is already fetched once per session
   * for permissions, so the name and picture come from there rather than a
   * second request — and they update the moment the profile page saves,
   * because that response is written back into the same context.
   *
   * localStorage is the fallback for the first paint, before /auth/me lands.
   *
   * Declared here rather than beside the header that renders it: the `screen`
   * memo hands these to the dashboard, and a const read above its declaration
   * is not a warning, it is a blank page.
   */
  const meUser = authCtx?.data?.user || {};
  const userEmail = String(meUser.email || localStorage.getItem('userEmail') || '').trim() || 'User';
  const profileUserId = String(meUser.id || '').trim();
  useEffect(() => {
    if (profileUserId) localStorage.setItem('activeUserId', profileUserId);
    else localStorage.removeItem('activeUserId');
  }, [profileUserId]);
  useEffect(() => {
    if (!isAuthenticated || !activeOrgId || !currentCompany?.id) return;
    let live = true;
    let latest = 0;
    const refresh = () => {
      const request = ++latest;
      getMyPeriodLocks().then(({ policy }) => {
        if (!live || request !== latest || !policy) return;
        setDb((prev) => {
          const rows = prev.periodLockPolicies || [];
          const matches = row => String(row.companyId) === String(currentCompany.id);
          if (JSON.stringify(rows.find(matches)?.policy) === JSON.stringify(policy)) return prev;
          return { ...prev, periodLockPolicies: [...rows.filter(row => !matches(row)), { companyId: currentCompany.id, policy }] };
        });
      }).catch(() => {}); // Keep the last saved cutoffs while disconnected.
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => { live = false; window.removeEventListener('focus', refresh); };
  }, [isAuthenticated, activeOrgId, currentCompany?.id, profileUserId]);
  const profileOrgId = String(authCtx?.data?.activeOrgId || activeOrgId || '').trim();
  const { organisationCode, userCode } = booksIdentityCodes(authCtx?.data, profileOrgId);
  const userDisplayName =
    [meUser.firstName, meUser.lastName].filter(Boolean).join(' ').trim() || String(meUser.fullName || '').trim();
  activityActor.current = { id: meUser.id, name: userDisplayName || userEmail };
  const userAvatarUrl = meUser.avatarUrl || '';
  const userInitials = (() => {
    const src = userDisplayName || userEmail;
    const parts = String(src).trim().split(/[\s._@-]+/).filter(Boolean);
    if (!parts.length) return '—';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  })();

  const isOrgAdmin = Boolean(authCtx?.data?.isOrgAdmin);
  const [orgMenuOpen, setOrgMenuOpen] = useState(false);
  const orgMenuRef = useRef(null);

  useEffect(() => {
    if (!orgMenuOpen) return;
    const onMouseDown = (e) => {
      if (!orgMenuRef.current) return;
      if (orgMenuRef.current.contains(e.target)) return;
      setOrgMenuOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { setOrgMenuOpen(false); orgMenuRef.current?.querySelector('button')?.focus(); }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onMouseDown); document.removeEventListener('keydown', onKey); };
  }, [orgMenuOpen]);


  const availableOrgs = useMemo(() => {
    const list = authCtx?.data?.orgs;
    return Array.isArray(list) ? list : [];
  }, [authCtx?.data]);
  const activeMembership = availableOrgs.find((membership) => String(membership.orgId) === activeOrgId);
  const homeAccount = authCtx.data?.accounts?.find((account) => account.home);
  const canCreateCompany = Boolean(homeAccount && activeMembership && activeMembership.accountId === homeAccount.id &&
    !activeMembership.supportGrant && ['OWNER', 'ADMIN'].includes(homeAccount.role));

  /*
   * The company this account holds, from the server.
   *
   * Signing in on a machine that has never seen these books used to land on a
   * placeholder called "Company" with no GSTIN and no state, offering to set
   * up the company that signup had already created. This fills the record in
   * from `/auth/me`; anything typed locally wins.
   */
  useCompanyFromServer({
    enabled: isAuthenticated,
    orgs: availableOrgs,
    activeOrgId,
    setDb,
  });

  const activeOrgName = useMemo(() => {
    const match = availableOrgs.find((o) => String(o.orgId) === String(activeOrgId));
    return match?.org?.name || currentCompany?.name || 'Accounting';
  }, [availableOrgs, activeOrgId, currentCompany?.name]);

  /**
   * Switching company changes the tenant for every subsequent request. The
   * branch belongs to the old org, so it is cleared and re-resolved, and the
   * page is reloaded so no cached list survives the switch.
   */
  const switchOrg = useCallback((nextOrgId) => {
    const target = String(nextOrgId || '').trim();
    if (!target || target === String(localStorage.getItem('activeOrgId') || '')) {
      setOrgMenuOpen(false);
      return;
    }
    // Let the browser finish any unsaved-document prompt before changing the
    // tenant. The destination resolves the choice against /auth/me on arrival.
    const org = availableOrgs.find((m) => String(m.orgId) === target)?.org;
    const code = org?.code || org?.legacyCode;
    window.location.assign(code ? `/o/${encodeURIComponent(code)}/` : `/?booksCompany=${encodeURIComponent(target)}`);
  }, [availableOrgs]);
  const allowedBranchIds = useMemo(() => {
    const ids = authCtx?.data?.allowedBranchIds;
    return Array.isArray(ids) ? ids.map((x) => String(x)) : [];
  }, [authCtx?.data]);

  // Branch/warehouse authority comes from the server (/auth/me) only. Never from
  // a locally-stored identity, which the user controls.
  const hasBranchRestriction = useMemo(
    () => branchesFeatureEnabled && !isOrgAdmin,
    [branchesFeatureEnabled, isOrgAdmin],
  );

  const allowedBranchIdSet = useMemo(() => new Set(allowedBranchIds.map((x) => String(x))), [allowedBranchIds]);

  const branchesForUser = useMemo(() => {
    if (!branchesFeatureEnabled) return Array.isArray(branches) ? branches : [];
    if (!hasBranchRestriction) return branches;
    return (Array.isArray(branches) ? branches : []).filter((b) => allowedBranchIdSet.has(String(b?.id)));
  }, [branches, hasBranchRestriction, allowedBranchIdSet, branchesFeatureEnabled]);

  const warehousesForUser = useMemo(() => {
    if (!warehousesFeatureEnabled) return Array.isArray(warehouses) ? warehouses : [];
    if (!hasBranchRestriction) return warehouses;
    return (Array.isArray(warehouses) ? warehouses : []).filter((w) => allowedBranchIdSet.has(String(w?.branchId)));
  }, [warehouses, hasBranchRestriction, allowedBranchIdSet, warehousesFeatureEnabled]);

  // Operational screens are always scoped to a real location. If there is
  // only the onboarding default, Head Office/Main Store are selected without
  // asking; when more locations are added their pickers become available.
  useEffect(() => {
    if (!isAuthenticated || branchesLoading) return;
    const rows = Array.isArray(branchesForUser) ? branchesForUser : [];
    if (!rows.length) return;
    const current = String(activeBranchId || '').trim();
    if (rows.some((row) => String(row.id) === current)) return;
    const id = String(rows[0].id);
    localStorage.setItem('activeBranchId', id);
    localStorage.setItem('branchId', id);
    setActiveBranchId(id);
  }, [isAuthenticated, branchesLoading, branchesForUser, activeBranchId]);

  const allowedWarehouseIdSet = useMemo(() => {
    return new Set((Array.isArray(warehousesForUser) ? warehousesForUser : []).map((w) => String(w?.id)));
  }, [warehousesForUser]);

  // Establish the branch before branch-scoped permissions and masters load.
  // This also covers restored owner/admin sessions: /auth/me returns every
  // allowed branch, but those sessions previously skipped this effect and
  // remained without x-branch-id until the user signed out and back in.
  useEffect(() => {
    if (!isAuthenticated) return;
    // authCtx starts as { loading: false, data: null }, so "not loading" is not
    // the same as "answered". Acting before /auth/me returns would clear the
    // active branch on every page load, because allowedBranchIds is still empty.
    if (authCtx.loading || !authCtx.data) return;

    const existing = String(localStorage.getItem('activeBranchId') || '').trim();
    if (existing && allowedBranchIdSet.has(existing)) {
      if (String(activeBranchId || '') !== existing) setActiveBranchId(existing);
      return;
    }

    const firstAllowed = allowedBranchIds.length ? String(allowedBranchIds[0]) : '';
    if (!firstAllowed) {
      localStorage.removeItem('activeBranchId');
      localStorage.removeItem('branchId');
      setActiveBranchId('');
      return;
    }
    localStorage.setItem('activeBranchId', firstAllowed);
    localStorage.setItem('branchId', firstAllowed);
    setActiveBranchId(firstAllowed);
    if (typeof reloadWarehouses === 'function') reloadWarehouses();
  }, [isAuthenticated, authCtx.loading, authCtx.data, allowedBranchIds, allowedBranchIdSet, activeBranchId, reloadWarehouses]);

  // Filter local DB vouchers/transfers by allowed warehouses/branches for non-admin users.
  const dbForAccess = useMemo(() => {
    const activeWh = String(activeWarehouseId || '').trim();
    const activeBr = String(activeBranchId || '').trim();
    const scoped = Boolean(activeWh) || Boolean(activeBr);
    if (!hasBranchRestriction && !scoped) return db;

    // Where the user says they are standing, from the header. Picking a
    // warehouse means every list is that warehouse's work. A document filed
    // before warehouses existed has no warehouse of its own.
    const warehouseBranch = new Map(
      (Array.isArray(warehouses) ? warehouses : []).map((w) => [String(w?.id), String(w?.branchId || '')])
    );
    const transferInActiveScope = (t) => {
      if (!scoped) return true;
      if (activeWh) {
        return (
          String(t?.sourceWarehouseId || '').trim() === activeWh ||
          String(t?.targetWarehouseId || '').trim() === activeWh
        );
      }
      return (
        String(t?.sourceBranchId || '').trim() === activeBr || String(t?.targetBranchId || '').trim() === activeBr
      );
    };

    const filterByWarehouse = (rows) => (Array.isArray(rows) ? rows : []).filter((row) =>
      Number(row?.companyId) !== Number(currentCompany?.id) || isDocumentInBooksLocation(row, {
        activeWarehouseId: activeWh, activeBranchId: activeBr, warehouseBranch, hasBranchRestriction,
        allowedBranchIdSet, allowedWarehouseIdSet,
      })
    );

    // A transfer belongs to both ends of it: the branch that sends it and the
    // branch that has to approve it. Filtering on the sender alone would hide
    // an inbound consignment from the only people who can receive it.
    const filterTransfers = (rows) => {
      const list = Array.isArray(rows) ? rows : [];
      return list.filter((t) => {
        if (Number(t?.companyId) !== Number(currentCompany?.id)) return true;
        if (!transferInActiveScope(t)) return false;
        if (!hasBranchRestriction) return true;
        const sourceBranchId = String(t?.sourceBranchId || '').trim();
        const targetBranchId = String(t?.targetBranchId || '').trim();
        if (!sourceBranchId && !targetBranchId) return false;
        return (
          (sourceBranchId && allowedBranchIdSet.has(sourceBranchId)) ||
          (targetBranchId && allowedBranchIdSet.has(targetBranchId))
        );
      });
    };

    return {
      ...db,
      invoices: filterByWarehouse(db?.invoices),
      creditNotes: filterByWarehouse(db?.creditNotes),
      bills: filterByWarehouse(db?.bills),
      debitNotes: filterByWarehouse(db?.debitNotes),
      estimates: filterByWarehouse(db?.estimates),
      purchaseOrders: filterByWarehouse(db?.purchaseOrders),
      salesOrders: filterByWarehouse(db?.salesOrders),
      deliveryChallans: filterByWarehouse(db?.deliveryChallans),
      expenses: filterByWarehouse(db?.expenses),
      payrollJournalEntries: payrollForLocation(db.payrollJournalEntries, {
        activeWh, activeBr, warehouseBranch, hasBranchRestriction, allowedBranchIdSet,
      }),
      stockTransfers: filterTransfers(db?.stockTransfers),
    };
  }, [
    db,
    hasBranchRestriction,
    allowedWarehouseIdSet,
    allowedBranchIdSet,
    currentCompany?.id,
    activeWarehouseId,
    activeBranchId,
    warehouses,
  ]);

  // The header FY is a real book scope. Only transaction collections are
  // narrowed; customers, ledgers, items and settings remain fully available
  // so an older year can still resolve every name and account it refers to.
  const dbForUser = useMemo(() => {
    const scoped = { ...dbForAccess, branches: branchesForUser, warehouses: warehousesForUser };
    if (!displayedFinancialYear) return scoped;
    financialYearCollections.forEach((collection) => {
      const rows = dbForAccess?.[collection];
      if (!Array.isArray(rows)) return;
      scoped[collection] = rows.filter((row) => {
        if (Number(row?.companyId) !== Number(currentCompany?.id)) return true;
        const year = financialYearForDate(row?.date || row?.transactionDate || row?.voucherDate || row?.invoiceDate || row?.challanDate || row?.orderDate);
        return year === displayedFinancialYear;
      });
    });
    return scoped;
  }, [dbForAccess, branchesForUser, warehousesForUser, currentCompany?.id, displayedFinancialYear, financialYearCollections, financialYearForDate]);

  // A GST return is filed after its month ends, so March is filed in the next
  // year, and a credit note can correct an older invoice. The return screen
  // chooses its own year and is given every year this user can reach.
  const gstDbForUser = useMemo(() => ({ ...dbForAccess, branches: branchesForUser, warehouses: warehousesForUser }), [dbForAccess, branchesForUser, warehousesForUser]);

  // Inventory has its own branch, warehouse and period filters. Give it the
  // full company movement history; the location selector limits movements to
  // warehouses this user can access. The global active location would make a
  // newly selected branch appear empty before Inventory could filter it.
  const purchaseOverviewDb = useMemo(() => {
    const permitted = rows => purchaseOverviewRows(rows, currentCompany?.id, hasBranchRestriction, allowedBranchIdSet, allowedWarehouseIdSet);
    return { vendors: dbForUser.vendors, items: dbForUser.items, bills: permitted(db.bills), debitNotes: permitted(db.debitNotes) };
  }, [currentCompany?.id, hasBranchRestriction, allowedBranchIdSet, allowedWarehouseIdSet, dbForUser.vendors, dbForUser.items, db.bills, db.debitNotes]);

  const inventoryDbForUser = useMemo(() => ({
    ...dbForUser,
    invoices: db.invoices,
    bills: db.bills,
    debitNotes: db.debitNotes,
    creditNotes: db.creditNotes,
    stockAdjustments: db.stockAdjustments,
    stockTransfers: db.stockTransfers,
  }), [dbForUser, db.invoices, db.bills, db.debitNotes, db.creditNotes, db.stockAdjustments, db.stockTransfers]);

  // A transfer belongs to both locations. The header's active warehouse and
  // financial year must not remove it from the transfer register after saving.
  // Keep the register limited to locations the user is allowed to access.
  const transferDbForUser = useMemo(() => ({
    ...dbForUser,
    stockTransfers: (Array.isArray(db.stockTransfers) ? db.stockTransfers : []).filter((transfer) => {
      if (Number(transfer?.companyId) !== Number(currentCompany?.id)) return false;
      if (!hasBranchRestriction) return true;
      const sourceBranch = String(transfer?.sourceBranchId || '').trim();
      const targetBranch = String(transfer?.targetBranchId || '').trim();
      const sourceWarehouse = String(transfer?.sourceWarehouseId || '').trim();
      const targetWarehouse = String(transfer?.targetWarehouseId || '').trim();
      return allowedBranchIdSet.has(sourceBranch) || allowedBranchIdSet.has(targetBranch)
        || allowedWarehouseIdSet.has(sourceWarehouse) || allowedWarehouseIdSet.has(targetWarehouse);
    }),
  }), [dbForUser, db.stockTransfers, currentCompany?.id, hasBranchRestriction, allowedBranchIdSet, allowedWarehouseIdSet]);

  const [active, setActive] = useState(() => isBooksReportLocation() ? 'reports' : 'dashboard');
  const payrollLinkHandled = useRef(false);
  useEffect(() => {
    if (payrollLinkHandled.current || permsLoading) return;
    const query = new URLSearchParams(window.location.search);
    if (query.get('open') !== 'journalEntries' || !query.get('drawer') || !query.get('payrollRun')) return;
    if (!can('ACCOUNTING::Journal Entries::VIEW')) return;
    payrollLinkHandled.current = true;
    setActive('journalEntries');
  }, [can, permsLoading]);
  const [partyDrilldown, setPartyDrilldown] = useState(null);
  useEffect(() => {
    if (active !== 'customers' && active !== 'vendors') setPartyDrilldown(null);
  }, [active]);
  const openPartyDrilldown = useCallback((screen, id) => {
    setPartyDrilldown({ screen, id });
    setActive(screen);
  }, []);
  const openAgeingReport = useCallback((name) => {
    setReportNavigation((previous) => ({ bucketKey: 'outstanding', report: { name, bucketKey: 'outstanding' }, seq: (previous?.seq || 0) + 1 }));
    setActive('reports');
  }, []);
  const dedicatedMasterDataMode = MASTER_DATA_KEYS.has(active);
  const dedicatedWorkspaceMode = false;
  const [reportNavigation, setReportNavigation] = useState(null);
  const workspaceReturnRef = useRef('dashboard');
  useEffect(() => {
    if (!dedicatedWorkspaceMode) workspaceReturnRef.current = active || 'dashboard';
  }, [active, dedicatedWorkspaceMode]);
  const exitWorkspace = useCallback(() => {
    setActive(workspaceReturnRef.current || 'dashboard');
  }, []);

  /*
   * The screen before this one, for the sub-screens that are reached from a
   * list's More menu and have to get back to it. A ref rather than state:
   * nothing renders from it, and writing it during a screen change should not
   * cause a second render.
   */
  /*
   * Where a jump came from, for screens that are also destinations in their
   * own right. Customers and Company Profile live in the rail, so they cannot
   * carry a permanent Back — but arriving at one from the setup checklist on
   * Home leaves no way back at all. Recorded as a pair, so the offer expires
   * on its own: the moment `active` is no longer the screen that was jumped
   * to, the bar stops rendering and nothing has to be cleared.
   */
  const [returnTo, setReturnTo] = useState(null);
  const lastScreenRef = useRef('invoices');
  /* Which kind the import screen should open on, set by the menu that opens it. */
  const [importKind, setImportKind] = useState('');
  const prevScreenRef = useRef(active);
  useEffect(() => {
    if (prevScreenRef.current !== active) {
      lastScreenRef.current = prevScreenRef.current;
      prevScreenRef.current = active;
    }
  }, [active]);

  /**
   * A new screen starts at the top of itself.
   *
   * The window keeps its scroll offset across a view change, so opening a
   * screen from halfway down a long list dropped you into the middle of the
   * next one — past its heading, its filters and its primary action, with no
   * indication anything was above. It reads as a half-loaded page.
   *
   * Not smooth: this is not the user scrolling, it is a different screen, and
   * animating it would imply the two are one continuous surface.
   */
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [active]);

  const [ledgerNav, setLedgerNav] = useState({ ledgerId: null, returnTo: 'trialBalance' });
  /* The Bank & Cash Accounts screen's ledger form — a full page like the
     other masters, not a dialog. null | { mode: 'new' } | { mode: 'edit', ledger }. */
  const [bankAcctForm, setBankAcctForm] = useState(null);
  /* Leaving the screen closes its form. Without this, opening an account to
     edit it and then going anywhere else left the form open underneath: come
     back to Bank & Cash Accounts later and you are dropped into a half-
     finished edit of whatever you last clicked, with no list in sight. */
  useEffect(() => {
    if (active !== 'bankCashAccounts') setBankAcctForm(null);
  }, [active]);
  const openLedger = useCallback(
    (ledgerId) => {
      setLedgerNav({ ledgerId, returnTo: active });
      setActive('ledger');
    },
    [active]
  );
    const reportSections = useMemo(
      () => [
        {
          key: 'financials',
          title: 'Financials',
          items: [
            // Two reports that both said "Trial Balance" — you could not tell
            // from the hub which one you wanted. They are different things:
            // one walks each account's postings, the other lists closing
            // balances and must foot to zero. Named for what they are.
            { key: 'ledgerTrialBalance', label: 'General Ledger' },
            { key: 'trialBalance', label: 'Trial Balance' },
            { key: 'profitLoss', label: 'P&L' },
            { key: 'balanceSheet', label: 'Balance Sheet' },
            { key: 'cashFlow', label: 'Cash Flow' },
          ],
        },
        {
          key: 'sales',
          title: 'Sales',
          items: [
            { key: 'salesReports', label: 'Sales Reports' },
            { key: 'salesBySalesman', label: 'Sales by Salesman' },
          ],
        },
        {
          key: 'accountant',
          title: 'Accountant',
          items: [
            { key: 'tallyExport', label: 'Tally Export' },
            { key: 'tds', label: 'TDS' },
            { key: 'tdsTcs', label: 'TDS / TCS (194Q & 206C)' },
            { key: 'fixedAssets', label: 'Fixed Assets' },
            { key: 'yearEndClose', label: 'Year-End Close' },
            { key: 'dimensionRules', label: 'Centre Rules' },
            { key: 'dimensionReport', label: 'Cost Centre Analysis' },
            { key: 'costCentreSummary', label: 'Cost Centre Summary' },
            { key: 'costCentreProfitLoss', label: 'Cost Centre-wise P&L' },
          ],
        },
      ],
      []
    );

    const reportPageKeys = useMemo(() => {
      const keys = new Set();
      for (const sec of reportSections) {
        for (const it of sec.items || []) {
          keys.add(String(it.key));
        }
      }
      return keys;
    }, [reportSections]);

  const [modal, setModal] = useState({ content: null, title: 'Form', maxWidthClass: 'max-w-4xl', headerActions: null, showCloseIcon: true });
  const [invoiceEditor, setInvoiceEditor] = useState({ open: false, initial: null });
  const [estimateEditor, setEstimateEditor] = useState({ open: false, initial: null });
  const [receiptEditor, setReceiptEditor] = useState({ open: false });
  const [paymentEditor, setPaymentEditor] = useState({ open: false, initial: null });
  const [billEditor, setBillEditor] = useState({ open: false, initial: null });

  /*
   * Settings is a detour, not a destination.
   *
   * Every open editor was torn down the moment the screen key changed, which
   * included the deliberate hop a document form makes to the screen that
   * configures it: ⋮ → Custom fields, the numbering panel's All numbering.
   * Back then returned to the list, having thrown the document away, and the
   * menu entry that sent you there was the thing that lost it.
   *
   * While a settings screen is on show, whatever document was open stays open,
   * so Back lands on the document again. Leaving for any other module still
   * closes it — that is a change of subject, not a detour.
   */
  const onSettingsDetour = isSettingsRoute(active);
  const [poEditor, setPoEditor] = useState({ open: false, initial: null });
  const [debitNoteEditor, setDebitNoteEditor] = useState({ open: false, initialOriginalBillId: null });
  const [creditNoteEditor, setCreditNoteEditor] = useState({ open: false, initialOriginalInvoiceId: null });
  const [statementImportAccount, setStatementImportAccount] = useState(null);
  const [journalEditor, setJournalEditor] = useState({ open: false, initial: null });
  const [stockTransferEditor, setStockTransferEditor] = useState({ open: false, initial: null });
  const [autoSubmitTransfer, setAutoSubmitTransfer] = useState(null);
  const [templateVoucherKey, setTemplateVoucherKey] = useState('invoice');

  useEffect(() => {
    if (onSettingsDetour) return;
    if (active !== 'invoices') {
      setInvoiceEditor({ open: false, initial: null });
    }
  }, [active, onSettingsDetour]);

  useEffect(() => {
    if (onSettingsDetour) return;
    if (active !== 'estimates') {
      setEstimateEditor({ open: false, initial: null });
    }
  }, [active, onSettingsDetour]);

  useEffect(() => {
    if (onSettingsDetour) return;
    if (active !== 'bills') setBillEditor({ open: false, initial: null });
    if (active !== 'debitNotes') setDebitNoteEditor({ open: false, initialOriginalBillId: null });
    if (active !== 'creditNotes') setCreditNoteEditor({ open: false, initialOriginalInvoiceId: null });
    if (active !== 'receipts') setReceiptEditor({ open: false });
    if (active !== 'payments' && active !== 'paymentsExpense') setPaymentEditor({ open: false });
    if (active !== 'journalEntries') setJournalEditor({ open: false, initial: null });
    const transferMode = active === 'branchTransfers' ? 'branch' : active === 'warehouseTransfers' ? 'warehouse' : null;
    setStockTransferEditor(editor => editor.open && editor.mode !== transferMode
      ? { open: false, initial: null } : editor);
  }, [active, onSettingsDetour]);

  // What each settings area would tell you if you opened it. Shown beside its
  // name in the rail, so "is email set up?" and "how many branches?" answer
  // themselves. Cheap to read, and it keeps a 15-item list from being opaque.
  const branchCountLabel = branches.length ? String(branches.length) : '';
  const warehouseCountLabel = warehouses.length ? String(warehouses.length) : '';
  const featureCountLabel = useMemo(() => {
    const flags = currentCompany?.profile?.features;
    if (!flags || typeof flags !== 'object') return '';
    const values = Object.values(flags);
    if (!values.length) return '';
    return `${values.filter(Boolean).length}/${values.length}`;
  }, [currentCompany?.profile?.features]);
  const gstStateLabel = isCompanyGstEnabled(currentCompany) ? 'GST on' : 'GST off';
  const emailStateLabel = currentCompany?.profile?.emailSettings?.fromAddress ? '' : 'Not set';

  const navModel = useMemo(
    () => [
      { type: 'item', key: 'dashboard', label: 'Home', icon: PhDashboard, ph: true, tone: 'dashboard' },
      {
        type: 'group',
        key: 'salesMenu',
        label: 'Sales',
        tone: 'sales',
        icon: PhSales,
        ph: true,
        items: [
          { key: 'sales', label: 'Overview', icon: BarChart3, perm: 'SALES::Invoices::VIEW' },
          { key: 'customers', label: 'Customers', icon: Users, perm: 'MASTERS::Customers::VIEW' },
          { key: 'invoices', label: 'Invoices', icon: FileText, perm: 'SALES::Invoices::VIEW' },
          { key: 'pos', label: 'POS', icon: Receipt, perm: 'SALES::Invoices::CREATE', feature: 'pos' },
          { key: 'receipts', label: 'Receipts', icon: Receipt, perm: 'SALES::Receipts::VIEW', feature: 'standaloneReceiptsPayments' },
          { key: 'estimates', label: 'Quotations', icon: ClipboardList, perm: 'SALES::Estimates::VIEW', feature: 'estimates' },
          { key: 'salesOrders', label: 'Sales Orders', icon: ClipboardList, perm: 'SALES::Sales Orders::VIEW', feature: 'salesOrders' },
          { key: 'deliveryChallans', label: 'Delivery Challans', icon: Truck, perm: 'SALES::Delivery Challans::VIEW', feature: 'deliveryChallans' },
          { key: 'creditNotes', label: 'Sales Returns', icon: Receipt, perm: 'SALES::Credit Notes::VIEW', feature: 'creditNotes' },
          { key: 'recurringInvoices', label: 'Recurring', icon: RefreshCw, perm: 'SALES::Invoices::VIEW', feature: 'recurringInvoices' },
          { key: 'salesmen', label: 'Salesmen', icon: Users, perm: 'MASTERS::Salesmen::VIEW', feature: 'salesmen' },
        ],
      },
      {
        type: 'group',
        key: 'purchasesMenu',
        label: 'Purchases',
        tone: 'purchases',
        icon: PhPurchases,
        ph: true,
        items: [
          { key: 'purchaseOverview', label: 'Overview', icon: BarChart3, perm: 'PURCHASE::Bills::VIEW' },
          { key: 'vendors', label: 'Vendors', icon: Truck, perm: 'MASTERS::Vendors::VIEW' },
          { key: 'bills', label: 'Bills', icon: FileStack, perm: 'PURCHASE::Bills::VIEW' },
          { key: 'expenses', label: 'Expenses', icon: PhExpenses, perm: 'EXPENSES::Expenses::VIEW', feature: 'expenses' },
          { key: 'payments', label: 'Payments', icon: NotebookPen, perm: 'PURCHASE::Payments::VIEW', feature: 'standaloneReceiptsPayments' },
          { key: 'purchaseOrders', label: 'Purchase Orders', icon: ShoppingCart, perm: 'PURCHASE::Purchase Orders::VIEW', feature: 'purchaseOrders' },
          { key: 'debitNotes', label: 'Purchase Returns', icon: NotebookPen, perm: 'PURCHASE::Debit Notes::VIEW', feature: 'debitNotes' },
        ],
      },
      {
        /*
         * Three screens, and only three: where the money is, what happened to
         * it, and what the bank says. They were two unrelated rail entries —
         * "Cash & Bank", which was actually the transaction list, and "Bank
         * Reconciliation" — with no screen at all for the accounts themselves.
         */
        type: 'group',
        key: 'cashBankMenu',
        label: 'Cash & Bank',
        tone: 'cashbank',
        icon: PhBank,
        ph: true,
        items: [
          { key: 'bankCashAccounts', label: 'Bank & Cash Accounts', icon: Landmark, perm: 'CASHBANK::Cash & Bank::VIEW' },
          { key: 'cashBank', label: 'Transactions', icon: ArrowLeftRight, perm: 'CASHBANK::Cash & Bank::VIEW' },
          /*
           * Not feature-gated. The module IS these three screens — where the
           * money is, what happened to it, and what the bank says — and a
           * flag that hides the third leaves a two-legged module and a person
           * asking where reconciliation went. The permission still applies.
           */
          { key: 'bankReco', label: 'Reconciliation', icon: ListChecks, perm: 'CASHBANK::Cash & Bank::VIEW' },
        ],
      },
      {
        type: 'group',
        key: 'inventoryMenu',
        label: 'Inventory',
        tone: 'inventory',
        icon: PhInventory,
        ph: true,
        items: [
          { key: 'inventory', label: 'Inventory', icon: Package, perm: 'INVENTORY::Stock Adjustment::VIEW', feature: 'inventory' },
          { key: 'warehouseTransfers', label: 'Warehouse Transfers', icon: Truck, perm: 'INVENTORY::Stock Transfer::VIEW', feature: 'stockTransfers' },
          { key: 'branchTransfers', label: 'Location Transfers', icon: Truck, perm: 'INVENTORY::Inter-branch transfer::VIEW', feature: 'stockTransfers' },
          { key: 'inventoryJournals', label: 'Inventory Journal', icon: ClipboardList, perm: 'INVENTORY::Stock Adjustment::VIEW' },
          { key: 'batchSerial', label: 'Batches & Serials', icon: Boxes, perm: 'INVENTORY::Stock Adjustment::VIEW', feature: 'batchSerial' },
          { key: 'stockAdjustments', label: 'Stock Adjustments', icon: ClipboardList, perm: 'INVENTORY::Stock Adjustment::VIEW' },
          { key: 'batchStock', label: 'Batch Stock & Expiry', icon: Boxes, perm: 'INVENTORY::Stock Adjustment::VIEW', feature: 'batchExpiry' },
          { key: 'reorderAlerts', label: 'Reorder Alerts', icon: Package, perm: 'INVENTORY::Stock Adjustment::VIEW', feature: 'reorderAlerts' },
        ],
      },
      {
        type: 'group',
        key: 'journalMenu',
        label: 'Journal Entries',
        icon: PhJournal,
        ph: true,
        tone: 'journal',
        items: [
          { key: 'journalEntries', label: 'Manual Journals', icon: PhJournal, ph: true, perm: 'ACCOUNTING::Journal Entries::VIEW' },
        ],
      },
      {
        type: 'group',
        key: 'complianceMenu',
        label: 'Taxes',
        tone: 'reports',
        icon: PhApprovals,
        ph: true,
        items: [
          { key: 'gstCompliance', label: 'GST', icon: BadgePercent, permAny: ['REPORTS::GSTR-1::VIEW', 'REPORTS::GSTR-3B::VIEW'] },
          { key: 'tds', label: 'TDS', icon: FileText },
          { key: 'msmeCompliance', label: 'MSME', icon: Building2, perm: 'MASTERS::Vendors::VIEW' },
        ],
      },
      { type: 'group', key: 'reports', label: 'Reports', icon: PhReports, ph: true, tone: 'reports', permAny: ['REPORTS::Trial Balance::VIEW','REPORTS::Profit & Loss::VIEW','REPORTS::Balance Sheet::VIEW','REPORTS::Cash Flow::VIEW','REPORTS::Sales Reports::VIEW','REPORTS::Purchase Reports::VIEW','REPORTS::Inventory Reports::VIEW','REPORTS::Expense Reports::VIEW','REPORTS::Receipt Reports::VIEW','REPORTS::Payment Reports::VIEW','REPORTS::Ledger Reports::VIEW','REPORTS::Outstanding Registers::VIEW','REPORTS::GSTR-1::VIEW','REPORTS::GSTR-3B::VIEW','REPORTS::GST Reports::VIEW','REPORTS::TDS Reports::VIEW','REPORTS::TCS Reports::VIEW','REPORTS::Centre Analysis::VIEW'], items: (() => {
        const items = reportSidebarItems(isEnabled, can);
        const nextGroup = items.findIndex((item) => item.type === 'subgroup' && item.label !== 'Business Reports');
        const insertAt = nextGroup < 0 ? items.length : nextGroup;
        const centreItems = [
          { type: 'subgroup', label: 'Cost Centre Reports' },
          { key: 'dimensionReport', label: 'Cost Centre Analysis', icon: Network, perm: 'REPORTS::Centre Analysis::VIEW', feature: 'costCenters' },
          { key: 'costCentreSummary', label: 'Cost Centre Summary', icon: Network, perm: 'REPORTS::Centre Analysis::VIEW', feature: 'costCenters' },
          { key: 'costCentreProfitLoss', label: 'Cost Centre-wise P&L', icon: Network, perm: 'REPORTS::Centre Analysis::VIEW', feature: 'costCenters' },
        ];
        return [...items.slice(0, insertAt), ...centreItems, ...items.slice(insertAt)];
      })() },
      {
        type: 'group',
        key: 'mdm',
        label: 'Master Data',
        tone: 'masterdata',
        icon: PhMaster,
        ph: true,
        items: [
          /*
           * "Companies", not "Company Profile". Two nav entries carried that
           * same label and opened different screens — this list of every
           * company in the group, and the single active company's own record
           * under Organisation — so asking for company profile got you
           * whichever one you happened to click.
           */
          { type: 'subgroup', label: 'Organisation' },
          { key: 'companies', label: 'Companies', icon: Building2, perm: 'SETTINGS::Company Profile::VIEW', feature: 'companyGroups' },
          { type: 'subgroup', label: 'Items' },
          { key: 'items', label: 'Item List', icon: Tags, perm: 'MASTERS::Items::VIEW' },
          { key: 'itemCategories', label: 'Item Categories', icon: Tags, perm: 'MASTERS::Items::VIEW' },
          { key: 'uoms', label: 'Units', icon: Boxes, perm: 'MASTERS::Items::VIEW' },
          { key: 'priceLists', label: 'Price Lists', icon: Tags, perm: 'MASTERS::Items::VIEW', feature: 'priceLists' },
          { type: 'subgroup', label: 'Accounting' },
          { key: 'bankCash', label: 'Chart of Accounts', icon: Building2, perm: 'ACCOUNTING::Chart of Accounts::VIEW' },
          { key: 'centres', label: 'Cost & Profit Centres', icon: Network, permAny: ['MASTERS::Cost Centers::VIEW', 'MASTERS::Profit Centers::VIEW'], feature: 'costCenters' },
          { key: 'dimensionRules', label: 'Centre Rules', icon: Network, perm: 'MASTERS::Centre Rules::VIEW', feature: 'costCenters' },
          { key: 'gstRates', label: 'GST Rates', icon: BadgePercent, enabled: isCompanyGstEnabled(currentCompany), perm: 'MASTERS::GST Rates::VIEW' },
          { key: 'tdsRates', label: 'TDS', icon: BadgePercent, enabled: currentCompany?.profile?.taxCompliances?.tds?.enabled === true, perm: 'MASTERS::GST Rates::VIEW' },
          { key: 'tcsRates', label: 'TCS Rates', icon: BadgePercent, enabled: currentCompany?.profile?.taxCompliances?.tcs?.enabled === true, perm: 'MASTERS::GST Rates::VIEW' },
          { type: 'subgroup', label: 'Documents' },
          { key: 'invoiceTemplates', label: 'Invoice Templates', icon: FileText, perm: 'SETTINGS::Document Templates::VIEW' },
          { key: 'docNumbering', label: 'Transaction series', icon: Settings, perm: 'SETTINGS::Document Numbering::VIEW' },
          { key: 'codeNumbering', label: 'Ledger codes', icon: Settings, perm: 'SETTINGS::Company Profile::VIEW' },
        ],
      },
      {
        type: 'group', key: 'settings', label: 'Settings', icon: PhSettings, tone: 'settings', ph: true,
        perm: 'SETTINGS::Company Profile::VIEW',
        items: [
          { type: 'subgroup', label: 'Configuration' },
          { key: 'features', label: 'Features', icon: SlidersHorizontal, perm: 'SETTINGS::Company Profile::VIEW' },
          ...visibleCategories({ can, isEnabled }).flatMap((category) => [
            { type: 'subgroup', label: category.title },
            ...category.items.map((item) => ({ key: item.key, label: item.title, icon: item.icon, perm: item.perm, feature: item.feature })),
          ]),
        ],
      },
    ],
    [branchCountLabel, warehouseCountLabel, featureCountLabel, gstStateLabel, emailStateLabel, can, isEnabled, currentCompany]
  );

  /*
   * What a screen is called, taken from the rail rather than a second list —
   * a back button that names a screen differently from the menu it came from
   * is a back button nobody trusts.
   */
  /*
   * A plain function: this is a lookup over a dozen entries, run when a button
   * needs its label, and nothing about it is worth a memo.
   */
  const screenLabel = (key) => {
    const want = String(key || '');
    for (const node of navModel || []) {
      if (node?.key === want && node.label) return node.label;
      for (const item of node?.items || []) {
        if (String(item?.key) === want) return item.label;
      }
    }
    return 'Home';
  };


  // Hide anything the user cannot open. The server re-checks on every request;
  // this only stops the UI offering doors that are locked.
  const { open: paletteOpen, setOpen: setPaletteOpen } = useCommandPalette();

  /*
   * Alt+I / S / P / R / C / D and Ctrl+/ — the review sheet's global set.
   *
   * Each one lands the operator on the screen that owns the document and
   * opens its editor, rather than opening a floating form over whatever they
   * were looking at: the list behind a new invoice is part of how you check
   * you are not raising it twice.
   */
  /* The rows scroll, the page does not — see useFitToViewport. */
  useFitToViewport(active);

  /* Arrows walk the rows of a list; Enter opens one — see useListKeys. */
  useListKeys(active);

  /*
   * The screen, in the address bar.
   *
   * A key counts as a screen if the rail names it or the settings hub does. An
   * unknown one is ignored rather than rendered: the switch's default is the
   * sales overview, so a typo in a link would have shown somebody a page they
   * did not ask for and no error.
   */
  const isKnownScreen = useCallback(
    (key) => {
      const want = String(key || '');
      if (SCREEN_PERMISSIONS[want] && !can(SCREEN_PERMISSIONS[want])) return false;
      if ((FEATURES_PAGE_ROUTES.has(want) || want === 'settings') && !can('SETTINGS::Company Profile::VIEW')) return false;
      // Hidden catalogue entries remain destinations for document menus and deep links.
      // Master routes use the rail's permission and company tax rules.
      if (isSettingsRoute(want) && !MASTER_DATA_KEYS.has(want)) return canOpenSetting(want, { can, isEnabled });
      const featureList = HUB_SCREEN_FEATURES[want] || [];
      if (HUB_SCREENS.has(want)) return featureList.every((feature) => isEnabled(feature));
      // Master Data owns its own navigation rail. Its child routes are not all
      // repeated in the application's main rail, so validating only against
      // navModel made valid pages such as TDS briefly open and then get reset
      // to Dashboard by the unknown-screen guard below.
      if (MASTER_DATA_KEYS.has(want)) {
        if (want === 'centres') return isEnabled('costCenters') && (can('MASTERS::Cost Centers::VIEW') || can('MASTERS::Profit Centers::VIEW'));
        if (want === 'tdsRates') return can('MASTERS::GST Rates::VIEW') && isEnabled('tds');
        if (want === 'tcsRates') return can('MASTERS::GST Rates::VIEW') && isEnabled('tcs');
        if (want === 'gstRates') return can('MASTERS::GST Rates::VIEW') && isCompanyGstEnabled(currentCompany);
        return true;
      }
      if (visibleSettings({ can, isEnabled }).some((item) => String(item.key) === want)) return true;
      for (const node of navModel || []) {
        const candidates = node.items ? [node, ...(node.items || [])] : [node];
        const item = candidates.find((candidate) => String(candidate?.key) === want);
        if (!item) continue;
        return (
          item.enabled !== false &&
          (!item.perm || can(item.perm)) &&
          (!item.permsAll || item.permsAll.every((permission) => can(permission))) &&
          (!item.permAny || item.permAny.some((permission) => can(permission))) &&
          isEnabled(node.feature) &&
          isEnabled(item.feature) &&
          (!item.featureAny || item.featureAny.some((feature) => isEnabled(feature))) &&
          (!item.features || item.features.every((feature) => isEnabled(feature)))
        );
      }
      return false;
    },
    [navModel, can, isEnabled]
  );

  useScreenUrl({ active, setActive, isKnown: isKnownScreen, ready: isAuthenticated && !featuresLoading && !permsLoading });
  useEffect(() => { if (active !== 'reports') clearBooksReportLocation(); }, [active]);

  /* What the keyboard does, on `?`. */
  const shortcutSheet = useShortcutSheet();

  useGlobalShortcuts({
    newInvoice: () => {
      setActive('invoices');
      setInvoiceEditor({ open: true, initial: null });
    },
    newSalesOrder: () => setActive('salesOrders'),
    newPayment: () => {
      setActive('payments');
      setPaymentEditor({ open: true });
    },
    newReceipt: () => {
      setActive('receipts');
      setReceiptEditor({ open: true, initial: null });
    },
    newCreditNote: () => {
      setActive('creditNotes');
      setCreditNoteEditor({ open: true, initialOriginalInvoiceId: null });
    },
    dashboard: () => setActive('dashboard'),
    openCommand: () => setPaletteOpen(true),

    /*
     * Tally's voucher keys, on the screens that own those vouchers here.
     *
     * F4 is a contra in Tally — money moved between the company's own cash and
     * bank — which is the transfer on the Cash & Bank screen, not a document of
     * its own.
     */
    contra: () => setActive('cashBank'),
    newJournal: () => {
      setActive('journalEntries');
      setJournalEditor({ open: true, initial: null });
    },
    newBill: () => {
      setActive('bills');
      setBillEditor({ open: true, initial: null });
    },
  });

  const activeCompanyCode = availableOrgs.find((membership) => String(membership.orgId) === String(activeOrgId))?.org?.code || booksCompanyCode(window.location.pathname);
  const sharedInboxUrl = booksAppAddress('admin', activeCompanyCode, 'inbox');
  const helpUrl = booksAppAddress('admin', activeCompanyCode, 'support');

  // --- shell controls: quick create and notifications ---
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  /*
   * Features is two things, and they are not the same thing.
   *
   * Asked for from the rail it is a DESTINATION: `#/features`, the full page,
   * exactly like Sales or Reports. Asked for from ⌘K it is a TOOL — the panel
   * over whatever screen you are on, because <main> is keyed on `active` and
   * navigating out of a half-typed invoice to switch one flag on remounted
   * the invoice and lost it. Reaching for the tool leaves the route alone;
   * closing it is the same as never having opened it.
   *
   * The rail used to open the panel too, which conflated the two: clicking
   * Features in the rail — an unambiguous "take me there" — washed out the
   * screen you were already looking at instead of going anywhere. So the
   * panel's open state is now its own state, never derived from the route.
   * The trigger element is kept so focus can go back to it.
   */
  const [featuresOpen, setFeaturesOpen] = useState(false);
  const featuresTriggerRef = useRef(null);
  const openFeatures = useCallback((trigger = null) => {
    featuresTriggerRef.current = trigger;
    setMobileNavOpen(false);
    setFeaturesOpen(true);
  }, []);
  /*
   * Every destination in the rail puts the tool away on the way out.
   *
   * The effect below covers a change of route, but not the two cases that
   * matter most here: choosing the screen that is already showing, and
   * choosing Features itself while the panel is over something else. In both
   * `active` never changes, so without this the panel would survive the click
   * and the user would have to click twice.
   */
  const goTo = useCallback((key) => {
    setFeaturesOpen(false);
    /* Same reasoning for the phone drawer, which closes on `active` and so
       has the same blind spot: tapping the screen you are already on should
       reveal it, not leave the drawer over it. */
    setMobileNavOpen(false);
    setActive(key);
  }, []);
  useEffect(() => {
    setFeaturesOpen(false);
  }, [active]);
  /*
   * One question, answered from where the user is standing.
   *
   * Features is a destination from Home and from the Features page itself,
   * and a tool from everywhere else — over a half-typed invoice, a report
   * scrolled to the right row, a settings screen mid-edit. The route decides;
   * the destination is the same either way. And a second press on the entry
   * while the panel is already up puts the panel away: the user pointed at
   * the surface that is open, not at a page they were not on.
   */
  const handleFeaturesNavigation = useCallback(
    (trigger = null) => {
      if (featuresOpen) {
        setFeaturesOpen(false);
        return;
      }
      if (featuresPresentationFor(active) === 'page') {
        goTo('features');
        return;
      }
      openFeatures(trigger);
    },
    [featuresOpen, active, goTo, openFeatures]
  );
  const [quickOpen, setQuickOpen] = useState(false);
  const quickRef = useRef(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef(null);
  const [notifSeenKey, setNotifSeenKey] = useState(() => localStorage.getItem('notifSeenKey') || '');
  // Pinned per mount so overdue bucketing is stable across renders.
  const [shellNowTs] = useState(() => Date.now());

  // The drawer closes itself on navigation — tapping a destination should
  // reveal the page, not leave a panel covering it.
  useEffect(() => {
    setMobileNavOpen(false);
  }, [active]);
  useEffect(() => {
    if (!mobileNavOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  // Close the two header popovers on outside click, same contract as the
  // org and profile menus.
  useEffect(() => {
    if (!quickOpen && !notifOpen) return undefined;
    const onDown = (e) => {
      if (quickOpen && !quickRef.current?.contains(e.target)) setQuickOpen(false);
      if (notifOpen && !notifRef.current?.contains(e.target)) setNotifOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [quickOpen, notifOpen]);

  /**
   * Notification feed computed from the books — never invented. Two event
   * classes today: receivables past due, and payables falling due this week.
   */
  const notifications = useMemo(() => {
    const out = [];
    const companyId = currentCompany?.id;
    if (!companyId) return out;
    const todayStr = new Date(shellNowTs).toISOString().slice(0, 10);
    const weekStr = new Date(shellNowTs + 7 * 86_400_000).toISOString().slice(0, 10);
    const numv = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);

    const overdue = (Array.isArray(db?.invoices) ? db.invoices : []).filter((i) => {
      if (i.companyId !== companyId) return false;
      const st = String(i.status || '').toLowerCase();
      if (st === 'draft' || st === 'cancelled') return false;
      const due = numv(i.total) - numv(i.paidAmount);
      return due > 0.0001 && String(i.dueDate || '') && String(i.dueDate) < todayStr;
    });
    if (overdue.length) {
      const total = overdue.reduce((sum, i) => sum + numv(i.total) - numv(i.paidAmount), 0);
      out.push({
        id: 'overdue-invoices',
        tone: 'neg',
        title: `${overdue.length} invoice${overdue.length === 1 ? '' : 's'} overdue`,
        body: `${formatMoney(total, currentCompany)} past due date`,
        target: 'invoices',
      });
    }

    const payables = [
      ...(Array.isArray(db?.bills) ? db.bills : []),
      ...(Array.isArray(db?.expenses) ? db.expenses : []),
    ].filter((b) => {
      if (b.companyId !== companyId) return false;
      const st = String(b.status || '').toLowerCase();
      if (st === 'draft' || st === 'cancelled' || st === 'paid') return false;
      const due = numv(b.total) - numv(b.paidAmount);
      const d = String(b.dueDate || '');
      return due > 0.0001 && d && d >= todayStr && d <= weekStr;
    });
    if (payables.length) {
      const total = payables.reduce((sum, b) => sum + numv(b.total) - numv(b.paidAmount), 0);
      out.push({
        id: 'payables-week',
        tone: 'warn',
        title: `${payables.length} payable${payables.length === 1 ? '' : 's'} due this week`,
        body: `${formatMoney(total, currentCompany)} to schedule`,
        target: 'bills',
      });
    }

    return out;
  }, [db, currentCompany, shellNowTs]);

  const notifKey = notifications.map((n) => `${n.id}:${n.body}`).join('|');
  const notifUnseen = notifications.length > 0 && notifKey !== notifSeenKey;
  const markNotifsSeen = () => {
    setNotifSeenKey(notifKey);
    try { localStorage.setItem('notifSeenKey', notifKey); } catch { /* best effort */ }
  };

  const QUICK_CREATE = [
    { label: 'Invoice', run: () => { setActive('invoices'); setInvoiceEditor({ open: true, initial: null }); } },
    { label: 'Bill', run: () => { setActive('bills'); setBillEditor({ open: true, initial: null }); } },
    { label: 'Journal entry', run: () => { setActive('journalEntries'); setJournalEditor({ open: true, initial: null }); } },
    { label: 'Expense', run: () => setActive('expenses') },
    { label: 'Customer', run: () => setActive('customers') },
    { label: 'Vendor', run: () => setActive('vendors') },
  ];

  /*
   * A category opens on its first setting rather than an empty page: the
   * person has already chosen once, and a category page with nothing selected
   * is a second menu in front of the one they chose from.
   */
  const openSettingsCategory = useCallback(
    (id) => {
      const first = visibleSettings({ can, isEnabled }).find((i) => i.category === id);
      setActive(first ? first.key : 'settings');
    },
    [can, isEnabled]
  );

  const visibleNav = useMemo(() => {
    if (permsLoading) return navModel;
    // Hidden when the user lacks the permission OR the org has the feature off.
    const allow = (entry) =>
      entry.enabled !== false &&
      (!entry.perm || can(entry.perm)) &&
      (!entry.permsAll || entry.permsAll.every((permission) => can(permission))) &&
      (!entry.permAny || entry.permAny.some((k) => can(k))) &&
      isEnabled(entry.feature) &&
      (!entry.featureAny || entry.featureAny.some((feature) => isEnabled(feature))) &&
      (!entry.features || entry.features.every((feature) => isEnabled(feature)));
    return navModel
      .map((entry) => {
        if (entry.type !== 'group') return allow(entry) ? entry : null;
        if (!allow(entry)) return null;
        const kept = entry.items.filter((i) => i.type === 'subgroup' || allow(i));
        // A heading whose every item was hidden by a permission or a feature
        // flag is a section that says nothing. Keep a heading only when a real
        // item follows it before the next heading — otherwise Settings grows
        // empty headings as modules are switched off.
        const items = kept.filter((item, idx) => {
          if (item.type !== 'subgroup') return true;
          for (let i = idx + 1; i < kept.length; i += 1) {
            if (kept[i].type === 'subgroup') break;
            return true;
          }
          return false;
        });
        return items.some((i) => i.type !== 'subgroup') ? { ...entry, items } : null;
      })
      .filter(Boolean);
  }, [navModel, can, permsLoading, isEnabled]);

  useEffect(() => {
    if (featuresLoading || permsLoading) return;
    if (active === 'ledger' || active === 'partyDetail') return;
    if (!isKnownScreen(active)) setActive('dashboard');
  }, [active, featuresLoading, permsLoading, isKnownScreen]);

  /**
   * Palette entries come from the already permission- and feature-filtered nav,
   * so the palette can never offer a destination the sidebar hides. One source,
   * two surfaces.
   */
  const paletteItems = useMemo(() => {
    const out = [{ key: 'booksHelp', label: 'Help and support', group: 'Opens in a new tab', icon: CircleHelp }];
    for (const entry of visibleNav) {
      if (entry.type === 'group') {
        for (const item of entry.items) {
          if (item.type === 'subgroup' || item.reportBucket || item.reportItem) continue;
          out.push({ key: item.key, label: item.label, group: entry.label, icon: item.icon });
        }
        if (entry.key === 'reports') out.push({ key: 'reports', label: 'Reports', group: 'Go to', icon: entry.icon });
      } else {
        out.push({ key: entry.key, label: entry.label, group: 'Go to', icon: entry.icon });
      }
    }
    return out;
  }, [visibleNav]);

  /**
   * The same nav, read as a set of screens the user can actually reach. The
   * record index is built against this, so the palette cannot surface a
   * document whose screen the sidebar is hiding.
   */
  const reachableScreens = useMemo(() => {
    const keys = new Set();
    for (const entry of visibleNav) {
      if (entry.type === 'group') {
        entry.items.forEach((i) => { if (i.type !== 'subgroup' && !i.reportBucket && !i.reportItem) keys.add(i.key); });
        if (entry.key === 'reports') keys.add('reports');
      }
      else keys.add(entry.key);
    }
    return keys;
  }, [visibleNav]);

  const recordIndex = useMemo(
    () =>
      buildRecordIndex({
        db: dbForUser,
        companyId: currentCompany?.id,
        canOpen: (screen) => reachableScreens.has(screen),
      }),
    [dbForUser, currentCompany?.id, reachableScreens]
  );

  const activeGroupKey = useMemo(() => {
    if (active === 'reports') return 'reports';
    for (const entry of navModel) {
      if (entry.type !== 'group') continue;
      if (entry.items.some((i) => i.key === active)) return entry.key;
    }
    return null;
  }, [active, navModel]);

  /**
   * Which groups are open.
   *
   * The module strip keeps text labels below its icons so similar document
   * glyphs remain distinguishable. The open group owns the adjacent section list.
   */
  const [openGroups, setOpenGroups] = useState(() => (activeGroupKey ? { [activeGroupKey]: true } : {}));
  const selectedNavGroup = visibleNav.find((entry) => entry.type === 'group' && openGroups[entry.key]) || null;
  const appNavRef = useRef(null);

  useEffect(() => {
    if (!activeGroupKey) return;
    // Also closes whatever else was open: arriving somewhere is the same kind
    // of event as opening its group by hand.
    setOpenGroups((prev) => (prev[activeGroupKey] ? prev : { [activeGroupKey]: true }));
  }, [activeGroupKey]);

  useEffect(() => {
    if (active !== 'mdm') return;
    const group = visibleNav.find((entry) => entry.key === active);
    const first = group?.items?.find((item) => item.type !== 'subgroup');
    setActive(first?.key || 'dashboard');
  }, [active, visibleNav]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const orgId = resolveServerOrgId(currentCompany);
    if (!orgId) return;

    let cancelled = false;
    const load = async () => {
      setWarehousesLoading(true);
      setWarehousesError('');
      try {
        let data;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            data = await listWarehouses(String(orgId));
            break;
          } catch (error) {
            if (cancelled) return;
            if (attempt === 2 || (error?.status && error.status < 500)) throw error;
            await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 1500));
          }
        }
        if (cancelled) return;
        // Server locations are scoped by orgId; local selectors scope by the
        // active company's id. Carry that id into the shared reference list.
        const list = (Array.isArray(data?.warehouses) ? data.warehouses : [])
          .map((warehouse) => ({ ...warehouse, companyId: currentCompany.id }));
        setWarehouses(list);
        if (activeWarehouseId && !list.some((w) => String(w.id) === String(activeWarehouseId))) {
          localStorage.removeItem('activeWarehouseId');
          setActiveWarehouseId('');
        }
      } catch (e) {
        if (cancelled) return;
        // Keep the last successful reference data visible. A transient API
        // failure must not make every warehouse picker appear unconfigured.
        setWarehousesError(String(e?.message || e));
      } finally {
        // Guarded rather than returned from: a return inside finally discards
        // whatever the try/catch was propagating.
        if (!cancelled) setWarehousesLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, currentCompany?.id, currentCompany?.profile?.backendCompanyId, activeOrgId, dbStorageKey, warehousesReloadKey]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const orgId = resolveServerOrgId(currentCompany);
    if (!orgId) return;

    let cancelled = false;
    const load = async () => {
      setBranchesLoading(true);
      setBranchesError('');
      try {
        const data = await listBranches(String(orgId));
        if (cancelled) return;
        const list = (Array.isArray(data?.branches) ? data.branches : [])
          .map((branch) => ({ ...branch, name: branch.name || branch.branchName, code: branch.code || branch.branchCode, companyId: currentCompany.id }));
        setBranches(list);
      } catch (e) {
        if (cancelled) return;
        setBranches([]);
        setBranchesError(String(e?.message || e));
      } finally {
        // Guarded rather than returned from: a return inside finally discards
        // whatever the try/catch was propagating.
        if (!cancelled) setBranchesLoading(false);
      }
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, currentCompany?.id, currentCompany?.profile?.backendCompanyId, activeOrgId, dbStorageKey, branchesReloadKey]);

  useEffect(() => {
    if (!isAuthenticated || !currentCompany?.id || !branches.length) return;
    setDb(previous => ensureBranchAccounts(previous, currentCompany.id, branches));
  }, [isAuthenticated, currentCompany?.id, branches, setDb]);

  // Ensure we always have an active branch id (some flows don't populate backendBranchId)
  useEffect(() => {
    if (!isAuthenticated) return;
    if (branchesLoading) return;
    if (!Array.isArray(branches) || branches.length === 0) return;

    const existing = String(localStorage.getItem('activeBranchId') || '').trim();
    if (existing) return;

    const first = branches[0];
    const fallback = first?.id != null ? String(first.id) : '';
    if (!fallback) return;

    localStorage.setItem('activeBranchId', fallback);
    localStorage.setItem('branchId', fallback);
    if (typeof reloadWarehouses === 'function') reloadWarehouses();
  }, [isAuthenticated, branchesLoading, branches, reloadWarehouses]);

  /* A disabled warehouse feature still has one accounting location. Keep it
     selected as the immutable default so every document can display and post
     to it without asking the user to make a warehouse decision. */
  useEffect(() => {
    if (!isAuthenticated || warehousesFeatureEnabled || warehousesLoading) return;
    if (String(activeWarehouseId || '').trim()) return;
    const first = (Array.isArray(warehousesForUser) ? warehousesForUser : [])[0];
    if (!first?.id) return;
    const id = String(first.id);
    localStorage.setItem('activeWarehouseId', id);
    setActiveWarehouseId(id);
  }, [activeWarehouseId, isAuthenticated, warehousesFeatureEnabled, warehousesForUser, warehousesLoading]);

  const setActiveWarehouse = useCallback(
    (warehouseId) => {
      const nextId = warehouseId ? String(warehouseId) : '';
      if (nextId && !warehousesForUser.some((w) => String(w.id) === nextId)) {
        setWarehousesError('You do not have access to this warehouse.');
        return;
      }
      if (nextId) {
        localStorage.setItem('activeWarehouseId', nextId);
      } else {
        localStorage.removeItem('activeWarehouseId');
      }
      setActiveWarehouseId(nextId);
    },
    [warehousesForUser]
  );

  // Warehouses belonging to the branch currently in the header. A branch with
  // one warehouse needs no picker; the transfer forms still read the active id.
  const warehousesForActiveBranch = useMemo(() => {
    const list = Array.isArray(warehousesForUser) ? warehousesForUser : [];
    const bid = String(activeBranchId || '').trim();
    if (!bid) return list;
    const scoped = list.filter((w) => String(w?.branchId || '') === bid);
    return scoped.length ? scoped : list;
  }, [warehousesForUser, activeBranchId]);

  useEffect(() => {
    if (!isAuthenticated || warehousesLoading) return;
    const rows = Array.isArray(warehousesForActiveBranch) ? warehousesForActiveBranch : [];
    if (!rows.length) return;
    const current = String(activeWarehouseId || '').trim();
    if (rows.some((row) => String(row.id) === current)) return;
    const id = String(rows[0].id);
    localStorage.setItem('activeWarehouseId', id);
    setActiveWarehouseId(id);
  }, [isAuthenticated, warehousesLoading, warehousesForActiveBranch, activeWarehouseId]);

  /**
   * Switching branch is the top-level shift: it re-scopes every screen, so the
   * warehouse selection is dropped (the old one belongs to the old branch) and
   * the warehouse list is refetched for the new branch.
   */
  const setActiveBranch = useCallback(
    (branchId) => {
      const nextId = branchId ? String(branchId) : '';
      if (!nextId) return;
      if (!branchesForUser.some((b) => String(b.id) === nextId)) return;

      localStorage.setItem('activeBranchId', nextId);
      localStorage.setItem('branchId', nextId);
      localStorage.removeItem('activeWarehouseId');
      setActiveBranchId(nextId);
      setActiveWarehouseId('');
      if (typeof reloadWarehouses === 'function') reloadWarehouses();
    },
    [branchesForUser, reloadWarehouses]
  );

  useEffect(() => {
    if (!isAuthenticated) return;
    if (warehousesLoading) return;
    if (!currentCompany?.id) return;

    const companyId = currentCompany.id;
    const migrations = currentCompany?.docSettings?.migrations || {};
    if (migrations.headWarehouseBackfillV1Applied) return;

    const hasMissingWarehouse = (list) => {
      const rows = Array.isArray(list) ? list : [];
      return rows.some((r) => r?.companyId === companyId && !String(r?.warehouseId || '').trim());
    };

    const needsBackfill =
      hasMissingWarehouse(db?.invoices) ||
      hasMissingWarehouse(db?.creditNotes) ||
      hasMissingWarehouse(db?.bills) ||
      hasMissingWarehouse(db?.debitNotes) ||
      hasMissingWarehouse(db?.estimates) ||
      hasMissingWarehouse(db?.purchaseOrders);

    // If there are no legacy demo vouchers missing a warehouse, don't do anything.
    if (!needsBackfill) return;

    let cancelled = false;
    const run = async () => {
      try {
        const branchId = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || currentCompany?.profile?.backendBranchId || '').trim();
        const head = (Array.isArray(warehouses) ? warehouses : []).find((w) => String(w?.branchId) === branchId) || null;

        if (cancelled) return;
        if (!head?.id) return;

        const headId = String(head.id);

        setDb((prev) => {
          const applyToList = (rows) => {
            const list = Array.isArray(rows) ? rows : [];
            return list.map((r) => {
              if (r?.companyId !== companyId) return r;
              if (String(r?.warehouseId || '').trim()) return r;
              return { ...r, warehouseId: headId };
            });
          };

          const companies = Array.isArray(prev?.companies) ? prev.companies : [];
          const nextCompanies = companies.map((c) => {
            if (c?.id !== companyId) return c;
            const prevDoc = c?.docSettings || {};
            const prevMig = prevDoc?.migrations || {};
            return {
              ...c,
              docSettings: {
                ...prevDoc,
                migrations: {
                  ...prevMig,
                  headWarehouseBackfillV1Applied: true,
                },
              },
            };
          });

          const next = {
            ...prev,
            companies: nextCompanies,
            invoices: applyToList(prev?.invoices),
            creditNotes: applyToList(prev?.creditNotes),
            bills: applyToList(prev?.bills),
            debitNotes: applyToList(prev?.debitNotes),
            estimates: applyToList(prev?.estimates),
            purchaseOrders: applyToList(prev?.purchaseOrders),
          };

          return next;
        });

        if (!String(activeWarehouseId || '').trim()) {
          localStorage.setItem('activeWarehouseId', headId);
          setActiveWarehouseId(headId);
        }
      } catch {
        // Best-effort only: if creation fails, don't block the app.
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [
    isAuthenticated,
    warehousesLoading,
    warehouses,
    currentCompany?.id,
    currentCompany?.profile?.backendCompanyId,
    currentCompany?.profile?.backendBranchId,
    db,
    activeWarehouseId,
    reloadWarehouses,
    setDb,
  ]);

  const activeLabel = useMemo(() => {
    const reportKeyToLabel = {
      reports: 'Reports',
      trialBalance: 'Trial Balance',
      profitLoss: 'P&L',
      balanceSheet: 'Balance Sheet',
      cashFlow: 'Cash Flow',
      gstr1: 'GSTR-1',
      gstr3b: 'GSTR-3B',
      gstCompliance: 'GST',
      msmeCompliance: 'MSME',
      salesReports: 'Sales Reports',
      // Reached from the account menu rather than the rail, so the loop over
      // navModel below never finds them.
      settingsProfile: 'My profile',
      settings: 'Settings',
    };

    if (active === 'ledger') {
      const a = (db.chartOfAccounts || []).find((x) => String(x.id) === String(ledgerNav.ledgerId) && x.companyId === currentCompany.id) || null;
      return a ? `Ledger: ${a.name}` : 'Ledger';
    }

    for (const entry of navModel) {
      if (entry.type === 'item' && entry.key === active) return entry.label;
      if (entry.type === 'group') {
        const item = entry.items.find((i) => i.key === active);
        if (item) return item.label;
      }
    }
    if (reportKeyToLabel[active]) return reportKeyToLabel[active];

    // Last resort: a screen that is in neither the rail nor the map should
    // still read as words. It used to render the route key, so the pill said
    // "settingsProfile" in front of the user.
    return String(active || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/^./, (c) => c.toUpperCase());
  }, [active, navModel]);

  const openModal = (content, opts = {}) => {
    if (!content) {
      setModal({ content: null, title: 'Form', maxWidthClass: 'max-w-4xl', headerActions: null, showCloseIcon: true });
      return;
    }
    setModal({
      content,
      title: opts.title || 'Form',
      maxWidthClass: opts.maxWidthClass || 'max-w-4xl',
      headerActions: opts.headerActions || null,
      showCloseIcon: opts.showCloseIcon !== false,
    });
  };

  const shareHandledRef = useRef(false);

  useEffect(() => {
    if (shareHandledRef.current || permsLoading || !can('SALES::Invoices::VIEW')) return;

    let invoiceId = '';
    try {
      const params = new URLSearchParams(window.location.search);
      invoiceId = String(params.get('invoiceId') || '').trim();
    } catch {
      invoiceId = '';
    }

    if (!invoiceId) return;

    const inv = (dbForUser.invoices || []).find((invoice) => invoice.companyId === currentCompany.id &&
      [invoice.backendInvoiceId, invoice.id].some((id) => id != null && String(id) === invoiceId));
    if (!inv) return;

    shareHandledRef.current = true;
    setActive('invoices');
    openModal(<InvoicePreview db={dbForUser} currentCompany={currentCompany} invoice={inv} />, {
      title: `Invoice ${inv?.number || ''}`.trim(),
      maxWidthClass: 'max-w-5xl',
    });
  }, [dbForUser, currentCompany.id, can, permsLoading]);

  const page = useMemo(() => {
    if (active?.startsWith('approvalsMine_') || active?.startsWith('approvalsRequests_')) {
      return <ApprovalsInbox key={active} view={active} currentCompany={currentCompany} />;
    }
    switch (active) {
      case 'settings':
        return <SettingsHub can={can} isEnabled={isEnabled} onOpenSetting={setActive}
          onExit={() => setActive(settingsBackTarget(lastScreenRef.current, 'dashboard'))} />;
      case 'dashboard':
        return (
          <DashboardOverview
            db={dbForUser}
            currentCompany={currentCompany}
            branches={branchesForUser}
            // "New invoice" has to actually start one. This was wired
            // identically to onOpenInvoices, so the dashboard's primary action
            // — and the one in its empty state, which exists to get a first
            // document raised — only dropped you on the list to press New
            // Invoice again.
            onNewInvoice={can('SALES::Invoices::CREATE') && reachableScreens.has('invoices') ? () => {
              setActive('invoices');
              setInvoiceEditor({ open: true, initial: null });
            } : null}
            onOpenInvoices={() => setActive('invoices')}
            onOpenReceipts={() => setActive('receipts')}
            onNavigate={(dest) => {
              setReturnTo({ from: 'dashboard', to: dest });
              setActive(dest);
            }}
            onOpenCashBank={() => {
              setReturnTo({ from: 'dashboard', to: 'cashBank' });
              setActive('cashBank');
            }}
            onOpenCustomers={reachableScreens.has('customers') ? () => setActive('customers') : null}
            onOpenPurchases={() => setActive('purchaseOverview')}
            // The warehouse selector in the header governed nothing on this
            // page, which is the kind of control that teaches people the
            // filters do not work.
            activeWarehouseId={activeWarehouseId}
            // The search field on the dashboard is the command palette the
            // shell already owns, not a second search that would have to be
            // built and kept in step with it.
            // Identity comes from /auth/me, the same place the header takes it
            // from, so the picture and the name cannot disagree between the
            // corner and the middle of the page.
            userName={userDisplayName}
            userAvatarUrl={userAvatarUrl}
            userInitials={userInitials}
            onNewBill={can('PURCHASE::Bills::CREATE') && reachableScreens.has('bills') ? () => {
              setActive('bills');
              setBillEditor({ open: true, initial: null });
            } : null}
            onRecordReceipt={can('SALES::Receipts::CREATE') && reachableScreens.has('receipts') ? () => {
              setActive('receipts');
              setReceiptEditor({ open: true, initial: null });
            } : null}
            onOpenReports={reachableScreens.has('reports') ? () => setActive('reports') : null}
          />
        );
      case 'sales':
        return (
          <SalesOverview
            onOpenParty={(id) => openPartyDrilldown('customers', id)}
            onOpenAgeingReport={openAgeingReport}
            db={dbForUser}
            currentCompany={currentCompany}
            branches={branchesForUser}
            warehouses={warehousesForUser}
            branchesLoading={branchesLoading}
            branchesError={branchesError}
            onNavigate={setActive}
            /* The quick actions land on the screen that owns the document and
               open its editor, rather than floating a form over the overview:
               the list behind a new invoice is part of how you check you are
               not raising it twice. */
            onNewInvoice={() => {
              setActive('invoices');
              setInvoiceEditor({ open: true, initial: null });
            }}
            onNewCreditNote={() => {
              setActive('creditNotes');
              setCreditNoteEditor({ open: true, initialOriginalInvoiceId: null });
            }}
            onRecordReceipt={() => {
              setActive('receipts');
              setReceiptEditor({ open: true, initial: null });
            }}
          />
        );
      case 'invoices':
        if (invoiceEditor.open) {
          const isEdit = Boolean(invoiceEditor.initial && invoiceEditor.initial?.id !== undefined && invoiceEditor.initial?.id !== null);
          return (
            /*
             * No header of its own any more. The name of the document and
             * every way out of it — Back, Save Draft, Create Invoice, ⋮ — are
             * one pinned bar inside the form, so the primary action is still
             * on screen at the twentieth line.
             */
            <div className="invoice-page-shell">
              <div className="ui-surface border rounded-lg p-2">
                <InvoiceForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  branches={branchesForUser}
                  screenTitle={isEdit ? 'Edit Invoice' : 'New Invoice'}
                  screenSubtitle={isEdit ? invoiceEditor.initial?.number || '' : ''}
                  onBack={() => setInvoiceEditor({ open: false, initial: null })}
                  initialData={invoiceEditor.initial}
                  warehouses={warehousesForUser}
                  defaultWarehouseId={activeWarehouseId}
                  onClose={() => setInvoiceEditor({ open: false, initial: null })}
                  onDuplicateInvoice={(inv) => {
                    // A copy, not the original: no id, no number, today's
                    // date. Sharing the number would collide the moment it
                    // saved, and a GST series must not repeat.
                    const copy = { ...(inv || {}) };
                    [
                      'id',
                      'number',
                      'status',
                      'paidAmount',
                      'backendInvoiceId',
                      'irn',
                      'irnSignedQr',
                      'irnAckNo',
                      'irnAckDate',
                      'irnStatus',
                      'ewbNo',
                      'ewbDate',
                      'ewbValidTill',
                      'cancelledAt',
                    ].forEach((k) => delete copy[k]);
                    copy.date = new Date().toISOString().slice(0, 10);
                    copy.customFields = { ...(inv?.customFields || {}) };
                    setInvoiceEditor({ open: true, initial: copy });
                  }}
                  onOpenInvoiceSettings={(screen) => {
                    /*
                     * Navigate, but do not tear the document down.
                     *
                     * This used to close the editor before leaving, so saving a
                     * template dropped you on the invoice *list* and the invoice
                     * you were raising was gone. Configuring the document is a
                     * detour, not an exit: the editor stays open behind the
                     * settings route and is still there when Back returns.
                     */
                    setActive(screen);
                  }}
                />
              </div>
            </div>
          );
        }
        return (
          <InvoicesList
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            warehouses={warehousesForUser}
            branches={branchesForUser}
            defaultWarehouseId={activeWarehouseId}
            onNewInvoice={() => setInvoiceEditor({ open: true, initial: null })}
            onEditInvoice={(inv) => setInvoiceEditor({ open: true, initial: inv })}
            onOpenRecurring={() => setActive('recurringInvoices')}
            onNavigate={(screen, kind = '') => {
              if (screen === 'dataImport') setImportKind(kind);
              setActive(screen);
            }}
            onRaiseCreditNote={(inv) => {
              setActive('creditNotes');
              setCreditNoteEditor({ open: true, initialOriginalInvoiceId: inv?.id ?? null });
            }}
            /*
             * Recording money against an invoice goes to the Receipts screen
             * rather than opening a dialog over the list.
             *
             * A receipt is a document with a number that posts to the ledger,
             * not a detail of the invoice it happens to settle. As a dialog it
             * had no address, the browser's Back button dismissed the whole
             * list behind it, and there was nowhere to return to afterwards.
             */
            onRecordReceipt={(inv) => {
              setReturnTo({ from: 'invoices', to: 'receipts' });
              setReceiptEditor({
                open: true,
                initial: {
                  customerId: inv?.customerId,
                  customerName: inv?.customerName || inv?.partyName || '',
                  amount: Math.max(0, Number(inv?.total ?? 0) - Number(inv?.paidAmount ?? 0)),
                  // Ticked and allocated, or the money lands on account and the
                  // invoice it was paid against stays open.
                  allocateInvoiceId: inv?.id,
                  reference: inv?.number || '',
                  narration: inv?.number ? `Receipt against sales invoice ${inv.number}` : '',
                },
              });
              setActive('receipts');
            }}
          />
        );
      case 'estimates':
        if (estimateEditor.open) {
          const isEdit = Boolean(estimateEditor.initial && estimateEditor.initial?.id !== undefined && estimateEditor.initial?.id !== null);
          return (
            /*
             * The same shell an invoice gets: no header of its own, because the
             * name of the document and every way out of it live in one pinned
             * bar inside the form.
             */
            <div className="space-y-4">
              <div className="ui-surface border rounded-xl p-4">
                <EstimateForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  initialData={estimateEditor.initial}
                  screenTitle={isEdit ? 'Edit Quotation' : 'New Quotation'}
                  screenSubtitle={isEdit ? estimateEditor.initial?.number || '' : ''}
                  onBack={() => setEstimateEditor({ open: false, initial: null })}
                  onClose={() => setEstimateEditor({ open: false, initial: null })}
                />
              </div>
            </div>
          );
        }
        return (
          <EstimatesList
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            onNavigate={(screen, kind = '') => {
              if (screen === 'dataImport') setImportKind(kind);
              setActive(screen);
            }}
            warehouses={warehousesForUser}
            branches={branchesForUser}
            defaultWarehouseId={activeWarehouseId}
            onNewEstimate={(initial) => setEstimateEditor({ open: true, initial })}
            onEditEstimate={(est) => setEstimateEditor({ open: true, initial: est })}
            onConvertToInvoice={(est) => {
              const initialInvoice = {
                status: 'Draft',
                date: est?.date || undefined,
                dueDate: est?.dueDate || undefined,
                customerId: est?.customerId || '',
                refNo: est?.number || '',
                refDate: est?.date || '',
                sourceEstimateId: est?.id ?? null,
                items: Array.isArray(est?.items)
                  ? est.items.map((l) => ({
                      itemId: l?.itemId !== undefined && l?.itemId !== null && l?.itemId !== '' ? String(l.itemId) : '',
                      description: l?.description ?? '',
                      quantity: Number(l?.quantity ?? 1),
                      rate: Number(l?.rate ?? 0),
                      gstRate: Number(l?.gstRate ?? 0),
                      hsnSac: l?.hsnSac || '',
                      amount: Number(l?.amount ?? 0),
                    }))
                  : undefined,
              };

              setActive('invoices');
              setInvoiceEditor({ open: true, initial: initialInvoice });
            }}
          />
        );
      case 'journalEntries': {
        const canCreateJournal = can('ACCOUNTING::Journal Entries::CREATE');
        const canEditJournal = can('ACCOUNTING::Journal Entries::EDIT');
        if (journalEditor.open && canCreateJournal && (!journalEditor.initial || canEditJournal)) {
          return (
            <JournalEntryForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  branches={branchesForUser}
                  openModal={openModal}
                  initialData={journalEditor.initial}
                  onClose={() => setJournalEditor({ open: false, initial: null })}
                />
          );
        }
        return (
          <JournalEntriesList
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            canCreate={canCreateJournal}
            canEdit={canEditJournal}
            canDelete={can('ACCOUNTING::Journal Entries::DELETE')}
            onNewJournal={() => setJournalEditor({ open: true, initial: null })}
            onEditJournal={(jv) => setJournalEditor({ open: true, initial: jv })}
            onNavigate={(screen, kind = '') => {
              if (screen === 'dataImport') setImportKind(kind);
              setActive(screen);
            }}
          />
        );
      }
      case 'creditNotes':
        if (creditNoteEditor.open) {
          return (
            /* Same shell as an invoice: no header of its own, because the
               document's name and every way out of it are one pinned bar
               inside the form. */
            <div className="space-y-4">
              <div className="ui-surface border rounded-xl p-4">
                <CreditNoteForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  initialOriginalInvoiceId={creditNoteEditor.initialOriginalInvoiceId}
                  warehouses={warehousesForUser}
                  branches={branchesForUser}
                  defaultWarehouseId={activeWarehouseId}
                  screenTitle="Create Credit Note"
                  onBack={() => setCreditNoteEditor({ open: false, initialOriginalInvoiceId: null })}
                  onClose={() => setCreditNoteEditor({ open: false, initialOriginalInvoiceId: null })}
                />
              </div>
            </div>
          );
        }
        return (
          <CreditNotesList
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            warehouses={warehousesForUser}
            branches={branchesForUser}
            defaultWarehouseId={activeWarehouseId}
            onNewCreditNote={() => setCreditNoteEditor({ open: true, initialOriginalInvoiceId: null })}
            onNavigate={(screen, kind = '') => {
              if (screen === 'dataImport') setImportKind(kind);
              setActive(screen);
            }}
          />
        );
      case 'receipts':
        if (receiptEditor.open) {
          return (
            <div className="space-y-6">
              {/* Title, Back and the primary action in one bar inside the card,
                  as the invoice screen has them — not a heading floating above
                  a card with the buttons somewhere else. */}
              <div className="ui-surface border rounded-xl p-4">
                <RecordReceiptForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  initialData={receiptEditor.initial || null}
                  screenTitle={receiptEditor.initial?.id ? 'Edit Receipt' : 'New Receipt'}
                  onBack={() => setReceiptEditor({ open: false })}
                  onClose={() => setReceiptEditor({ open: false })}
                />
              </div>
            </div>
          );
        }

        return (
          <ReceiptsTransactionsList
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            onRecordReceipt={() => setReceiptEditor({ open: true })}
            onEditReceipt={(receipt) => setReceiptEditor({ open: true, initial: receipt })}
          />
        );
      case 'payments':
      case 'paymentsExpense':
        if (paymentEditor.open) {
          return (
            <div className="space-y-6">
              {/* Title, Back and the primary action in one bar inside the card,
                  as every other document screen has them. */}
              <div className="ui-surface border rounded-xl p-4">
                <RecordDisbursementForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  initialData={paymentEditor.initial || null}
                  /* What is being made, not what the button does — the button
                     already says Record Payment right beside it. */
                  screenTitle={paymentEditor.initial?.id ? 'Edit Payment' : 'New Payment'}
                  onBack={() => setPaymentEditor({ open: false, initial: null })}
                  onClose={() => setPaymentEditor({ open: false, initial: null })}
                />
              </div>
            </div>
          );
        }

        return (
          <PaymentsTransactionsList
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            onRecordPayment={() => setPaymentEditor({ open: true, initial: null })}
          />
        );
      case 'bankCash':
        return <ChartOfAccounts
          db={dbForUser}
          setDb={setDb}
          openModal={openModal}
          currentCompany={currentCompany}
          onOpenLedger={openLedger}
          canCreate={can('ACCOUNTING::Chart of Accounts::CREATE')}
          canEdit={can('ACCOUNTING::Chart of Accounts::EDIT')}
          canDelete={can('ACCOUNTING::Chart of Accounts::DELETE')}
        />;
      /*
       * The old screen lived at this key and is still reachable at
       * `cashBankImport` — it is where a statement is imported and its rows
       * are categorised, which §5 keeps and the new list deliberately does
       * not do. The key itself now opens the cash book.
       */
      case 'cashBank': {
        const openStatementVoucher = (row) => {
          const txn = (Array.isArray(db.bankTransactions) ? db.bankTransactions : []).find(
            (item) => String(item?.id) === String(row?.sourceId) && Number(item?.companyId) === Number(currentCompany?.id)
          );
          if (!txn) return;

          const close = () => openModal(null);
          const selectedCashBankAccount = (Array.isArray(dbForUser.chartOfAccounts) ? dbForUser.chartOfAccounts : []).find(
            (account) => String(account?.id) === String(txn.cashBankAccountId)
          );
          const linkVoucher = (field) => (voucher) => {
            if (!voucher?.id) return;
            setDb((prev) => ({
              ...prev,
              bankTransactions: (Array.isArray(prev.bankTransactions) ? prev.bankTransactions : []).map((item) =>
                String(item?.id) === String(txn.id) && Number(item?.companyId) === Number(currentCompany.id)
                  ? { ...item, [field]: voucher.id,
                      ...(voucher.backendPaymentId ? { serverLinkedPaymentId: voucher.backendPaymentId } : {}),
                      allocationStatus: 'Allocated', updatedAt: new Date().toISOString() }
                  : item
              ),
            }));
          };
          const initial = {
            date: txn.date,
            amount: txn.amount,
            ledgerAccountId: String(selectedCashBankAccount?.serverLedgerAccountId || selectedCashBankAccount?.backendLedgerId || txn.cashBankAccountId || ''),
            cashBankAccountId: txn.cashBankAccountId,
            sourceBankTransactionId: txn.id,
            sourceBankEntryId: txn.source === 'STATEMENT' || txn.imported ? txn.backendBankEntryId : undefined,
            reference: txn.reference || '',
            notes: txn.narration || txn.description || '',
          };

          if (row.type === 'Contra') {
            const mappedId = txn.ledgerId ? String(txn.ledgerId) : '';
            const bankId = String(txn.cashBankAccountId || '');
            const incoming = String(txn.direction || '').toUpperCase() === 'IN';
            openModal(
              <Suspense fallback={null}>
                <ContraForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  initialData={{
                    ...initial,
                    fromId: incoming ? mappedId : bankId,
                    toId: incoming ? bankId : mappedId,
                    narration: initial.notes,
                  }}
                  onSaved={linkVoucher('linkedJournalEntryId')}
                  onClose={close}
                />
              </Suspense>,
              { title: 'Contra Record Form', maxWidthClass: 'max-w-2xl' }
            );
            return;
          }

          if (row.type === 'Receipt') {
            openModal(
              <RecordReceiptForm
                db={dbForUser}
                setDb={setDb}
                currentCompany={currentCompany}
                initialData={initial}
                onSaved={linkVoucher('linkedPaymentId')}
                onClose={close}
              />,
              { title: 'Record Receipt', maxWidthClass: 'max-w-4xl' }
            );
            return;
          }

          openModal(
            <RecordDisbursementForm
              db={dbForUser}
              setDb={setDb}
              currentCompany={currentCompany}
              initialData={initial}
              onSaved={linkVoucher('linkedPaymentId')}
              onClose={close}
            />,
            { title: 'Record Payment', maxWidthClass: 'max-w-4xl' }
          );
        };
        return (
          <CashBankTransactions
            db={dbForUser}
            currentCompany={currentCompany}
            onNewPayment={() => {
              setActive('payments');
              setPaymentEditor({ open: true, initial: null });
            }}
            onNewReceipt={() => {
              setActive('receipts');
              setReceiptEditor({ open: true, initial: null });
            }}
            onNewContra={() =>
              openModal(
                <Suspense fallback={null}>
                  <ContraForm
                    db={dbForUser}
                    setDb={setDb}
                    currentCompany={currentCompany}
                    onClose={() => openModal(null)}
                  />
                </Suspense>,
                { title: 'Contra — move between accounts', maxWidthClass: 'max-w-2xl' }
              )
            }
            onImportStatement={() => {
              setStatementImportAccount(null);
              setActive('cashBankImport');
            }}
            onOpenReconciliation={() => setActive('bankReco')}
            onOpenAccounts={() => setActive('bankCashAccounts')}
            onAllocateStatement={openStatementVoucher}
            onUncategorise={(row) => {
              const entry = db.bankTransactions?.find((item) =>
                item.companyId === currentCompany.id && String(item.id) === String(row.sourceId));
              if (entry?.backendBankEntryId && entry.linkedPaymentId) {
                notify.info('Reverse the linked payment or receipt before removing this allocation.');
                return;
              }
              setDb((prev) => ({
                ...prev,
                bankTransactions: (prev.bankTransactions || []).map((item) =>
                  String(item?.id) === String(row?.sourceId)
                    ? {
                        ...item,
                        ledgerId: undefined,
                        linkedPaymentId: null,
                        linkedJournalEntryId: null,
                        contraJournalEntryId: null,
                        allocationJournalId: null,
                        allocationStatus: 'Uncategorised',
                        reconciled: false,
                        bankDate: null,
                      }
                    : item
                ),
                payments: (prev.payments || []).map((item) =>
                  String(item?.sourceBankTransactionId) === String(row?.sourceId)
                    ? { ...item, sourceBankTransactionId: null }
                    : item
                ),
                journalEntries: (prev.journalEntries || []).filter((item) => {
                  const generated = /^AUTO-(BANK|CONTRA)-/.test(String(item?.number || ''));
                  return !(generated && String(item?.sourceBankTransactionId) === String(row?.sourceId));
                }),
                bankAllocations: (prev.bankAllocations || []).filter(
                  (item) => String(item?.bankTransactionId || item?.transactionId) !== String(row?.sourceId)
                ),
              }));
            }}
            onEditSource={(row) => {
              if (row?.kind === 'payment') {
                const source = (Array.isArray(db.payments) ? db.payments : []).find((item) => String(item?.id) === String(row.sourceId));
                if (row.type === 'Receipt') {
                  setActive('receipts');
                  setReceiptEditor({ open: true, initial: source || null });
                } else {
                  setActive('payments');
                  setPaymentEditor({ open: true, initial: source || null });
                }
              } else if (row?.kind === 'contra') {
                setActive('journalEntries');
              } else if (row?.kind === 'statement') {
                const txn = (Array.isArray(db.bankTransactions) ? db.bankTransactions : []).find(
                  (item) => String(item?.id) === String(row.sourceId)
                );
                if (!txn) return;
                const accounts = cashBankIndex(dbForUser, currentCompany.id).accounts;
                openModal(
                  <form
                    className="space-y-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const nextAccountId = String(new FormData(event.currentTarget).get('cashBankAccountId') || '');
                      if (!nextAccountId) return;
                      const nextAccount = accounts.find((account) => String(account.id) === nextAccountId);
                      setDb((prev) => ({
                        ...prev,
                        bankTransactions: (prev.bankTransactions || []).map((item) =>
                          String(item?.id) === String(txn.id)
                            ? { ...item, cashBankAccountId: Number(nextAccountId), updatedAt: new Date().toISOString() }
                            : item
                        ),
                        payments: (prev.payments || []).map((item) =>
                          String(item?.sourceBankTransactionId) === String(txn.id)
                            ? {
                                ...item,
                                cashBankAccountId: Number(nextAccountId),
                                ledgerAccountId: String(nextAccount?.serverLedgerAccountId || nextAccount?.backendLedgerId || nextAccountId),
                              }
                            : item
                        ),
                      }));
                      openModal(null);
                    }}
                  >
                    <div>
                      <label className="ui-label" htmlFor="edit-bank-transaction-account">Cash / bank account</label>
                      <select id="edit-bank-transaction-account" name="cashBankAccountId" className="ui-select w-full" defaultValue={String(txn.cashBankAccountId || '')} required>
                        <option value="">Select account</option>
                        {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                      </select>
                      <p className="ui-caption mt-1">Only ledgers under Cash or Bank groups are available.</p>
                    </div>
                    <div className="flex justify-end gap-2 border-t pt-3">
                      <button type="button" className="ui-btn ui-btn-secondary" onClick={() => openModal(null)}>Cancel</button>
                      <button type="submit" className="ui-btn ui-btn-primary">Save</button>
                    </div>
                  </form>,
                  { title: 'Edit transaction account', maxWidthClass: 'max-w-lg' }
                );
              }
            }}
            onDeleteSource={async (row) => {
              const ok = await confirmDialog({ title: 'Delete transaction?', message: 'Delete this transaction and its link from Cash & Bank?', confirmLabel: 'Delete' });
              if (!ok) return;
              setDb((prev) => {
                if (row?.kind === 'payment') return { ...prev, payments: (prev.payments || []).filter((item) => String(item?.id) !== String(row.sourceId)) };
                if (row?.kind === 'contra') return { ...prev, journalEntries: (prev.journalEntries || []).filter((item) => String(item?.id) !== String(row.sourceId)) };
                if (row?.kind === 'statement') return { ...prev, bankTransactions: (prev.bankTransactions || []).filter((item) => String(item?.id) !== String(row.sourceId)) };
                return prev;
              });
            }}
            onOpenSource={(row) => {
              openModal(
                <div className="space-y-4">
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {[
                      ['Date', row?.date || '—'],
                      ['Account', row?.accountName || '—'],
                      ['Ledger name', row?.ledgerName || '—'],
                      ['Type', row?.type || '—'],
                      ['Amount', formatMoney(Number(row?.amount || 0), currentCompany)],
                      ['Status', row?.status || '—'],
                      ['Voucher / reference', row?.number || '—'],
                      ['Bank date', row?.bankDate || '—'],
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-lg border p-3">
                        <dt className="ui-caption">{label}</dt>
                        <dd className={label === 'Amount' ? 'ui-money mt-1' : 'mt-1 font-medium'}>{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex justify-end border-t pt-3">
                    <button type="button" className="ui-btn ui-btn-secondary" onClick={() => openModal(null)}>Close</button>
                  </div>
                </div>,
                { title: 'Transaction entry', maxWidthClass: 'max-w-2xl' }
              );
            }}
          />
        );
      }
      case 'cashBankImport': {
        const companyId = currentCompany.id;

        const groups = (Array.isArray(db.accountGroups) ? db.accountGroups : [])
          .filter((g) => g.companyId === companyId)
          .filter((g) => !g.isLegacy);

        const groupById = new Map(groups.map((g) => [String(g.id), g]));

        const isUnderNamedRoot = (groupId, rootLowerName) => {
          let cur = groupById.get(String(groupId || '')) || null;
          const seen = new Set();
          while (cur && !seen.has(String(cur.id))) {
            seen.add(String(cur.id));
            const nm = String(cur.name || '').trim().toLowerCase();
            if (nm === rootLowerName) return true;
            const pid = cur.parentGroupId;
            if (pid === null || pid === undefined || pid === '') return false;
            cur = groupById.get(String(pid)) || null;
          }
          return false;
        };

        const includeGroupIds = groups
          .filter((g) => ['bank', 'banks', 'bank account', 'bank accounts', 'cash', 'cash-in-hand', 'cash in hand', 'cash & bank', 'cash and bank', 'cash / bank', 'cash/bank'].some((root) => isUnderNamedRoot(g.id, root)))
          .map((g) => g.id);

        const openLedgerCreate = (initialName = '', onCreated) => {
          openModal(
            <ChartAccountForm
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
              openModal={openModal}
              includeGroupIds={includeGroupIds}
              initialName={String(initialName || '').trim()}
              onCreated={onCreated}
              onClose={() => openModal(null)}
            />,
            { title: 'New Cash/Bank Account', maxWidthClass: 'max-w-5xl' }
          );
        };

        const openTxnLedgerCreate = (initialName = '', onCreated) => {
          openModal(
            <ChartAccountForm
              db={db}
              setDb={setDb}
              currentCompany={currentCompany}
              openModal={openModal}
              initialName={String(initialName || '').trim()}
              onCreated={onCreated}
              onClose={() => openModal(null)}
            />,
            { title: 'New Ledger', maxWidthClass: 'max-w-5xl' }
          );
        };

        return (
          <CashBankModule
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            initialAccountId={statementImportAccount?.companyId === currentCompany.id ? statementImportAccount.accountId : ''}
            openModal={openModal}
            openLedgerCreate={openLedgerCreate}
            openTxnLedgerCreate={openTxnLedgerCreate}
          />
        );
      }
      case 'inventory':
        return <InventoryModule db={inventoryDbForUser} setDb={setDb} openModal={openModal} currentCompany={currentCompany} warehouses={warehousesForUser} onOpenItems={() => setActive('items')} />;
      case 'warehouseTransfers':
      case 'branchTransfers':
        if (stockTransferEditor.open && stockTransferEditor.mode === (active === 'branchTransfers' ? 'branch' : 'warehouse')) {
          return (
            <StockTransferEditor
                  db={transferDbForUser}
                  inventoryDb={inventoryDbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  branches={branchesForUser}
                  warehouses={warehousesForUser}
                  allBranches={branches}
                  allWarehouses={warehouses}
                  activeWarehouseId={activeWarehouseId}
                  initial={stockTransferEditor.initial}
                  mode={stockTransferEditor.mode}
                  actor={{ id: profileUserId, name: userDisplayName || userEmail }}
                  onCreateOut={setAutoSubmitTransfer}
                  onBack={() => setStockTransferEditor({ open: false, initial: null })}
            />
          );
        }

        return (
          <StockTransferModule key={active}
            db={transferDbForUser}
            inventoryDb={inventoryDbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            openModal={openModal}
            branches={branchesForUser}
            warehouses={warehousesForUser}
            mode={active === 'branchTransfers' ? 'branch' : 'warehouse'}
            activeWarehouseId={activeWarehouseId}
            activeBranchId={activeBranchId}
            onNew={() => setStockTransferEditor({ open: true, initial: null, mode: active === 'branchTransfers' ? 'branch' : 'warehouse' })}
            onEdit={(initial) => setStockTransferEditor({ open: true, initial, mode: active === 'branchTransfers' ? 'branch' : 'warehouse' })}
            autoSubmitTransfer={autoSubmitTransfer}
            actor={{ id: profileUserId, name: userDisplayName || userEmail }}
            onAutoSubmitHandled={() => setAutoSubmitTransfer(null)}
            unrestricted={!hasBranchRestriction}
          />
        );
      case 'financials':
        return <TrialBalance db={dbForUser} currentCompany={currentCompany} />;
      case 'salesReports':
        return <SalesReports db={dbForUser} currentCompany={currentCompany} />;
      case 'companies':
        return (
          <CompanyGroups
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            initialAction={companiesIntent}
            canCreateCompany={canCreateCompany}
            onActionConsumed={() => setCompaniesIntent(null)}
            onSwitched={(company) => {
              const targetOrgId = String(company?.profile?.backendCompanyId || '').trim();
              if (targetOrgId && targetOrgId !== String(localStorage.getItem('activeOrgId') || '')) {
                switchOrg(targetOrgId);
              } else {
                setActive('dashboard');
              }
            }}
          />
        );
      case 'purchaseOverview':
        return (
          <PurchaseOverview
            onOpenParty={(id) => openPartyDrilldown('vendors', id)}
            onOpenAgeingReport={openAgeingReport}
            db={purchaseOverviewDb}
            currentCompany={currentCompany}
            onNavigate={(screen, kind = '') => {
              if (screen === 'dataImport') setImportKind(kind);
              setActive(screen);
            }}
            onNewBill={() => setBillEditor({ open: true, initial: null })}
          />
        );
      case 'purchaseOrders':
        if (poEditor.open) {
          // Entered on its own page, the way a bill is — same shape of work,
          // same shape of screen.
          return (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h3 className="ui-t-sec">{poEditor.initial ? 'Edit Purchase Order' : 'New Purchase Order'}</h3>
                <button
                  type="button"
                  onClick={() => setPoEditor({ open: false, initial: null })}
                  className="ui-btn ui-btn-secondary"
                >
                  Back
                </button>
              </div>
              <div className="ui-surface rounded-xl shadow-sm p-6 border">
                <PurchaseOrderForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  warehouses={warehousesForUser}
                  defaultWarehouseId={activeWarehouseId}
                  branches={branchesForUser}
                  initialData={poEditor.initial}
                  onClose={() => setPoEditor({ open: false, initial: null })}
                />
              </div>
            </div>
          );
        }
        return (
          <PurchaseOrdersList
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            warehouses={warehousesForUser}
            defaultWarehouseId={activeWarehouseId}
            onNewPo={() => setPoEditor({ open: true, initial: null })}
            onEditPo={(po) => setPoEditor({ open: true, initial: po })}
            onConvertToBill={(po) => {
              // Carry the order across: vendor, warehouse and lines prefill the
              // bill, and the bill remembers which order it answers. The order
              // closes when that bill is actually saved — marking it here would
              // close orders for bills the user then abandoned.
              setBillEditor({
                open: true,
                initial: {
                  vendorId: po.vendorId || (po.partyId && (dbForUser.vendors || []).find((vendor) =>
                    vendor.companyId === currentCompany.id && String(vendor.backendPartyId) === String(po.partyId))?.id) || '',
                  warehouseId: po.warehouseId,
                  refNo: po.number,
                  refDate: po.date,
                  sourcePurchaseOrderId: po.id,
                  /**
                   * Put the tax rate back on each line.
                   *
                   * A purchase order stores itemId, description, quantity,
                   * rate and amount — and no gstRate, because the PO form
                   * never asks for tax. Handing those lines to the bill
                   * unchanged produced a bill with CGST and SGST of zero on
                   * goods that carry 18%, so the input credit simply vanished:
                   * ₹6,480 on a ₹36,000 order, silently, unless somebody
                   * noticed and re-picked the item by hand.
                   *
                   * The item master knows the rate, which is where the bill
                   * form gets it when a line is entered directly.
                   */
                  items: (po.items || []).map((line) => {
                    const master = (dbForUser.items || []).find((item) => item.companyId === currentCompany.id && (
                      String(item.id) === String(line.itemId) || String(item.backendItemId || '') === String(line.itemId)
                    ));
                    return {
                      ...line,
                      itemId: String(master?.id || line.itemId || ''),
                      gstRate: Number(line.gstRate ?? master?.gstRate ?? 0),
                      hsnSac: line.hsnSac || master?.hsnSac || '',
                    };
                  }),
                },
              });
              setActive('bills');
            }}
          />
        );
      case 'bills':
        if (typeof BillsList === 'undefined' || typeof BillForm === 'undefined') {
          return (
            <div className="space-y-3">
              <div className="ui-t-sec">Bills</div>
              <div className="ui-surface border rounded-xl p-4 text-sm ui-fg">
                Bills module failed to load (missing component). Please refresh the page.
              </div>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg ui-btn ui-btn-primary"
              >
                Refresh
              </button>
            </div>
          );
        }
        if (billEditor.open) {
          return (
            <div className="space-y-6">
              {/* Name, Back and both ways of saving in one bar inside the card,
                  as every other document screen has them. */}
              <div className="ui-surface border rounded-xl p-4">
                <BillForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  initialData={billEditor.initial}
                  warehouses={warehousesForUser}
                  branches={branchesForUser}
                  defaultWarehouseId={activeWarehouseId}
                  /* Same detour as the invoice's: the editor stays open behind
                     the settings screen, so Back returns to the bill. */
                  onOpenBillSettings={(screen) => setActive(screen)}
                  screenTitle={billEditor.initial?.id ? 'Edit Bill' : 'New Bill'}
                  onBack={() => setBillEditor({ open: false, initial: null })}
                  onClose={() => setBillEditor({ open: false, initial: null })}
                />
              </div>
            </div>
          );
        }
        return (
          <BillsList
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            warehouses={warehousesForUser}
            branches={branchesForUser}
            defaultWarehouseId={activeWarehouseId}
            onNewBill={() => setBillEditor({ open: true, initial: null })}
            onNavigate={(screen, kind = '') => {
              if (screen === 'dataImport') setImportKind(kind);
              setActive(screen);
            }}
            onDuplicateBill={(initial) => setBillEditor({ open: true, initial })}
            onEditBill={(bill) => setBillEditor({ open: true, initial: bill })}
            onRaiseDebitNote={(bill) => {
              setActive('debitNotes');
              setDebitNoteEditor({ open: true, initialOriginalBillId: bill?.id ?? null });
            }}
          />
        );
      case 'debitNotes':
        if (debitNoteEditor.open) {
          return (
            <div className="space-y-6">
              {/* Name, Back and the primary action in one bar inside the card. */}
              <div className="ui-surface border rounded-xl p-4">
                <DebitNoteForm
                  db={dbForUser}
                  setDb={setDb}
                  currentCompany={currentCompany}
                  initialOriginalBillId={debitNoteEditor.initialOriginalBillId}
                  initialData={debitNoteEditor.initialData}
                  warehouses={warehousesForUser}
                  branches={branchesForUser}
                  defaultWarehouseId={activeWarehouseId}
                  onOpenReturnSettings={(screen) => setActive(screen)}
                  screenTitle="New Purchase Return"
                  onBack={() => setDebitNoteEditor({ open: false, initialOriginalBillId: null })}
                  onClose={() => setDebitNoteEditor({ open: false, initialOriginalBillId: null })}
                />
              </div>
            </div>
          );
        }
        return (
          <DebitNotesList
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            warehouses={warehousesForUser}
            defaultWarehouseId={activeWarehouseId}
            onNewDebitNote={(initialData) => setDebitNoteEditor({ open: true, initialOriginalBillId: null, initialData })}
            onNavigate={(screen, kind = '') => {
              if (screen === 'dataImport') setImportKind(kind);
              setActive(screen);
            }}
          />
        );
      case 'expenses':
        return <ExpensesList db={dbForUser} setDb={setDb} openModal={openModal} currentCompany={currentCompany} branches={branchesForUser} />;
      case 'items':
        return (
          <ItemsList
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            /* Every branch and every warehouse, not this branch's: opening
               stock is recorded where the goods are, which is not always where
               the person entering them is standing. */
            branches={branchesForUser}
            warehouses={warehousesForUser}
            onNavigate={setActive}
            priceEditedBy={activityActor.current.name}
          />
        );
      case 'customers':
        return (
          <CustomersList
            initialPartyId={partyDrilldown?.screen === 'customers' ? partyDrilldown.id : null}
            db={dbForUser}
            setDb={setDb}
            openModal={openModal}
            currentCompany={currentCompany}
            onEditTransaction={(row) => {
              if (row.type === 'Sales') {
                setActive('invoices');
                setInvoiceEditor({ open: true, initial: row.raw });
                return;
              }
              if (row.type === 'Receipt') {
                setActive('receipts');
                setReceiptEditor({ open: true, initial: row.raw });
                return;
              }
              if (row.type === 'Debit Note') setActive('debitNotes');
              else setActive('creditNotes');
            }}
            onNewTransaction={(customer) => {
              setActive('invoices');
              setInvoiceEditor({ open: true, initial: { customerId: String(customer?.id || '') } });
            }}
          />
        );
      case 'inventoryOverview':
        return <InventoryOverview db={db} currentCompany={currentCompany} />;
      case 'stockAdjustment':
        return <StockAdjustment db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'uoms':
        return <UomsList db={db} setDb={setDb} currentCompany={currentCompany} />;
      case 'itemCategories':
        return <ItemCategoriesList db={db} setDb={setDb} currentCompany={currentCompany} />;
      case 'vendors':
        return <VendorsList initialPartyId={partyDrilldown?.screen === 'vendors' ? partyDrilldown.id : null} db={dbForUser} setDb={setDb} openModal={openModal} currentCompany={currentCompany} />;
      case 'mdm':
        return null;
      case 'accounts':
        return <ChartOfAccounts
          db={dbForUser}
          setDb={setDb}
          openModal={openModal}
          currentCompany={currentCompany}
          onOpenLedger={openLedger}
          canCreate={can('ACCOUNTING::Chart of Accounts::CREATE')}
          canEdit={can('ACCOUNTING::Chart of Accounts::EDIT')}
          canDelete={can('ACCOUNTING::Chart of Accounts::DELETE')}
        />;
      case 'trialBalance':
        return <TrialBalanceReport db={dbForUser} currentCompany={currentCompany} onOpenLedger={openLedger} />;
      case 'profitLoss':
        return <ProfitLossReport db={(() => {
          const reportDb = { ...db, branches: branchesForUser, warehouses: warehousesForUser };
          if (!hasBranchRestriction) return reportDb;
          reportDb.pnlWarehouseIds = warehousesForUser.map((warehouse) => String(warehouse.id));
          const permitted = new Set(branchesForUser.map((branch) => String(branch.id)));
          const warehouseBranch = new Map(warehousesForUser.map((warehouse) => [String(warehouse.id), String(warehouse.branchId)]));
          const inScope = (row) => permitted.has(String(row.branchId || warehouseBranch.get(String(row.warehouseId)) || ''));
          for (const key of ['journalEntries', 'invoices', 'creditNotes', 'bills', 'debitNotes', 'expenses', 'payments', 'bankTransactions', 'stockAdjustments']) reportDb[key] = (db[key] || []).filter((row) => String(row.companyId) !== String(currentCompany.id) || inScope(row));
          reportDb.stockTransfers = (db.stockTransfers || []).filter((row) => String(row.companyId) !== String(currentCompany.id) || permitted.has(String(row.sourceBranchId)) || permitted.has(String(row.targetBranchId)));
          return reportDb;
        })()} currentCompany={currentCompany} branches={branchesForUser} onBack={() => setActive('reports')} onLoadSamples={() => {
          const result = addSampleScenario(db, currentCompany, new Date(), { branchId: activeBranchId, warehouseId: activeWarehouseId });
          if (!result.added) { notify.info('The sample entries are already loaded in this company book.'); return; }
          setDb(result.db);
          notify.success('Added twelve months of linked sample entries to this company book.');
        }} />;
      case 'balanceSheet':
        return <BalanceSheetReport db={dbForUser} currentCompany={currentCompany} onBack={() => setActive('reports')} />;
      case 'ledger':
        return (
          <LedgerView
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            ledgerId={ledgerNav.ledgerId}
            openModal={openModal}
            warehouses={warehouses}
            branches={branchesForUser}
            activeWarehouseId={activeWarehouseId}
            onBack={() => setActive(ledgerNav.returnTo || 'trialBalance')}
          />
        );
      case 'cashFlow':
        return <CashFlowReport db={dbForUser} currentCompany={currentCompany} />;
      case 'reports':
        return (
          <ReportsOverview
            db={dbForUser}
            currentCompany={currentCompany}
            onNavigate={(key) => setActive(key)}
            onExit={exitWorkspace}
            isEnabled={isEnabled}
            canView={can}
            branches={branchesForUser}
            warehouses={warehousesForUser}
            defaultBranchId={activeBranchId}
            defaultWarehouseId={activeWarehouseId}
            embedded
            navigation={reportNavigation}
            onLoadSamples={() => {
              const result = addSampleScenario(db, currentCompany, new Date(), { branchId: activeBranchId, warehouseId: activeWarehouseId });
              if (!result.added) { notify.info('The twelve-month sample set is already loaded for this company.'); return; }
              setDb(result.db);
              notify.success('Added twelve months of linked sample orders, invoices, returns, payments, stock, journals and bank entries.');
            }}
            onLoadInventorySamples={() => {
              const result = addInventoryReportSamples(db, currentCompany, new Date(), { branchId: activeBranchId, warehouseId: activeWarehouseId, warehouses: warehousesForUser });
              if (!result.added) { notify.info('The inventory report examples are already loaded for this company.'); return; }
              setDb(result.db);
              notify.success(result.repaired ? 'Aligned inventory examples with the active location and warehouse.' : 'Added inventory examples for batches, expiry, reorder levels and negative stock.');
            }}
          />
        );
      case 'gstCompliance':
      case 'gstr1':
        return <GstComplianceWorkspace db={gstDbForUser} booksYear={displayedFinancialYear} currentCompany={currentCompany} branches={branchesForUser} initialReport="gstr1" onBack={() => setActive(lastScreenRef.current || 'dashboard')} />;
      case 'gstr3b':
        return <GstComplianceWorkspace db={gstDbForUser} booksYear={displayedFinancialYear} currentCompany={currentCompany} branches={branchesForUser} initialReport="gstr3b" onBack={() => setActive(lastScreenRef.current || 'dashboard')} />;
      case 'msmeCompliance':
        return <MsmeComplianceWorkspace key={currentCompany.id} db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'gstRates':
        return <GstRatesList db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'tdsRates':
        return <TdsSettings db={dbForUser} setDb={setDb} currentCompany={currentCompany} canEdit={can('SETTINGS::Tax Settings::EDIT')} sectionsOnly />;
      case 'tcsRates':
        return <TcsRatesMaster db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'invoiceTemplates':
        // Reached from a document's More menu and from Master Data, so it has
        // to hand control back to whichever of those sent it — and saving is
        // the end of the errand, not the middle of it.
        return (
          <InvoiceTemplateSettings
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            initialVoucherKey={templateVoucherKey}
            onBack={() => setActive(settingsBackTarget(lastScreenRef.current))}
          />
        );
      case 'docNumbering':
        return <DocNumberingSettings db={dbForUser} setDb={setDb} currentCompany={currentCompany} branches={branchesForUser} />;
      case 'codeNumbering':
        return <CodeNumberingSettings db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'docTemplates':
        return <DocTemplateSettings db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'companyProfile':
        return <CompanyProfile db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'settingsCompany':
        return (
          <SettingsView
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            initialTab="company"
            showSidebar={false}
            onOpenCompanyList={() => { setCompaniesIntent(null); setActive('companies'); }}
            onAddCompany={() => { setCompaniesIntent('create'); setActive('companies'); }}
          />
        );
      case 'settingsTax':
        return <SettingsView db={dbForUser} setDb={setDb} currentCompany={currentCompany} initialTab="tax" showSidebar={false} />;
      case 'settingsTds':
        return (
          <TdsSettings
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            canEdit={can('SETTINGS::Tax Settings::EDIT')}
            onOpenChart={() => setActive('bankCash')}
            onOpenVendors={() => setActive('vendors')}
            onOpenCustomers={() => setActive('customers')}
          />
        );
      case 'settingsBranches': {
        const orgId = resolveServerOrgId(currentCompany);
        return <SettingsBranches setDb={setDb} orgId={orgId} company={currentCompany} onBranchesChanged={() => { setBranchesReloadKey((k) => k + 1); setWarehousesReloadKey((k) => k + 1); }} />;
      }
      case 'settingsWarehouses': {
        const orgId = resolveServerOrgId(currentCompany);
        const branchId = localStorage.getItem('activeBranchId');
        return <SettingsWarehouses orgId={orgId} branchId={branchId} company={currentCompany} onWarehousesChanged={reloadWarehouses} />;
      }
      case 'settingsUsers': {
        const orgId = resolveServerOrgId(currentCompany);
        return <SettingsUsers orgId={orgId} />;
      }
      case 'settingsRoles': {
        const orgId = resolveServerOrgId(currentCompany);
        return <SettingsRoles orgId={orgId} />;
      }
      case 'settingsInvoiceFields':
        // Reached from a list's More menu, so it needs the same way back the
        // import screen needed: the Back button only existed in `embedded`
        // mode, which is the drawer, not this route.
        return (
          <InvoiceFieldSettings
            db={db}
            setDb={setDb}
            currentCompany={currentCompany}
            pane="fields"
            onBack={() => setActive(settingsBackTarget(lastScreenRef.current))}
          />
        );
      case 'settingsCustomFields':
        // The same component, the other half of it. Custom fields used to share
        // this route with the built-in switches, so both More-menu entries
        // landed on one page and neither name meant anything.
        return (
          <InvoiceFieldSettings
            db={db}
            setDb={setDb}
            currentCompany={currentCompany}
            pane="custom"
            onBack={() => setActive(settingsBackTarget(lastScreenRef.current))}
          />
        );
      case 'settingsModules':
        return (
          <div className="space-y-6">
            <PageHeader
      entity="settings"
      title="Modules"
            />
            <ModulePicker submitLabel="Save modules" />
          </div>
        );
      case 'features':
        return <FeaturesPage onNavigate={setActive} currentCompany={currentCompany} setDb={setDb} />;
      /*
       * The old capability surfaces, pointed at the new one.
       *
       * Settings → Preferences and the six Business panes all switched the
       * same forty flags; there is one place to do that now. They redirect
       * rather than 404 because they have been linked and bookmarked, and
       * they render the same page rather than a copy of it.
       */
      case 'settingsFeatures':
      case 'settingsSales':
      case 'settingsPurchases':
      case 'settingsInventory':
      case 'settingsAccounting':
      case 'settingsPaymentsReceipts':
      case 'settingsDocuments':
        return <FeaturesPage onNavigate={setActive} currentCompany={currentCompany} setDb={setDb} />;
      case 'settingsEmail':
        return <EmailSettings currentCompany={currentCompany} />;
      case 'settingsGovernance':
        return <ApprovalConfig canEdit={can('SETTINGS::Roles::EDIT')} />;
      case 'approvalConfig':
        return <ApprovalConfig canEdit={can('SETTINGS::Roles::EDIT')} />;
      case 'settingsProfile':
        return <ProfileSettings />;
      case 'settingsNumbering':
        return <NumberingSettings />;
      case 'settingsCurrencies':
        return <CurrencySettings />;
      case 'dataImport':
        // Back to wherever the More menu was opened from, defaulting to the
        // invoices list because that is where import is offered. The kind is
        // taken from the menu that opened it, so somebody importing journals
        // does not land on invoices and have to say so again.
        return (
          <ImportCenter
            initialDocType={importKind}
            currentCompany={currentCompany}
            db={dbForUser}
            onBack={() => setActive(lastScreenRef.current || 'invoices')}
          />
        );
      case 'batchSerial':
        return <BatchSerialManager db={inventoryDbForUser} currentCompany={currentCompany} warehouseId={activeWarehouseId} />;
      case 'inventoryJournals':
        return <InventoryJournals db={dbForUser} inventoryDb={inventoryDbForUser} setDb={setDb}
          currentCompany={currentCompany} branches={branchesForUser} warehouses={warehousesForUser}
          activeBranchId={activeBranchId} activeWarehouseId={activeWarehouseId} />;
      case 'stockAdjustments':
        return (
          <StockAdjustments
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            warehouses={warehousesForUser}
            branches={branchesForUser}
            activeWarehouseId={activeWarehouseId}
          />
        );
      case 'batchStock':
        return <BatchStock db={dbForUser} currentCompany={currentCompany} />;
      case 'reorderAlerts':
        return <ReorderAlerts db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'gstr2bReco':
        return <GstComplianceWorkspace db={gstDbForUser} booksYear={displayedFinancialYear} currentCompany={currentCompany} branches={branchesForUser} initialReport="reconciliation" onBack={() => setActive(lastScreenRef.current || 'dashboard')} />;
      case 'paymentReminders':
        return <PaymentReminders db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'salesBySalesman':
        return <SalesBySalesman db={dbForUser} currentCompany={currentCompany} />;
      case 'tallyExport':
        return <TallyExport db={dbForUser} currentCompany={currentCompany} />;
      case 'tds':
        return (
          <TdsModule
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            onBack={() => setActive(lastScreenRef.current || 'dashboard')}
            onOpenSettings={(screen) => setActive(screen)}
            onNewChallan={() =>
              openModal(
                <Suspense fallback={null}>
                  <TdsChallanForm
                    db={dbForUser}
                    setDb={setDb}
                    currentCompany={currentCompany}
                    onClose={() => openModal(null)}
                  />
                </Suspense>,
                { title: 'Record TDS challan', maxWidthClass: 'max-w-4xl' }
              )
            }
          />
        );
      case 'tdsTcs':
        return <TdsTcsReport db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'fixedAssets':
        return <FixedAssets db={dbForUser} setDb={setDb} currentCompany={currentCompany} canEdit={can('ACCOUNTING::Ledger::CREATE')} canDraft={can('ACCOUNTING::Journal Entries::CREATE')} />;
      case 'yearEndClose':
        return <YearEndClose
          db={dbForUser}
          setDb={setDb}
          currentCompany={currentCompany}
          canLock={can('ACCOUNTING::Ledger::APPROVE')}
          canDraft={can('ACCOUNTING::Journal Entries::CREATE')}
          canViewAssets={can('ACCOUNTING::Ledger::VIEW')}
          canEditAssets={can('ACCOUNTING::Ledger::CREATE')}
        />;
      case 'periodLock':
        return <PeriodLockSettings db={dbForUser} setDb={setDb} currentCompany={currentCompany} canEdit={can('SETTINGS::Company Profile::EDIT')} canLock={can('ACCOUNTING::Ledger::APPROVE')} />;
      case 'centres':
      case 'costCenters':
      case 'profitCenters':
        return <CostProfitCentres currentCompany={currentCompany} can={can} />;
      case 'dimensionSettings':
        return <DimensionSettings currentCompany={currentCompany} canEdit={can('SETTINGS::Centre Settings::EDIT')} />;
      case 'dimensionReport':
        return <DimensionReport currentCompany={currentCompany} canExport={can('REPORTS::Centre Analysis::EXPORT')} />;
      case 'costCentreSummary':
        return <CostCentreReports mode="summary" db={dbForUser} currentCompany={currentCompany} canExport={can('REPORTS::Centre Analysis::EXPORT')} />;
      case 'costCentreProfitLoss':
        return <CostCentreReports mode="pnl" db={dbForUser} currentCompany={currentCompany} canExport={can('REPORTS::Centre Analysis::EXPORT')} />;
      case 'dimensionRules':
        return <DimensionRules currentCompany={currentCompany} canCreate={can('MASTERS::Centre Rules::CREATE')} canEdit={can('MASTERS::Centre Rules::EDIT')} />;
      case 'priceLists':
        return <PriceLists db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'discountRules':
        return <DiscountRules db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'salesOrders':
        return (
          <SalesOrders
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            onConvertToInvoice={(order) => {
              const linked = (dbForUser.invoices || []).filter((invoice) =>
                invoice.companyId === currentCompany.id && (
                  (order.backendDocId && String(invoice.sourceSalesOrderBackendId || '') === String(order.backendDocId)) ||
                  (invoice.sourceSalesOrderId != null && String(invoice.sourceSalesOrderId) === String(order.id))
                )
              );
              const draft = linked.find((invoice) => String(invoice.status || '').trim().toLowerCase() === 'draft');
              if (draft) {
                setInvoiceEditor({ open: true, initial: draft });
                setActive('invoices');
                return;
              }
              const billed = new Map();
              for (const inv of linked) {
                if (['cancelled', 'pending approval', 'rejected'].includes(String(inv.status || '').trim().toLowerCase())) continue;
                for (const l of inv.items || []) {
                  const k = String(l.itemId);
                  billed.set(k, (billed.get(k) || 0) + (Number(l.quantity) || 0));
                }
              }
              const lines = (order.items || [])
                .map(({ dimensions: _legacyAllocation, ...l }) => {
                  const ordered = Number(l.quantity) || 0;
                  const already = billed.get(String(l.itemId)) || 0;
                  const remaining = Math.max(0, Math.round((ordered - already) * 1000) / 1000);
                  return { ...l, remaining };
                })
                .filter((l) => l.remaining > 0)
                .map((l) => ({
                  ...l,
                  itemId: String(l.itemId),
                  quantity: l.remaining,
                  rate: Number(l.rate) || 0,
                  gstRate: Number(l.gstRate) || 0,
                  hsnSac: l.hsnSac || '',
                  amount: Math.round((l.remaining * (Number(l.rate) || 0)) * 100) / 100,
                }));

              if (!lines.length) {
                notify.info(`${order.number} is fully billed — nothing left to invoice.`);
                return;
              }

              setInvoiceEditor({
                open: true,
                initial: {
                  customerId: order.customerId,
                  refNo: order.number,
                  refDate: order.date || '',
                  salesmanId: order.salesmanId || '',
                  notes: order.notes || '',
                  warehouseId: order.warehouseId || activeWarehouseId || '',
                  sourceSalesOrderId: order.id,
                  sourceSalesOrderBackendId: order.backendDocId || null,
                  dimensions: Array.isArray(order.dimensions) ? order.dimensions : [],
                  items: lines,
                },
              });
              setActive('invoices');
            }}
          />
        );
      case 'recurringInvoices':
        return <RecurringInvoices key={currentCompany.id} db={dbForUser} setDb={setDb} currentCompany={currentCompany} onNavigate={setActive} branches={branchesForUser} warehouses={warehousesForUser} />;
      case 'salesmen':
        return <Salesmen db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'pos':
        return <PosScreen db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'deliveryChallans':
        return (
          <DeliveryChallans
            key={currentCompany.id}
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            onConvert={(challan) => {
              // Status flips to Invoiced only when the invoice actually saves
              // (sourceChallanId is picked up by the invoice submit).
              setInvoiceEditor({
                open: true,
                initial: {
                  customerId: challan.customerId,
                  refNo: challan.number,
                  refDate: challan.date || '',
                  notes: challan.notes || '',
                  warehouseId: challan.warehouseId || activeWarehouseId || '',
                  sourceChallanId: challan.id,
                  shipToCode: challan.shipToCode,
                  shipToAddressId: challan.shipToAddressId,
                  shipToAddress: challan.shipToAddress,
                  items: (challan.items || []).map(({ dimensions: _legacyAllocation, ...l }) => {
                    const master = (dbForUser.items || []).find((i) => String(i.id) === String(l.itemId));
                    const qty = Number(l.quantity) || 1;
                    const rate = Number(l.rate) || 0;
                    return {
                      ...l,
                      itemId: String(l.itemId),
                      description: l.description || master?.name || '',
                      quantity: qty,
                      rate,
                      gstRate: Number(l.gstRate ?? master?.gstRate ?? 0),
                      hsnSac: l.hsnSac || master?.hsnSac || '',
                      amount: Math.round(qty * rate * 100) / 100,
                    };
                  }),
                },
              });
              setActive('invoices');
            }}
          />
        );
      case 'approvals':
      case 'approvalsMine':
      case 'approvalsRequests':
        return <ApprovalsInbox key={active} view={active} currentCompany={currentCompany} />;
      case 'approvalSettings':
        return <ApprovalConfig canEdit={can('SETTINGS::Roles::EDIT')} />;
      case 'settingsPosAccounts':
        return (
          <PosPaymentAccounts
            /* Keyed on the branch so switching counters remounts with that
               branch's accounts rather than showing the previous one's. */
            key={activeBranchId}
            currentCompany={currentCompany}
            canEdit={can('SETTINGS::Company Profile::EDIT')}
            branchLabel={branches.find((b) => String(b.id) === String(activeBranchId))?.branchName || ''}
          />
        );
      case 'settingsAccount':
        return (
          <AccountOverview
            currentCompany={currentCompany}
            /* Clicking a company here switches to it, the same way the
               company switcher does. */
            onOpenCompany={(c) => {
              const match = (db.companies || []).find(
                (x) => String(x.serverOrgId || x.orgId || '') === String(c.orgId)
              );
              if (match) {
                const targetOrgId = String(match?.profile?.backendCompanyId || c.orgId || '').trim();
                if (targetOrgId && targetOrgId !== String(localStorage.getItem('activeOrgId') || '')) {
                  switchOrg(targetOrgId);
                } else {
                  setDb((prev) => ({ ...prev, activeCompanyId: match.id }));
                }
              } else if (c.orgId) {
                switchOrg(c.orgId);
              }
            }}
          />
        );
      case 'settingsBilling':
        return <BillingPreview currentCompany={currentCompany} />;
      case 'settingsDataBackup':
        return <DataBackup currentCompany={currentCompany} />;
      case 'bankCashAccounts': {
        /*
         * Add Account opens the ledger form itself, scoped to the bank and
         * cash groups — not a walk to the Chart of Accounts. There is one
         * ledger creation flow in this product, and this is a door to it, so
         * an account made here is a ledger like any other and the balance it
         * shows is the ledger's own.
         */
        const cashBankGroups = (Array.isArray(dbForUser.accountGroups) ? dbForUser.accountGroups : [])
          .filter((g) => g.companyId === currentCompany.id)
          .filter((g) => {
            const name = String(g?.name || '').trim().toLowerCase();
            return ['bank', 'banks', 'bank account', 'bank accounts', 'cash', 'cash-in-hand', 'cash in hand', 'cash & bank', 'cash and bank', 'cash / bank', 'cash/bank'].includes(name);
          })
          .map((g) => g.id);
        /* Creating or editing an account takes the whole screen, the way the
           other masters do — a dialog was too small for four tabs of fields. */
        if (bankAcctForm) {
          return (
            <div className="space-y-6">
              <ChartAccountForm
                fullPage
                db={db}
                setDb={setDb}
                currentCompany={currentCompany}
                openModal={openModal}
                includeGroupIds={bankAcctForm.mode === 'edit' ? null : cashBankGroups}
                initialData={bankAcctForm.mode === 'edit' ? bankAcctForm.ledger : null}
                onClose={() => setBankAcctForm(null)}
              />
            </div>
          );
        }
        return (
          <BankCashAccounts
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            onAddAccount={() => setBankAcctForm({ mode: 'new' })}
            onEditAccount={(ledgerId) => {
              const row = (dbForUser.chartOfAccounts || []).find(
                (a) => a.companyId === currentCompany.id && String(a.id) === String(ledgerId)
              );
              if (!row) return;
              setBankAcctForm({ mode: 'edit', ledger: row });
            }}
            /* `openLedger` is the one that also goes there. Setting the nav
               state alone left the account name on this screen unclickable:
               the ledger to show was recorded and the screen never changed. */
            onOpenAccount={(ledgerId) => openLedger(String(ledgerId))}
          />
        );
      }
      case 'bankReco':
        return (
          <BankReconciliation
            db={dbForUser}
            setDb={setDb}
            currentCompany={currentCompany}
            onImportStatement={(accountId) => {
              setStatementImportAccount({ companyId: currentCompany.id, accountId });
              setActive('cashBankImport');
            }}
          />
        );
      case 'ledgerTrialBalance':
        return <LedgerTrialBalance currentCompany={currentCompany} />;
      default:
        return <SalesOverview db={dbForUser} currentCompany={currentCompany} branches={branchesForUser} warehouses={warehousesForUser} onNavigate={setActive} />;
    }
    /* Every piece of state this switch reads has to be listed, or the screen
       it decides is cached against a value that has already changed. That is
       not a lint nicety: `bankAcctForm` was missing, so Add Account on Bank &
       Cash Accounts set the state, React re-rendered, and this memo handed
       back the same list element it had built before — the button did nothing
       at all, and so did Edit. Add an editor here, add it to this list. */
  }, [active, statementImportAccount, partyDrilldown, can, reachableScreens, switchOrg, bankAcctForm, billEditor, branchesError, branchesForUser, branchesLoading, canCreateCompany, companiesIntent, creditNoteEditor, currentCompany, dbForUser, purchaseOverviewDb, inventoryDbForUser, transferDbForUser, debitNoteEditor, estimateEditor, exitWorkspace, hasBranchRestriction, importKind, invoiceEditor, journalEditor, openLedger, paymentEditor, receiptEditor, ledgerNav, stockTransferEditor, templateVoucherKey, warehousesForUser, activeWarehouseId, activeBranchId, poEditor, reportNavigation, profileUserId, userDisplayName, userEmail]);

  if (!isAuthenticated) {
    return (
      <AuthGate
        onAuth={(payload) => {
          const token = typeof payload === 'string' ? payload : payload?.token;
          if (!token) return;
          localStorage.setItem('token', token);

          const onboarding = typeof payload === 'object' ? payload?.onboarding : null;
          setOnboardingRequested(Boolean(onboarding?.orgId));
          if (onboarding?.orgId) {
            localStorage.setItem('activeOrgId', String(onboarding.orgId));
          }

          if (onboarding?.branchId) {
            localStorage.setItem('activeBranchId', String(onboarding.branchId));
            localStorage.setItem('branchId', String(onboarding.branchId));
          }

          if (onboarding?.companyId) {
            const nextKey = getDbStorageKey();
            setDbStorageKey(nextKey);
            _setDb(() => {
              const prev = loadDbFromStorage();
              const companies = Array.isArray(prev?.companies) ? prev.companies : [];
              const defaultDoc = getDefaultDocSettings();
              const nowIso = new Date().toISOString();

              const ensureDemoDisabledDocSettings = (docSettings) => {
                const ds = docSettings && typeof docSettings === 'object' ? docSettings : {};
                const migrations = ds.migrations && typeof ds.migrations === 'object' ? ds.migrations : {};
                return {
                  ...defaultDoc,
                  ...ds,
                  migrations: {
                    ...defaultDoc.migrations,
                    ...migrations,
                    disableDemoSeed: true,
                    demoTransactionsV1Applied: true,
                  },
                };
              };

              const makeBlankCompany = () => ({
                id: 1,
                name: onboarding.companyName || 'Company',
                address: '',
                city: '',
                state: '',
                country: 'India',
                taxId: '',
                gstRegistration: 'Unregistered',
                gstin: '',
                currency: 'INR',
                fiscalYearStart: '01-01',
                docSettings: ensureDemoDisabledDocSettings(defaultDoc),
                profile: {
                  backendCompanyId: onboarding.companyId,
                  backendBranchId: onboarding.branchId || null,
                },
                createdAt: nowIso,
              });

              if (companies.length === 0) {
                return { ...prev, companies: [makeBlankCompany()] };
              }

              const nextCompanies = companies.map((c, idx) => {
                if (idx !== 0) return c;
                const prevProfile = c?.profile && typeof c.profile === 'object' ? c.profile : {};
                return {
                  ...c,
                  name: onboarding.companyName || c.name,
                  docSettings: ensureDemoDisabledDocSettings(c?.docSettings),
                  profile: {
                    ...prevProfile,
                    backendCompanyId: onboarding.companyId,
                    backendBranchId: onboarding.branchId || prevProfile.backendBranchId || null,
                  },
                };
              });
              return { ...prev, companies: nextCompanies };
            });
          } else {
            const nextKey = getDbStorageKey();
            setDbStorageKey(nextKey);
            _setDb(() => loadDbFromStorage());
          }

          setIsAuthenticated(true);
        }}
      />
    );
  }

  if (hasBranchRestriction && !authCtx.loading && authCtx.data && allowedBranchIds.length === 0) {
    return (
      <div className="min-h-screen ui-sunken flex items-center justify-center p-6">
        <div className="max-w-lg w-full ui-surface border rounded-xl p-6">
          <div className="ui-t-sec">No locations assigned</div>
          <div className="text-sm ui-muted mt-2">
            Your user does not have access to any location. Ask an admin to assign locations to your user.
          </div>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={() => logout()}
              className="ui-btn ui-btn-danger"
            >
              Logout
            </button>
          </div>
          {authCtx.error ? <div className="mt-3 text-xs text-[rgb(var(--neg))]">{authCtx.error}</div> : null}
        </div>
      </div>
    );
  }

  return (
    /*
     * The shell is exactly one viewport tall and does not scroll. The header
     * and the navigation rail are therefore fixed by construction, and the
     * content column is the only thing that moves.
     *
     * Sticky was not enough: a sticky rail still travels with the page until
     * it reaches its offset, so it visibly slid up on every scroll. Owning the
     * viewport removes the travel rather than compensating for it.
     */
    <DocumentActivityContext.Provider value={{ db: dbForUser, companyId: currentCompany?.id }}>
    <div
      className="ui-app-shell flex flex-col overflow-hidden"
      style={{ backgroundColor: 'rgb(var(--app-bg))', '--books-rail-width': dedicatedWorkspaceMode ? '0rem' : selectedNavGroup?.key === 'reports' ? '19rem' : selectedNavGroup ? '16.25rem' : '4.5rem' }}
    >
      {/* Ambient brand light for the whole shell: fixed so it stays put while
          content scrolls, quiet so tables stay tables. The background colour
          itself is untouched — this paints over --app-bg, never replaces it. */}
      <div className="ui-ambient ui-ambient-quiet ui-ambient-fixed" aria-hidden="true" />
      <Toaster />
      <ResizableTables />
      {showOnboarding ? (
        <OnboardingWizard
          setDb={setDb}
          currentCompany={currentCompany}
          onDone={() => {
            // Persisted as well as dismissed. Setting only React state meant
            // the answer lasted until the next reload.
             markOnboardingSeen(currentCompany);
             setOnboardDismissed(true);
             setOnboardingRequested(false);
          }}
          onCreateInvoice={() => {
            setActive('invoices');
            setInvoiceEditor({ open: true, initial: null });
          }}
        />
      ) : null}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 ui-btn ui-btn-primary"
      >
        Skip to main content
      </a>

      <header
        /* Not inert behind the Features panel. The panel's scrim is measured
           from <main> and stops at the content edge, so the header is lit and
           unwashed — blocking it there produced a bar you could see, read and
           click with nothing happening. */
        className="books-topbar shrink-0 z-40"
      >
        <div className="books-bar-inner">
          <div className="books-brand">
            {!dedicatedWorkspaceMode && <button type="button" className="books-bar-button books-mobile-menu"
              onClick={() => setMobileNavOpen(true)} aria-label="Open navigation" aria-expanded={mobileNavOpen}>
              <Menu size={20} aria-hidden="true" />
            </button>}
            <button type="button" className="books-bar-button" aria-label="CLOR Books, home" onClick={() => setActive('dashboard')}><BooksLogo onDark className="books-bar-logo" /></button>
            <BooksAppDrawer company={activeOrgName} explore={Boolean(authCtx?.data?.explore)}
              code={activeCompanyCode} />
          </div>
          <div className="books-bar-search">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="books-search-trigger books-bar-button"
              aria-keyshortcuts="Meta+k Control+k"
            >
              <Search size={16} aria-hidden="true" className="shrink-0" />
              <span className="truncate">Search invoices, customers, items…</span>
              <kbd className="ui-kbd ms-auto shrink-0">⌘K</kbd>
            </button>
            {financialYearOptions.length ? <label className="books-header-year">
              <span>FY</span>
              <select
                value={displayedFinancialYear}
                onChange={(event) => {
                  const value = event.target.value;
                  setActiveFinancialYear(value);
                  localStorage.setItem('activeFinancialYear', value);
                  window.dispatchEvent(new CustomEvent('clor:financial-year-changed', { detail: { financialYear: value } }));
                }}
                className="ui-select !h-8 !min-h-8 !py-1 !px-2 w-[6.5rem] text-xs"
                aria-label="Financial year"
              >
                {financialYearOptions.map((year) => <option key={year} value={year}>{year}</option>)}
              </select>
            </label> : null}

          </div>

          <div className="books-bar-account">
            <div className="books-company" ref={orgMenuRef}>
                <button
                  type="button"
                  onClick={() => setOrgMenuOpen((v) => !v)}
                  className="books-company-trigger books-bar-button"
                  title={activeOrgName}
                  aria-label={`Switch company, ${activeOrgName}`}
                  aria-haspopup="menu"
                  aria-expanded={orgMenuOpen}
                >
                  <Building2 size={16} className="shrink-0" aria-hidden="true" /><span className="books-company-name truncate">{activeOrgName}</span>
                  <ChevronDown size={14} className="shrink-0" aria-hidden="true" />
                </button>

                {orgMenuOpen ? (
                  <div
                    role="menu"
                    className="books-company-menu absolute right-0 mt-2 rounded-lg overflow-hidden z-50 ui-card ui-in-pop"
                    style={{ boxShadow: 'var(--shadow-pop)', '--pop-origin': 'top right', width: 'max-content', minWidth: '12rem', maxWidth: 'min(32rem, calc(100vw - 7rem))' }}
                  >
                    <div className="books-company-menu-heading">Switch company
                      {organisationCode && <small aria-label="Organisation code">{organisationCode}</small>}
                    </div>
                    {availableOrgs.map((o) => {
                      const isActive = String(o.orgId) === String(activeOrgId);
                      return (
                        <button
                          key={o.orgId}
                          type="button"
                          role="menuitemradio"
                          aria-checked={isActive}
                          onClick={() => switchOrg(o.orgId)}
                          className="w-full text-left px-3 py-2.5 text-sm transition-colors hover:bg-[rgb(var(--surface-sunken))] flex items-center justify-between gap-2"
                          style={isActive ? { color: 'rgb(var(--accent))', fontWeight: 600 } : undefined}
                        >
                          <span className="min-w-0 break-words">{o.org?.name || o.orgId}</span>
                          {isActive ? <Check size={14} aria-hidden="true" /> : null}
                        </button>
                      );
                    })}
                    {canCreateCompany ? (
                      <div className="border-t ui-border-c p-1.5">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setOrgMenuOpen(false);
                            setCompaniesIntent('create');
                            setActive('companies');
                          }}
                          className="ui-btn ui-btn-ghost w-full !justify-start"
                        >
                          <Plus size={14} aria-hidden="true" /> Add company
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>

            <a href={helpUrl} target="_blank" rel="noopener" className="books-bar-button books-help-link"
              aria-label="Help and support (opens in a new tab)" title="Help and support">
              <CircleHelp size={18} aria-hidden="true" />
            </a>

            {/* Notifications: computed from the books, never invented. */}
            <div className="relative" ref={notifRef}>
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((v) => !v);
                  if (!notifOpen) markNotifsSeen();
                }}
                className="books-bar-button relative"
                aria-haspopup="menu"
                aria-expanded={notifOpen}
                aria-label={`Notifications, Books alerts${notifications.length ? `, ${notifications.length} item${notifications.length === 1 ? '' : 's'}` : ''}`}
              >
                <Bell size={16} aria-hidden="true" />
                {notifUnseen ? (
                  <span
                    className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full"
                    style={{ backgroundColor: 'rgb(var(--brand))' }}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
              {notifOpen ? (
                <div
                  role="menu"
                  className="ui-card ui-in-pop absolute right-0 top-full z-50 mt-2 w-80 overflow-hidden"
                  style={{ boxShadow: 'var(--shadow-pop)', '--pop-origin': 'top right' }}
                >
                  <div className="px-4 py-2.5" style={{ borderBottom: '1px solid rgb(var(--border))' }}>
                    <span className="ui-card-label" style={{ color: 'rgb(var(--fg))' }}>Books alerts</span>
                    <a role="menuitem" className="ui-link ml-3 text-sm" href={sharedInboxUrl}>Open shared Inbox</a>
                  </div>
                  {notifications.length === 0 ? (
                    <p className="ui-caption px-4 py-6 text-center">No Books alerts need attention.</p>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setNotifOpen(false);
                          setActive(n.target);
                        }}
                        className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[rgb(var(--surface-sunken))]"
                        style={{ borderBottom: '1px solid rgb(var(--border))' }}
                      >
                        <span
                          className="mt-1.5 h-2 w-2 flex-shrink-0 rounded-full"
                          style={{ backgroundColor: `rgb(var(--${n.tone}))` }}
                          aria-hidden="true"
                        />
                        <span>
                          <span className="block text-sm">{n.title}</span>
                          <span className="ui-caption">{n.body}</span>
                        </span>
                      </button>
                    ))
                  )}
                </div>
              ) : null}
            </div>

            <span className="sr-only">{activeLabel}</span>

            {/*
              Identity, top right, where people reach for it.

              The rail already carries an account menu at the bottom, and it
              stays — it is where somebody looking at navigation finds their
              own name. This one is the shortcut: a face in the corner, one
              click to the profile, and nothing else in it. Two doors to the
              same room is not duplication when the room is the one people ask
              for by two different names.
            */}
            <div className="relative shrink-0" ref={accountMenuRef}>
              <button
                type="button"
                onClick={() => setAccountMenuOpen((v) => !v)}
                className="block h-8 w-8 shrink-0 rounded-full overflow-hidden"
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
                aria-label={userAvatarUrl || !userInitials ? 'Your profile' : `${userInitials} · Your profile`}
      title={userEmail}
              >
                {userAvatarUrl ? (
                  <img
                    src={userAvatarUrl}
                    alt=""
                    width={32}
                    height={32}
                    className="h-8 w-8 rounded-full object-cover"
                    style={{ border: '1px solid rgb(var(--border))' }}
                  />
                ) : (
                  <span
                    className="h-8 w-8 rounded-full flex items-center justify-center text-xs font-medium"
                    style={{ backgroundColor: 'rgb(var(--accent-soft))', color: 'rgb(var(--brand-ink))' }}
                    aria-hidden="true"
                  >
                    {userInitials}
                  </span>
                )}
              </button>

              {accountMenuOpen ? (
                <div
                  role="menu"
                  className="ui-card ui-in-pop absolute right-0 top-full z-50 mt-2 w-[19rem] max-w-[calc(100vw-1rem)] overflow-hidden py-1"
                  style={{ boxShadow: 'var(--shadow-pop)', '--pop-origin': 'top right' }}
                >
                  <div className="flex items-center gap-3 px-3 py-2.5" style={{ borderBottom: '1px solid rgb(var(--border))' }}>
                    {userAvatarUrl ? (
                      <img
                        src={userAvatarUrl}
                        alt=""
                        width={36}
                        height={36}
                        className="h-9 w-9 rounded-full object-cover shrink-0"
                      />
                    ) : (
                      <span
                        className="h-9 w-9 rounded-full inline-flex items-center justify-center text-xs font-medium shrink-0"
                        style={{ backgroundColor: 'rgb(var(--accent-soft))', color: 'rgb(var(--brand-ink))' }}
                        aria-hidden="true"
                      >
                        {userInitials}
                      </span>
                    )}
                    <span className="min-w-0">
                      {userDisplayName ? (
                        <span className="block text-sm font-medium truncate">{userDisplayName}</span>
                      ) : null}
                      <span className="ui-caption block truncate">{userEmail}</span>
                    </span>
                  </div>

                  <div className="border-b px-3 py-2.5 ui-border-c">
                    <div role="tablist" aria-label="Account IDs" className="flex rounded-lg bg-[rgb(var(--surface-sunken))] p-0.5">
                      {[
                        ['user', 'User code'],
                        ['org', 'Organisation code'],
                      ].map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          role="tab"
                          aria-selected={accountIdTab === key}
                          onClick={() => setAccountIdTab(key)}
                          className={`flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${accountIdTab === key ? 'bg-[rgb(var(--surface))] text-[rgb(var(--fg))] shadow-sm' : 'ui-muted hover:text-[rgb(var(--fg))]'}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div role="tabpanel" className="mt-2 min-h-8 rounded-md bg-[rgb(var(--surface-sunken))] px-2.5 py-2 font-mono text-[11px] leading-4 break-all text-[rgb(var(--fg))]">
                      {(accountIdTab === 'user' ? userCode : organisationCode) || 'Unavailable'}
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setAccountDrawerOpen(true);
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors hover:bg-[rgb(var(--surface-sunken))]"
                  >
                    <UserRound size={16} aria-hidden="true" /> My account
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setActive('settings');
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors hover:bg-[rgb(var(--surface-sunken))]"
                  >
                    <Settings size={16} aria-hidden="true" /> Settings
                  </button>

                  {/* Row density had no other home once the rail menu went. */}
                  <div className="px-3 py-2" style={{ borderTop: '1px solid rgb(var(--border))' }}>
                    <span className="ui-t-label block mb-1.5" style={{ color: 'rgb(var(--fg-subtle))' }}>
                      Row density
                    </span>
                    <div
                      className="flex items-center rounded-lg p-0.5"
                      style={{ backgroundColor: 'rgb(var(--surface-sunken))' }}
                      role="group"
                      aria-label="Row density"
                    >
                      {[
                        { key: 'comfortable', label: 'Comfortable' },
                        { key: 'compact', label: 'Compact' },
                      ].map((d) => (
                        <button
                          key={d.key}
                          type="button"
                          onClick={() => setDensity(d.key)}
                          aria-pressed={density === d.key}
                          className="flex-1 min-w-0 h-7 rounded-lg text-xs font-medium transition-colors"
                          style={
                            density === d.key
                              ? { backgroundColor: 'rgb(var(--surface))', color: 'rgb(var(--fg))', boxShadow: 'var(--shadow-card)' }
                              : { color: 'rgb(var(--fg-muted))' }
                          }
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <a href={helpUrl} target="_blank" rel="noopener" role="menuitem" onClick={() => setAccountMenuOpen(false)}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors hover:bg-[rgb(var(--surface-sunken))]">
                    <CircleHelp size={16} aria-hidden="true" /> Help and support <span className="sr-only">(opens in a new tab)</span>
                  </a>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      logout();
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm transition-colors hover:bg-[rgb(var(--surface-sunken))]"
                    style={{ borderTop: '1px solid rgb(var(--border))' }}
                  >
                    <LogOut size={16} aria-hidden="true" /> Sign out
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </header>

      {/*
        The verify-email strip used to sit here, above every screen, for as
        long as the address stayed unconfirmed. A permanent banner is not a
        prompt — it becomes part of the furniture within a day and then costs
        every screen a row of height forever.

        `resendVerification` is still wired; the prompt belongs in the account
        menu, where it can be acted on once rather than ignored daily.
      */}

      <div className="w-full flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {mobileNavOpen ? (
          <div
            className="fixed inset-0 md:hidden"
            style={{ backgroundColor: 'rgb(0 0 0 / 0.45)', zIndex: 'var(--z-drawer)' }}
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
        ) : null}
        {!dedicatedWorkspaceMode ? <aside
          ref={appNavRef}
          /*
           * Operable while the Features panel is open, deliberately.
           *
           * It used to be inert, on the theory that the rail should not
           * navigate out from under an open panel. In practice the panel is a
           * tool, not a modal: it covers the content area and the rail stays
           * fully lit beside it, so a rail that ignores clicks reads as a
           * broken app rather than as a protected one. Clicking any
           * destination now puts the panel away and goes there, in one click.
           */
          className={`books-nav-rail shrink-0 ${
            mobileNavOpen
              ? 'ui-rail-drawer max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:w-72 max-md:overflow-y-auto max-md:p-2 max-md:ui-in-left'
              : 'max-md:hidden'
          } md:block`}
        >
          <nav
            aria-label="Main"
            /* Height, not max-height: the account block is pinned to the foot
               of the rail, and a content-sized rail leaves it floating in the
               middle of the screen with nothing under it. */
            className="ui-rail app-nav-shell md:h-full flex flex-col min-h-0"
          >
            <div className="app-nav-layout min-h-0 flex-1">
              <div className="app-nav-modules min-h-0 overflow-y-auto" aria-label="Modules">
                {visibleNav.map((entry) => {
                  const Icon = entry.icon;
                  const reportKeys = new Set(['reports', 'trialBalance', 'profitLoss', 'balanceSheet', 'cashFlow', 'gstr1', 'gstr3b', 'salesReports']);
                  const isSelected = entry.type === 'group'
                    ? selectedNavGroup?.key === entry.key
                    : active === entry.key || (entry.key === 'reports' && reportKeys.has(active));
                  const isFeatures = entry.key === 'features';
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      className="app-nav-module ui-nav-item"
                      data-level="module"
                      data-tone={entry.tone}
                      data-active={isSelected || undefined}
                      aria-current={isSelected && entry.type !== 'group' ? 'page' : undefined}
                      aria-expanded={entry.type === 'group' ? Boolean(selectedNavGroup?.key === entry.key) : isFeatures ? featuresOpen : undefined}
                      title={entry.label}
                      onClick={(event) => {
                        if (entry.type === 'group') {
                          setFeaturesOpen(false);
                          setOpenGroups({ [entry.key]: true });
                        } else {
                          setOpenGroups({});
                          if (isFeatures) handleFeaturesNavigation(event.currentTarget);
                          else goTo(entry.key);
                        }
                      }}
                    >
                      <BooksIcon name={entry.key} size={21} fallback={Icon} weight={entry.ph ? 'fill' : undefined} />
                      <span>{entry.label}</span>
                    </button>
                  );
                })}
              </div>
              {selectedNavGroup ? (
                <div className="app-nav-sections min-h-0 overflow-y-auto" data-section={selectedNavGroup.key} aria-label={`${selectedNavGroup.label} sections`}>
                  <div className="app-nav-section-title"><span>{selectedNavGroup.label}</span><button type="button" className="app-nav-section-close ui-icon-btn" aria-label="Close sidebar" title="Close sidebar" onClick={() => setOpenGroups({})}><X size={15} aria-hidden="true" /></button></div>
                  {selectedNavGroup.items
                    .filter((item) => !item.sub || active === item.sub || active?.startsWith(item.sub + '_'))
                    .map((item) => {
                    if (item.type === 'subgroup') return <div key={`sub-${item.label}`} className="app-nav-section-heading ui-t-label">{item.label}</div>;
                    if (item.sub) {
                      const isActive = active === item.key;
                      return (
                        <button key={item.key} type="button" onClick={() => goTo(item.key)}
                          className="app-nav-section-item ui-nav-item is-sub-item"
                          data-tone={selectedNavGroup.tone}
                          data-active={isActive || undefined}
                          aria-current={isActive ? 'page' : undefined}>
                          <span className="min-w-0 truncate">{item.label}</span>
                        </button>
                      );
                    }
                    const Icon = item.icon;
                    const isFeatures = item.key === 'features';
                    const isActive = active === item.key;
                    const state = typeof item.state === 'function' ? item.state() : item.state;
                    return (
                      <button key={item.key} type="button" onClick={(event) => {
                        if (item.reportBucket || item.reportItem) {
                          setReportNavigation((previous) => ({ bucketKey: item.reportBucket || item.reportItem.bucketKey || 'sales', report: item.reportItem || null, seq: (previous?.seq || 0) + 1 }));
                          goTo('reports');
                        } else if (isFeatures) handleFeaturesNavigation(event.currentTarget);
                        else goTo(item.key);
                      }} className="app-nav-section-item ui-nav-item" data-tone={selectedNavGroup.tone} data-active={(isActive || (active === 'reports' && item.reportBucket === reportNavigation?.bucketKey && !reportNavigation?.report)) || undefined} aria-current={isActive ? 'page' : undefined} aria-expanded={isFeatures ? featuresOpen : undefined}>
                        {Icon ? <Icon size={15} aria-hidden="true" /> : null}
                        <span className={selectedNavGroup.key === 'reports' ? 'min-w-0 break-words leading-tight' : 'min-w-0 truncate'} title={item.label}>{item.label}</span>
                        {state ? <span className="ml-auto shrink-0 text-xs ui-subtle tabular-nums">{state}</span> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
            {/*
              The rail used to carry an account menu here, pinned to the bottom.
              It moved to the avatar in the top right — one identity control,
              where the sketch put it. Two doors to the same room turned out to
              be two things to keep in step for no gain.
            */}
          </nav>
        </aside> : null}

        {paletteOpen ? (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          items={paletteItems}
          searchRecords={(q) => searchRecords(recordIndex, q)}
          onSelect={(item) => {
            if (item.key === 'booksHelp') {
              window.open(helpUrl, '_blank', 'noopener');
              return;
            }
            // A record hands its number to the list it opens, so the screen
            // arrives filtered to the thing that was picked rather than showing
            // eighty-eight rows and leaving the user to find it again.
            if (item.key === 'features') {
              handleFeaturesNavigation();
              return;
            }
            if (item.screen) {
              setSearchSeed(item.screen, item.seed);
              setActive(item.screen);
              return;
            }
            setActive(item.key);
          }}
        />
        ) : null}

        <main
          id="main-content"
          key={active}
          inert={featuresOpen || undefined}
          className={`min-w-0 flex-1 ui-content overflow-y-auto overflow-x-hidden min-h-0 ${
            active === 'invoices' && invoiceEditor.open ? 'px-1 py-0' : 'p-0'
          }`}
          /*
           * Two fixes, because the two families of scrollbar break this
           * differently.
           *
           * Overlay scrollbars — macOS, and most touch devices — take no
           * layout width at all and are painted *over* the content, so the
           * primary action in the top right ended up half under the bar. Only
           * padding clears that, and it has to survive the bar widening on
           * hover, which is why it is 16px rather than 4.
           *
           * Classic scrollbars — Windows, most Linux — do take width, and
           * without a reserved gutter the whole page jolts sideways the moment
           * content grows past one viewport. scrollbar-gutter holds the track
           * open whether or not the bar is showing.
           */
          style={{ scrollbarGutter: 'stable' }}
        >
          {/*
            A failed warehouse load used to be silent: the dropdown was simply
            empty, which reads as "no warehouses configured" when the truth may
            be an expired session or a server that is down. Branch errors were
            already surfaced; this is the warehouse counterpart.
          */}
          {/* One bar rather than an onBack prop threaded into four components
              that do not otherwise need one. */}
          {returnTo && returnTo.to === active && !(active === 'receipts' && receiptEditor.open) ? (
            <div className="mb-3">
              {/* Named after where it actually goes. It always said "Back to
                  Home" whatever screen sent you here, so the one control that
                  exists to undo a jump did not say what it would undo. */}
              <button
                type="button"
                onClick={() => {
                  setActive(returnTo.from);
                  setReturnTo(null);
                }}
                className="ui-btn ui-btn-ghost ui-btn-sm"
              >
                <ArrowLeft size={16} aria-hidden="true" /> Back to {screenLabel(returnTo.from)}
              </button>
            </div>
          ) : null}

          {warehousesError ? (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-[rgb(var(--neg)/0.35)] bg-[rgb(var(--neg-soft))] px-4 py-3 text-sm text-[rgb(var(--neg))]">
              <span>Could not load warehouses: {warehousesError}</span>
              <button type="button" className="ui-btn ui-btn-sm" onClick={reloadWarehouses}>Retry</button>
            </div>
          ) : null}
          {dedicatedMasterDataMode || isSettingsKey(active) ? (
            <div className="embedded-configuration-page">
              <Suspense fallback={<SkeletonStats count={4} />}>{page}</Suspense>
            </div>
          ) : (
            <Suspense fallback={<SkeletonStats count={4} />}>{page}</Suspense>
          )}
        </main>
      </div>

      <Drawer
        open={accountDrawerOpen}
        onClose={() => setAccountDrawerOpen(false)}
        title="My account"
        description="Your profile and access details"
        widthClass="w-[min(36rem,100vw)]"
      >
        <ProfileSettings embedded />
      </Drawer>

      <FeaturesPanel
        open={featuresOpen}
        onClose={() => setFeaturesOpen(false)}
        onNavigate={(key) => {
          setFeaturesOpen(false);
          setActive(key);
        }}
        currentCompany={currentCompany}
        setDb={setDb}
        returnFocusRef={featuresTriggerRef}
      />

      {modal.content && (
        <Modal
          onClose={() => openModal(null)}
          title={modal.title}
          maxWidthClass={modal.maxWidthClass}
          headerActions={modal.headerActions}
          showCloseIcon={modal.showCloseIcon}
        >
          {modal.content}
        </Modal>
      )}

      <ShortcutSheet open={shortcutSheet.open} onClose={() => shortcutSheet.setOpen(false)} />
    </div>
    </DocumentActivityContext.Provider>
  );
};

/**
 * The permission set is fetched once per session and shared by the whole shell.
 * `enabled` keeps the request from firing before there is a token and an org to
 * ask about, and the session key remounts the provider when either changes.
 */
/** The token in `?share=…`, if this is somebody following a shared link. */
const shareTokenFromUrl = () => {
  try {
    return String(new URLSearchParams(window.location.search).get('share') || '').trim();
  } catch {
    return '';
  }
};

const App = () => {
  /*
   * A shared invoice is answered before anything else in the application.
   *
   * The person following the link is the customer being chased for payment.
   * They have no account here, so the providers below — which fetch
   * permissions and features for a session — must not run at all, and a stale
   * session in that browser must not turn their read-only copy into a signed-in
   * view of somebody's books.
   */
  const shareToken = useMemo(() => shareTokenFromUrl(), []);
  if (shareToken) {
    return (
      <Suspense fallback={null}>
        <SharedInvoice token={shareToken} />
      </Suspense>
    );
  }

  return <AuthedApp />;
};

const AuthedApp = () => {
  const [sessionKey, setSessionKey] = useState(() => {
    const token = String(localStorage.getItem('token') || '').trim();
    const org = String(localStorage.getItem('activeOrgId') || '').trim();
    const branch = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
    const warehouse = String(localStorage.getItem('activeWarehouseId') || '').trim();
    return `${token ? 'auth' : 'anon'}:${org}:${branch}:${warehouse}`;
  });

  const [restoreError, setRestoreError] = useState('');
  const [restoringCompany, setRestoringCompany] = useState(() => sessionKey.startsWith('auth:')
    || Boolean(booksCompanyCode(window.location.pathname))
    || /\/signin\/?$/.test(window.location.pathname));

  useEffect(() => {
    if (!restoringCompany) return;
    let cancelled = false;
    const restoreCompany = async () => {
      try {
        const code = booksCompanyCode(window.location.pathname);
        const requestedOrgId = new URLSearchParams(window.location.search).get('booksCompany');
        let context = await getMyAuthContext();
        const target = resolveBooksOrg(context, code, requestedOrgId);
        if (target && target !== context.activeOrgId) {
          context = await getMyAuthContext(target);
          if (context.activeOrgId !== target) throw new Error('Could not open the selected company.');
        }
        if (cancelled || !localStorage.getItem('token')) return;
        if (context.user?.accountId) localStorage.setItem('accountId', context.user.accountId);
        if (context.user?.email) localStorage.setItem('userEmail', context.user.email);
        const { org, branch, warehouse } = restoreBooksCompanyContext(context, localStorage, code, requestedOrgId);
        setSessionKey(`auth:${org}:${branch}:${warehouse}`);
      } catch (error) {
        if (!cancelled && (booksCompanyCode(window.location.pathname) || new URLSearchParams(window.location.search).has('booksCompany')) && localStorage.getItem('token')) setRestoreError(error.message);
      } finally {
        if (!cancelled) setRestoringCompany(false);
      }
    };
    restoreCompany();
    return () => { cancelled = true; };
  }, [restoringCompany]);

  useEffect(() => {
    // Login and org switching both happen through localStorage in this app, so
    // poll cheaply rather than threading a callback through every call site.
    const id = setInterval(() => {
      const token = String(localStorage.getItem('token') || '').trim();
      const org = String(localStorage.getItem('activeOrgId') || '').trim();
      const branch = String(localStorage.getItem('activeBranchId') || localStorage.getItem('branchId') || '').trim();
      const warehouse = String(localStorage.getItem('activeWarehouseId') || '').trim();
      const next = `${token ? 'auth' : 'anon'}:${org}:${branch}:${warehouse}`;
      setSessionKey((prev) => (prev === next ? prev : next));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const [authState, orgId, branchId] = sessionKey.split(':');
  const hasSession = sessionKey.startsWith('auth:') && Boolean(orgId);
  const canLoadFeatures = hasSession && Boolean(branchId);
  const identityKey = `${authState}:${orgId}`;

  if (restoreError) return <div className="p-4" role="alert">{restoreError} <a className="ui-link" href="/">Open Books</a></div>;
  if (restoringCompany) return <ListSkeleton label="Loading Books…" />;

  return (
    <PermissionProvider key={identityKey} reloadKey={sessionKey} enabled={Boolean(hasSession)}>
      <FeatureProvider key={`f:${identityKey}`} reloadKey={sessionKey} enabled={canLoadFeatures}>
        <AppShell />
      </FeatureProvider>
    </PermissionProvider>
  );
};

export default App;
