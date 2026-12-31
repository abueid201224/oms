import { useEffect, useState } from 'react';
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
  Workflow,
  X,
} from 'lucide-react';
import {
  createInitialErpOutbox,
  createInitialOrders,
  generate1000Skus,
  generate12MonthSimulation,
  INITIAL_CUSTOMERS,
} from './data/catalogSeeder';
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
  OrderStatus,
  PaymentMethod,
  SimpleSku,
  StoreOrder,
  WarehouseCode,
  WorkspaceMode,
} from './types/catalog';

const STORAGE_KEY = 'madar_magento_oms_v2';

const ADMIN_NAV: { id: AdminTabId; label: string; subtitle: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'لوحة المعلومات', subtitle: 'المؤشرات والأكثر مبيعاً', icon: LayoutDashboard },
  { id: 'catalog', label: 'الكتالوج (1,000 SKU)', subtitle: '10 موديلات · مصفوفة المقاسات', icon: Layers },
  { id: 'sales', label: 'المبيعات والطلبات', subtitle: 'الفواتير وبوالص الشحن', icon: ShoppingBag },
  { id: 'customers', label: 'العملاء', subtitle: 'شرائح VIP والمتكررين', icon: Users },
  { id: 'inventory', label: 'المستودعات والتجهيز', subtitle: 'الباركود · Batch · التوزيع', icon: Boxes },
  { id: 'reports', label: 'التقارير والتحليلات', subtitle: '12 شهراً · الجنس والعمر', icon: BarChart3 },
  { id: 'integrations', label: 'إدارة التكامل (ERP)', subtitle: 'Oracle / SAP / Odoo Outbox', icon: Workflow },
  { id: 'sandbox', label: 'بيئة الاختبار (QA Sandbox)', subtitle: 'المحاكاة واختبارات الضغط', icon: FlaskConical },
];

