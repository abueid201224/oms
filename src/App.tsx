import { useEffect, useState } from 'react';
import { reserveStock } from './services/inventory/reserveStock';
import { applyPickScan } from './services/fulfillment/scan';
import {
  BarChart3,
  Boxes,
  FlaskConical,
  Layers,
  LayoutDashboard,
  Menu,
  ShoppingBag,
  Store,
  Users,
  ClipboardList,
  LogOut,
  ShieldCheck,
  UserCog,
  Workflow,
  X,
} from 'lucide-react';
import {
  generate12MonthSimulation,
} from './data/catalogSeeder';
import { api, ROLE_LABELS, SessionUser } from './api/client';
import { LoginPage } from './pages/LoginPage';
import { AuditPage } from './pages/AuditPage';
import { UsersPage } from './pages/UsersPage';
import { ReportCenterPage } from './pages/ReportCenterPage';
import { OrdersGridPage } from './pages/OrdersGridPage';
import { can, Permission } from '../server/rbac';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { CatalogPage } from './pages/CatalogPage';
import { CustomersPage } from './pages/CustomersPage';
import { ErpIntegrationsPage } from './pages/ErpIntegrationsPage';
import { InventoryFulfillmentPage } from './pages/InventoryFulfillmentPage';
import { QaSandboxPage } from './pages/QaSandboxPage';
import { ReportsPage } from './pages/ReportsPage';
import { SalesOrdersPage } from './pages/SalesOrdersPage';
import { VirtualStorefrontPage } from './pages/VirtualStorefrontPage';
import { buildOutboxEventsForOrder, retryErpQueue } from './services/erp/erpMiddleware';
import {
  AdminTabId,
  CartItem,
  CustomerProfile,
  ErpOutboxEvent,
  ErpSystem,
  MonthlySalesPoint,
  OrderPaymentStatus,
  OrderStatus,
  PaymentMethod,
  PaymentTransaction,
  ProductBundle,
  SimpleSku,
  StoreOrder,
  WarehouseCode,
  WorkspaceMode,
} from './types/catalog';

const ADMIN_NAV: { id: AdminTabId; label: string; subtitle: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'لوحة المعلومات', subtitle: 'المؤشرات والأكثر مبيعاً', icon: LayoutDashboard },
  { id: 'catalog', label: 'الكتالوج (1,000 SKU)', subtitle: '10 موديلات · مصفوفة المقاسات', icon: Layers },
  { id: 'sales', label: 'المبيعات والطلبات', subtitle: 'الفواتير وبوالص الشحن', icon: ShoppingBag },
  { id: 'customers', label: 'العملاء', subtitle: 'شرائح VIP والمتكررين', icon: Users },
  { id: 'inventory', label: 'المستودعات والتجهيز', subtitle: 'الباركود · Batch · التوزيع', icon: Boxes },
  { id: 'reports', label: 'التقارير والتحليلات', subtitle: '12 شهراً · الجنس والعمر', icon: BarChart3 },
  { id: 'report-center', label: 'مركز التقارير', subtitle: 'تقارير الأقسام بفلاتر وتصدير CSV', icon: BarChart3 },
  { id: 'integrations', label: 'إدارة التكامل (ERP)', subtitle: 'Oracle / SAP / Odoo Outbox', icon: Workflow },
  { id: 'sandbox', label: 'بيئة الاختبار (QA Sandbox)', subtitle: 'المحاكاة واختبارات الضغط', icon: FlaskConical },
  { id: 'grid', label: 'شاشة الطلبات (Orders Grid)', subtitle: 'الشحن والطباعة والإلغاء الجماعي', icon: ClipboardList },
  { id: 'users', label: 'المستخدمون والصلاحيات', subtitle: 'إنشاء الحسابات وربط الأدوار', icon: UserCog },
  { id: 'audit', label: 'سجل التدقيق', subtitle: 'الأحداث والرفض وسلامة السلسلة', icon: ShieldCheck },
];

