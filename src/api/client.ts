import type { Role } from '../../server/rbac';

export interface SessionUser {
  id: string;
  username: string;
  role: Role;
}

export interface ApiResponse<T> {
  status: number;
  data: T;
}

async function request<T = any>(method: string, path: string, body?: unknown): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // Custom header required by the server for every state-changing request (CSRF defence).
  if (method !== 'GET') headers['X-Requested-With'] = 'oms';
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data: data as T };
}

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'مدير النظام',
  warehouse_manager: 'مدير المستودع',
  warehouse_supervisor: 'مشرف المستودع',
  operator: 'مشغّل المحطة',
  sales: 'المبيعات',
  returns_specialist: 'مختص المرتجعات',
  accountant: 'المحاسبة',
};

export const api = {
  me: () => request<{ user: SessionUser }>('GET', '/api/auth/me'),
  login: (username: string, password: string) =>
    request<{ user: SessionUser }>('POST', '/api/auth/login', { username, password }),
  logout: () => request('POST', '/api/auth/logout'),
  state: () => request<any>('GET', '/api/state'),
  placeOrder: (payload: unknown) => request<any>('POST', '/api/orders', payload),
  scan: (orderId: string, barcode: string) =>
    request<any>('POST', `/api/orders/${encodeURIComponent(orderId)}/scan`, { barcode }),
  audit: () => request<any>('GET', '/api/audit'),
};
