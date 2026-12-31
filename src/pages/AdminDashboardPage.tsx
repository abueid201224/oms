import { AlertTriangle, ArrowUpLeft, Layers, PackageCheck, ShoppingBag, TrendingUp } from 'lucide-react';
import { COLOR_OPTIONS, CONFIGURABLE_MODELS } from '../data/catalogSeeder';
import { AdminTabId, MonthlySalesPoint, SimpleSku, StoreOrder } from '../types/catalog';

interface AdminDashboardPageProps {
  skus: SimpleSku[];
  orders: StoreOrder[];
  monthlySales: MonthlySalesPoint[];
  onNavigateTab: (tab: AdminTabId) => void;
}

export function AdminDashboardPage({
  skus,
  orders,
  monthlySales,
  onNavigateTab,
}: AdminDashboardPageProps) {
  const totalLiveRevenue = orders.reduce((sum, o) => sum + o.totalSar, 0);
  const annualSimulatedRevenue = monthlySales.reduce((sum, m) => sum + m.revenueSar, 0);
  const pendingOrdersCount = orders.filter((o) => o.status === 'Pending' || o.status === 'Processing').length;

  const lowStockSkus = skus.filter((s) => s.stock.RUH + s.stock.JED + s.stock.DMM <= 4);
  const totalStockUnits = skus.reduce((s, item) => s + item.stock.RUH + item.stock.JED + item.stock.DMM, 0);
  const maxMonthRev = Math.max(...monthlySales.map((m) => m.revenueSar), 1);

  // Compute Top Sellers / Inventory Depth by Color & Age Group
  const colorStats = COLOR_OPTIONS.map((c) => {
    const matching = skus.filter((s) => s.colorCode === c.code);
    const units = matching.reduce((sum, s) => sum + s.stock.RUH + s.stock.JED + s.stock.DMM, 0);
    return { ...c, skuCount: matching.length, units };
  });

  const ageStats = (['بالغون', 'شباب', 'أطفال'] as const).map((age) => {
    const matching = skus.filter((s) => s.ageGroup === age);
    const units = matching.reduce((sum, s) => sum + s.stock.RUH + s.stock.JED + s.stock.DMM, 0);
    return { age, skuCount: matching.length, units };
  });

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>إجمالي المبيعات السنوية (12 شهراً)</span>
            <TrendingUp className="w-4 h-4 text-teal-700" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {annualSimulatedRevenue.toLocaleString()} ر.س
          </p>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums">
            طلبات اليوم الحية: {totalLiveRevenue.toLocaleString()} ر.س
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>الطلبات المعلقة وقيد التجهيز</span>
            <ShoppingBag className="w-4 h-4 text-amber-700" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {pendingOrdersCount} / {orders.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigateTab('sales')}
            className="text-[11px] font-medium text-teal-700 hover:underline flex items-center gap-1 cursor-pointer"
          >
            <span>معالجة الطلبات</span>
            <ArrowUpLeft className="w-3 h-3" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>الأصناف الفرعية النشطة (SKUs)</span>
            <Layers className="w-4 h-4 text-slate-700" />
          </div>
          <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {skus.length.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-500 font-mono tabular-nums">
            {CONFIGURABLE_MODELS.length} موديلات · {totalStockUnits.toLocaleString()} قطعة بالمستودعات
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>تنبيهات انخفاض المخزون (&le; 4 قطع)</span>
            <AlertTriangle className="w-4 h-4 text-rose-700" />
          </div>
          <p className="text-2xl font-bold text-rose-700 font-mono tabular-nums">
            {lowStockSkus.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigateTab('catalog')}
            className="text-[11px] font-medium text-teal-700 hover:underline flex items-center gap-1 cursor-pointer"
          >
            <span>مراجعة الأصناف الحرجة</span>
            <ArrowUpLeft className="w-3 h-3" />
          </button>
        </div>
      </section>

      {/* 12-Month Gulf Seasonal Sales Chart */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              أداء المبيعات الشهري ومواسم الذروة الخليجية (12 شهراً)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              يبرز ارتفاع الطلب في رمضان، الأعياد، اليوم الوطني السعودي، والجمعة البيضاء
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('reports')}
            className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
          >
            عرض التحليل التفصيلي
          </button>
        </div>

        <div className="grid grid-cols-12 gap-2 items-end h-52 pt-4 border-b border-slate-200 pb-2">
          {monthlySales.map((m) => {
            const heightPct = Math.max(12, Math.round((m.revenueSar / maxMonthRev) * 100));
            const isPeak = m.revenueSar >= 640000;
            return (
              <div key={m.month} className="flex flex-col items-center h-full justify-end gap-1.5 group">
                <span className="text-[10px] font-mono tabular-nums text-slate-600 hidden md:block">
                  {Math.round(m.revenueSar / 1000)}k
                </span>
                <div className="w-full flex-1 flex items-end">
                  <div
                    title={`${m.month} (${m.seasonTag}): ${m.revenueSar.toLocaleString()} ر.س`}
                    style={{ height: `${heightPct}%` }}
                    className={`w-full rounded-t-md transition-opacity ${
                      isPeak ? 'bg-teal-700' : 'bg-slate-300 group-hover:bg-slate-400'
                    }`}
                  />
                </div>
                <span className="text-[11px] font-medium text-slate-700 truncate max-w-full">
                  {m.month}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Top Attributes + Low Stock Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-teal-700" />
            توزيع الـ 1,000 صنف حسب اللون والفئة العمرية
          </h3>

          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-600">توزيع الألوان (250 SKU لكل لون):</p>
            {colorStats.map((c) => (
              <div key={c.code} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <span
                    className="w-3.5 h-3.5 rounded border border-slate-300 inline-block"
                    style={{ backgroundColor: c.hex }}
                  />
                  <span className="font-medium text-slate-900">{c.name}</span>
                  <span className="font-mono text-[11px] text-slate-500">({c.code})</span>
                </div>
                <div className="font-mono tabular-nums text-slate-700">
                  {c.skuCount} SKU · <strong className="text-slate-900">{c.units.toLocaleString()}</strong> قطعة
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2 pt-2">
            <p className="text-xs font-semibold text-slate-600">توزيع الفئات العمرية:</p>
            <div className="grid grid-cols-3 gap-2">
              {ageStats.map((a) => (
                <div key={a.age} className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                  <div className="font-semibold text-slate-900">{a.age}</div>
                  <div className="font-mono tabular-nums text-slate-600 mt-1">{a.skuCount} SKU</div>
                  <div className="font-mono tabular-nums text-teal-800 font-semibold">
                    {a.units.toLocaleString()} قطعة
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">أصناف تقترب من النفاد (الرياض / جدة / الدمام)</h3>
            <span className="text-xs font-mono text-rose-700 tabular-nums">{lowStockSkus.length} صنف</span>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-semibold">
                  <th className="py-2 px-3">SKU</th>
                  <th className="py-2 px-3">الموديل / المقاس</th>
                  <th className="py-2 px-3">الرياض</th>
                  <th className="py-2 px-3">جدة</th>
                  <th className="py-2 px-3">الدمام</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {lowStockSkus.slice(0, 6).map((item) => (
                  <tr key={item.sku} className="hover:bg-slate-50">
                    <td className="py-2 px-3 font-mono font-semibold text-slate-900">{item.sku}</td>
                    <td className="py-2 px-3">
                      <div className="text-slate-800 truncate max-w-[180px]">{item.modelName}</div>
                      <div className="text-[11px] text-slate-500">
                        {item.colorName} · {item.size}
                      </div>
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums font-bold text-rose-700">{item.stock.RUH}</td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-700">{item.stock.JED}</td>
                    <td className="py-2 px-3 font-mono tabular-nums text-slate-700">{item.stock.DMM}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
