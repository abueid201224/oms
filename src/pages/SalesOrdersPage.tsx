import { useState } from 'react';
import { CreditCard, Download, FileDown, FileText, Search, Truck } from 'lucide-react';
import { OrderPaymentStatus, OrderStatus, PaymentTransaction, StoreOrder } from '../types/catalog';
import { downloadCsvFile, downloadJsonFile } from '../utils/exportCsvJson';
import { downloadPdfReport } from '../utils/exportPdf';

interface SalesOrdersPageProps {
  orders: StoreOrder[];
  payments?: PaymentTransaction[];
  onUpdateOrderStatus: (orderId: string, status: OrderStatus) => Promise<{ ok: boolean; message: string }>;
  onInitiatePayment?: (orderId: string) => Promise<{ ok: boolean; message: string }>;
  onUpdatePaymentStatus?: (orderId: string, status: OrderPaymentStatus) => Promise<{ ok: boolean; message: string }>;
}

const STATUS_OPTIONS: ('all' | OrderStatus)[] = [
  'all',
  'Pending',
  'Processing',
  'Shipped',
  'Completed',
  'Returned',
];

export function SalesOrdersPage({
  orders,
  payments = [],
  onUpdateOrderStatus,
  onInitiatePayment,
  onUpdatePaymentStatus,
}: SalesOrdersPageProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string>(orders[0]?.id ?? '');
  const [statusFeedback, setStatusFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [paymentFeedback, setPaymentFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  const filtered = orders.filter((o) => {
    if (statusFilter !== 'all' && o.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (
      q &&
      !o.id.toLowerCase().includes(q) &&
      !o.customerName.toLowerCase().includes(q) &&
      !o.awbNumber.toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });

  const activeOrder = orders.find((o) => o.id === selectedOrderId) ?? filtered[0];

  const handleExportCsv = () => {
    downloadCsvFile(
      'magento-oms-orders.csv',
      ['OrderID', 'Customer', 'City', 'Status', 'Payment', 'Carrier', 'AWB', 'Total_SAR', 'CreatedAt'],
      filtered.map((o) => [
        o.id,
        o.customerName,
        o.city,
        o.status,
        o.paymentMethod,
        o.carrier,
        o.awbNumber,
        o.totalSar,
        o.createdAt,
      ])
    );
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">المبيعات والطلبات (Magento Sales Grid)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              إدارة الطلبات الواردة من تطبيق المبيعات الافتراضي وإصدار الفواتير وبوالص الشحن
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-60">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث برقم الطلب أو العميل..."
                className="w-full pr-8 pl-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg"
              />
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => downloadJsonFile('magento-oms-orders.json', filtered)}
              className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>JSON</span>
            </button>
            <button
              type="button"
              data-testid="sales-export-pdf"
              onClick={() =>
                downloadPdfReport('magento-oms-orders.pdf', {
                  title: 'تقرير المبيعات والطلبات — مِدار OMS',
                  subtitle: `عدد الطلبات المصدّرة: ${filtered.length}`,
                  summaryLines: [
                    `الإجمالي المالي للنتائج: ${filtered.reduce((s, o) => s + o.totalSar, 0).toLocaleString()} ر.س`,
                  ],
                  headers: ['رقم الطلب', 'العميل', 'المدينة', 'الحالة', 'الدفع', 'الإجمالي'],
                  rows: filtered.map((o) => [
                    o.id,
                    o.customerName,
                    o.city,
                    o.status,
                    `${o.paymentMethod}${o.paymentStatus ? ' (' + o.paymentStatus + ')' : ''}`,
                    `${o.totalSar} ر.س`,
                  ]),
                })
              }
              className="px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 flex items-center gap-1.5 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {STATUS_OPTIONS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {st === 'all' ? 'الكل' : st}
            </button>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                  <th className="py-3 px-3">رقم الطلب</th>
                  <th className="py-3 px-3">العميل والمدينة</th>
                  <th className="py-3 px-3">الدفع والشحن</th>
                  <th className="py-3 px-3">الحالة</th>
                  <th className="py-3 px-3">الإجمالي</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((order) => (
                  <tr
                    key={order.id}
                    onClick={() => setSelectedOrderId(order.id)}
                    className={`cursor-pointer transition-colors ${
                      activeOrder?.id === order.id ? 'bg-teal-50/40' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-3 font-mono">
                      <div className="font-bold text-slate-900">{order.id}</div>
                      <div className="text-[11px] text-slate-500">{order.createdAt}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-medium text-slate-900">{order.customerName}</div>
                      <div className="text-slate-500">{order.city}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="text-slate-800">{order.paymentMethod}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {order.carrier} · {order.awbNumber}
                      </div>
                    </td>
                    <td className="py-3 px-3 font-mono font-semibold text-slate-800">{order.status}</td>
                    <td className="py-3 px-3 font-mono tabular-nums font-bold text-slate-900">
                      {order.totalSar.toLocaleString()} ر.س
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          {activeOrder ? (
            <>
              <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                <div>
                  <p className="font-mono text-xs text-slate-500">{activeOrder.id}</p>
                  <h3 className="text-base font-bold text-slate-900">{activeOrder.customerName}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {activeOrder.city} · <span className="font-mono">{activeOrder.phone}</span>
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold px-2.5 py-1 bg-slate-100 rounded text-slate-800">
                  {activeOrder.status}
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <p className="font-semibold text-slate-800">بنود الطلب (Simple SKUs والمصادر المخصّصة):</p>
                {activeOrder.items.map((it, lineIdx) => (
                  <div
                    key={`${it.sku}-${lineIdx}`}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-medium text-slate-900">
                        {it.modelName}
                        {it.bundleId ? (
                          <span className="mr-1.5 px-1.5 py-0.5 text-[10px] rounded bg-teal-50 text-teal-800 border border-teal-200">
                            {it.bundleId}
                          </span>
                        ) : null}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {it.sku} · {it.colorName} · {it.size} ·{' '}
                        {it.allocations && it.allocations.length > 0
                          ? it.allocations.map((a) => `${a.warehouse}:${a.qty}`).join(' + ')
                          : `مستودع ${it.warehouse}`}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                      {it.qty} × {it.unitPriceSar} ر.س
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-lg border border-slate-200 bg-slate-50 grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-teal-700" />
                  <span>فاتورة: <strong className="font-mono">{activeOrder.invoiceNumber}</strong></span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-teal-700" />
                  <span>بوليصة: <strong className="font-mono">{activeOrder.awbNumber}</strong></span>
                </div>
                <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200">
                  <span className="flex items-center gap-1.5">
                    <CreditCard className="w-3.5 h-3.5 text-teal-700" />
                    <span>
                      الدفع: <strong>{activeOrder.paymentMethod}</strong> ·{' '}
                      <span className="font-mono">{activeOrder.paymentStatus ?? 'Pending'}</span>
                      {activeOrder.paymentRef ? ` (${activeOrder.paymentRef})` : ''}
                    </span>
                  </span>
                  {activeOrder.status !== 'Cancelled' && activeOrder.paymentStatus !== 'Paid' && (
                    <div className="flex items-center gap-1.5">
                      {onInitiatePayment && (
                        <button
                          type="button"
                          onClick={() => void onInitiatePayment(activeOrder.id).then(setPaymentFeedback)}
                          className="px-2 py-1 rounded bg-white border border-slate-300 text-[11px] font-semibold hover:bg-slate-100 cursor-pointer"
                        >
                          تهيئة MyFatoorah
                        </button>
                      )}
                      {onUpdatePaymentStatus && (
                        <button
                          type="button"
                          onClick={() => void onUpdatePaymentStatus(activeOrder.id, 'Paid').then(setPaymentFeedback)}
                          className="px-2 py-1 rounded bg-teal-700 text-white text-[11px] font-semibold hover:bg-teal-800 cursor-pointer"
                        >
                          تأكيد التحصيل
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {paymentFeedback && (
                <p
                  className={`text-xs rounded-lg px-2.5 py-1.5 border ${
                    paymentFeedback.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {paymentFeedback.message}
                </p>
              )}
              {(() => {
                const orderTx = payments.find((p) => p.orderId === activeOrder.id);
                if (!orderTx) return null;
                return (
                  <p className="text-[11px] font-mono text-slate-500">
                    سجل البوابة: {orderTx.gateway} ({orderTx.mode}) · {orderTx.invoiceId} · {orderTx.status}
                  </p>
                );
              })()}

              <div className="space-y-2 pt-1">
                <label className="block text-xs font-semibold text-slate-800">تحديث حالة الطلب:</label>
                <div className="flex flex-wrap gap-1.5">
                  {(['Pending', 'Processing', 'Shipped', 'Completed', 'Returned'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => void onUpdateOrderStatus(activeOrder.id, st).then(setStatusFeedback)}
                      className={`px-2.5 py-1.5 text-xs font-mono rounded border cursor-pointer ${
                        activeOrder.status === st
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                {statusFeedback && (
                  <p
                    className={`text-xs rounded-lg px-2.5 py-1.5 border ${
                      statusFeedback.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {statusFeedback.message}
                  </p>
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
