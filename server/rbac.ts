export const PERMISSIONS = [
  'catalog:view',
  'orders:view',
  'orders:create',
  'pick:scan',
  'shortage:approve',
  'reports:view',
  'audit:read',
  'users:manage',
  'orders:hold',
  'orders:cancel',
  'shipping:bulk',
  'labels:print',
  'erp:retry',
  'orders:status',
  'orders:pack',
  'orders:warehouse',
  'catalog:edit',
  'erp:config',
  'payments:manage',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  'admin',
  'warehouse_manager',
  'warehouse_supervisor',
  'operator',
  'sales',
  'returns_specialist',
  'accountant',
] as const;
export type Role = (typeof ROLES)[number];

const OPERATOR: Permission[] = [
  'catalog:view',
  'orders:view',
  'pick:scan',
  'orders:hold',
  'shipping:bulk',
  'labels:print',
  'orders:pack',
];

/** Least privilege by default. Each role lists only what its job needs. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  operator: OPERATOR,
  warehouse_supervisor: [
    ...OPERATOR,
    'shortage:approve',
    'orders:cancel',
    'orders:status',
    'orders:warehouse',
  ],
  warehouse_manager: [
    ...OPERATOR,
    'shortage:approve',
    'orders:cancel',
    'orders:create',
    'orders:status',
    'orders:warehouse',
    'catalog:edit',
    'reports:view',
    'audit:read',
    'erp:retry',
    'erp:config',
    'payments:manage',
  ],
  sales: ['catalog:view', 'orders:view', 'orders:create', 'payments:manage'],
  returns_specialist: ['catalog:view', 'orders:view'],
  accountant: ['orders:view', 'reports:view', 'payments:manage'],
  admin: [...PERMISSIONS],
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
