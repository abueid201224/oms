import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../api/client';

interface DepartmentOption {
  key: string;
  titleAr: string;
}

interface Kpi {
  key: string;
  labelAr: string;
  unit: 'count' | 'sar' | 'ratio' | 'units' | 'flag';
  value: number | null;
  status: 'measured' | 'not_measured';
  formulaAr: string;
  basisAr: string;
}

interface ReportTable {
  key: string;
  titleAr: string;
  columns: string[];
  rows: (string | number)[][];
}

interface DepartmentReport {
  department: string;
  titleAr: string;
  generatedAt: string;
  notesAr: string[];
  kpis: Kpi[];
  tables: ReportTable[];
}

const WAREHOUSES = ['RUH', 'JED', 'DMM'];
const STATUSES = ['Pending', 'Processing', 'Shipped', 'Completed', 'Returned', 'Cancelled'];
const PAYMENTS = ['مدى', 'Apple Pay', 'Tabby', 'Tamara', 'COD', 'رصيد آجل'];
const CARRIERS = ['SMSA', 'Aramex', 'AJEX', 'SPL'];
const NOT_MEASURED = 'غير مقاس / يُثبت بالقياس الميداني';

type Filters = Record<string, string>;

/** Formats a KPI value for display. Not-measured values never show as zero. */
function formatKpi(k: Kpi): string {
  if (k.status !== 'measured' || k.value === null) return NOT_MEASURED;
  switch (k.unit) {
    case 'sar':
      return `${k.value.toLocaleString('ar-SA', { maximumFractionDigits: 2 })} ريال`;
    case 'ratio':
      return `${(k.value * 100).toLocaleString('ar-SA', { maximumFractionDigits: 1 })}%`;
    case 'flag':
      return k.value === 1 ? 'سليمة' : 'تالفة';
    default:
      return k.value.toLocaleString('ar-SA');
  }
}

/** Columns whose header names a ratio are shown as percentages. */
function formatCell(column: string, cell: string | number): string {
  if (typeof cell !== 'number') return cell;
  if (/نسبة|الحصة/.test(column)) return `${(cell * 100).toLocaleString('ar-SA', { maximumFractionDigits: 1 })}%`;
  return cell.toLocaleString('ar-SA', { maximumFractionDigits: 2 });
}

export function ReportCenterPage() {
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [department, setDepartment] = useState('');
  const [filters, setFilters] = useState<Filters>({});
  const [report, setReport] = useState<DepartmentReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.reportDepartments().then((res) => {
      if (res.status !== 200) {
        setError(res.data?.message ?? 'تعذر تحميل الأقسام.');
        return;
      }
      const list: DepartmentOption[] = res.data.departments;
      setDepartments(list);
      if (list.length > 0) setDepartment(list[0].key);
    });
  }, []);

  const activeFilters = (): Filters => {
    const out: Filters = { department };
    for (const [k, v] of Object.entries(filters)) if (v.trim() !== '') out[k] = v.trim();
    return out;
  };

  const run = async () => {
    if (!department) return;
    setLoading(true);
    setError(null);
    const res = await api.report(activeFilters());
    setLoading(false);
    if (res.status !== 200) {
      setReport(null);
      setError(res.data?.message ?? 'تعذر إنشاء التقرير.');
      return;
    }
    setReport(res.data as DepartmentReport);
  };

  useEffect(() => {
    if (department) void run();
    // Re-run when the department changes; filters apply on the button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [department]);

  const setFilter = (key: string, value: string) => setFilters((f) => ({ ...f, [key]: value }));
  const csvHref = `/api/reports/export?${new URLSearchParams({ ...activeFilters(), format: 'csv' }).toString()}`;

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border bg-white p-4">
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">القسم</span>
          <select className="rounded border px-2 py-1" value={department} onChange={(e) => setDepartment(e.target.value)}>
            {departments.map((d) => (
              <option key={d.key} value={d.key}>{d.titleAr}</option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">من</span>
          <input type="date" className="rounded border px-2 py-1" value={filters.from ?? ''} onChange={(e) => setFilter('from', e.target.value)} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">إلى</span>
          <input type="date" className="rounded border px-2 py-1" value={filters.to ?? ''} onChange={(e) => setFilter('to', e.target.value)} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">المستودع</span>
          <select className="rounded border px-2 py-1" value={filters.warehouse ?? ''} onChange={(e) => setFilter('warehouse', e.target.value)}>
            <option value="">الكل</option>
            {WAREHOUSES.map((w) => <option key={w} value={w}>{w}</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">الحالة</span>
          <select className="rounded border px-2 py-1" value={filters.status ?? ''} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">الكل</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">طريقة الدفع</span>
          <select className="rounded border px-2 py-1" value={filters.paymentMethod ?? ''} onChange={(e) => setFilter('paymentMethod', e.target.value)}>
            <option value="">الكل</option>
            {PAYMENTS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">شركة الشحن</span>
          <select className="rounded border px-2 py-1" value={filters.carrier ?? ''} onChange={(e) => setFilter('carrier', e.target.value)}>
            <option value="">الكل</option>
            {CARRIERS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">المدينة</span>
          <input className="rounded border px-2 py-1" value={filters.city ?? ''} onChange={(e) => setFilter('city', e.target.value)} />
        </label>
        <button type="button" onClick={run} disabled={loading} className="rounded bg-slate-900 px-4 py-1.5 text-sm text-white disabled:opacity-50">
          {loading ? 'جارٍ التحميل…' : 'تطبيق الفلاتر'}
        </button>
        {report && (
          <a href={csvHref} className="inline-flex items-center gap-1 rounded border px-3 py-1.5 text-sm text-slate-700">
            <Download size={14} /> تصدير CSV
          </a>
        )}
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}

      {report && (
        <>
          <div className="text-xs text-slate-500">
            {report.titleAr} · أُنشئ في {report.generatedAt.replace('T', ' ').slice(0, 16)} (UTC)
          </div>
          {report.notesAr.map((n) => (
            <div key={n} className="text-xs text-slate-600">ملاحظة: {n}</div>
          ))}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {report.kpis.map((k) => (
              <div key={k.key} className="rounded-xl border bg-white p-4">
                <div className="text-sm text-slate-600">{k.labelAr}</div>
                <div className={`mt-1 text-xl font-semibold ${k.status === 'measured' ? 'text-slate-900' : 'text-slate-400'}`}>
                  {formatKpi(k)}
                </div>
                <div className="mt-2 text-xs text-slate-500">المعادلة: {k.formulaAr}</div>
                <div className="text-xs text-slate-500">الأساس: {k.basisAr}</div>
              </div>
            ))}
          </div>

          {report.tables.map((t) => (
            <div key={t.key} className="overflow-x-auto rounded-xl border bg-white">
              <div className="border-b px-4 py-2 text-sm font-semibold">{t.titleAr}</div>
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    {t.columns.map((c) => <th key={c} className="px-3 py-2 text-right font-medium">{c}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.length === 0 && (
                    <tr><td className="px-3 py-3 text-slate-500" colSpan={t.columns.length}>لا توجد بيانات ضمن الفلاتر.</td></tr>
                  )}
                  {t.rows.map((row, i) => (
                    <tr key={i} className="border-t">
                      {row.map((cell, j) => (
                        <td key={j} className="px-3 py-2">{formatCell(t.columns[j], cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
