import type { Role } from '../rbac';

export const DEPARTMENTS = ['sales', 'warehouse', 'returns', 'finance', 'erp', 'inventory', 'compliance'] as const;
export type Department = (typeof DEPARTMENTS)[number];

/** Which roles may open each department's report. Admin and warehouse manager see every department. */
export const DEPARTMENT_ACCESS: Record<Department, readonly Role[]> = {
  sales: ['admin', 'warehouse_manager', 'sales', 'accountant'],
  warehouse: ['admin', 'warehouse_manager', 'warehouse_supervisor', 'operator'],
  returns: ['admin', 'warehouse_manager', 'warehouse_supervisor', 'returns_specialist'],
  finance: ['admin', 'warehouse_manager', 'accountant'],
  erp: ['admin', 'warehouse_manager'],
  inventory: ['admin', 'warehouse_manager', 'warehouse_supervisor'],
  compliance: ['admin', 'warehouse_manager'],
};

export const DEPARTMENT_TITLES_AR: Record<Department, string> = {
  sales: 'المبيعات',
  warehouse: 'المستودع',
  returns: 'المرتجعات والنواقص',
  finance: 'المالية',
  erp: 'تكامل ERP',
  inventory: 'المخزون',
  compliance: 'الامتثال والتدقيق',
};

export function canViewDepartment(role: Role, department: Department): boolean {
  return DEPARTMENT_ACCESS[department].includes(role);
}

export function departmentsFor(role: Role): Department[] {
  return DEPARTMENTS.filter((d) => canViewDepartment(role, d));
}
