import { FormEvent, useState } from 'react';
import { api, SessionUser } from '../api/client';

export function LoginPage({ onLoggedIn }: { onLoggedIn: (user: SessionUser) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.login(username.trim(), password);
      if (r.status === 200) {
        onLoggedIn(r.data.user);
        return;
      }
      setError(
        r.status === 423
          ? 'الحساب مقفل مؤقتاً بعد محاولات متكررة. حاول لاحقاً أو تواصل مع مدير النظام.'
          : 'اسم المستخدم أو كلمة المرور غير صحيحة.'
      );
    } catch {
      setError('تعذر الوصول إلى الخادم. تحقق من الاتصال وحاول مجدداً.');
    } finally {
      setBusy(false);
      setPassword('');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4" dir="rtl">
      <form onSubmit={submit} className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-sm">
        <div>
          <h1 className="text-lg font-bold text-slate-900">مِدار OMS</h1>
          <p className="text-xs text-slate-500">سجّل الدخول بحسابك. الصلاحيات تحدد ما تراه وما تنفذه.</p>
        </div>
        <label className="block text-sm">
          <span className="text-slate-700">اسم المستخدم</span>
          <input
            className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label className="block text-sm">
          <span className="text-slate-700">كلمة المرور</span>
          <input
            type="password"
            className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </label>
        {error && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full py-2 rounded-lg bg-teal-700 text-white font-semibold hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
        >
          {busy ? 'جارٍ التحقق…' : 'دخول'}
        </button>
      </form>
    </div>
  );
}
