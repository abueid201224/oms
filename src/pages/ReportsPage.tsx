import { BarChart3, Download, FileDown } from 'lucide-react';
import { COLOR_OPTIONS } from '../data/catalogSeeder';
import { MonthlySalesPoint, SimpleSku } from '../types/catalog';
import { downloadCsvFile, downloadJsonFile } from '../utils/exportCsvJson';
import { downloadPdfReport } from '../utils/exportPdf';

interface ReportsPageProps {
  skus: SimpleSku[];
  monthlySales: MonthlySalesPoint[];
}

export function ReportsPage({ skus, monthlySales }: ReportsPageProps) {
  const totalRevenue = monthlySales.reduce((s, m) => s + m.revenueSar, 0);
  const totalOrders = monthlySales.reduce((s, m) => s + m.ordersCount, 0);

  const genderBreakdown = (['رجالي', 'نسائي', 'للجنسين'] as const).map((g) => {
    const items = skus.filter((s) => s.gender === g);
    const totalUnits = items.reduce((sum, s) => sum + s.stock.RUH + s.stock.JED + s.stock.DMM, 0);
    const avgPrice =
      items.length > 0 ? Math.round(items.reduce((s, i) => s + i.priceSar, 0) / items.length) : 0;
    return { gender: g, skuCount: items.length, totalUnits, avgPrice };
  });

  const ageBreakdown = (['بالغون', 'شباب', 'أطفال'] as const).map((age) => {
    const items = skus.filter((s) => s.ageGroup === age);
    const totalUnits = items.reduce((sum, s) => sum + s.stock.RUH + s.stock.JED + s.stock.DMM, 0);
    return {
      age,
      skuCount: items.length,
      totalUnits,
      sharePct: Math.round((items.length / Math.max(1, skus.length)) * 100),
    };
  });

  const colorPerformance = COLOR_OPTIONS.map((c, idx) => {
    const items = skus.filter((s) => s.colorCode === c.code);
    const stockUnits = items.reduce((sum, s) => sum + s.stock.RUH + s.stock.JED + s.stock.DMM, 0);
    const weight = [0.36, 0.24, 0.23, 0.17][idx] ?? 0.25;
    return {
      ...c,
      skuCount: items.length,
      stockUnits,
      estimatedSalesSar: Math.round(totalRevenue * weight),
    };
  });

  const handleExportMonthlyCsv = () => {
    downloadCsvFile(
      'magento-oms-12month-report.csv',
      ['Month', 'Season', 'Revenue_SAR', 'Orders', 'Apparel_%', 'Footwear_%'],
      monthlySales.map((m) => [
        m.month,
        m.seasonTag,
        m.revenueSar,
        m.ordersCount,
        m.apparelSharePct,
        m.footwearSharePct,
      ])
    );
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-teal-700" />
            التقارير والتحليلات التفصيلية (12 شهراً · الجنس · الفئة العمرية · الألوان)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            إجمالي المبيعات المحاكاة: {totalRevenue.toLocaleString()} ر.س · إجمالي الطلبات: {totalOrders.toLocaleString()}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportMonthlyCsv}
            className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير CSV</span>
          </button>
          <button
            type="button"
            onClick={() => downloadJsonFile('magento-oms-analytics.json', { monthlySales, genderBreakdown, ageBreakdown, colorPerformance })}
            className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>تصدير JSON</span>
          </button>
          <button
            type="button"
            data-testid="reports-export-pdf"
            onClick={() =>
              downloadPdfReport('magento-oms-analytics.pdf', {
                title: 'التقرير السنوي والموسمي — مِدار OMS',
                subtitle: `إجمالي المبيعات المحاكاة: ${totalRevenue.toLocaleString()} ر.س · الطلبات: ${totalOrders.toLocaleString()}`,
                headers: ['الشهر', 'الموسم', 'الطلبات', 'الإيرادات', 'ملابس/أحذية'],
                rows: monthlySales.map((m) => [
                  m.month,
                  m.seasonTag,
                  m.ordersCount,
                  `${m.revenueSar.toLocaleString()} ر.س`,
                  `${m.apparelSharePct}% / ${m.footwearSharePct}%`,
                ]),
              })
            }
            className="px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 flex items-center gap-1.5 cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>تصدير PDF</span>
          </button>
        </div>
      </section>

      {/* Monthly Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                <th className="py-2.5 px-4">الشهر</th>
                <th className="py-2.5 px-4">الموسم الخليجي</th>
                <th className="py-2.5 px-4">عدد الطلبات</th>
                <th className="py-2.5 px-4">الإيرادات (ر.س)</th>
                <th className="py-2.5 px-4">حصة الملابس / الأحذية</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {monthlySales.map((m) => (
                <tr key={m.month} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-semibold text-slate-900">{m.month}</td>
                  <td className="py-2.5 px-4 text-slate-700">{m.seasonTag}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900">
                    {m.ordersCount.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-slate-900">
                    {m.revenueSar.toLocaleString()} ر.س
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600">
                    ملابس {m.apparelSharePct}% · أحذية {m.footwearSharePct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Gender, Age Group, and Color Performance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">تحليل الجنس (Gender)</h3>
          <div className="space-y-2 text-xs">
            {genderBreakdown.map((g) => (
              <div key={g.gender} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-900">{g.gender}</div>
                  <div className="text-slate-500 font-mono">{g.skuCount} SKU</div>
                </div>
                <div className="text-left font-mono tabular-nums">
                  <div className="font-bold text-slate-900">{g.totalUnits.toLocaleString()} قطعة</div>
                  <div className="text-slate-500">متوسط {g.avgPrice} ر.س</div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">تحليل الفئة العمرية (Age Group)</h3>
          <div className="space-y-2 text-xs">
            {ageBreakdown.map((a) => (
              <div key={a.age} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-900">{a.age}</div>
                  <div className="text-slate-500 font-mono">{a.skuCount} SKU ({a.sharePct}%)</div>
                </div>
                <div className="font-mono tabular-nums font-bold text-teal-800">
                  {a.totalUnits.toLocaleString()} قطعة
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">أداء الألوان (Color Performance)</h3>
          <div className="space-y-2 text-xs">
            {colorPerformance.map((c) => (
              <div key={c.code} className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-3.5 h-3.5 rounded border border-slate-300" style={{ backgroundColor: c.hex }} />
                  <span className="font-semibold text-slate-900">{c.name}</span>
                </div>
                <div className="font-mono tabular-nums text-left">
                  <div className="font-bold text-slate-900">{c.estimatedSalesSar.toLocaleString()} ر.س</div>
                  <div className="text-[11px] text-slate-500">{c.stockUnits.toLocaleString()} قطعة متاحة</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