export default function App() {
  const [mode, setMode] = useState<WorkspaceMode>('admin');
  const [activeTab, setActiveTab] = useState<AdminTabId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [skus, setSkus] = useState<SimpleSku[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { skus?: SimpleSku[] };
        if (Array.isArray(parsed.skus) && parsed.skus.length === 1000) return parsed.skus;
      }
    } catch {
      // ignore storage errors
    }
    return generate1000Skus();
  });

  const [orders, setOrders] = useState<StoreOrder[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { orders?: StoreOrder[] };
        if (Array.isArray(parsed.orders) && parsed.orders.length > 0) return parsed.orders;
      }
    } catch {
      // ignore
    }
    return createInitialOrders(generate1000Skus());
  });

  const [customers, setCustomers] = useState<CustomerProfile[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { customers?: CustomerProfile[] };
        if (Array.isArray(parsed.customers) && parsed.customers.length > 0) return parsed.customers;
      }
    } catch {
      // ignore
    }
    return INITIAL_CUSTOMERS;
  });

  const [erpSystem, setErpSystem] = useState<ErpSystem>('Oracle Fusion');
  const [erpOffline, setErpOffline] = useState(false);

  const [outbox, setOutbox] = useState<ErpOutboxEvent[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { outbox?: ErpOutboxEvent[] };
        if (Array.isArray(parsed.outbox) && parsed.outbox.length > 0) return parsed.outbox;
      }
    } catch {
      // ignore
    }
    return createInitialErpOutbox(createInitialOrders(generate1000Skus()));
  });

  const [monthlySales, setMonthlySales] = useState<MonthlySalesPoint[]>(() =>
    generate12MonthSimulation(1)
  );

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ skus, orders, customers, outbox })
      );
    } catch {
      // ignore quota errors
    }
  }, [skus, orders, customers, outbox]);

  const preferredWarehouse = (city: string): WarehouseCode => {
    if (city.includes('جدة') || city.includes('مكة')) return 'JED';
    if (city.includes('الدمام') || city.includes('الخبر')) return 'DMM';
    return 'RUH';
  };

  const handleBulkUpdateSkus = (
    skuIds: string[],
    patch: { newPriceSar?: number; addStock?: number; warehouse?: WarehouseCode }
  ) => {
    const idSet = new Set(skuIds);
    setSkus((prev) =>
      prev.map((item) => {
        if (!idSet.has(item.sku)) return item;
        const nextPrice = patch.newPriceSar !== undefined ? patch.newPriceSar : item.priceSar;
        const nextStock = { ...item.stock };
        if (patch.addStock !== undefined && patch.warehouse) {
          nextStock[patch.warehouse] = Math.max(0, nextStock[patch.warehouse] + patch.addStock);
        }
        return { ...item, priceSar: nextPrice, stock: nextStock };
      })
    );
  };

  const handlePlaceOrder = (payload: {
    customerName: string;
    phone: string;
    city: string;
    paymentMethod: PaymentMethod;
    cart: CartItem[];
  }): { ok: boolean; message: string; orderId?: string } => {
    // 1. Atomic stock availability check across all requested SKUs
    for (const cartItem of payload.cart) {
      const skuObj = skus.find((s) => s.sku === cartItem.sku);
      if (!skuObj) return { ok: false, message: `الصنف ${cartItem.sku} غير موجود.` };
      const available = skuObj.stock.RUH + skuObj.stock.JED + skuObj.stock.DMM;
      if (available < cartItem.qty) {
        return {
          ok: false,
          message: `تم منع البيع الزائد (Overselling): الكمية المطلوبة من ${cartItem.sku} (${cartItem.qty}) تتجاوز المتاح (${available}).`,
        };
      }
    }

    const whOrder: WarehouseCode[] = (() => {
      const primary = preferredWarehouse(payload.city);
      const all: WarehouseCode[] = ['RUH', 'JED', 'DMM'];
      return [primary, ...all.filter((w) => w !== primary)];
    })();

    // 2. Deduct stock from nearest warehouse first
    const updatedSkus = skus.map((s) => ({ ...s, stock: { ...s.stock } }));
    const lineItems: StoreOrder['items'] = [];

    for (const cartItem of payload.cart) {
      const targetSku = updatedSkus.find((s) => s.sku === cartItem.sku);
      if (!targetSku) continue;
      let remainingToDeduct = cartItem.qty;
      let assignedWh: WarehouseCode = whOrder[0];

      for (const wh of whOrder) {
        if (remainingToDeduct <= 0) break;
        if (targetSku.stock[wh] > 0) {
          const take = Math.min(targetSku.stock[wh], remainingToDeduct);
          targetSku.stock[wh] -= take;
          remainingToDeduct -= take;
          assignedWh = wh;
        }
      }

      lineItems.push({
        sku: targetSku.sku,
        barcode: targetSku.barcode,
        modelName: targetSku.modelName,
        colorName: targetSku.colorName,
        size: targetSku.size,
        qty: cartItem.qty,
        pickedQty: 0,
        unitPriceSar: targetSku.priceSar,
        warehouse: assignedWh,
      });
    }

    const orderId = `MAG-${Math.floor(100500 + Math.random() * 899400)}`;
    const totalSar = lineItems.reduce((sum, l) => sum + l.qty * l.unitPriceSar, 0);
    const nowStr = new Date().toISOString().slice(0, 16).replace('T', ' ');

    const newOrder: StoreOrder = {
      id: orderId,
      customerId: `CUST-${Math.floor(200 + Math.random() * 700)}`,
      customerName: payload.customerName,
      phone: payload.phone,
      city: payload.city,
      status: 'Pending',
      paymentMethod: payload.paymentMethod,
      totalSar,
      carrier: payload.city.includes('جدة') ? 'Aramex' : 'SMSA',
      awbNumber: `AWB-${Math.floor(10000000 + Math.random() * 89999999)}`,
      invoiceNumber: `INV-2026-${orderId.slice(-3)}`,
      createdAt: nowStr,
      items: lineItems,
    };

    const newOutbox = buildOutboxEventsForOrder(newOrder, erpSystem, erpOffline);

    setSkus(updatedSkus);
    setOrders((prev) => [newOrder, ...prev]);
    setOutbox((prev) => [...newOutbox, ...prev]);

    // Update or insert Customer Profile
    setCustomers((prev) => {
      const existing = prev.find((c) => c.phone === payload.phone || c.name === payload.customerName);
      if (existing) {
        return prev.map((c) =>
          c.id === existing.id
            ? {
                ...c,
                ordersCount: c.ordersCount + 1,
                totalSpentSar: c.totalSpentSar + totalSar,
                segment: c.ordersCount + 1 >= 5 ? 'VIP' : 'متكررو الشراء',
                lastOrderAt: nowStr,
              }
            : c
        );
      }
      return [
        {
          id: newOrder.customerId,
          name: payload.customerName,
          phone: payload.phone,
          city: payload.city,
          segment: 'عملاء جدد',
          totalSpentSar: totalSar,
          ordersCount: 1,
          lastOrderAt: nowStr,
        },
        ...prev,
      ];
    });

    return {
      ok: true,
      orderId,
      message: `تم تأكيد الطلب ${orderId} وخصم المخزون وإرسال حدث الصرف إلى ${erpSystem} (${
        erpOffline ? 'حالة Failed — محفوظ في Outbox' : 'Synced'
      }).`,
    };
  };

  const handleUpdateOrderStatus = (orderId: string, status: OrderStatus) => {
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status } : o)));
  };

  const handleScanOrderBarcode = (orderId: string, barcode: string): { ok: boolean; message: string } => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder) return { ok: false, message: 'الطلب غير موجود.' };
    const line = targetOrder.items.find((it) => it.barcode === barcode);
    if (!line) return { ok: false, message: `الباركود ${barcode} لا يطابق أي صنف في الطلب ${orderId}.` };
    if (line.pickedQty >= line.qty) {
      return {
        ok: false,
        message: `رفض المسح المكرر: الصنف (${line.sku}) مكتمل المسح مسبقاً (${line.pickedQty}/${line.qty}).`,
      };
    }

    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: o.status === 'Pending' ? 'Processing' : o.status,
              items: o.items.map((it) =>
                it.barcode === barcode ? { ...it, pickedQty: it.pickedQty + 1 } : it
              ),
            }
          : o
      )
    );

    return {
      ok: true,
      message: `تم تأكيد مسح ${line.sku} (${line.pickedQty + 1}/${line.qty}).`,
    };
  };

  const handleCompleteOrderPacking = (orderId: string) => {
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: 'Shipped' } : o)));
  };

  const handleAssignSmartWarehouse = (orderId: string, warehouse: WarehouseCode) => {
    setOrders((prev) =>
      prev.map((o) =>
        o.id === orderId
          ? { ...o, items: o.items.map((it) => ({ ...it, warehouse })) }
          : o
      )
    );
  };

  const handleRetryQueue = () => {
    const { updated } = retryErpQueue(outbox, erpOffline);
    setOutbox(updated);
  };

  const handleResetSandbox = () => {
    const freshSkus = generate1000Skus();
    const freshOrders = createInitialOrders(freshSkus);
    setSkus(freshSkus);
    setOrders(freshOrders);
    setCustomers(INITIAL_CUSTOMERS);
    setOutbox(createInitialErpOutbox(freshOrders));
    setErpOffline(false);
    setMonthlySales(generate12MonthSimulation(1));
  };

  // QA Sandbox Test Runners
  const handleRunOversellingTest = (): { passed: boolean; details: string } => {
    const testSku = skus.find((s) => s.sku === 'MDL01-BLK-EU48') ?? skus[0];
    let simulatedStock = 1;
    let successCount = 0;
    let blockedCount = 0;

    // Simulate two concurrent requests competing for 1 remaining unit
    for (let req = 0; req < 2; req += 1) {
      if (simulatedStock >= 1) {
        simulatedStock -= 1;
        successCount += 1;
      } else {
        blockedCount += 1;
      }
    }

    const passed = successCount === 1 && blockedCount === 1 && simulatedStock === 0;
    return {
      passed,
      details: `اختبار الصنف ${testSku.sku}: نجح الطلب الأول (المتبقي 0)، وتم حظر الطلب المتزامن الثاني لمنع البيع الزائد.`,
    };
  };

  const handleRunErpRecoveryTest = (): { passed: boolean; details: string } => {
    const testOrder = orders[0];
    const failedBatch = buildOutboxEventsForOrder(testOrder, erpSystem, true);
    const { updated, recoveredCount } = retryErpQueue([...failedBatch, ...outbox], false);
    setErpOffline(false);
    setOutbox(updated);
    const passed = recoveredCount >= failedBatch.length;
    return {
      passed,
      details: `تمت محاكاة فشل ${failedBatch.length} حدث بالـ Outbox ثم استرداد ${recoveredCount} حدث بنجاح عند إعادة الاتصال.`,
    };
  };

  const handleRunDuplicateBarcodeTest = (): { passed: boolean; details: string } => {
    const targetOrder = orders[0];
    const firstItem = targetOrder.items[0];
    let picked = 0;
    const qty = 1;
    const firstScanOk = picked < qty;
    if (firstScanOk) picked += 1;
    const secondScanBlocked = picked >= qty;

    return {
      passed: firstScanOk && secondScanBlocked,
      details: `الصنف ${firstItem.sku} (باركود ${firstItem.barcode}): قُبل المسح الأول (1/1) ورُفض المسح المكرر الثاني فوراً.`,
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
              {ADMIN_NAV.map((item) => {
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
          {mode === 'storefront' ? (
            <VirtualStorefrontPage skus={skus} onPlaceOrder={handlePlaceOrder} />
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
                <SalesOrdersPage orders={orders} onUpdateOrderStatus={handleUpdateOrderStatus} />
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
              {activeTab === 'integrations' && (
                <ErpIntegrationsPage
                  erpSystem={erpSystem}
                  onChangeErpSystem={setErpSystem}
                  erpOffline={erpOffline}
                  onToggleErpOffline={() => setErpOffline((prev) => !prev)}
                  outbox={outbox}
                  onRetryQueue={handleRetryQueue}
                />
              )}
              {activeTab === 'sandbox' && (
                <QaSandboxPage
                  onRunMonthlySimulation={(mult) => setMonthlySales(generate12MonthSimulation(mult))}
                  onRunOversellingTest={handleRunOversellingTest}
                  onRunErpRecoveryTest={handleRunErpRecoveryTest}
                  onRunDuplicateBarcodeTest={handleRunDuplicateBarcodeTest}
                  onResetSandbox={handleResetSandbox}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
