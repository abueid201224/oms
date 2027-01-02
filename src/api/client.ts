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
  ordersPage: (offset: number, limit: number) =>
    request<any>('GET', '/api/orders?offset=' + offset + '&limit=' + limit),
  cancel: (orderId: string, body: { reason: string; userProcess: string; fromApp?: string }) =>
    request<any>('POST', '/api/orders/' + encodeURIComponent(orderId) + '/cancel', body),
  hold: (orderId: string, body: { userProcess: string; fromApp?: string }, unhold = false) =>
    request<any>('POST', '/api/orders/' + encodeURIComponent(orderId) + (unhold ? '/unhold' : '/hold'), body),
  submitJob: (kind: 'shipping' | 'labels', body: Record<string, unknown>) =>
    request<any>('POST', '/api/jobs/' + kind, body),
  job: (id: string) => request<any>('GET', '/api/jobs/' + encodeURIComponent(id)),
  retryErp: () => request<any>('POST', '/api/erp/retry'),
  roles: () => request<any>('GET', '/api/roles'),
  reportDepartments: () => request<any>('GET', '/api/reports/departments'),
  report: (params: Record<string, string>) => request<any>('GET', '/api/reports?' + new URLSearchParams(params).toString()),
  users: () => request<any>('GET', '/api/users'),
  createUser: (body: { username: string; password: string; role: string }) => request<any>('POST', '/api/users', body),
  updateUser: (username: string, body: { role?: string; active?: boolean }) =>
    request<any>('PATCH', '/api/users/' + encodeURIComponent(username), body),
  setErpConfig: (payload: { erpSystem?: string; erpOffline?: boolean }) =>
    request<any>('POST', '/api/erp/config', payload),
  initiatePayment: (orderId: string, idempotencyKey?: string) =>
    request<any>('POST', '/api/payments/initiate', { orderId, idempotencyKey }),
  webhookPayment: (payload: { invoiceId?: string; orderId?: string; paymentStatus: string }) =>
    request<any>('POST', '/api/payments/webhook', payload),
  updateOrderStatus: (orderId: string, status: string) =>
    request<any>('POST', `/api/orders/${encodeURIComponent(orderId)}/status`, { status }),
  completePacking: (orderId: string) =>
    request<any>('POST', `/api/orders/${encodeURIComponent(orderId)}/pack`, {}),
  reassignWarehouse: (orderId: string, warehouse: string) =>
    request<any>('POST', `/api/orders/${encodeURIComponent(orderId)}/warehouse`, { warehouse }),
  bulkUpdateSkus: (payload: {
    skuIds: string[];
    newPriceSar?: number;
    addStock?: number;
    warehouse?: string;
  }) => request<any>('POST', '/api/catalog/bulk', payload),
  runAiBoundaryBenchmark: (payload: {
    runLiveGemini: boolean;
    model?: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite' | 'gemini-helium';
  }) => request<any>('POST', '/api/qa/ai-boundary-benchmark', payload),
};
