import { PERMISSIONS, Permission, ROLES, Role, ROLE_PERMISSIONS } from './rbac';

/** Arabic labels for every permission, shown when an admin reviews a role. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  'catalog:view': 'عرض الكتالوج',
  'orders:view': 'عرض الطلبات',
  'orders:create': 'إنشاء طلب',
  'pick:scan': 'مسح التجهيز بالباركود',
  'shortage:approve': 'اعتماد النقص',
  'reports:view': 'عرض التقارير',
  'audit:read': 'قراءة سجل التدقيق',
  'users:manage': 'إدارة المستخدمين والصلاحيات',
  'orders:hold': 'تعليق الطلب',
  'orders:cancel': 'إلغاء الطلب',
  'shipping:bulk': 'شحن جماعي',
  'labels:print': 'طباعة بوالص الشحن',
  'erp:retry': 'إعادة إرسال أحداث ERP',
  'orders:status': 'تغيير حالة الطلب',
  'orders:pack': 'تغليف الطلب',
  'orders:warehouse': 'إعادة توزيع المستودع',
  'catalog:edit': 'تعديل الكتالوج',
  'erp:config': 'إعداد تكامل ERP',
  'payments:manage': 'إدارة المدفوعات',
};

export type Unit = 'الإدارة' | 'المستودع' | 'المبيعات' | 'المالية';

export interface RoleProfile {
  role: Role;
  title: string;
  unit: Unit;
  /** 1 is the top of the structure. */
  level: number;
  reportsTo: Role | null;
  /** Shown as text when the reporting line sits outside this system. */
  reportsToLabel: string;
  purpose: string;
  permissions: { code: Permission; label: string }[];
  notGranted: { code: Permission; label: string }[];
}

interface RoleMeta {
  title: string;
  unit: Unit;
  level: number;
  reportsTo: Role | null;
  reportsToLabel: string;
  purpose: string;
}

/**
 * The organisational model is a proposal: it is a starting point that the management must confirm.
 * Reporting lines outside this system are written as text, not invented as roles.
 */
const META: Record<Role, RoleMeta> = {
  admin: {
    title: 'مدير النظام',
    unit: 'الإدارة',
    level: 1,
    reportsTo: null,
    reportsToLabel: 'الإدارة العليا (خارج النظام)',
    purpose: 'إدارة الحسابات والأدوار والإعدادات الفنية. صلاحياته كاملة بحكم الإعداد، ويُفضَّل أن يبقى عدد حسابات هذا الدور محدوداً.',
  },
  warehouse_manager: {
    title: 'مدير المستودع',
    unit: 'المستودع',
    level: 2,
    reportsTo: null,
    reportsToLabel: 'الإدارة العليا (خارج النظام)',
    purpose: 'يشرف على تشغيل المستودع كله، ويعتمد الإلغاء والنقص، ويرى التقارير وسجل التدقيق، ويعيد إرسال أحداث ERP المتعثرة.',
  },
  warehouse_supervisor: {
    title: 'مشرف المستودع',
    unit: 'المستودع',
    level: 3,
    reportsTo: 'warehouse_manager',
    reportsToLabel: 'مدير المستودع',
    purpose: 'يشرف على المشغّلين ويوزّع العمل، ويعتمد النقص والإلغاء ضمن حدود المستودع.',
  },
  operator: {
    title: 'مشغّل المحطة',
    unit: 'المستودع',
    level: 4,
    reportsTo: 'warehouse_supervisor',
    reportsToLabel: 'مشرف المستودع',
    purpose: 'ينفذ التجهيز بالمسح والتعليق والشحن الجماعي وطباعة البوالص. لا يملك الإلغاء ولا اعتماد النقص.',
  },
  returns_specialist: {
    title: 'مختص المرتجعات',
    unit: 'المستودع',
    level: 3,
    reportsTo: 'warehouse_manager',
    reportsToLabel: 'مدير المستودع',
    purpose: 'يتابع المرتجعات والنقص المعتمد، وله الاطلاع على الكتالوج والطلبات فقط.',
  },
  sales: {
    title: 'المبيعات',
    unit: 'المبيعات',
    level: 3,
    reportsTo: null,
    reportsToLabel: 'مدير المبيعات (خارج النظام)',
    purpose: 'ينشئ الطلبات ويطّلع على الكتالوج والطلبات. لا يعدّل حالات التجهيز ولا الشحن.',
  },
  accountant: {
    title: 'المحاسبة',
    unit: 'المالية',
    level: 3,
    reportsTo: null,
    reportsToLabel: 'المدير المالي (خارج النظام)',
    purpose: 'يطّلع على الطلبات والتقارير للمراجعة المالية. لا يعدّل أي بيانات تشغيلية.',
  },
};

function toLabeled(codes: readonly Permission[]) {
  return codes.map((code) => ({ code, label: PERMISSION_LABELS[code] }));
}

/** Builds the explanation shown to an admin: who the role is, where it sits, and exactly what it can do. */
export function roleProfile(role: Role): RoleProfile {
  const meta = META[role];
  const granted = ROLE_PERMISSIONS[role];
  return {
    role,
    title: meta.title,
    unit: meta.unit,
    level: meta.level,
    reportsTo: meta.reportsTo,
    reportsToLabel: meta.reportsToLabel,
    purpose: meta.purpose,
    permissions: toLabeled(granted),
    notGranted: toLabeled(PERMISSIONS.filter((p) => !granted.includes(p))),
  };
}

export function roleCatalog(): RoleProfile[] {
  return ROLES.map((role) => roleProfile(role));
}
