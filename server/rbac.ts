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
];

/** Least privilege by default. Each role lists only what its job needs. */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  operator: OPERATOR,
  warehouse_supervisor: [...OPERATOR, 'shortage:approve', 'orders:cancel'],
  warehouse_manager: [
    ...OPERATOR,
    'shortage:approve',
    'orders:cancel',
    'orders:create',
    'reports:view',
    'audit:read',
    'erp:retry',
  ],
  sales: ['catalog:view', 'orders:view', 'orders:create'],
  returns_specialist: ['catalog:view', 'orders:view'],
  accountant: ['orders:view', 'reports:view'],
  admin: [...PERMISSIONS],
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function can(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
