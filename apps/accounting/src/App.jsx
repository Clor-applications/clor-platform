import { payrollForLocation } from '@ui/utils/bookJournals';
import InventoryModule from './features/inventory/InventoryModule';
import './books.css';
import CostProfitCentres from './features/accounting/CostProfitCentres';
import CostCentreReports from './features/accounting/CostCentreReports';
import DimensionReport from './features/accounting/DimensionReport';
import StockAdjustments from './features/inventory/StockAdjustments';
import { notify, confirmDialog } from '@ui/components/ui/notify';
import { useServerDocSync } from '@ui/hooks/useServerDocSync';
import useTdsSync from './features/tds/useTdsSync';
import { reconcileExpenseTdsTransactions } from './features/tds/expenseReconciliation';
import useStockSync from './features/inventory/useStockSync';
import { useCompanyFromServer } from '@ui/hooks/useCompanyFromServer';
import Toaster from '@ui/components/ui/Toaster';
import ResizableTables from '@ui/components/ResizableTables';
import { ensureBranchAccounts } from './features/inventory/branchAccounts';
import { getPeriodLockPolicy } from './api/periodLock';
import { listCustomers, listVendors } from '@ui/api/masters';
import { reconcilePartyCodes } from '@ui/utils/partyCodeSync';
import { isCompanyGstEnabled, isCompanyTaxEnabled } from '@ui/utils/gst';
import { computeInventorySummaryByItemId, isStockItem } from '@ui/utils/inventory';
import { Suspense, lazy, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClorMark } from '@ui/components/brand';
import { ArrowLeft, ArrowLeftRight, BadgePercent, BarChart3, Boxes, Building2, Check, ChevronDown, ClipboardList, FileStack, FileText, Landmark, ListChecks, LogOut, NotebookPen, Package, PanelLeftOpen, Plus, Receipt, RefreshCw, Search, Settings, ShoppingCart, SlidersHorizontal, Tags, Truck, UserRound, Users, X } from 'lucide-react';
/* Duotone icons for the module rail — the two-tone fill is what reads as a
   "coloured icon" rather than a tinted outline. Leaf items stay lucide, tinted
   with their module colour, so the two sets never mix at the same level. */
/* Module icons: Lucide, the concept map's glyphs (redesign §7): sales file-text, purchases receipt, journal book-open, approvals check-check. */
/* Books' rail modules draw in the platform's navigation emoji (Fluent Emoji flat, owner 15 Nov 2026);
   the screens inside each module keep their line icons, so Books' panels and lists are unchanged. */
import { emoji } from '@ui/components/ui/emoji';
import ScreenErrorBoundary, { ThrowError } from './components/ScreenErrorBoundary';
import { panelIcon } from './navPanelEmoji';
import Modal from '@ui/components/ui/Modal';
import { getDefaultDocSettings, initEmptyDB, normalizeDB } from './data/db';
import { addInventoryReportSamples, addSampleScenario } from './data/sampleScenario';
import InvoiceTemplateDesigner from './features/settings/InvoiceTemplateDesigner';
import NumberingDesigner from './features/settings/NumberingSeriesDesigner';
import { formatMoney, rememberCompanyDisplaySettings, round2 } from '@ui/utils/money';

import {
  PaymentsTransactionsList,
  ReceiptsTransactionsList,
} from './features/payments/TransactionsList';
import RecordReceiptForm from './features/payments/RecordReceiptForm';
import RecordDisbursementForm from './features/payments/RecordDisbursementForm';
import { cashBankIndex } from './features/cashBank/transactions';

/* Static, not lazy: the sales module imports it statically, so it is in the
   main chunk either way and `lazy` only earned a build warning. */
import InvoicePreview from './features/sales/InvoicePreview';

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
  'balanceSheet',
  'cashBankImport',
  'cashFlow',
  'companyProfile',
  'costCenters',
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
  /* The same screen under the name the reports hub now offers it by: the
     ledger's own trial balance, and the general ledger it walks. A key the
     switch renders but nothing registers is a screen no saved link opens. */
  'generalLedger',
  'mdm',
  'msmeCompliance',
  'paymentsExpense',
  'profitLoss',
  'dimensionReport',
  'centreSummary',
  'centrePnl',
  'salesBySalesman',
  'salesReports',
  'settingsNumbering',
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
  costCenters: ['costCenters'],
  dimensionReport: ['costCenters'],
  centreSummary: ['costCenters'],
  centrePnl: ['costCenters'],
  discountRules: ['discountRules'],
  inventoryOverview: ['inventory'],
  paymentsExpense: ['expenses'],
  salesBySalesman: ['salesmen'],
  stockAdjustment: ['inventory'],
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
import { SettingsWarehouses } from './features/admin/SettingsWarehouses';
import { createWarehouse, listWarehouses } from './api/admin';
import { listBranches } from './api/admin';
import { getMyAuthContext } from './api/auth';
import { PageHeader, SkeletonStats } from '@ui/components/ui/Primitives';
import { PermissionProvider } from '@ui/permissions/PermissionContext';
import { WriteGuard } from '@ui/permissions/WriteGuard';
import { usePermissions } from '@ui/permissions/usePermissions';
import SettingsHub from './features/settings/SettingsHub';
import MovedToCompanyAdmin from '@ui/company/OpenInCompanyAdmin';
import MasterDataWorkspace, { MASTER_DATA_KEYS } from './features/masters/MasterDataWorkspace';
import { TcsRatesMaster } from './features/masters/TaxRateMaster';
import { isSettingsKey, isSettingsRoute, settingFor, settingsBackTarget, visibleCategories, visibleSettings } from './features/settings/settingsRegistry';
import FeaturesPage from './features/features/FeaturesPage';
import FeaturesPanel from './features/features/FeaturesPanel';
import { featuresPresentationFor } from './features/features/featuresPresentation';
import PosPaymentAccounts from './features/admin/PosPaymentAccounts';
import ModulePicker from './features/settings/ModulePicker';


import TermsSettings from './features/settings/TermsSettings';
import InvoiceFieldSettings from './features/settings/InvoiceFieldSettings';
import ItemForm from './features/masters/ItemForm';
import EmailSettings from './features/settings/EmailSettings';
import ProfileSettings from './features/settings/ProfileSettings';
import NumberingSettings from './features/settings/NumberingSettings';
import CodeNumberingSettings from './features/settings/CodeNumberingSettings';
import CurrencySettings from './features/settings/CurrencySettings';
const BatchSerialManager = lazy(() => import('./features/inventory/BatchSerialManager'));
const PriceLists = lazy(() => import('./features/pricing/PriceLists'));
const Salesmen = lazy(() => import('./features/sales/Salesmen'));
const DeliveryChallans = lazy(() => import('./features/sales/DeliveryChallans'));
const PosScreen = lazy(() => import('./features/sales/PosScreen'));
const DiscountRules = lazy(() => import('./features/sales/DiscountRules'));
const SalesOrders = lazy(() => import('./features/sales/SalesOrders'));

const BatchStock = lazy(() => import('./features/inventory/BatchStock'));

const PaymentReminders = lazy(() => import('./features/sales/PaymentReminders'));
const TallyExport = lazy(() => import('./features/reports/TallyExport'));
const ReorderAlerts = lazy(() => import('./features/inventory/ReorderAlerts'));
const TdsTcsReport = lazy(() => import('./features/reports/TdsTcsReport'));
const SalesBySalesman = lazy(() => import('./features/reports/SalesBySalesman'));
const FixedAssets = lazy(() => import('./features/accounting/FixedAssets'));
const YearEndClose = lazy(() => import('./features/accounting/YearEndClose'));
const PeriodLockSettings = lazy(() => import('./features/settings/PeriodLockSettings'));
const SharedInvoice = lazy(() => import('./features/sales/SharedInvoice'));
const BankReconciliation = lazy(() => import('./features/cashBank/BankReconciliation'));
const BankCashAccounts = lazy(() => import('./features/cashBank/BankCashAccounts'));
const CashBankTransactions = lazy(() => import('./features/cashBank/CashBankTransactions'));
const TdsModule = lazy(() => import('./features/tds/TdsModule'));
const TdsChallanForm = lazy(() => import('./features/tds/ChallanForm'));
const TdsSettings = lazy(() => import('./features/tds/TdsSettings'));
const ContraForm = lazy(() => import('./features/cashBank/ContraForm'));
const RecurringInvoices = lazy(() => import('./features/sales/RecurringInvoices'));
const ImportCenter = lazy(() => import('./features/data/ImportCenter'));
import DashboardOverview from './features/dashboard/DashboardOverview';

/* Lazily loaded chart primitives for module overviews — same chunk the main
   dashboard pulls, so navigating between them costs one fetch total. */
