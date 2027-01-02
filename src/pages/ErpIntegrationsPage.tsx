import { RefreshCw, ServerCrash, Workflow } from 'lucide-react';
import { ErpOutboxEvent, ErpSystem } from '../types/catalog';

interface ErpIntegrationsPageProps {
  erpSystem: ErpSystem;
  onChangeErpSystem: (sys: ErpSystem) => void;
  erpOffline: boolean;
  onToggleErpOffline: () => void;
  outbox: ErpOutboxEvent[];
  onRetryQueue: () => void;
  erpMode?: 'live_http' | 'local_simulation';
  persistenceActive?: boolean;
}

export function ErpIntegrationsPage({
  erpSystem,
  onChangeErpSystem,
  erpOffline,
  onToggleErpOffline,
  outbox,
  onRetryQueue,
  erpMode = 'local_simulation',
  persistenceActive = false,
}: ErpIntegrationsPageProps) {
  const syncedCount = outbox.filter((e) => e.status === 'Synced').length;
  const failedOrPendingCount = outbox.filter((e) => e.status !== 'Synced').length;

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <Workflow className="w-4 h-4 text-teal-700" />
              إدارة التكامل والطبقة الوسيطة (ERP Outbox Middleware)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              مراقبة المزامنة لأوامر الصرف المخزني مع {erpSystem} باستخدام Idempotency Keys · وضع التشغيل:{' '}
              {erpMode === 'live_http' ? 'ربط HTTP حي' : 'محاكاة محلية'} · التخزين الدائم:{' '}
              {persistenceActive ? 'مفعّل' : 'الذاكرة'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              value={erpSystem}
              onChange={(e) => onChangeErpSystem(e.target.value as ErpSystem)}
              className="px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-300 rounded-lg"
            >
              <option value="Oracle Fusion">Oracle Fusion ERP</option>
              <option value="SAP S/4HANA">SAP S/4HANA</option>
              <option value="Odoo 17">Odoo 17 Enterprise</option>
            </select>

            <button
              type="button"
              onClick={onToggleErpOffline}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg border flex items-center gap-1.5 cursor-pointer ${
                erpOffline
                  ? 'bg-rose-50 text-rose-900 border-rose-300'
                  : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <ServerCrash className="w-3.5 h-3.5" />
              <span>{erpOffline ? 'إعادة تشغيل اتصال الـ ERP' : 'محاكاة انقطاع اتصال الـ ERP'}</span>
            </button>

            <button
              type="button"
              onClick={onRetryQueue}
              className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>إعادة المحاولة (Retry Queue)</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <span className="text-slate-500">حالة اتصال الـ ERP</span>
            <div className={`font-bold mt-1 ${erpOffline ? 'text-rose-700' : 'text-emerald-800'}`}>
              {erpOffline
                ? 'منقطع (يتم الحفظ في Outbox)'
                : erpMode === 'live_http'
                ? 'متصل (HTTP Live Dispatch)'
                : 'متصل (محاكاة محلية جاهزة للربط)'}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <span className="text-slate-500">الأحداث المتزامنة (Synced)</span>
            <div className="font-mono font-bold text-slate-900 text-base tabular-nums mt-0.5">
              {syncedCount}
            </div>
          </div>
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
            <span className="text-slate-500">أحداث معلقة / فاشلة بالطابور</span>
            <div className="font-mono font-bold text-amber-800 text-base tabular-nums mt-0.5">
              {failedOrPendingCount}
            </div>
          </div>
        </div>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-700">
                <th className="py-3 px-3">Order ID</th>
                <th className="py-3 px-3">SKU</th>
                <th className="py-3 px-3">ERP Dispensing Order</th>
                <th className="py-3 px-3">Idempotency Key</th>
                <th className="py-3 px-3">المحاولات</th>
                <th className="py-3 px-3">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {outbox.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-3 font-mono font-bold text-slate-900">{ev.orderId}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-800">
                    {ev.sku} (×{ev.qty})
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-900">{ev.dispensingOrderId}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">{ev.idempotencyKey}</td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">{ev.attempts}</td>
                  <td className="py-2.5 px-3">
                    <span
                      className={`font-mono font-semibold ${
                        ev.status === 'Synced'
                          ? 'text-emerald-800'
                          : ev.status === 'Pending'
                          ? 'text-amber-700'
                          : 'text-rose-700'
                      }`}
                    >
                      {ev.status}
                    </span>
                    {ev.lastError && <div className="text-[11px] text-rose-700 mt-0.5">{ev.lastError}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
