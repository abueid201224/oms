import { useState } from 'react';
import { Download, FileText, Search, Truck } from 'lucide-react';
import { OrderStatus, StoreOrder } from '../types/catalog';
import { downloadCsvFile, downloadJsonFile } from '../utils/exportCsvJson';

interface SalesOrdersPageProps {
  orders: StoreOrder[];
  onUpdateOrderStatus: (orderId: string, status: OrderStatus) => void;
}

const STATUS_OPTIONS: ('all' | OrderStatus)[] = [
  'all',
  'Pending',
  'Processing',
  'Shipped',
  'Completed',
  'Returned',
];

export function SalesOrdersPage({ orders, onUpdateOrderStatus }: SalesOrdersPageProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string>(orders[0]?.id ?? '');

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
                <p className="font-semibold text-slate-800">بنود الطلب (Simple SKUs):</p>
                {activeOrder.items.map((it) => (
                  <div
                    key={it.sku}
                    className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between"
                  >
                    <div>
                      <div className="font-medium text-slate-900">{it.modelName}</div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {it.sku} · {it.colorName} · {it.size} · مستودع {it.warehouse}
                      </div>
                    </div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900">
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
              </div>

              <div className="space-y-2 pt-1">
                <label className="block text-xs font-semibold text-slate-800">تحديث حالة الطلب:</label>
                <div className="flex flex-wrap gap-1.5">
                  {(['Pending', 'Processing', 'Shipped', 'Completed', 'Returned'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => onUpdateOrderStatus(activeOrder.id, st)}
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
              </div>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