const LazyPeriodBars = lazy(() => import('@ui/components/charts/CircularCharts').then((m) => ({ default: m.PeriodBars })));
const LazyCompositionPie = lazy(() => import('@ui/components/charts/CircularCharts').then((m) => ({ default: m.CompositionPie })));
const ModuleChartFallback = ({ height = 220 }) => (
  <div className="ui-skel w-full" style={{ height, borderRadius: 'var(--radius)' }} aria-hidden="true" />
);
import PurchaseOverview from './features/purchase/PurchaseOverview';
import CustomersList from './features/crm/CustomersList';
import JournalEntriesList from './features/accounting/JournalEntriesList';
import VendorsList from './features/crm/VendorsList';
import CompanyGroups from './features/companies/CompanyGroups';
import CommandPalette from '@ui/components/ui/CommandPalette';
import { buildRecordIndex, searchRecords } from '@ui/utils/searchIndex';
import { setSearchSeed } from '@ui/utils/searchSeed';
import { useGlobalShortcuts } from '@ui/components/ui/useGlobalShortcuts';
import { useFitToViewport } from '@ui/components/ui/useFitToViewport';
import { useListKeys } from '@ui/components/ui/useListKeys';
import PageRecovery from '@ui/components/ui/PageRecovery';
import { usePageTransition } from '@ui/components/ui/usePageTransition';
import { useScreenUrl } from '@ui/components/ui/useScreenUrl';
import ShortcutSheet, { useShortcutSheet } from '@ui/components/ui/ShortcutSheet';
import { useCommandPalette } from '@ui/components/ui/useCommandPalette';
import SalesOverview from './features/sales/SalesOverview';
import GovernanceSettings from './features/admin/GovernanceSettings';
import ApprovalsInbox from './features/approvals/ApprovalsInbox';
import ApprovalSettings from './features/approvals/ApprovalSettings';
import LedgerTrialBalance from './features/reports/LedgerTrialBalance';
import TrialBalanceReport from './features/reports/TrialBalanceReport';
import ProfitLossReport from './features/reports/ProfitLossReport';
import BalanceSheetReport from './features/reports/BalanceSheetReport';
import CashFlowReport from './features/reports/CashFlowReport';
import { FeatureProvider } from '@ui/permissions/FeatureProvider';
import { useFeatures } from '@ui/permissions/useFeatures';
import { useTheme } from '@ui/components/ui/useTheme';
import { useDensity } from '@ui/components/ui/useDensity';
import { onPlatformContextChange, orgId as platformOrgId, requestSwitchCompany, selectBranch, selectWarehouse, selectedBranchId, selectedWarehouseId, companyStorageKey } from '@platform/context';
import { logout as platformLogout } from '@platform/auth';
import { registerLedgerForm } from './components/pickers/ledgerFormRegistry';
import { useDismissable } from '@ui/components/ui/useDismissable';
import { clearBooksReportLocation, isBooksReportLocation } from './features/reports/reportLocation';
const ReportsWorkspace = lazy(() => import('./features/reports/ReportsWorkspace'));
import { ExpensesList, ExpenseForm, JournalEntryForm } from './features/expenses/ExpenseScreens';
import { normalizeId, ChartAccountForm } from './appShared';
import { ItemsList, ChartOfAccounts, UomsList, ItemCategoriesList, GstRatesList } from './features/masters/AccountingMasters';
import { LedgerView } from './features/reports/FinancialStatements';
import { GstComplianceWorkspace, MsmeComplianceWorkspace } from './features/gst/GstCompliance';
import { DocTemplateSettings, CompanyProfile, SettingsView } from './features/settings/AccountingSettingsView';
import { resolveServerOrgId } from './appShared';

const NavDashboard = emoji('house');
const NavSales = emoji('money-bag');
const NavPurchases = emoji('shopping-bags');
const NavExpenses = emoji('purse');
const NavBank = emoji('bank');
const NavInventory = emoji('package');
const NavJournal = emoji('notebook');
const NavApprovals = emoji('check-mark-button');
const NavTaxes = emoji('ledger');
const NavReports = emoji('bar-chart');
const NavMaster = emoji('card-file-box');
const NavFeatures = emoji('puzzle-piece');
const NavSettings = emoji('gear');

/* Accounts › Trial Balance (`financials`): the account-by-account balance list.
   The 15 Nov Books port dropped this component but kept the screen, so the
   screen threw "TrialBalance is not defined". */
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
      {/* A page title like every other screen's, so the heading does not sit against the panel edge. */}
      <PageHeader title="Trial Balance" description="Every account's balance as on today. Open an account to see its ledger." />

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

const FALLBACK_COMPANY = { id: 1, name: 'Accounting', currency: 'INR' };

// Screens the Reports module lights in the rail while one of them is open.
const REPORT_SCREENS = new Set(['dimensionReport', 'centreSummary', 'centrePnl', 'reports', 'trialBalance', 'profitLoss', 'balanceSheet', 'cashFlow', 'gstr1', 'gstr3b', 'salesReports']);
export { SettingsView };
export { LegacyGstr1Report } from './features/gst/GstCompliance';
export { ExpensesList, ExpenseForm, JournalEntryForm, ChartAccountForm };
/**
 * Settings keys that used to open Accounting's own copies of the company's
 * administration — users, roles, sign-in, branches, the account. They live in
 * Workspace now (ADR-010); a bookmark, a notification or a habit that
 * still opens one is taken to the same page there. [title, Workspace screen]
 */
const COMPANY_ADMIN_REDIRECTS = {
  settingsBranches: ['Branches', 'branches'],
  settingsUsers: ['Users', 'users'],
  settingsRoles: ['Roles', 'roles'],
  settingsPermissions: ['Permissions', 'permissions'],
  settingsSecurity: ['Login & security', 'security'],
  settingsAudit: ['Audit trail', 'audit'],
  settingsAccount: ['Account & plan', 'account'],
  settingsBilling: ['Billing', 'billing'],
  settingsDataBackup: ['Data export', 'export'],
  settingsSso: ['Single sign-on', 'sso'],
};



/** Sentinel value for the "create one" entry inside the ledger picker. */
const NEW_LEDGER_OPTION = '__new_ledger__';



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


registerLedgerForm(ChartAccountForm);


