import { FormEvent, useEffect, useState } from 'react';
import { Power, PowerOff, ShieldCheck, UserPlus } from 'lucide-react';
import { api } from '../api/client';
import type { Role } from '../../server/rbac';

interface PermissionItem {
  code: string;
  label: string;
}

export interface RoleProfile {
  role: Role;
  title: string;
  unit: string;
  level: number;
  reportsTo: Role | null;
  reportsToLabel: string;
  purpose: string;
  permissions: PermissionItem[];
  notGranted: PermissionItem[];
}

interface ManagedUser {
  id: string;
  username: string;
  role: Role;
  active: boolean;
}

const ERROR_TEXT: Record<string, string> = {
  username_taken: 'اسم المستخدم مستخدم بالفعل.',
  password_too_short: 'كلمة المرور يجب أن تكون 12 حرفاً على الأقل.',
  invalid_body: 'البيانات غير مكتملة أو غير صالحة.',
  invalid_role: 'الدور المختار غير معروف.',
  self_lock: 'لا يمكن تغيير دور حسابك أو تعطيله بنفسك.',
  last_admin: 'لا يمكن إزالة آخر مدير نشط.',
  user_not_found: 'المستخدم غير موجود.',
  forbidden: 'ليست لديك صلاحية إدارة المستخدمين.',
  unauthenticated: 'انتهت الجلسة. سجّل الدخول من جديد.',
};

const errorText = (code: unknown) => (typeof code === 'string' && ERROR_TEXT[code]) || 'تعذر تنفيذ العملية.';

