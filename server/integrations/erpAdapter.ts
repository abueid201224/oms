import type { ErpOutboxEvent } from '../../src/types/catalog';

export interface ErpAdapterConfig {
  webhookUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
}

export interface ErpDispatchResult {
  delivered: boolean;
  mode: 'live_http' | 'local_simulation';
  httpStatus?: number;
  error?: string;
}

export function loadErpAdapterConfig(): ErpAdapterConfig {
  const webhookUrl = process.env.OMS_ERP_WEBHOOK_URL?.trim();
  const apiKey = process.env.OMS_ERP_API_KEY?.trim();
  return {
    ...(webhookUrl ? { webhookUrl } : {}),
    ...(apiKey ? { apiKey } : {}),
    timeoutMs: Number(process.env.OMS_ERP_TIMEOUT_MS ?? 5000),
  };
}

/**
 * Dispatches one ERP outbox event over HTTP using its deterministic idempotency key.
 * Falls back cleanly to local_simulation when OMS_ERP_WEBHOOK_URL is not configured.
 */
export async function dispatchErpEventHttp(
  event: ErpOutboxEvent,
  config: ErpAdapterConfig = {}
): Promise<ErpDispatchResult> {
  if (!config.webhookUrl) {
    return { delivered: false, mode: 'local_simulation' };
  }

  let parsed: URL;
  try {
    parsed = new URL(config.webhookUrl);
  } catch {
    return { delivered: false, mode: 'live_http', error: 'عنوان خادم الـ ERP غير صالح.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { delivered: false, mode: 'live_http', error: 'بروتوكول خادم الـ ERP غير مدعوم.' };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Idempotency-Key': event.idempotencyKey,
  };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  try {
    const res = await fetch(parsed.toString(), {
      method: 'POST',
      headers,
      body: JSON.stringify({
        eventId: event.id,
        orderId: event.orderId,
        sku: event.sku,
        qty: event.qty,
        erpSystem: event.erpSystem,
        dispensingOrderId: event.dispensingOrderId,
        idempotencyKey: event.idempotencyKey,
      }),
      signal: AbortSignal.timeout(config.timeoutMs ?? 5000),
    });
    if (res.ok) {
      return { delivered: true, mode: 'live_http', httpStatus: res.status };
    }
    return {
      delivered: false,
      mode: 'live_http',
      httpStatus: res.status,
      error: `HTTP ${res.status} من خادم الـ ERP أثناء الإرسال`,
    };
  } catch (err) {
    return {
      delivered: false,
      mode: 'live_http',
      error: `تعذر الاتصال بخادم الـ ERP: ${(err as Error).message}`,
    };
  }
}
