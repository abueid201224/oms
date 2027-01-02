import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Pause, Play, Printer, Truck, XCircle } from 'lucide-react';
import { api } from '../api/client';
import { CARRIERS, Carrier, checkGates, GateIssue } from '../../server/gates';
import { can, Role } from '../../server/rbac';
import { StoreOrder } from '../types/catalog';

/** Same as the server's page cap and the grid page size in the plan. */
const PAGE_SIZE = 300;
const NON_SHIPPABLE_STATUSES: ReadonlySet<StoreOrder['status']> = new Set([
  'Shipped',
  'Completed',
  'Returned',
  'Cancelled',
]);

interface Notice {
  tone: 'ok' | 'err';
  text: string;
}

interface JobState {
  id: string;
  kind: 'shipping' | 'labels';
  status: 'queued' | 'running' | 'done';
  total: number;
  processed: number;
  results: { orderId: string; status: 'ok' | 'skipped' | 'failed'; code?: string; message?: string }[];
}

const STATUS_LABEL: Record<JobState['results'][number]['status'], string> = {
  ok: 'تم',
  skipped: 'تم تخطيه',
  failed: 'فشل',
};

export function OrdersGridPage({
  role,
  onChanged,
  onUnauthorized,
}: {
  role: Role;
  onChanged: () => Promise<void>;
  onUnauthorized: () => void;
}) {
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<StoreOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [userProcess, setUserProcess] = useState('نافذة الطلبات');
  const [carrier, setCarrier] = useState<Carrier>('Aramex');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [cancelFor, setCancelFor] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [job, setJob] = useState<JobState | null>(null);
  const [busy, setBusy] = useState(false);

  const ctx = { userProcess: userProcess.trim(), fromApp: 'web' };
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = async (p: number) => {
    setLoading(true);
    try {
      const r = await api.ordersPage(p * PAGE_SIZE, PAGE_SIZE);
      if (r.status === 401) return onUnauthorized();
      if (r.status !== 200) return setNotice({ tone: 'err', text: 'تعذر تحميل الطلبات.' });
      setRows(r.data.orders);
      setTotal(r.data.total);
    } catch {
      setNotice({ tone: 'err', text: 'تعذر الوصول إلى الخادم.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
    // Reload when the page changes; the page index is the only input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const refresh = async () => {
    await load(page);
    await onChanged();
  };

  const visible = useMemo(() => {
    const q = query.trim();
    if (!q) return rows;
    return rows.filter((o) => o.id.includes(q) || o.phone.includes(q) || o.customerName.includes(q));
  }, [rows, query]);

  const issuesFor = (o: StoreOrder, action: 'ship' | 'cancel' | 'hold' | 'unhold' | 'print_label'): GateIssue[] =>
    checkGates(o, action, ctx);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const runJob = async (kind: 'shipping' | 'labels') => {
    const ids = Array.from(selected);
    if (ids.length === 0) return setNotice({ tone: 'err', text: 'اختر طلبات أولاً.' });
    if (!ctx.userProcess) return setNotice({ tone: 'err', text: 'حدد User Process قبل التنفيذ.' });
    setBusy(true);
    setNotice(null);
    const body: Record<string, unknown> = {
      orderIds: ids,
      userProcess: ctx.userProcess,
      fromApp: ctx.fromApp,
      idempotencyKey: crypto.randomUUID(),
    };
    if (kind === 'shipping') body.carrier = carrier;
    try {
      const r = await api.submitJob(kind, body);
      if (r.status === 401) return onUnauthorized();
      if (r.status !== 202 && r.status !== 200) {
        return setNotice({ tone: 'err', text: (r.data && r.data.message) || 'تعذر بدء المهمة.' });
      }
      let current: JobState = r.data.job;
      setJob(current);
      while (current.status !== 'done') {
        await new Promise((resolve) => setTimeout(resolve, 400));
        const j = await api.job(current.id);
        if (j.status !== 200) break;
        current = j.data.job;
        setJob(current);
      }
      setSelected(new Set());
      await refresh();
    } catch {
      setNotice({ tone: 'err', text: 'انقطع الاتصال أثناء متابعة المهمة. راجع سجل التدقيق قبل إعادة المحاولة.' });
    } finally {
      setBusy(false);
    }
  };

  const toggleHold = async (o: StoreOrder) => {
    const unhold = !!o.onHold;
    const r = await api.hold(o.id, ctx, unhold);
    if (r.status === 401) return onUnauthorized();
    if (r.status !== 200) return setNotice({ tone: 'err', text: (r.data && r.data.message) || 'تعذر تنفيذ الإجراء.' });
    setNotice({ tone: 'ok', text: (unhold ? 'رُفع التعليق عن ' : 'عُلّق ') + o.id + '.' });
    await refresh();
  };

  const submitCancel = async (o: StoreOrder) => {
    if (!cancelReason.trim()) return setNotice({ tone: 'err', text: 'اكتب سبب الإلغاء.' });
    const r = await api.cancel(o.id, { reason: cancelReason.trim(), userProcess: ctx.userProcess, fromApp: ctx.fromApp });
    if (r.status === 401) return onUnauthorized();
    if (r.status !== 200) return setNotice({ tone: 'err', text: (r.data && r.data.message) || 'تعذر الإلغاء.' });
    setCancelFor(null);
    setCancelReason('');
    setNotice({ tone: 'ok', text: 'أُلغي الطلب ' + o.id + ' وأُعيدت الوحدات غير الملتقطة إلى المخزون.' });
    await refresh();
  };

  const canShip = can(role, 'shipping:bulk');
  const canLabel = can(role, 'labels:print');
  const canHold = can(role, 'orders:hold');
  const canCancel = can(role, 'orders:cancel');

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-col lg:flex-row lg:items-end gap-3 bg-white border border-slate-200 rounded-xl p-4">
        <label className="text-sm flex-1 min-w-0">
          <span className="text-slate-700">بحث في الصفحة الحالية</span>
          <input
            className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="رقم الطلب أو الجوال أو الاسم"
          />
        </label>
        <label className="text-sm">
          <span className="text-slate-700">User Process</span>
          <input
            className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2"
            value={userProcess}
            onChange={(e) => setUserProcess(e.target.value)}
          />
        </label>
        <label className="text-sm">
          <span className="text-slate-700">شركة الشحن</span>
          <select
            className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
            value={carrier}
            onChange={(e) => setCarrier(e.target.value as Carrier)}
          >
            {CARRIERS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!canShip || busy || selected.size === 0}
            onClick={() => runJob('shipping')}
            className="px-3 py-2 rounded-lg bg-teal-700 text-white text-sm font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            <Truck className="w-4 h-4" /> شحن جماعي ({selected.size})
          </button>
          <button
            type="button"
            disabled={!canLabel || busy || selected.size === 0}
            onClick={() => runJob('labels')}
            className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4" /> طباعة البوالص
          </button>
        </div>
      </div>

      {notice && (
        <p
          className={`text-sm rounded-lg px-3 py-2 border ${
            notice.tone === 'ok'
              ? 'text-emerald-900 bg-emerald-50 border-emerald-200'
              : 'text-rose-700 bg-rose-50 border-rose-200'
          }`}
        >
          {notice.text}
        </p>
      )}

      {job && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="font-semibold">
              {job.kind === 'shipping' ? 'مهمة الشحن' : 'مهمة الطباعة'} {job.id}
            </span>
            {job.status !== 'done' ? (
              <span className="flex items-center gap-1.5 text-slate-600">
                <Loader2 className="w-4 h-4 animate-spin" /> جارٍ التنفيذ {job.processed} / {job.total}
              </span>
            ) : (
              <button type="button" onClick={() => setJob(null)} className="text-xs text-slate-500 underline cursor-pointer">
                إخفاء التقرير
              </button>
            )}
          </div>
          {job.status === 'done' && (
            <>
              <p className="text-sm text-slate-700">
                تم: {job.results.filter((r) => r.status === 'ok').length} · تخطي:{' '}
                {job.results.filter((r) => r.status === 'skipped').length} · فشل:{' '}
                {job.results.filter((r) => r.status === 'failed').length}
              </p>
              <div className="max-h-64 overflow-auto border border-slate-100 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2 py-1 text-right">الطلب</th>
                      <th className="px-2 py-1 text-right">النتيجة</th>
                      <th className="px-2 py-1 text-right">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {job.results.map((r) => (
                      <tr key={r.orderId} className="border-t border-slate-100">
                        <td className="px-2 py-1 font-mono">{r.orderId}</td>
                        <td className={`px-2 py-1 ${r.status === 'failed' ? 'text-rose-700' : 'text-slate-700'}`}>
                          {STATUS_LABEL[r.status]}
                        </td>
                        <td className="px-2 py-1 text-slate-600">{r.message ?? r.code ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      <div className="overflow-x-auto bg-white border border-slate-200 rounded-xl">
        <table className="w-full text-sm min-w-[960px]">
          <thead className="bg-slate-50 text-slate-600 text-xs">
            <tr>
              <th className="px-3 py-2 w-8" />
              <th className="px-3 py-2 text-right">الطلب</th>
              <th className="px-3 py-2 text-right">العميل</th>
              <th className="px-3 py-2 text-right">العنوان / المدينة</th>
              <th className="px-3 py-2 text-right">الحالة</th>
              <th className="px-3 py-2 text-right">الشحن</th>
              <th className="px-3 py-2 text-right">الاستثناءات</th>
              <th className="px-3 py-2 text-right">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((o) => {
              const isShippable = !NON_SHIPPABLE_STATUSES.has(o.status) && !o.shippingStatus;
              const blockingIssues = isShippable
                ? issuesFor(o, 'ship').filter((i) => i.blocking)
                : issuesFor(o, 'ship').filter((i) => i.blocking && i.code === 'status_shipping_conflict');
              return (
                <tr key={o.id} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={selected.has(o.id)}
                      onChange={() => toggle(o.id)}
                      aria-label={'اختيار ' + o.id}
                    />
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{o.id}</td>
                  <td className="px-3 py-2">{o.customerName}</td>
                  <td className="px-3 py-2 text-xs">
                    <div>{o.city}</div>
                    <div className="text-slate-500">{o.carrier}</div>
                  </td>
                  <td className="px-3 py-2 text-xs">
                    <div>{o.status}</div>
                    {o.onHold && (
                      <span
                        data-testid={`hold-badge-${o.id}`}
                        className="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold"
                      >
                        معلّق
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">{o.shippingStatus ?? '—'}</td>
                  <td className="px-3 py-2 text-xs space-y-1 max-w-[240px]">
                    {blockingIssues.length === 0 ? (
                      <span className="text-slate-400">{isShippable ? 'لا يوجد' : '—'}</span>
                    ) : (
                      <>
                        {blockingIssues.map((i) => (
                          <span key={i.code} className="block rounded px-1.5 py-0.5 bg-rose-50 text-rose-800">
                            {i.message}
                          </span>
                        ))}
                        {isShippable && (
                          <span className="block text-slate-500">لا يُشحن قبل معالجة السبب أعلاه.</span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    <div className="flex flex-col gap-1.5 items-start">
                      {canHold && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => toggleHold(o)}
                          className="flex items-center gap-1 px-2 py-1 rounded border border-slate-300 hover:bg-slate-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          {o.onHold ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                          {o.onHold ? 'رفع التعليق' : 'تعليق'}
                        </button>
                      )}
                      {canCancel && (
                        <button
                          type="button"
                          disabled={busy || o.status === 'Cancelled'}
                          onClick={() => {
                            setCancelFor(cancelFor === o.id ? null : o.id);
                            setCancelReason('');
                          }}
                          className="flex items-center gap-1 px-2 py-1 rounded border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <XCircle className="w-3.5 h-3.5" /> إلغاء
                        </button>
                      )}
                      {cancelFor === o.id && (
                        <div className="w-56 space-y-1.5">
                          <input
                            className="w-full border border-slate-300 rounded px-2 py-1"
                            placeholder="سبب الإلغاء"
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                          />
                          <button
                            type="button"
                            onClick={() => submitCancel(o)}
                            className="w-full px-2 py-1 rounded bg-rose-700 text-white font-semibold cursor-pointer"
                          >
                            تأكيد الإلغاء
                          </button>
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!loading && visible.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate-500 text-sm">
                  لا توجد طلبات في هذه الصفحة.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm text-slate-600">
        <span>
          {total === 0 ? '0 طلب' : 'الصفحة ' + (page + 1) + ' من ' + pageCount + ' · ' + total + ' طلب'}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page === 0 || loading}
            onClick={() => setPage((p) => p - 1)}
            className="px-2 py-1 rounded border border-slate-300 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={page + 1 >= pageCount || loading}
            onClick={() => setPage((p) => p + 1)}
            className="px-2 py-1 rounded border border-slate-300 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
