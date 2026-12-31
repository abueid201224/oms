import { useEffect, useState } from 'react';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { api } from '../api/client';

interface AuditRow {
  seq: number;
  at: string;
  actor: string;
  role: string;
  action: string;
  target: string;
  outcome: 'ok' | 'denied' | 'failed';
  detail: Record<string, string | number | boolean>;
}

export function AuditPage() {
  const [verify, setVerify] = useState<{ ok: boolean; count: number; brokenAt?: number } | null>(null);
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .audit()
      .then((r) => {
        if (r.status === 200) {
          setVerify(r.data.verify);
          setRows(r.data.entries);
        } else {
          setError('لا تملك صلاحية عرض سجل التدقيق.');
        }
      })
      .catch(() => setError('تعذر تحميل سجل التدقيق.'));
  }, []);

  if (error) return <p className="text-sm text-rose-700">{error}</p>;
  if (!verify) return <p className="text-sm text-slate-500">جارٍ التحميل…</p>;

  return (
    <div className="space-y-4">
      <div
        className={`flex items-center gap-2 text-sm px-4 py-3 rounded-lg border ${
          verify.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'
        }`}
      >
        {verify.ok ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
        <span>
          {verify.ok
            ? `سلسلة التدقيق سليمة (${verify.count} حدث).`
            : `سلسلة التدقيق مكسورة عند الحدث رقم ${verify.brokenAt}. لا تعتمد على السجل قبل التحقيق.`}
        </span>
      </div>
      <div className="overflow-x-auto bg-white border border-slate-200 rounded-xl">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600 text-xs">
            <tr>
              <th className="px-3 py-2 text-right">#</th>
              <th className="px-3 py-2 text-right">الوقت (UTC)</th>
              <th className="px-3 py-2 text-right">المستخدم</th>
              <th className="px-3 py-2 text-right">الدور</th>
              <th className="px-3 py-2 text-right">الإجراء</th>
              <th className="px-3 py-2 text-right">الهدف</th>
              <th className="px-3 py-2 text-right">النتيجة</th>
              <th className="px-3 py-2 text-right">التفاصيل</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.seq} className="border-t border-slate-100">
                <td className="px-3 py-2">{r.seq}</td>
                <td className="px-3 py-2 whitespace-nowrap">{r.at.replace('T', ' ').slice(0, 19)}</td>
                <td className="px-3 py-2">{r.actor}</td>
                <td className="px-3 py-2">{r.role}</td>
                <td className="px-3 py-2 font-mono text-xs">{r.action}</td>
                <td className="px-3 py-2 font-mono text-xs">{r.target}</td>
                <td className={`px-3 py-2 ${r.outcome === 'ok' ? 'text-emerald-700' : 'text-rose-700'}`}>{r.outcome}</td>
                <td className="px-3 py-2 font-mono text-xs text-slate-600">{Object.keys(r.detail).length ? JSON.stringify(r.detail) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">يعرض آخر 200 حدث. كل حدث يحمل بصمة تربطه بالحدث السابق.</p>
    </div>
  );
}
