import { useState } from 'react';
import { Users } from 'lucide-react';
import { CustomerProfile, StoreOrder } from '../types/catalog';

interface CustomersPageProps {
  customers: CustomerProfile[];
  orders: StoreOrder[];
}

export function CustomersPage({ customers, orders }: CustomersPageProps) {
  const [segmentFilter, setSegmentFilter] = useState<'all' | CustomerProfile['segment']>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(customers[0]?.id ?? '');

  const filtered = customers.filter((c) => segmentFilter === 'all' || c.segment === segmentFilter);
  const activeCustomer = customers.find((c) => c.id === selectedCustomerId) ?? filtered[0];
  const customerOrders = activeCustomer
    ? orders.filter((o) => o.customerId === activeCustomer.id || o.customerName === activeCustomer.name)
    : [];

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-teal-700" />
            قاعدة العملاء وشرائح الولاء (Customer Segments)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            تصنيف العملاء إلى VIP، متكرري الشراء، وعملاء جدد مع استعراض سجل الطلبات الفوري
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
          {(['all', 'VIP', 'متكررو الشراء', 'عملاء جدد'] as const).map((seg) => (
            <button
              key={seg}
              type="button"
              onClick={() => setSegmentFilter(seg)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                segmentFilter === seg ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {seg === 'all' ? 'الكل' : seg}
            </button>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                <th className="py-3 px-4">العميل</th>
                <th className="py-3 px-4">الشريحة</th>
                <th className="py-3 px-4">المدينة</th>
                <th className="py-3 px-4">الطلبات</th>
                <th className="py-3 px-4">الائتمان المستهلك / الحد</th>
                <th className="py-3 px-4">إجمالي الإنفاق</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.map((cust) => (
                <tr
                  key={cust.id}
                  onClick={() => setSelectedCustomerId(cust.id)}
                  className={`cursor-pointer ${
                    activeCustomer?.id === cust.id ? 'bg-teal-50/40' : 'hover:bg-slate-50'
                  }`}
                >
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{cust.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">{cust.phone}</div>
                  </td>
                  <td className="py-3 px-4 font-semibold text-teal-800">{cust.segment}</td>
                  <td className="py-3 px-4 text-slate-700">{cust.city}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-900">{cust.ordersCount}</td>
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-800">
                    {cust.creditSpentSar.toLocaleString()} / {cust.creditLimitSar.toLocaleString()} ر.س
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums font-bold text-slate-900">
                    {cust.totalSpentSar.toLocaleString()} ر.س
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          {activeCustomer ? (
            <>
              <div className="border-b border-slate-200 pb-3 space-y-1">
                <p className="text-xs font-mono text-slate-500">{activeCustomer.id}</p>
                <h3 className="text-base font-bold text-slate-900">{activeCustomer.name}</h3>
                <p className="text-xs text-slate-600">
                  {activeCustomer.segment} · {activeCustomer.city} · آخر طلب: {activeCustomer.lastOrderAt}
                </p>
                <p className="text-xs font-mono tabular-nums text-teal-900">
                  الرصيد الآجل المستهلك: {activeCustomer.creditSpentSar.toLocaleString()} ر.س من أصل{' '}
                  {activeCustomer.creditLimitSar.toLocaleString()} ر.س
                </p>
              </div>

              <div className="space-y-2 text-xs">
                <p className="font-semibold text-slate-900">سجل طلبات العميل ({customerOrders.length}):</p>
                {customerOrders.length === 0 ? (
                  <p className="text-slate-500 py-4 text-center border border-dashed border-slate-200 rounded-lg">
                    لا توجد طلبات مسجلة لهذا العميل في الجلسة الحالية.
                  </p>
                ) : (
                  customerOrders.map((ord) => (
                    <div
                      key={ord.id}
                      className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between"
                    >
                      <div>
                        <div className="font-mono font-bold text-slate-900">{ord.id}</div>
                        <div className="text-slate-500">
                          {ord.paymentMethod} · {ord.status}
                        </div>
                      </div>
                      <div className="font-mono tabular-nums font-bold text-slate-900">
                        {ord.totalSar.toLocaleString()} ر.س
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
