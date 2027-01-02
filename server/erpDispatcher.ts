import type { ErpOutboxEvent } from '../src/types/catalog';

export interface ErpDeliveryConfig {
  webhookUrl?: string;
  apiKey?: string;
  timeoutMs: number;
}

export interface DeliveryResponse {
  status: number;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }
) => Promise<DeliveryResponse>;

export interface DeliveryOutcome {
  /** live: events were sent to the configured webhook. simulated: no webhook is configured, so nothing was sent. */
  mode: 'live' | 'simulated';
  events: ErpOutboxEvent[];
  delivered: number;
  failed: number;
}

/**
 * Sends every event that is not yet Synced to the ERP webhook.
 * Each request carries the event's idempotency key, so a resend cannot create a second ERP document.
 * Without a webhook URL nothing is sent and the caller keeps the simulated behaviour.
 */
export async function deliverPending(
  events: ErpOutboxEvent[],
  cfg: ErpDeliveryConfig,
  fetchImpl: FetchLike = fetch as unknown as FetchLike
): Promise<DeliveryOutcome> {
  if (!cfg.webhookUrl) {
    return { mode: 'simulated', events, delivered: 0, failed: 0 };
  }

  let delivered = 0;
  let failed = 0;
  const updated: ErpOutboxEvent[] = [];

  for (const ev of events) {
    if (ev.status === 'Synced') {
      updated.push(ev);
      continue;
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'Idempotency-Key': ev.idempotencyKey,
    };
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    try {
      const res = await fetchImpl(cfg.webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(ev),
        signal: controller.signal,
      });
      if (res.status >= 200 && res.status < 300) {
        delivered += 1;
        updated.push({ ...ev, status: 'Synced', attempts: ev.attempts + 1, lastError: undefined });
      } else {
        failed += 1;
        updated.push({ ...ev, status: 'Failed', attempts: ev.attempts + 1, lastError: `HTTP ${res.status}: رفض الـ ERP الطلب` });
      }
    } catch (err) {
      failed += 1;
      const timedOut = (err as Error).name === 'AbortError';
      updated.push({
        ...ev,
        status: 'Failed',
        attempts: ev.attempts + 1,
        lastError: timedOut ? 'انتهت مهلة الاتصال بالـ ERP' : 'تعذر الوصول لخادم الـ ERP',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return { mode: 'live', events: updated, delivered, failed };
}