const AccountingOverview = () => {
  return (
    <div className="ui-surface rounded-xl shadow-sm p-6 border">
      <h3 className="ui-t-sec mb-4">Accounting Module</h3>
      <p className="ui-muted">Select a sub-module from the sidebar</p>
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
const ReportsOverview = ({ db, currentCompany, onNavigate, onExit, isEnabled, canView, branches = [], warehouses = [], defaultBranchId = '', defaultWarehouseId = '', onLoadSamples, onLoadInventorySamples, navigation }) => (
  <ReportsWorkspace
    persistLocation
    navigation={navigation}
    db={db}
    currentCompany={currentCompany}
    onNavigate={onNavigate}
    onExit={onExit}
    isEnabled={isEnabled}
    canView={canView}
    onLoadSamples={onLoadSamples}
    onLoadInventorySamples={onLoadInventorySamples}
    branches={branches}
    warehouses={warehouses}
    defaultBranchId={defaultBranchId}
    defaultWarehouseId={defaultWarehouseId}
  />
);


const MdmOverview = () => {
  return (
    <div className="ui-surface rounded-xl shadow-sm p-6 border">
      <h3 className="ui-t-sec mb-2">Master Data (MDM)</h3>
      <p className="ui-muted">Choose a master from Master Data navigation</p>
    </div>
  );
};


const DocNumberingSettings = (props) => <NumberingDesigner key={props.currentCompany?.id || 'numbering'} {...props} />;


const InvoiceTemplateSettings = (props) => <InvoiceTemplateDesigner key={props.currentCompany?.id || 'invoice-template'} {...props} />;


const AppShell = () => {
  const { can, loading: permsLoading, error: permsError } = usePermissions();
  const { isEnabled, loading: featuresLoading } = useFeatures();
  const branchesFeatureEnabled = isEnabled('branches');
  const warehousesFeatureEnabled = isEnabled('warehouses');
  /* Kept for the effect of mounting the hook — it is what applies the stored
     theme to the document. The switch itself is in the platform bar. */
  useTheme();
  const { density, set: setDensity } = useDensity();
  /*
   * The shell decides this, and it has already decided it — Accounting is not
   * rendered until somebody is signed in. What is left of the flag is the
   * switch that tells the effects below they may talk to the server.
   */
  const [isAuthenticated, setIsAuthenticated] = useState(true);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  /* The platform's bar leaves two places for Books' own controls (Shell.jsx). It is
     drawn before Books loads, so they are there on the first render or not at all. */
  const [platformBar] = useState(() => {
    if (typeof document === 'undefined') return null;
    const start = document.getElementById('ui-topbar-app-start');
    const end = document.getElementById('ui-topbar-app-end');
    return start && end ? { start, end } : null;
  });
  const accountMenuRef = useDismissable(accountMenuOpen, () => setAccountMenuOpen(false));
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
  /**
   * The books are on the server. This is the working copy in front of you.
   *
   * They used to be in localStorage as well, under `accountingDB:<org>`, and
   * that copy was authoritative for reads: the app loaded it on start, wrote
   * every change back to it, and hydrated from the server on top. Two records
   * of the same ledger, and the browser's won whatever the database said.
   *
   * It is a worse problem than a stale screen. A book edited in one browser
   * and reloaded in another showed different numbers, neither marked as
   * doubtful; the trial balance a person printed depended on which machine
   * they printed it from.
   *
   * So the copy is in memory only. Every screen still reads and writes `db` as
   * it always did, the writes still go to the API, and a reload re-reads the
   * books from PostgreSQL through useServerDocSync. Nothing to diverge,
   * because there is only one record.
   *
   * What this gives up is working offline, which was never really offered:
   * every write already required the server, and a failed one said so.
   */

  /* Books written by an earlier version are cleared out once, so a browser
     that has one does not carry it around unread for ever. */
  useEffect(() => {
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('accountingDB:')) localStorage.removeItem(key);
      }
    } catch {
      /* A browser that refuses storage has nothing stale to clear. */
    }
  }, []);

  /* The org this working copy belongs to. A change means a different company's
     books, so the copy is emptied and hydrated again rather than merged. */
  const [dbStorageKey, setDbStorageKey] = useState(() => String(platformOrgId() || ''));
  const [db, _setDb] = useState(() => normalizeDB(initEmptyDB()));

  const setDb = useCallback(
    (nextOrUpdater) => {
      _setDb((prev) => {
        const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
        /* An updater that changed nothing hands back the same object; keep it.
           Normalising it anyway made a new db on every call, so an effect that
           writes "only if something changed" (the expense TDS reconciliation)
           re-ran on its own write, forever. */
        if (next === prev) return prev;
        return normalizeDB(next);
      });
    },
    [_setDb]
  );

  useEffect(() => {
    setDb((prev) => normalizeDB(prev));
  }, [setDb]);

  /*
   * A different company is a different set of books, not a merge.
   *
   * The shell remounts this app when the company changes, so this is a
   * backstop rather than the usual path — but a working copy that survived a
   * switch would show one company's invoices under another's name.
   */
  useEffect(() => {
    const nextKey = String(platformOrgId() || '');
    if (nextKey === dbStorageKey) return;
    setDbStorageKey(nextKey);
    _setDb(normalizeDB(initEmptyDB()));
  }, [isAuthenticated, dbStorageKey]);

  useEffect(() => {
    if (!isAuthenticated) return;

    const orgId = String(platformOrgId() || '').trim();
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
       * Through the platform client, not a bare '/api/...': in production the
       * web app and the API are on different hosts, and a relative URL posts
       * to the web host, where nothing ends the session. The client also sends
       * credentials, so the HttpOnly refresh cookie reaches the server and is
       * cleared there.
       */
      await platformLogout();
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
    // The shell owns sign-in; without this it keeps the signed-in frame.
    window.dispatchEvent(new CustomEvent('auth:session-expired'));
  };

  // The Companies page can switch which company the whole product operates
  // on; first-in-list remains the fallback so existing single-company data
  // behaves exactly as before.
  const currentCompany =
    (db.companies || []).find((c) => c.id === db.activeCompanyId) ||
    (db.companies || [])[0] ||
    FALLBACK_COMPANY;

  /* Money and dates are formatted from the company's own settings (currency,
     decimal places, number and date format) by helpers that have no company
     in hand, so the active company's choices are kept where they can read them. */
  useEffect(() => {
    if (isAuthenticated && currentCompany?.profile?.backendCompanyId) rememberCompanyDisplaySettings(currentCompany);
  }, [isAuthenticated, currentCompany]);

  // Fresh browser, existing books: pull server documents into the local db.
  const [documentRefreshKey, setDocumentRefreshKey] = useState(0);
  useServerDocSync({ enabled: isAuthenticated, currentCompanyId: currentCompany?.id, setDb, refreshKey: documentRefreshKey });
  /* Customer and vendor codes are allotted by the server, so the working copy
     takes the server's codes whenever one of the two code features is on. */
  const partyCodesOrgId = String(platformOrgId() || '').trim();
  const customerCodesEnabled = isEnabled('customerCodes');
  const vendorCodesEnabled = isEnabled('vendorCodes');
  useEffect(() => {
    if (!isAuthenticated || !partyCodesOrgId || !currentCompany?.id || featuresLoading || (!customerCodesEnabled && !vendorCodesEnabled)) return;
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
      customerCodesEnabled ? allPages(listCustomers, 'customers') : Promise.resolve([]),
      vendorCodesEnabled ? allPages(listVendors, 'vendors') : Promise.resolve([]),
    ]).then(([customers, vendors]) => {
      if (!cancelled && String(platformOrgId() || '') === partyCodesOrgId) {
        setDb((previous) => reconcilePartyCodes(previous, currentCompany.id, customers, vendors));
      }
    }).catch(() => { /* local master data remains available offline */ });
    return () => { cancelled = true; };
  }, [isAuthenticated, partyCodesOrgId, currentCompany?.id, featuresLoading, customerCodesEnabled, vendorCodesEnabled, setDb]);
  /* The TDS compliance stores follow the same rule as every master: local
     is the working copy, the server is where every device meets. */
  useTdsSync(db, setDb, isAuthenticated ? currentCompany : null);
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
  // Stock adjustments and transfers, shared through the server like every other document.
  useStockSync(db, setDb, isAuthenticated ? currentCompany : null);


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
    const existing = String(selectedBranchId() || '').trim();
    if (existing) return;
    const fallback = currentCompany?.profile?.backendBranchId;
    if (fallback) {
      selectBranch(String(fallback));
      return;
    }

    // Some login flows don't provide backendBranchId but the backend still requires x-branch-id.
    // As a fallback, reuse the first selected dashboard branch (if any) so we can load branches/warehouses.
    try {
      const raw = String(localStorage.getItem(companyStorageKey('dashboardBranchIds')) || '').trim();
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const first = Array.isArray(parsed) ? normalizeId(parsed[0]) : '';
      if (!first) return;
      selectBranch(String(first));
    } catch {
      // ignore
    }
  }, [isAuthenticated, currentCompany?.profile?.backendBranchId]);

  const [activeWarehouseId, setActiveWarehouseId] = useState(() => String(selectedWarehouseId() || ''));
  const [activeBranchId, setActiveBranchId] = useState(() => String(selectedBranchId() || ''));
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
  // What the Companies screen should do on arrival: 'create' opens its form,
  // so "Add company" is one click rather than two screens.
  const [companiesIntent, setCompaniesIntent] = useState(null);

  const [authCtx, setAuthCtx] = useState({ loading: false, error: '', data: null });

  const activeOrgId = String(platformOrgId() || '').trim();
  const [warehousesReloadKey, setWarehousesReloadKey] = useState(0);
  const reloadWarehouses = useCallback(() => setWarehousesReloadKey((x) => x + 1), []);

  // Load allowed branches for the logged-in user (active org). Intentionally skips x-branch-id.
  useEffect(() => {
    if (!isAuthenticated) return;
    const orgId = String(platformOrgId() || '').trim();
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
  /* The period-lock policy is the server's; the working copy carries it so
     every form can refuse a locked date before the save is attempted. */
  useEffect(() => {
    if (!isAuthenticated || !activeOrgId || !currentCompany?.id) return;
    let live = true;
    getPeriodLockPolicy().then(({ policy }) => {
      if (!live || !policy) return;
      setDb((prev) => ({ ...prev, periodLockPolicies: [...(prev.periodLockPolicies || []).filter((row) => Number(row.companyId) !== Number(currentCompany.id)), { companyId: currentCompany.id, policy }] }));
    }).catch(() => {});
    return () => { live = false; };
  }, [isAuthenticated, activeOrgId, currentCompany?.id, setDb]);
  const userDisplayName =
    [meUser.firstName, meUser.lastName].filter(Boolean).join(' ').trim() || String(meUser.fullName || '').trim();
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
  /* Closed by a click anywhere else and by Escape — the second of which it did
     not have, so the company switcher was the one header menu the keyboard
     could not put away. */
  const orgMenuRef = useDismissable(orgMenuOpen, () => setOrgMenuOpen(false));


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
   * Switching company is the shell's act (A-27). This menu wrote its own
   * `activeOrgId` and reloaded — a second store the shell had stopped reading,
   * so once the shell's picker had been used it did nothing at all. It asks
   * the shell now, which changes the address and remounts this app for the
   * other company; each company keeps its own branch and warehouse.
   */
  const switchOrg = useCallback((nextOrgId) => {
    const target = String(nextOrgId || '').trim();
    setOrgMenuOpen(false);
    if (!target || target === String(platformOrgId() || '')) return;
    requestSwitchCompany(target);
  }, []);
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

    const existing = String(selectedBranchId() || '').trim();
    if (existing && allowedBranchIdSet.has(existing)) {
      if (String(activeBranchId || '') !== existing) setActiveBranchId(existing);
      return;
    }

    const firstAllowed = allowedBranchIds.length ? String(allowedBranchIds[0]) : '';
    if (!firstAllowed) {
      selectBranch('');
      setActiveBranchId('');
      return;
    }
    selectBranch(firstAllowed);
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
    // warehouse means every list is that warehouse's work; "All warehouses" is
    // the company-wide view. A document filed before warehouses existed has no
    // warehouse of its own, so it only shows in the company-wide view.
    const warehouseBranch = new Map(
      (Array.isArray(warehouses) ? warehouses : []).map((w) => [String(w?.id), String(w?.branchId || '')])
    );
    const inActiveScope = (row) => {
      if (!scoped) return true;
      const whId = String(row?.warehouseId || '').trim();
      const brId = String(row?.branchId || '').trim() || warehouseBranch.get(whId) || '';
      // Older records were filed before the app asked where they belonged.
      // Hiding them everywhere would lose them, so they stay visible.
      if (!whId && !brId) return true;
      if (activeWh) return whId ? whId === activeWh : brId === (warehouseBranch.get(activeWh) || '');
      return brId === activeBr;
    };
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

    const filterByWarehouse = (rows) => {
      const list = Array.isArray(rows) ? rows : [];
      return list.filter((r) => {
        if (Number(r?.companyId) !== Number(currentCompany?.id)) return true;
        if (!inActiveScope(r)) return false;
        if (!hasBranchRestriction) return true;
        const whId = String(r?.warehouseId || '').trim();
        if (!whId) return false;
        return allowedWarehouseIdSet.has(whId);
      });
    };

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

  const profitLossDbForUser = useMemo(() => {
    const report = { ...dbForUser };
    for (const collection of ['invoices', 'bills', 'expenses', 'creditNotes', 'debitNotes', 'journalEntries', 'stockAdjustments', 'stockTransfers']) {
      report[collection] = (db[collection] || []).filter(row => {
        if (Number(row.companyId) !== Number(currentCompany?.id)) return false;
        if (!hasBranchRestriction) return true;
        return allowedBranchIdSet.has(String(row.branchId || ''));
      });
    }
    return report;
  }, [db, dbForUser, currentCompany?.id, hasBranchRestriction, allowedBranchIdSet]);

  // A GST return is filed after its month ends, so March is filed in the next
  // year, and a credit note can correct an older invoice. The return screen
  // chooses its own year and is given every year this user can reach.
  const gstDbForUser = useMemo(() => ({ ...dbForAccess, branches: branchesForUser, warehouses: warehousesForUser }), [dbForAccess, branchesForUser, warehousesForUser]);

  // Inventory has its own branch, warehouse and period filters. Give it the
  // full company movement history; the location selector limits movements to
  // warehouses this user can access. The global active location would make a
  // newly selected branch appear empty before Inventory could filter it.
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

  /* Another app's shell may send someone straight to settings (?open=settings or a settings key); taken once, then forgotten from the address. */
  const [active, setActive] = useState(() => {
    if (isBooksReportLocation()) return 'reports';
    try {
      const open = String(new URLSearchParams(window.location.search).get('open') || '').trim();
      if (open === 'journalEntries') return open;
      if (open && (open === 'settings' || isSettingsKey(open) || ['invoices', 'bills', 'receipts', 'approvals', 'expenses'].includes(open))) {
        const url = new URL(window.location.href);
        url.searchParams.delete('open');
        window.history.replaceState(window.history.state, '', url);
        return open;
      }
    } catch {
      /* no address to read */
    }
    return 'dashboard';
  });
  const [reportNavigation, setReportNavigation] = useState(null);
  /* Settings screens open inside the Books shell (rail and screens panel), as in the Books build. */
  const dedicatedSettingsMode = false;
  const dedicatedReportsMode = active === 'reports';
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
  const dedicatedWorkspaceMode = dedicatedSettingsMode || dedicatedReportsMode || dedicatedMasterDataMode;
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
            /*
             * One trial balance, and it is the ledger's.
             *
             * There were two. `ledgerTrialBalance` asks the server, which is
             * where the books are; `trialBalance` added up balances held in
             * this browser's working copy. They agreed only while every entry
             * in the ledger had come from a document this browser knew about —
             * so the day payroll posted a salary journal from its own database,
             * the local one showed Salaries & Wages as empty and still called
             * itself balanced. A report that is confidently wrong is worse than
             * one that is missing.
             *
             * The local screen is still reachable at `trialBalance` for now,
             * and is not offered here.
             */
            { key: 'ledgerTrialBalance', label: 'Trial Balance' },
            { key: 'generalLedger', label: 'General Ledger' },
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
            { key: 'costCenters', label: 'Cost Centers' },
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
    if (active !== 'warehouseTransfers' && active !== 'branchTransfers') setStockTransferEditor({ open: false, initial: null, mode: null });
  }, [active, onSettingsDetour]);

  const navModel = useMemo(
    () => [
      { type: 'item', key: 'dashboard', label: 'Home', icon: NavDashboard, tone: 'dashboard' },
      {
        type: 'group',
        key: 'salesMenu',
        label: 'Sales',
        tone: 'sales',
        icon: NavSales,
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
        icon: NavPurchases,
        items: [
          { key: 'purchaseOverview', label: 'Overview', icon: BarChart3, perm: 'PURCHASE::Bills::VIEW' },
          { key: 'vendors', label: 'Vendors', icon: Truck, perm: 'MASTERS::Vendors::VIEW' },
          { key: 'bills', label: 'Bills', icon: FileStack, perm: 'PURCHASE::Bills::VIEW' },
          { key: 'expenses', label: 'Expenses', icon: NavExpenses, perm: 'EXPENSES::Expenses::VIEW', feature: 'expenses' },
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
        icon: NavBank,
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
        icon: NavInventory,
        items: [
          { key: 'inventory', label: 'Inventory', icon: Package, perm: 'INVENTORY::Stock Adjustment::VIEW', feature: 'inventory' },
          { key: 'warehouseTransfers', label: 'Warehouse Transfers', icon: Truck, perm: 'INVENTORY::Stock Transfer::VIEW', features: ['stockTransfers', 'warehouses'] },
          { key: 'branchTransfers', label: 'Branch Transfers', icon: Truck, perm: 'INVENTORY::Inter-branch transfer::VIEW', features: ['stockTransfers', 'branches'] },
          { key: 'batchSerial', label: 'Batches & Serials', icon: Boxes, perm: 'INVENTORY::Stock Adjustment::VIEW', feature: 'batchSerial' },
          { key: 'stockAdjustments', label: 'Stock Adjustments', icon: ClipboardList, perm: 'INVENTORY::Stock Adjustment::VIEW' },
          { key: 'batchStock', label: 'Batch Stock & Expiry', icon: Boxes, perm: 'INVENTORY::Stock Adjustment::VIEW', feature: 'batchExpiry' },
          { key: 'reorderAlerts', label: 'Reorder Alerts', icon: Package, perm: 'INVENTORY::Stock Adjustment::VIEW', feature: 'reorderAlerts' },
        ],
      },
      /*
       * Payroll sits between the money that goes out and the books it lands
       * in, which is where somebody looks for it. Setup is not here — salary
       * components, pay groups, periods and the statutory rates live under
       * Settings → Payroll, so the month-end path is Overview, Pay Runs, done.
       */
      { type: 'item', key: 'journalEntries', label: 'Manual Journals', icon: NavJournal, tone: 'journal', perm: 'ACCOUNTING::Journal Entries::VIEW' },
      {
        /* `approvals` stays the key for the inbox itself: the shell, the
           notification bell and saved links all open it by that name. */
        type: 'group', key: 'approvalsMenu', label: 'Approvals', icon: NavApprovals, tone: 'approvals', feature: 'approvals',
        items: [
          { key: 'approvalsOverview', label: 'Overview', icon: NavApprovals, perm: 'SETTINGS::Roles::VIEW', feature: 'approvals' },
          { key: 'approvals', label: 'My Approvals', icon: NavApprovals, feature: 'approvals' },
          { key: 'approvalsRequests', label: 'My Requests', icon: NavApprovals, feature: 'approvals' },
          { key: 'approvalsAll', label: 'All Approvals', icon: NavApprovals, perm: 'SETTINGS::Roles::VIEW', feature: 'approvals' },
          { key: 'settingsGovernance', label: 'Approval Workflows', icon: NavApprovals, perm: 'SETTINGS::Roles::VIEW' },
          { key: 'approvalSettings', label: 'Approval Settings', icon: NavApprovals, perm: 'SETTINGS::Roles::VIEW', feature: 'approvals' },
          { key: 'approvalsHistory', label: 'Approval History', icon: NavApprovals, perm: 'SETTINGS::Roles::VIEW', feature: 'approvals' },
        ],
      },
      {
        type: 'group',
        key: 'complianceMenu',
        label: 'Taxes',
        tone: 'reports',
        icon: NavTaxes,
        items: [
          { key: 'gstCompliance', label: 'GST', icon: BadgePercent, permAny: ['REPORTS::GSTR-1::VIEW', 'REPORTS::GSTR-3B::VIEW'] },
          { key: 'tds', label: 'TDS', icon: FileText },
          { key: 'msmeCompliance', label: 'MSME', icon: Building2, perm: 'MASTERS::Vendors::VIEW' },
        ],
      },
      { type: 'item', key: 'reports', label: 'Reports', icon: NavReports, tone: 'reports', permAny: ['REPORTS::Trial Balance::VIEW','REPORTS::Profit & Loss::VIEW','REPORTS::Balance Sheet::VIEW','REPORTS::Cash Flow::VIEW','REPORTS::Sales Reports::VIEW','REPORTS::GSTR-1::VIEW','REPORTS::GSTR-3B::VIEW'] },
      {
        type: 'item',
        key: 'mdm',
        label: 'Master Data',
        tone: 'masterdata',
        icon: NavMaster,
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
          { key: 'gstRates', label: 'GST Rates', icon: BadgePercent, enabled: isCompanyGstEnabled(currentCompany), perm: 'MASTERS::GST Rates::VIEW' },
          { key: 'tdsRates', label: 'TDS', icon: BadgePercent, enabled: isCompanyTaxEnabled(currentCompany, 'tds'), perm: 'MASTERS::GST Rates::VIEW' },
          { key: 'tcsRates', label: 'TCS Rates', icon: BadgePercent, enabled: isCompanyTaxEnabled(currentCompany, 'tcs'), perm: 'MASTERS::GST Rates::VIEW' },
          { type: 'subgroup', label: 'Documents' },
          { key: 'invoiceTemplates', label: 'Invoice Templates', icon: FileText, perm: 'SETTINGS::Document Templates::VIEW' },
          { key: 'docNumbering', label: 'Numbering', icon: Settings, perm: 'SETTINGS::Document Numbering::VIEW' },
          { key: 'codeNumbering', label: 'Code Numbering', icon: Settings, perm: 'SETTINGS::Company Profile::VIEW' },
          { key: 'settingsTerms', label: 'Terms & Conditions', icon: FileText, perm: 'SETTINGS::Document Templates::VIEW' },
        ],
      },
            /*
       * One entry, not a group of thirty-four.
       *
       * Expanded, Settings pushed every other module off the screen and became
       * something you scrolled rather than read. It opens its own workspace
       * now — a hub of six categories, each with its settings beside the page
       * they configure — so the rail stays a list of what the product does.
       */
      {
        /*
         * Not a child of Settings.
         *
         * Features answers "do we use this?"; Settings answers "how should it
         * behave?". Nesting the first inside the second made the question
         * findable only by someone who already knew the answer.
         */
        type: 'item',
        key: 'features',
        label: 'Features',
        icon: NavFeatures,
        tone: 'settings',
        perm: 'SETTINGS::Company Profile::VIEW',
      },
      /* Settings is a rail group, as in the Books build (zip, 14 Nov 2026): its screens sit in
         the screens panel under their category headings, the Books rail stays beside them, and
         opening Settings lands on its first screen instead of a page that only lists them. */
      {
        type: 'group', key: 'settings', label: 'Settings', icon: NavSettings, tone: 'settings',
        perm: 'SETTINGS::Company Profile::VIEW',
        items: visibleCategories({ can, isEnabled }).flatMap((category) => [
          { type: 'subgroup', label: category.title },
          ...category.items.map((item) => ({ key: item.key, label: item.title, icon: item.icon, perm: item.perm, feature: item.feature })),
        ]),
      },
    ],
    /*
     * `isEnabled` belongs here.
     *
     * Without it the rail was built once — while the feature flags were still
     * loading, when everything reads as enabled — and never rebuilt. A company
     * without payroll could be shown the whole payroll menu until something
     * else happened to invalidate this memo, and switching an application on
     * did nothing visible until the page was reloaded.
     */
    [can, isEnabled, currentCompany]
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
   * unavailable link gets one neutral recovery page, without revealing gated screens.
   */
  const isKnownScreen = useCallback(
    (key) => {
      const want = String(key || '');
      /* An old link to the company's administration is kept: it opens the same page in Workspace (ADR-010). */
      if (COMPANY_ADMIN_REDIRECTS[want]) return true;
      const featureList = HUB_SCREEN_FEATURES[want] || [];
      if (HUB_SCREENS.has(want)) return featureList.every((feature) => isEnabled(feature));
      // Master Data owns its own navigation rail. Its child routes are not all
      // repeated in the application's main rail, so validating only against
      // navModel made valid pages such as TDS briefly open and then get reset
      // to Dashboard by the unknown-screen guard below.
      if (MASTER_DATA_KEYS.has(want)) {
        if (want === 'tdsRates') return can('MASTERS::GST Rates::VIEW') && isCompanyTaxEnabled(currentCompany, 'tds');
        if (want === 'tcsRates') return can('MASTERS::GST Rates::VIEW') && isCompanyTaxEnabled(currentCompany, 'tcs');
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
          isEnabled(item.feature) &&
          (!item.features || item.features.every((feature) => isEnabled(feature)))
        );
      }
      return false;
    },
    [navModel, can, isEnabled, currentCompany]
  );

  const pageRef = usePageTransition(active);
  useScreenUrl({ active, setActive, unavailable: 'unavailable', isKnown: isKnownScreen, ready: !permsLoading && !featuresLoading && !permsError });
  useEffect(() => { if (active !== 'reports') clearBooksReportLocation(); }, [active]);

  /*
   * Land in the app you actually use.
   *
   * Accounting was the whole product, so everybody arrived at its dashboard.
   * A company that bought Clor for Payroll and nothing else then landed in a
   * ledger they do not keep, and had to go looking for the thing they pay for.
   *
   * Only when there is exactly one app, and only when the URL has not already
   * asked for a screen — a link someone was sent, or a page they reloaded,
   * outranks this. It runs once the feature flags have loaded, because before
   * that every app reads as subscribed.
   */
  /*
   * Where somebody lands is the shell's decision now.
   *
   * This used to send a company with only Payroll into Payroll — from inside
   * Accounting, which is the contortion the platform layer exists to remove.
   * A company without Accounting never loads this file at all.
   */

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

  // --- shell trio: collapsed rail, quick create, notifications ---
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
   * The contextual trigger — ⌘K, and any in-page "Features" link — answered
   * from where the user is standing.
   *
   * The rail never comes through here: clicking Features in the rail is an
   * unambiguous "take me there" and goes to the full page from anywhere,
   * like every other rail entry. This is for reaching Features WITHOUT
   * leaving: from Home and from the Features page itself there is nothing
   * underneath to keep, so it navigates; from everywhere else — a half-typed
   * invoice, a report scrolled to the right row, a settings screen mid-edit —
   * it opens the panel over the screen and leaves the route alone. A second
   * call while the panel is already up puts the panel away.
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
  /* There is no quick-actions menu any more — the header strip says where you
     are, and Command-K reaches the same list from anywhere. Its state and its
     ref outlived it by several releases, wired into the dismissal effect
     below and attached to no element at all. */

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


  /* Reminders from the books (invoices overdue, payables due this week) now come from the server into the bell every app shares (server/src/services/booksDigest.ts). */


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

  /* Opening Settings lands on its first screen (Company Profile), as in the Books build. */
  useEffect(() => {
    if (active !== 'settings' || permsLoading) return;
    const group = visibleNav.find((entry) => entry.key === 'settings');
    const first = group?.items?.find((item) => item.type !== 'subgroup');
    if (first) setActive(first.key);
  }, [active, visibleNav, permsLoading]);

  useEffect(() => {
    if (featuresLoading || permsLoading) return;
    // A failed permission load (on a cold start it runs before the company is
    // known) leaves no permissions, which would make every screen "unknown"
    // and throw a deep link back to Dashboard. Wait for a real answer.
    if (permsError) return;
    if (active === 'ledger' || active === 'partyDetail' || active === 'unavailable') return;
    if (!isKnownScreen(active)) setActive('dashboard');
  }, [active, featuresLoading, permsLoading, permsError, isKnownScreen]);

  /**
   * Palette entries come from the already permission- and feature-filtered nav,
   * so the palette can never offer a destination the sidebar hides. One source,
   * two surfaces.
   */
  const paletteItems = useMemo(() => {
    const out = [];
    for (const entry of visibleNav) {
      if (entry.type === 'group') {
        for (const item of entry.items) {
          if (item.type === 'subgroup') continue;
          out.push({ key: item.key, label: item.label, group: entry.label, icon: panelIcon(item) });
        }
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
      if (entry.type === 'group') entry.items.forEach((i) => { if (i.type !== 'subgroup') keys.add(i.key); });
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

  /* A screen listed in two groups (Approval Workflows sits in Approvals and in Settings) keeps
     the group it was opened from, so clicking it under Settings does not swap the panel. */
  const lastGroupKeyRef = useRef(null);
  const activeGroupKey = useMemo(() => {
    const holders = navModel.filter((entry) => entry.type === 'group' && entry.items.some((i) => i.key === active)).map((entry) => entry.key);
    const key = holders.includes(lastGroupKeyRef.current) ? lastGroupKeyRef.current : holders[0] || null;
    lastGroupKeyRef.current = key;
    return key;
  }, [active, navModel]);

  /**
   * Which groups are open.
   *
   * The rail spent a day as a strip of unlabelled icons beside a column of the
   * current module. It read well and tested badly: nine glyphs, four of them
   * documents-with-lines, and no way to tell Purchases from Expenses without
   * hovering each one. Labels are what make a rail learnable — the reflow it
   * costs is the lesser problem.
   */
  const [openGroups, setOpenGroups] = useState(() => (activeGroupKey ? { [activeGroupKey]: true } : {}));

  useEffect(() => {
    if (!activeGroupKey) return;
    // Also closes whatever else was open: arriving somewhere is the same kind
    // of event as opening its group by hand.
    setOpenGroups((prev) => (prev[activeGroupKey] ? prev : { [activeGroupKey]: true }));
  }, [activeGroupKey]);

  // The module whose screens the split rail's second panel is showing.
  const selectedNavGroup = visibleNav.find((entry) => entry.type === 'group' && openGroups[entry.key]) || null;

  const serverOrgId = resolveServerOrgId(currentCompany);
  // A selection may change while the list is in flight. Validate the latest
  // selection on success without restarting the request on every selection.
  const reconcileWarehouseSelection = useEffectEvent((list) => {
    if (activeWarehouseId && !list.some((w) => String(w.id) === String(activeWarehouseId))) {
      selectWarehouse('');
      setActiveWarehouseId('');
    }
  });

  useEffect(() => {
    if (!isAuthenticated) return;
    const orgId = serverOrgId;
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
        reconcileWarehouseSelection(list);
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
  }, [isAuthenticated, currentCompany?.id, serverOrgId, activeOrgId, dbStorageKey, warehousesReloadKey]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const orgId = serverOrgId;
    if (!orgId) return;

    let cancelled = false;
    const load = async () => {
      setBranchesLoading(true);
      setBranchesError('');
      try {
        const data = await listBranches(String(orgId));
        if (cancelled) return;
        const list = (Array.isArray(data?.branches) ? data.branches : [])
          .map((branch) => ({ ...branch, companyId: currentCompany.id }));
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
  }, [isAuthenticated, currentCompany?.id, serverOrgId, activeOrgId, dbStorageKey]);

  useEffect(() => {
    if (!isAuthenticated || !currentCompany?.id || !branches.length) return;
    setDb(previous => ensureBranchAccounts(previous, currentCompany.id, branches));
  }, [isAuthenticated, currentCompany?.id, branches, setDb]);

  // Ensure we always have an active branch id (some flows don't populate backendBranchId)
  useEffect(() => {
    if (!isAuthenticated) return;
    if (branchesLoading) return;
    if (!Array.isArray(branches) || branches.length === 0) return;

    const existing = String(selectedBranchId() || '').trim();
    if (existing) return;

    const first = branches[0];
    const fallback = first?.id != null ? String(first.id) : '';
    if (!fallback) return;

    selectBranch(fallback);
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
    selectWarehouse(id);
    setActiveWarehouseId(id);
  }, [activeWarehouseId, isAuthenticated, warehousesFeatureEnabled, warehousesForUser, warehousesLoading]);

  // The header's branch and warehouse pickers were removed; these stay until
  // that is decided (restore the pickers or delete these).
  // eslint-disable-next-line no-unused-vars
  const setActiveWarehouse = useCallback(
    (warehouseId) => {
      const nextId = warehouseId ? String(warehouseId) : '';
      if (nextId && !warehousesForUser.some((w) => String(w.id) === nextId)) {
        setWarehousesError('You do not have access to this warehouse.');
        return;
      }
      if (nextId) {
        selectWarehouse(nextId);
      } else {
        selectWarehouse('');
      }
      setActiveWarehouseId(nextId);
    },
    [warehousesForUser]
  );

  // Warehouses belonging to the branch currently in the header. A branch with
  // one warehouse needs no picker; the transfer forms still read the active id.
  // eslint-disable-next-line no-unused-vars
  const warehousesForActiveBranch = useMemo(() => {
    const list = Array.isArray(warehousesForUser) ? warehousesForUser : [];
    const bid = String(activeBranchId || '').trim();
    if (!bid) return list;
    const scoped = list.filter((w) => String(w?.branchId || '') === bid);
    return scoped.length ? scoped : list;
  }, [warehousesForUser, activeBranchId]);

  /**
   * Switching branch is the top-level shift: it re-scopes every screen, so the
   * warehouse selection is dropped (the old one belongs to the old branch) and
   * the warehouse list is refetched for the new branch.
   */
  // eslint-disable-next-line no-unused-vars
  const setActiveBranch = useCallback(
    (branchId) => {
      const nextId = branchId ? String(branchId) : '';
      if (!nextId) return;
      if (!branchesForUser.some((b) => String(b.id) === nextId)) return;

      selectBranch(nextId);
      selectWarehouse('');
      setActiveBranchId(nextId);
      setActiveWarehouseId('');
      if (typeof reloadWarehouses === 'function') reloadWarehouses();
    },
    [branchesForUser, reloadWarehouses]
  );

  // Companies whose head-warehouse backfill has been tried this session.
  const headWarehouseTried = useRef(new Set());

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

    // Once per company per session. A failed create is swallowed below and
    // changes nothing, so without this the next render tried again, and the
    // next: a server error became an endless stream of POSTs.
    if (headWarehouseTried.current.has(companyId)) return;
    headWarehouseTried.current.add(companyId);

    let cancelled = false;
    const run = async () => {
      try {
        const nameToMatch = 'head warehouse';
        const branchId = String(selectedBranchId() || currentCompany?.profile?.backendBranchId || '').trim();
        const known = Array.isArray(warehouses) ? warehouses : [];
        /* The branch's own warehouse comes first: a company set up with a
           default store has no need of a second one made just for this. */
        let head = known.find((w) => String(w?.name || '').trim().toLowerCase() === nameToMatch)
          || (branchId ? known.find((w) => String(w?.branchId) === branchId) : null)
          || null;

        if (!head) {
          const orgId = serverOrgId;

          if (orgId && branchId) {
            const payload = {
              branchId,
              name: 'Head Warehouse',
              addressLine1: null,
              addressLine2: null,
              city: null,
              state: null,
              country: 'India',
              gstRegistrationType: 'UNREGISTERED',
              gstin: null,
              contactPerson: null,
              phone: null,
              email: null,
            };

            const created = await createWarehouse(String(orgId), payload);
            head = created?.warehouse || null;
            if (typeof reloadWarehouses === 'function') reloadWarehouses();
          }
        }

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
          selectWarehouse(headId);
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
    serverOrgId,
    currentCompany?.profile?.backendBranchId,
    currentCompany?.docSettings?.migrations,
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
  }, [active, navModel, currentCompany.id, db.chartOfAccounts, ledgerNav.ledgerId]);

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
  }, [dbForUser, currentCompany, can, permsLoading]);

  /* The VIEW permission behind the open screen: the write guard turns it into "may you change anything here". */
  const activePerm = useMemo(() => permForActive(navModel, active) || settingFor(active)?.perm || null, [navModel, active]);
  /* A screen that throws while its element is built (a missing component, a bad
     field) shows the per-screen error below instead of taking Books down. */
  const page = useMemo(() => {
    try {
      return buildPage();
    } catch (error) {
      return <ThrowError error={error} />;
    }
    function buildPage() {
    /* Workspaceistration moved to its own workspace (ADR-010): an old key leads there, to the same page. */
    const moved = COMPANY_ADMIN_REDIRECTS[active];
    if (moved) return <MovedToCompanyAdmin title={moved[0]} screen={moved[1]} />;
    switch (active) {
      case 'settings':
        return (
          <SettingsHub
            can={can}
            isEnabled={isEnabled}
            onOpenCategory={openSettingsCategory}
            onOpenSetting={(key) => setActive(key)}
            onExit={exitWorkspace}
          />
        );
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
            onNewInvoice={() => {
              setActive('invoices');
              setInvoiceEditor({ open: true, initial: null });
            }}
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
            onOpenCustomers={() => setActive('customers')}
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
            onNewBill={() => {
              setActive('bills');
              setBillEditor({ open: true, initial: null });
            }}
            onRecordReceipt={() => {
              setActive('receipts');
              setReceiptEditor({ open: true, initial: null });
            }}
            onOpenReports={() => setActive('reports')}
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
        if (stockTransferEditor.open) {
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
                  onCreateOut={setAutoSubmitTransfer}
                  onBack={() => setStockTransferEditor({ open: false, initial: null })}
            />
          );
        }

        return (
          <StockTransferModule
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
            onAutoSubmitHandled={() => setAutoSubmitTransfer(null)}
            onTemplateSettings={(voucherKey) => { setTemplateVoucherKey(voucherKey); setActive('invoiceTemplates'); }}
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
              if (targetOrgId && targetOrgId !== String(platformOrgId() || '')) {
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
            db={dbForUser}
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
        return <MdmOverview />;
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
        return <ProfitLossReport db={profitLossDbForUser} currentCompany={currentCompany} branches={branchesForUser} onBack={() => setActive('reports')} onLoadSamples={() => {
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
            navigation={reportNavigation}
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
              notify.success(result.repaired ? 'Aligned inventory examples with the active branch and warehouse.' : 'Added inventory examples for batches, expiry, reorder levels and negative stock.');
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
      case 'settingsWarehouses': {
        const orgId = resolveServerOrgId(currentCompany);
        const branchId = selectedBranchId();
        return <SettingsWarehouses orgId={orgId} branchId={branchId} company={currentCompany} onWarehousesChanged={reloadWarehouses} />;
      }
      case 'accountingRoles':
        return <MovedToCompanyAdmin title="Roles & Access" screen="permissions" forApp="accounting" />;
      case 'companyAdmin':
        return <MovedToCompanyAdmin title="Users, roles & security" screen="home" />;
      case 'settingsTerms':
        return <TermsSettings db={db} setDb={setDb} currentCompany={currentCompany} />;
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
        return <EmailSettings />;
      case 'settingsGovernance':
        return <GovernanceSettings initialTab="rules" canEditRules={can('SETTINGS::Roles::EDIT')} />;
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
        return <BatchSerialManager />;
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
      case 'costCenters':
        return <CostProfitCentres currentCompany={currentCompany} can={can} />;
      case 'dimensionReport':
        return <DimensionReport currentCompany={currentCompany} canExport={can('REPORTS::Centre Analysis::EXPORT')} />;
      case 'centreSummary':
        return <CostCentreReports mode="summary" db={dbForUser} currentCompany={currentCompany} canExport={can('REPORTS::Centre Analysis::EXPORT')} />;
      case 'centrePnl':
        return <CostCentreReports mode="pnl" db={dbForUser} currentCompany={currentCompany} canExport={can('REPORTS::Centre Analysis::EXPORT')} />;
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
                .map((l) => {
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
                  items: lines,
                },
              });
              setActive('invoices');
            }}
          />
        );
      case 'recurringInvoices':
        return <RecurringInvoices db={dbForUser} setDb={setDb} currentCompany={currentCompany} onNavigate={setActive} branches={branchesForUser} warehouses={warehousesForUser} />;
      case 'salesmen':
        return <Salesmen db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'pos':
        return <PosScreen db={dbForUser} setDb={setDb} currentCompany={currentCompany} />;
      case 'deliveryChallans':
        return (
          <DeliveryChallans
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
                  items: (challan.items || []).map((l) => {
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
      case 'approvalsOverview':
      case 'approvalsRequests':
      case 'approvalsAll':
      case 'approvalsHistory':
        return <ApprovalsInbox key={active} view={active} currentCompany={currentCompany} onChanged={() => setDocumentRefreshKey(value => value + 1)} />;
      case 'approvalSettings':
        return <ApprovalSettings />;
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
      case 'generalLedger':
        return <LedgerTrialBalance currentCompany={currentCompany} />;
      default:
        return <PageRecovery error={{ status: 404 }} title="This page isn’t available"
          text="Check the link or ask your company administrator about access."
          action={{ label: 'Return home', run: () => setActive('dashboard') }} />;
    }
    /* Every piece of state this switch reads has to be listed, or the screen
       it decides is cached against a value that has already changed. That is
       not a lint nicety: `bankAcctForm` was missing, so Add Account on Bank &
       Cash Accounts set the state, React re-rendered, and this memo handed
       back the same list element it had built before — the button did nothing
       at all, and so did Edit. Add an editor here, add it to this list. */
    }
  }, [
    statementImportAccount, reportNavigation, partyDrilldown, canCreateCompany, openAgeingReport, openPartyDrilldown,
    active, activeBranchId, activeWarehouseId, autoSubmitTransfer, bankAcctForm,
    billEditor, branches, branchesError, branchesForUser, branchesLoading,
    can, companiesIntent, creditNoteEditor, currentCompany, db,
    dbForUser, debitNoteEditor, estimateEditor, exitWorkspace, hasBranchRestriction,
    importKind, inventoryDbForUser, invoiceEditor, isEnabled, journalEditor,
    ledgerNav, openLedger, openSettingsCategory, paymentEditor, poEditor,
    profitLossDbForUser, receiptEditor, reloadWarehouses, setDb, stockTransferEditor,
    switchOrg, templateVoucherKey, transferDbForUser, userAvatarUrl, userDisplayName,
    userInitials, warehouses, warehousesForUser,
  ]);


  if (hasBranchRestriction && !authCtx.loading && authCtx.data && allowedBranchIds.length === 0) {
    return (
      <div className="ui-min-h-viewport ui-sunken flex items-center justify-center p-6">
        <div className="max-w-lg w-full ui-surface border rounded-xl p-6">
          <div className="ui-t-sec">No branches assigned</div>
          <div className="text-sm ui-muted mt-2">
            Your user does not have access to any branch. Ask an admin to assign branches to your user.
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

  /*
   * The bar's three parts. Inside the platform (the usual case) they are drawn
   * into its one bar, beside the app switch and before sign-out, so Books reads
   * like every other app instead of stacking a second bar under the first
   * (owner, 16 Nov 2026). Rendered on its own, Books still draws its own bar.
   */
  const barCompany = (
    <div className="flex items-center min-w-0">
      <div className="flex items-center gap-1.5 min-w-0 w-full">
      {/* Phone-only: the rail lives in a drawer, opened here. */}
      {!dedicatedWorkspaceMode ? <button
        type="button"
        onClick={() => setMobileNavOpen(true)}
        className="ui-icon-btn md:hidden"
        aria-label="Open navigation"
        aria-expanded={mobileNavOpen}
      >
        <PanelLeftOpen size={18} aria-hidden="true" />
      </button> : null}
      {!platformBar ? <img src={currentCompany?.logo || '/icon.svg'} alt={currentCompany?.logo ? `${activeOrgName} logo` : 'CLOR'} className="h-5 w-5 shrink-0 object-contain" /> : null}
      {/* The company is named once per screen (owner, 16 Nov 2026). The platform bar names it:
          in its picker from tablet width up, in the app menu on a phone, where the bar has no
          room for a name. The switcher stays only where this company keeps more than one set
          of books. */}
      {!platformBar || availableOrgs.length > 1 ? (
      <div className="relative min-w-0 flex-1" ref={orgMenuRef}>
          <button
            type="button"
            onClick={() => setOrgMenuOpen((v) => !v)}
            className="ui-btn ui-btn-ghost !h-8 !min-h-8 !px-1.5 w-fit max-w-full min-w-0"
            aria-haspopup="menu"
            aria-expanded={orgMenuOpen}
          >
            <span className="ui-title text-sm min-w-0 truncate text-left">{activeOrgName}</span>
            <ChevronDown size={14} className="shrink-0" aria-hidden="true" />
          </button>

          {orgMenuOpen ? (
            <div
              role="menu"
              className="absolute left-0 mt-2 w-72 rounded-lg overflow-hidden z-50 ui-card ui-in-pop"
              style={{ boxShadow: 'var(--shadow-pop)', '--pop-origin': 'top left' }}
            >
              <div className="px-3 py-2 ui-subtle text-xs uppercase tracking-wide">Switch company</div>
              {availableOrgs.map((o) => {
                const isActive = String(o.orgId) === String(activeOrgId);
                return (
                  <button
                    key={o.orgId}
                    type="button"
                    role="menuitem"
                    onClick={() => switchOrg(o.orgId)}
                    className="w-full text-left px-3 py-2.5 text-sm transition-colors hover:bg-[rgb(var(--surface-sunken))] flex items-center justify-between gap-2"
                    style={isActive ? { color: 'rgb(var(--brand-ink))', fontWeight: 600 } : undefined}
                  >
                    <span className="truncate">{o.org?.name || o.orgId}</span>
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
      ) : null}
      </div>
    </div>
  );
  const barSearch = (
    <div className="hidden md:flex items-center justify-center gap-2 min-w-0">
      {/*
        Search, in the middle of the bar.

        It used to sit in the dashboard's hero card, which meant it was
        on exactly one screen — and the one screen you are least likely
        to be on when you want to find an invoice. Command-K already
        reaches it from anywhere; this is the visible affordance for the
        people who do not know that yet, so it belongs where it is always
        in view. The keycap says how to skip the click.

        Centred in the bar with the financial year beside it, as in the
        Books build the owner signed off (15 Nov 2026).
      */}
      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className={`ui-input flex items-center gap-1.5 shrink-0 text-start ps-2.5 pe-1.5 ${platformBar ? 'w-[min(340px,28vw)] !h-9 !min-h-9' : 'w-40 lg:w-64 !h-8 !min-h-8'}`}
        style={{ color: 'rgb(var(--fg-subtle))' }}
        aria-keyshortcuts="Meta+k Control+k"
      >
        <Search size={16} aria-hidden="true" className="shrink-0" />
        <span className="truncate">Search invoices, customers, items…</span>
        <kbd className="ui-kbd ms-auto shrink-0">⌘K</kbd>
      </button>
      {financialYearOptions.length ? <label className="flex items-center gap-1.5 text-xs ui-muted whitespace-nowrap">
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
  );
  const barAccount = (
    <div className="flex items-center justify-end gap-1.5 min-w-0">
      {!platformBar ? <span className="ui-pill ui-pill-neutral hidden lg:inline-flex">{activeLabel}</span> : null}
      {/* The theme belongs to the platform bar above: one control, and
          one answer for every app a company has open. */}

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
          className={`block shrink-0 rounded-full overflow-hidden ${platformBar ? 'h-9 w-9' : 'h-8 w-8'}`}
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
              className={platformBar ? 'ui-topbar-initials flex items-center justify-center' : 'h-8 w-8 rounded-full flex items-center justify-center text-xs font-medium'}
              style={platformBar ? undefined : { backgroundColor: 'rgb(var(--accent-soft))', color: 'rgb(var(--brand-ink))' }}
              aria-hidden="true"
            >
              {userInitials}
            </span>
          )}
        </button>

        {accountMenuOpen ? (
          <div
            role="menu"
            className="ui-card ui-in-pop absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden py-1"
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

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setAccountMenuOpen(false);
                setActive('settingsProfile');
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
  );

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
    <div
      className="ui-app-shell flex flex-col overflow-hidden"
      style={{ backgroundColor: 'rgb(var(--app-bg))' }}
    >
      {/* No ambient light behind the pages: every ground is pure white (owner, 15 Nov 2026). */}
      <Toaster />
      <ResizableTables />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 ui-btn ui-btn-primary"
      >
        Skip to main content
      </a>

      {platformBar ? (
        <>
          {createPortal(<>{barCompany}{barSearch}</>, platformBar.start)}
          {createPortal(barAccount, platformBar.end)}
        </>
      ) : (
      <header
        /* Not inert behind the Features panel. The panel's scrim is measured
           from <main> and stops at the content edge, so the header is lit and
           unwashed — blocking it there produced a bar you could see, read and
           click with nothing happening. */
        className="shrink-0 z-40 backdrop-blur"
        style={{
          backgroundColor: 'rgb(var(--header-bg) / 0.96)',
          borderBottom: '1px solid rgb(var(--border))',
        }}
      >
        <div className="w-full px-2.5 lg:px-3 h-10 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
          {/* Left: the company, over the rail. It takes what the column gives
              and truncates, so a long name can no longer run under the
              search beside it. */}
          {barCompany}

          {barSearch}

          {barAccount}
        </div>
      </header>
      )}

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
          /*
           * The split rail (owner, 15 Nov 2026, from the Books build).
           *
           * A strip of modules, each an icon over its name, and beside it a
           * panel listing the screens of the module you opened, with an X to
           * put it away. The names under the icons are what make the strip
           * learnable; the panel keeps a forty-screen module from pushing the
           * rest of the rail below the fold.
           *
           * Operable while the Features panel is open, deliberately: the panel
           * is a tool over the content, so clicking any destination puts it
           * away and goes there in one click.
           */
          data-platform={platformBar ? '' : undefined}
          data-open={selectedNavGroup ? '' : undefined}
          className={`app-books-rail shrink-0 transition-[width] duration-200 ${selectedNavGroup ? 'md:w-[17.5rem]' : 'md:w-[5rem]'} ${
            mobileNavOpen
              ? 'ui-rail-drawer max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:w-72 max-md:overflow-y-auto max-md:ui-in-left'
              : 'max-md:hidden'
          } md:block`}
        >
          <nav
            aria-label="Main"
            className="ui-rail app-nav-shell md:h-full flex flex-col min-h-0"
          >
            <div className="app-nav-layout min-h-0 flex-1">
              <div className="app-nav-modules ui-nav-scroll min-h-0 overflow-y-auto" aria-label="Modules">
                {/* The CLOR tile heads the rail, as in every other app; the platform bar's logo steps aside for it. */}
                {platformBar ? (
                  <button
                    type="button"
                    className="app-nav-brand"
                    aria-label="CLOR Books home"
                    title="Books home"
                    onClick={() => setActive('dashboard')}
                  >
                    <ClorMark size={32} />
                  </button>
                ) : null}
                {visibleNav.map((entry) => {
                  const Icon = entry.icon;
                  const isGroup = entry.type === 'group';
                  const isSelected = isGroup
                    ? selectedNavGroup?.key === entry.key || (!selectedNavGroup && activeGroupKey === entry.key)
                    : active === entry.key || (entry.key === 'reports' && REPORT_SCREENS.has(active));
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      className="app-nav-module ui-nav-item"
                      data-level="module"
                      data-tone={entry.tone}
                      data-active={isSelected || undefined}
                      aria-current={isSelected && !isGroup ? 'page' : undefined}
                      aria-expanded={isGroup ? selectedNavGroup?.key === entry.key : undefined}
                      title={entry.label}
                      onClick={() => {
                        if (isGroup) {
                          /* Reaching for a group is the first half of going
                             somewhere, so the Features panel is put away too.
                             A second press on the open module closes its panel. */
                          setFeaturesOpen(false);
                          setOpenGroups((prev) => (prev[entry.key] ? {} : { [entry.key]: true }));
                        } else {
                          setOpenGroups({});
                          goTo(entry.key);
                        }
                      }}
                    >
                      <Icon size={18} aria-hidden="true" />
                      <span>{entry.label}</span>
                    </button>
                  );
                })}
              </div>
              {selectedNavGroup ? (
                <div className="app-nav-sections ui-nav-scroll min-h-0 overflow-y-auto" aria-label={`${selectedNavGroup.label} screens`}>
                  <div className="app-nav-section-title">
                    <span className="truncate">{selectedNavGroup.label}</span>
                    <button
                      type="button"
                      className="app-nav-section-close ui-icon-btn"
                      aria-label={`Close ${selectedNavGroup.label}`}
                      title="Close"
                      onClick={() => setOpenGroups({})}
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>
                  {selectedNavGroup.items.map((item) => {
                    // A heading inside a group: Settings runs to dozens of
                    // screens, and headings make it a shape you learn.
                    if (item.type === 'subgroup') {
                      return <div key={`sub-${item.label}`} className="app-nav-section-heading ui-t-label">{item.label}</div>;
                    }
                    const ItemIcon = panelIcon(item);
                    const isActive = active === item.key;
                    // What the screen would tell you if you opened it.
                    const state = typeof item.state === 'function' ? item.state() : item.state;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => goTo(item.key)}
                        className="app-nav-section-item ui-nav-item"
                        data-tone={selectedNavGroup.tone}
                        data-active={isActive || undefined}
                        aria-current={isActive ? 'page' : undefined}
                      >
                        <ItemIcon size={16} aria-hidden="true" />
                        {/* Wraps to a second line rather than cutting a long name ("Users, roles & security"). */}
                        <span className="min-w-0 flex-1 whitespace-normal py-1.5 text-left leading-tight [overflow-wrap:break-word]">{item.label}</span>
                        {state ? <span className="ml-auto shrink-0 text-xs ui-subtle tabular-nums">{state}</span> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </nav>
        </aside> : null}

        {paletteOpen ? (
        <CommandPalette
          onClose={() => setPaletteOpen(false)}
          items={paletteItems}
          searchRecords={(q) => searchRecords(recordIndex, q)}
          onSelect={(item) => {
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
          ref={pageRef}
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
          {dedicatedMasterDataMode ? (
            <MasterDataWorkspace
              activeKey={active}
              currentCompany={currentCompany}
              can={can}
              isEnabled={isEnabled}
              onNavigate={setActive}
              onExit={exitWorkspace}
            >
              <Suspense fallback={<SkeletonStats count={4} />}><ScreenErrorBoundary resetKey={active}><WriteGuard permission={activePerm}>{page}</WriteGuard></ScreenErrorBoundary></Suspense>
            </MasterDataWorkspace>
          ) : reportPageKeys.has(String(active)) && !['reports', 'tds'].includes(String(active)) ? (
            <div className="space-y-4">
              <div>
                <button
                  type="button"
                  onClick={() => setActive('reports')}
                  className="ui-btn ui-btn-secondary"
                >
                  Back
                </button>
              </div>
              <Suspense fallback={<SkeletonStats count={4} />}><ScreenErrorBoundary resetKey={active}><WriteGuard permission={activePerm}>{page}</WriteGuard></ScreenErrorBoundary></Suspense>
            </div>
          ) : isSettingsKey(active) ? (
            /* A settings screen opens inside the Books shell, beside the Settings
               group in the screens panel; its own header carries its title. */
            <div className="embedded-configuration-page">
              <Suspense fallback={<SkeletonStats count={4} />}><ScreenErrorBoundary resetKey={active}><WriteGuard permission={activePerm}>{page}</WriteGuard></ScreenErrorBoundary></Suspense>
            </div>
          ) : (
            <Suspense fallback={<SkeletonStats count={4} />}><ScreenErrorBoundary resetKey={active}><WriteGuard permission={activePerm}>{page}</WriteGuard></ScreenErrorBoundary></Suspense>
          )}
        </main>
      </div>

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

/** The `perm` of the navigation entry (any depth) whose key is open, for the screen-wide write guard. */
const permForActive = (model, key) => {
  const walk = (items) => {
    for (const item of items || []) {
      if (item?.key === key && item.perm) return item.perm;
      const found = walk(item?.items || item?.children);
      if (found) return found;
    }
    return null;
  };
  return walk(Array.isArray(model) ? model : model?.items);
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

  return <AccountingRoot />;
};

const readActiveBranchKey = () => {
  try {
    return String(selectedBranchId() || '').trim();
  } catch {
    return '';
  }
};

/**
 * Accounting, as the platform mounts it.
 *
 * The shell has already established who is signed in and which company they
 * are looking at, so this no longer watches localStorage for a token: it reads
 * the company from the platform context and remounts its providers when that
 * changes. A company switch has to re-fetch permissions and features, because
 * both are answers about a company and not about a person.
 */
const AccountingRoot = () => {
  const [orgKey, setOrgKey] = useState(() => String(platformOrgId() || ''));
  const [branchKey, setBranchKey] = useState(readActiveBranchKey);

  useEffect(() => onPlatformContextChange((ctx) => setOrgKey(String(ctx.orgId || ''))), []);

  /*
   * The branch is narrowed inside Accounting (setActiveBranch writes it to
   * localStorage), not by the shell, so it is polled cheaply. A branch change
   * reloads permissions without remounting the tree; a company change still
   * remounts both providers.
   */
  useEffect(() => {
    const id = setInterval(() => {
      const next = readActiveBranchKey();
      setBranchKey((prev) => (prev === next ? prev : next));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const sessionKey = `${orgKey}:${branchKey}`;

  return (
    <PermissionProvider key={orgKey} reloadKey={sessionKey} enabled>
      <FeatureProvider key={`f:${orgKey}`} enabled>
        <AppShell />
      </FeatureProvider>
    </PermissionProvider>
  );
};

export default AccountingRoot;