/** Explains a role in plain terms: where it sits, what it is for, and exactly what it can and cannot do. */
export function RoleExplainer({ profile }: { profile: RoleProfile }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center gap-2">
        <ShieldCheck className="w-5 h-5 text-emerald-600" />
        <h4 className="text-lg font-bold text-slate-900">{profile.title}</h4>
        <span className="text-xs rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">{profile.unit}</span>
        <span className="text-xs rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">المستوى {profile.level}</span>
      </div>
      <p className="text-sm text-slate-700 leading-7">{profile.purpose}</p>
      <p className="text-sm text-slate-600">
        <span className="font-semibold">يرفع تقاريره إلى:</span> {profile.reportsToLabel}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <p className="text-sm font-semibold text-emerald-700 mb-2">الصلاحيات الممنوحة ({profile.permissions.length})</p>
          <ul className="space-y-1">
            {profile.permissions.map((p) => (
              <li key={p.code} className="text-sm text-slate-800">
                ✓ {p.label}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-sm font-semibold text-rose-700 mb-2">غير ممنوحة ({profile.notGranted.length})</p>
          <ul className="space-y-1">
            {profile.notGranted.length === 0 && <li className="text-sm text-slate-500">لا شيء: صلاحيات كاملة.</li>}
            {profile.notGranted.map((p) => (
              <li key={p.code} className="text-sm text-slate-500">
                ✕ {p.label}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="text-xs text-slate-500">
        الصلاحيات معيارية لكل وظيفة، وتُعدَّل من الإعداد بعد اعتماد الهيكل التنظيمي الفعلي.
      </p>
    </div>
  );
}

export function UsersPage({ currentUsername }: { currentUsername: string }) {
  const [roles, setRoles] = useState<RoleProfile[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [form, setForm] = useState<{ username: string; password: string; role: Role }>({
    username: '',
    password: '',
    role: 'operator',
  });
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [created, setCreated] = useState<{ username: string; profile: RoleProfile } | null>(null);
  const [busy, setBusy] = useState(false);

  const selected = roles.find((r) => r.role === form.role);

  const load = async () => {
    const [r, u] = await Promise.all([api.roles(), api.users()]);
    if (r.status === 200) setRoles(r.data.roles);
    if (u.status === 200) setUsers(u.data.users);
    if (r.status !== 200 || u.status !== 200) {
      setNotice({ kind: 'err', text: errorText((r.data as any)?.error ?? (u.data as any)?.error) });
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await api.createUser({ username: form.username.trim(), password: form.password, role: form.role });
    setBusy(false);
    if (res.status === 201) {
      setCreated({ username: res.data.user.username, profile: res.data.profile });
      setForm({ username: '', password: '', role: form.role });
      setNotice({ kind: 'ok', text: 'تم إنشاء الحساب بالدور الموضح أدناه.' });
      void load();
    } else {
      setNotice({ kind: 'err', text: errorText(res.data?.error) });
    }
  };

  const changeRole = async (u: ManagedUser, role: Role) => {
    if (role === u.role) return;
    const res = await api.updateUser(u.username, { role });
    if (res.status === 200) {
      setNotice({ kind: 'ok', text: `تم تغيير دور ${u.username} إلى ${res.data.profile.title}.` });
      void load();
    } else {
      setNotice({ kind: 'err', text: errorText(res.data?.error) });
    }
  };

  const toggleActive = async (u: ManagedUser) => {
    const res = await api.updateUser(u.username, { active: !u.active });
    if (res.status === 200) {
      setNotice({ kind: 'ok', text: u.active ? `تم تعطيل ${u.username} وإنهاء جلساته.` : `تم تفعيل ${u.username}.` });
      void load();
    } else {
      setNotice({ kind: 'err', text: errorText(res.data?.error) });
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">المستخدمون والصلاحيات</h2>
        <p className="text-sm text-slate-600 mt-1">
          كل حساب يحصل على دور واحد. الدور يحدد الصلاحيات تلقائياً، ويظهر شرحه قبل الحفظ وبعده.
        </p>
      </div>

      {notice && (
        <div
          role="status"
          className={
            'rounded-xl px-4 py-3 text-sm ' +
            (notice.kind === 'ok' ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200')
          }
        >
          {notice.text}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <h3 className="font-bold text-slate-900 flex items-center gap-2">
            <UserPlus className="w-5 h-5" /> إنشاء مستخدم
          </h3>
          <label className="block text-sm">
            <span className="text-slate-700">اسم المستخدم</span>
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              value={form.username}
              onChange={(e) => setForm({ ...form, username: e.target.value })}
              autoComplete="off"
              required
            />
          </label>
          <label className="block text-sm">
            <span className="text-slate-700">كلمة المرور (12 حرفاً على الأقل)</span>
            <input
              type="password"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              autoComplete="new-password"
              minLength={12}
              required
            />
          </label>
          <label className="block text-sm">
            <span className="text-slate-700">الدور (الوظيفة)</span>
            <select
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
            >
              {roles.map((r) => (
                <option key={r.role} value={r.role}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            disabled={busy || !form.username.trim() || form.password.length < 12}
            className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm disabled:opacity-50"
          >
            {busy ? 'جارٍ الإنشاء…' : 'إنشاء الحساب'}
          </button>

          {selected && (
            <div className="pt-2">
              <p className="text-xs text-slate-500 mb-2">هذا ما سيحصل عليه الحساب الجديد:</p>
              <RoleExplainer profile={selected} />
            </div>
          )}
        </form>

        <div className="space-y-4">
          {created && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-slate-800">
                الحساب <span className="font-mono">{created.username}</span> أُنشئ بدور {created.profile.title}:
              </p>
              <RoleExplainer profile={created.profile} />
            </div>
          )}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="font-bold text-slate-900 mb-3">الحسابات الحالية</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-slate-500 text-right">
                  <tr>
                    <th className="py-2 font-medium">المستخدم</th>
                    <th className="py-2 font-medium">الدور</th>
                    <th className="py-2 font-medium">الحالة</th>
                    <th className="py-2 font-medium">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => {
                    const isSelf = u.username === currentUsername;
                    return (
                      <tr key={u.id} className="border-t border-slate-100">
                        <td className="py-2 font-mono">
                          {u.username}
                          {isSelf && <span className="text-xs text-slate-500 mr-2">(أنت)</span>}
                        </td>
                        <td className="py-2">
                          <select
                            className="rounded-md border border-slate-300 px-2 py-1"
                            value={u.role}
                            disabled={isSelf}
                            onChange={(e) => void changeRole(u, e.target.value as Role)}
                            aria-label={`دور ${u.username}`}
                          >
                            {roles.map((r) => (
                              <option key={r.role} value={r.role}>
                                {r.title}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2">
                          <span className={u.active ? 'text-emerald-700' : 'text-rose-700'}>{u.active ? 'نشط' : 'معطّل'}</span>
                        </td>
                        <td className="py-2">
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => void toggleActive(u)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-xs disabled:opacity-40"
                          >
                            {u.active ? <PowerOff className="w-3.5 h-3.5" /> : <Power className="w-3.5 h-3.5" />}
                            {u.active ? 'تعطيل' : 'تفعيل'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500 mt-3">لا يمكنك تغيير دورك أو تعطيل حسابك بنفسك.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