/** Which permission opens each admin tab. The server enforces the same rules on every API call. */
const TAB_PERMISSION: Record<AdminTabId, Permission> = {
  dashboard: 'orders:view',
  catalog: 'catalog:view',
  sales: 'orders:view',
  customers: 'orders:view',
  inventory: 'pick:scan',
  reports: 'reports:view',
  'report-center': 'orders:view',
  integrations: 'orders:view',
  sandbox: 'users:manage',
  audit: 'audit:read',
  grid: 'orders:view',
  users: 'users:manage',
};

function Workspace({ user, onLogout }: { user: SessionUser; onLogout: () => void }) {
  const allowedTabs = ADMIN_NAV.filter((n) => can(user.role, TAB_PERMISSION[n.id]));
  const [mode, setMode] = useState<WorkspaceMode>('admin');
  const [activeTab, setActiveTab] = useState<AdminTabId>(allowedTabs[0]?.id ?? 'dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // SKUs, orders, customers, bundles, payments and the ERP outbox are server state.
  const [skus, setSkus] = useState<SimpleSku[]>([]);
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [bundles, setBundles] = useState<ProductBundle[]>([]);
  const [customers, setCustomers] = useState<CustomerProfile[]>([]);
  const [payments, setPayments] = useState<PaymentTransaction[]>([]);
  const [stateError, setStateError] = useState<string | null>(null);

  const [erpSystem, setErpSystem] = useState<ErpSystem>('Oracle Fusion');
  const [erpOffline, setErpOffline] = useState(false);
  const [erpMode, setErpMode] = useState<'live_http' | 'local_simulation'>('local_simulation');
  const [persistenceActive, setPersistenceActive] = useState(false);

  const [outbox, setOutbox] = useState<ErpOutboxEvent[]>([]);

  const [monthlySales, setMonthlySales] = useState<MonthlySalesPoint[]>(() =>
    generate12MonthSimulation(1)
  );

  const refreshState = async () => {
    try {
      const r = await api.state();
      if (r.status === 401) {
        onLogout();
        return;
      }
      if (r.status !== 200) {
        setStateError('تعذر تحميل بيانات الخادم.');
        return;
      }
      setSkus(r.data.skus);
      setOrders(r.data.orders);
      setOutbox(r.data.outbox);
      setBundles(r.data.bundles ?? []);
      setCustomers(r.data.customers ?? []);
      setPayments(r.data.payments ?? []);
      if (r.data.erpSystem) setErpSystem(r.data.erpSystem);
      if (typeof r.data.erpOffline === 'boolean') setErpOffline(r.data.erpOffline);
      if (r.data.integrationStatus) {
        setErpMode(r.data.integrationStatus.erpMode);
        setPersistenceActive(Boolean(r.data.integrationStatus.persistenceActive));
      }
      setStateError(null);
    } catch {
      setStateError('تعذر الوصول إلى الخادم. البيانات المعروضة قد لا تكون محدّثة.');
    }
  };

  useEffect(() => {
    void refreshState();
  }, []);

  const handleBulkUpdateSkus = async (
    skuIds: string[],
    patch: { newPriceSar?: number; addStock?: number; warehouse?: WarehouseCode }
  ): Promise<{ ok: boolean; message: string }> => {
    const r = await api.bulkUpdateSkus({
      skuIds,
      newPriceSar: patch.newPriceSar,
      addStock: patch.addStock,
      warehouse: patch.warehouse,
    });
    if (r.status === 401) {
      onLogout();
      return { ok: false, message: 'انتهت الجلسة. سجّل الدخول مجدداً.' };
    }
    if (r.status === 403) {
      const msg = 'لا تملك صلاحية التعديل الجماعي على الكتالوج.';
      setStateError(msg);
      return { ok: false, message: msg };
    }
    if (r.status !== 200) {
      const msg = (r.data && r.data.message) || 'تعذر تنفيذ التعديل الجماعي.';
      setStateError(msg);
      return { ok: false, message: msg };
    }
    setStateError(null);
    await refreshState();
    return {
      ok: true,
      message: `تم حفظ التعديل الجماعي على ${r.data.updatedCount} صنف فرعي (SKU) في الخادم بنجاح.`,
    };
  };

  const handlePlaceOrder = async (payload: {
    customerName: string;
    phone: string;
    city: string;
    paymentMethod: PaymentMethod;
    cart: CartItem[];
  }): Promise<{ ok: boolean; message: string; orderId?: string }> => {
    // The server expands bundles, verifies credit/stock atomically, writes the audit entry and queues ERP events.
    const r = await api.placeOrder(payload);
    if (r.status === 401) {
      onLogout();
      return { ok: false, message: 'انتهت الجلسة. سجّل الدخول مجدداً.' };
    }
    if (r.status === 403) return { ok: false, message: 'لا تملك صلاحية إنشاء الطلبات.' };
    if (r.status !== 201) return { ok: false, message: (r.data && r.data.message) || 'تعذر إتمام الطلب.' };

    const order: StoreOrder = r.data.order;
    await refreshState();
    return { ok: true, orderId: order.id, message: 'تم تأكيد الطلب ' + order.id + ' وخصم المخزون على الخادم.' };
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    status: OrderStatus
  ): Promise<{ ok: boolean; message: string }> => {
    const r = await api.updateOrderStatus(orderId, status);
    if (r.status === 401) {
      onLogout();
      return { ok: false, message: 'انتهت الجلسة. سجّل الدخول مجدداً.' };
    }
    if (r.status === 403) {
      const msg = 'لا تملك صلاحية تغيير حالة الطلب.';
      setStateError(msg);
      return { ok: false, message: msg };
    }
    if (r.status !== 200) {
      const msg = (r.data && r.data.message) || 'تعذر تحديث حالة الطلب.';
      setStateError(msg);
      return { ok: false, message: msg };
    }
    setStateError(null);
    const updated: StoreOrder = r.data.order;
    setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    return { ok: true, message: `تم تحديث حالة الطلب ${orderId} إلى ${updated.status}.` };
  };

  const handleScanOrderBarcode = async (orderId: string, barcode: string): Promise<{ ok: boolean; message: string }> => {
    const r = await api.scan(orderId, barcode);
    if (r.status === 401) {
      onLogout();
      return { ok: false, message: 'انتهت الجلسة. سجّل الدخول مجدداً.' };
    }
    if (r.status === 403) return { ok: false, message: 'لا تملك صلاحية تسجيل المسح.' };
    if (r.status !== 200) return { ok: false, message: (r.data && r.data.message) || 'تعذر تسجيل المسح.' };
    const updated: StoreOrder = r.data.order;
    setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    return { ok: true, message: r.data.message };
  };

  const handleCompleteOrderPacking = async (orderId: string): Promise<{ ok: boolean; message: string }> => {
    const r = await api.completePacking(orderId);
    if (r.status === 401) {
      onLogout();
      return { ok: false, message: 'انتهت الجلسة. سجّل الدخول مجدداً.' };
    }
    if (r.status === 403) {
      const msg = 'لا تملك صلاحية اعتماد التغليف والشحن.';
      setStateError(msg);
      return { ok: false, message: msg };
    }
    if (r.status !== 200) {
      const msg = (r.data && r.data.message) || 'تعذر اعتماد التغليف.';
      setStateError(msg);
      return { ok: false, message: msg };
    }
    setStateError(null);
    const updated: StoreOrder = r.data.order;
    setOrders((prev) => prev.map((o) => (o.id === orderId ? updated : o)));
    return { ok: true, message: `تم اعتماد التغليف وإصدار البوليصة للطلب ${orderId}.` };
  };

  const handleAssignSmartWarehouse = async (
    orderId: string,
    warehouse: WarehouseCode
  ): Promise<{ ok: boolean; message: string }> => {
    const r = await api.reassignWarehouse(orderId, warehouse);
    if (r.status === 401) {
      onLogout();
      return { ok: false, message: 'انتهت الجلسة. سجّل الدخول مجدداً.' };
    }
    if (r.status === 403) {
      const msg = 'لا تملك صلاحية إعادة توجيه المستودع.';
      setStateError(msg);
      return { ok: false, message: msg };
    }
    if (r.status !== 200) {
      const msg = (r.data && r.data.message) || 'تعذر إعادة توجيه المستودع.';
      setStateError(msg);
      return { ok: false, message: msg };
    }
    setStateError(null);
    await refreshState();
    return { ok: true, message: `تم توجيه الطلب ${orderId} إلى مستودع ${warehouse}.` };
  };

  const handleUpdateErpConfig = async (patch: { erpSystem?: ErpSystem; erpOffline?: boolean }) => {
    const r = await api.setErpConfig(patch);
    if (r.status === 401) return onLogout();
    if (r.status === 403) return setStateError('لا تملك صلاحية تعديل إعدادات التكامل.');
    if (r.status !== 200) return setStateError((r.data && r.data.message) || 'تعذر تحديث إعدادات ERP.');
    await refreshState();
  };

  // ERP retry is server-side: the server dispatches HTTP/outbox and writes the audit entry.
  const handleRetryQueue = async () => {
    const r = await api.retryErp();
    if (r.status === 401) return onLogout();
    if (r.status === 403) return setStateError('لا تملك صلاحية إعادة محاولة ERP.');
    if (r.status !== 200) return setStateError('تعذرت إعادة المحاولة.');
    await refreshState();
  };

  const handleInitiatePayment = async (orderId: string): Promise<{ ok: boolean; message: string }> => {
    const r = await api.initiatePayment(orderId, `pay_${orderId}`);
    if (r.status === 401) {
      onLogout();
      return { ok: false, message: 'انتهت الجلسة. سجّل الدخول مجدداً.' };
    }
    if (r.status === 403) return { ok: false, message: 'لا تملك صلاحية تهيئة الدفع.' };
    if (r.status !== 200) return { ok: false, message: (r.data && r.data.message) || 'تعذر تهيئة الدفع.' };
    await refreshState();
    return {
      ok: true,
      message: `تمت تهيئة فاتورة الدفع ${r.data.payment.invoiceId} (${r.data.payment.mode === 'live_http' ? 'بوابة حية' : 'بيئة اختبار'}).`,
    };
  };

  const handleUpdatePaymentStatus = async (
    orderId: string,
    paymentStatus: OrderPaymentStatus
  ): Promise<{ ok: boolean; message: string }> => {
    const r = await api.webhookPayment({ orderId, paymentStatus });
    if (r.status === 401) {
      onLogout();
      return { ok: false, message: 'انتهت الجلسة. سجّل الدخول مجدداً.' };
    }
    if (r.status === 403) return { ok: false, message: 'لا تملك صلاحية تحديث حالة الدفع.' };
    if (r.status !== 200) return { ok: false, message: (r.data && r.data.message) || 'تعذر تحديث حالة الدفع.' };
    await refreshState();
    return { ok: true, message: `تم تحديث حالة الدفع للطلب ${orderId} إلى ${paymentStatus}.` };
  };

  // Resets only client-side simulation series; server state is reloaded cleanly.
  const handleResetSandbox = () => {
    setMonthlySales(generate12MonthSimulation(1));
    void refreshState();
  };

  // QA Sandbox Test Runners
  const handleRunOversellingTest = (): { passed: boolean; details: string } => {
    const base = skus[0];
    if (!base) return { passed: false, details: 'لا توجد أصناف لتشغيل الاختبار.' };
    // Controlled fixture: exactly one unit in RUH. Two requests arrive one after the other.
    const fixture: SimpleSku[] = [{ ...base, stock: { RUH: 1, JED: 0, DMM: 0 } }];
    const first = reserveStock(fixture, [{ sku: base.sku, qty: 1 }], 'RUH');
    const second = first.ok ? reserveStock(first.skus, [{ sku: base.sku, qty: 1 }], 'RUH') : null;
    const remaining = first.ok ? first.skus[0].stock.RUH : -1;
    const passed = first.ok && second !== null && !second.ok && remaining === 0;
    return {
      passed,
      details: `الصنف ${base.sku}: نجح الطلب الأول (المتبقي ${remaining})، ${second && !second.ok ? 'وحُظر الطلب الثاني' : 'ولم يُحظر الطلب الثاني'}.`,
    };
  };

  const handleRunErpRecoveryTest = (): { passed: boolean; details: string } => {
    const testOrder = orders[0];
    if (!testOrder) return { passed: false, details: 'لا توجد طلبات لتشغيل الاختبار.' };
    // Runs on a copy: the real outbox is not modified by the test.
    const failedBatch = buildOutboxEventsForOrder(testOrder, erpSystem, true);
    const stillDown = retryErpQueue(failedBatch, true);
    const recovered = retryErpQueue(stillDown.updated, false);
    const passed =
      stillDown.recoveredCount === 0 &&
      recovered.recoveredCount === failedBatch.length &&
      recovered.updated.length === failedBatch.length &&
      recovered.updated.every((e) => e.status === 'Synced');
    return {
      passed,
      details: `محاكاة فشل ${failedBatch.length} حدث، ولم يُسترد أي حدث أثناء الانقطاع (${stillDown.recoveredCount})، واسترداد ${recovered.recoveredCount} عند عودة الاتصال دون فقدان.`,
    };
  };

  const handleRunDuplicateBarcodeTest = (): { passed: boolean; details: string } => {
    const targetOrder = orders[0];
    const line = targetOrder?.items[0];
    if (!targetOrder || !line) return { passed: false, details: 'لا توجد طلبات لتشغيل الاختبار.' };
    // Controlled fixture: a single-unit line with pickedQty 0
    const fixture = { ...targetOrder, items: [{ ...line, qty: 1, pickedQty: 0 }] };
    const first = applyPickScan(fixture, line.barcode);
    const second = first.ok ? applyPickScan(first.order, line.barcode) : null;
    const passed = first.ok && second !== null && !second.ok;
    return {
      passed,
      details: `الصنف ${line.sku} (باركود ${line.barcode}): ${first.ok ? 'قُبل المسح الأول (1/1)' : 'رُفض المسح الأول'}، ${second && !second.ok ? 'ورُفض المسح المكرر فوراً.' : 'ولم يُرفض المسح المكرر.'}`,
    };
  };

  const activeNavLabel =
    mode === 'storefront'
      ? 'تطبيق المبيعات الافتراضي (Storefront)'
      : ADMIN_NAV.find((n) => n.id === activeTab)?.label ?? 'لوحة المعلومات';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col lg:flex-row">
      {/* Sidebar in Admin Mode */}
      {mode === 'admin' && (
        <aside
          className={`fixed inset-y-0 right-0 z-40 w-68 bg-white border-l border-slate-200 flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0 ${
            mobileMenuOpen ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'
          }`}
        >
          <div>
            <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
              <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
                مِدار Magento OMS
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                aria-label="إغلاق القائمة"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="p-3 space-y-1">
              {allowedTabs.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full text-right px-3 py-2.5 rounded-lg flex items-start gap-3 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-teal-50 text-teal-950 border border-teal-200'
                        : 'text-slate-700 hover:bg-slate-100 border border-transparent'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        isActive ? 'text-teal-700' : 'text-slate-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{item.label}</div>
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">{item.subtitle}</div>
                    </div>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="p-4 border-t border-slate-200 bg-slate-50/70 text-xs text-slate-600 space-y-1">
            <div className="font-semibold text-slate-900">ملخص الكتالوج المحلي</div>
            <div className="font-mono tabular-nums">10 موديلات · 1,000 SKU · 3 مستودعات</div>
          </div>
        </aside>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-4 sm:px-8 bg-white border-b border-slate-200 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            {mode === 'admin' && (
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                aria-label="فتح القائمة"
              >
                <Menu className="w-5 h-5" />
              </button>
            )}
            <div className="flex items-center gap-2 text-xs sm:text-sm truncate">
              <span className="text-slate-500 hidden sm:inline">أزياء وأحذية الخليج</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-bold text-slate-900 truncate">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden md:block text-left text-xs leading-tight">
              <div className="font-semibold text-slate-900">{user.username}</div>
              <div className="text-slate-500">{ROLE_LABELS[user.role]}</div>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="p-2 text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              aria-label="تسجيل الخروج"
              title="تسجيل الخروج"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setMode((prev) => (prev === 'admin' ? 'storefront' : 'admin'))}
            className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {mode === 'admin' ? (
              <>
                <Store className="w-3.5 h-3.5" />
                <span>فتح تطبيق المبيعات الافتراضي</span>
              </>
            ) : (
              <>
                <LayoutDashboard className="w-3.5 h-3.5" />
                <span>العودة للوحة إدارة OMS</span>
              </>
            )}
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1280px] w-full mx-auto">
          {stateError && (
            <p className="mb-4 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{stateError}</p>
          )}
          {mode === 'storefront' ? (
            <VirtualStorefrontPage skus={skus} bundles={bundles} onPlaceOrder={handlePlaceOrder} />
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <AdminDashboardPage
                  skus={skus}
                  orders={orders}
                  monthlySales={monthlySales}
                  onNavigateTab={setActiveTab}
                />
              )}
              {activeTab === 'catalog' && (
                <CatalogPage skus={skus} onBulkUpdateSkus={handleBulkUpdateSkus} />
              )}
              {activeTab === 'sales' && (
                <SalesOrdersPage
                  orders={orders}
                  payments={payments}
                  onUpdateOrderStatus={handleUpdateOrderStatus}
                  onInitiatePayment={handleInitiatePayment}
                  onUpdatePaymentStatus={handleUpdatePaymentStatus}
                />
              )}
              {activeTab === 'customers' && (
                <CustomersPage customers={customers} orders={orders} />
              )}
              {activeTab === 'inventory' && (
                <InventoryFulfillmentPage
                  orders={orders}
                  onScanOrderBarcode={handleScanOrderBarcode}
                  onCompleteOrderPacking={handleCompleteOrderPacking}
                  onAssignSmartWarehouse={handleAssignSmartWarehouse}
                />
              )}
              {activeTab === 'reports' && (
                <ReportsPage skus={skus} monthlySales={monthlySales} />
              )}
              {activeTab === 'report-center' && <ReportCenterPage />}
              {activeTab === 'integrations' && (
                <ErpIntegrationsPage
                  erpSystem={erpSystem}
                  onChangeErpSystem={(sys) => void handleUpdateErpConfig({ erpSystem: sys })}
                  erpOffline={erpOffline}
                  onToggleErpOffline={() => void handleUpdateErpConfig({ erpOffline: !erpOffline })}
                  outbox={outbox}
                  onRetryQueue={handleRetryQueue}
                  erpMode={erpMode}
                  persistenceActive={persistenceActive}
                />
              )}
              {activeTab === 'sandbox' && (
                <QaSandboxPage
                  onRunMonthlySimulation={(mult) => setMonthlySales(generate12MonthSimulation(mult))}
                  onRunOversellingTest={handleRunOversellingTest}
                  onRunErpRecoveryTest={handleRunErpRecoveryTest}
                  onRunDuplicateBarcodeTest={handleRunDuplicateBarcodeTest}
                  onResetSandbox={handleResetSandbox}
                  onRunAiBoundaryBenchmark={async (opts) => {
                    const r = await api.runAiBoundaryBenchmark(opts);
                    if (r.status === 401) {
                      onLogout();
                      return { ok: false, message: 'انتهت الجلسة.' };
                    }
                    if (r.status !== 200) {
                      return { ok: false, message: (r.data && r.data.message) || 'تعذر تشغيل اختبار حدود الذكاء الاصطناعي.' };
                    }
                    return { ok: true, report: r.data.report };
                  }}
                />
              )}
              {activeTab === 'grid' && (
                <OrdersGridPage role={user.role} onChanged={refreshState} onUnauthorized={onLogout} />
              )}
              {activeTab === 'users' && <UsersPage currentUsername={user.username} />}
              {activeTab === 'audit' && <AuditPage />}
            </>
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    api
      .me()
      .then((r) => {
        if (r.status === 200) setUser(r.data.user);
      })
      .catch(() => undefined)
      .finally(() => setChecked(true));
  }, []);

  const logout = async () => {
    await api.logout().catch(() => undefined);
    setUser(null);
  };

  if (!checked) {
    return <div className="p-8 text-sm text-slate-500" dir="rtl">جارٍ التحقق من الجلسة…</div>;
  }
  if (!user) return <LoginPage onLoggedIn={setUser} />;
  return <Workspace user={user} onLogout={logout} />;
}
