import { createHmac, timingSafeEqual } from 'node:crypto';

export interface MyFatoorahConfig {
  apiBase?: string;
  apiKey?: string;
  webhookSecret?: string;
  callbackBaseUrl?: string;
  timeoutMs?: number;
}

export interface PaymentInitRequest {
  orderId: string;
  amountSar: number;
  customerName: string;
  phone: string;
  idempotencyKey: string;
}

export interface PaymentInitResult {
  ok: boolean;
  mode: 'live_http' | 'sandbox_gateway';
  invoiceId?: string;
  paymentUrl?: string;
  error?: string;
}

export function loadMyFatoorahConfig(): MyFatoorahConfig {
  const apiBase = process.env.MYFATOORAH_API_BASE?.trim();
  const apiKey = process.env.MYFATOORAH_API_KEY?.trim();
  const webhookSecret = process.env.MYFATOORAH_WEBHOOK_SECRET?.trim();
  const callbackBaseUrl = process.env.APP_URL?.trim();
  return {
    ...(apiBase ? { apiBase } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(webhookSecret ? { webhookSecret } : {}),
    ...(callbackBaseUrl ? { callbackBaseUrl } : {}),
    timeoutMs: Number(process.env.MYFATOORAH_TIMEOUT_MS ?? 8000),
  };
}

/**
 * Initiates a MyFatoorah payment session via HTTP when MYFATOORAH_API_BASE + MYFATOORAH_API_KEY
 * are set; otherwise issues an explicit sandbox_gateway reference for local verification.
 */
export async function initiateMyFatoorahPayment(
  input: PaymentInitRequest,
  config: MyFatoorahConfig = {}
): Promise<PaymentInitResult> {
  if (!config.apiBase || !config.apiKey) {
    const invoiceId = `MF-SBX-${input.orderId.replace(/[^A-Za-z0-9-]/g, '')}`;
    return {
      ok: true,
      mode: 'sandbox_gateway',
      invoiceId,
      paymentUrl: `?sandboxInvoice=${encodeURIComponent(invoiceId)}&orderId=${encodeURIComponent(input.orderId)}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(`${config.apiBase.replace(/\/$/, '')}/v2/SendPayment`);
  } catch {
    return { ok: false, mode: 'live_http', error: 'عنوان بوابة MyFatoorah غير صالح.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, mode: 'live_http', error: 'بروتوكول بوابة الدفع غير مدعوم.' };
  }

  try {
    const res = await fetch(parsed.toString(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': input.idempotencyKey,
      },
      body: JSON.stringify({
        InvoiceValue: input.amountSar,
        CustomerName: input.customerName,
        CustomerMobile: input.phone,
        CustomerReference: input.orderId,
        NotificationOption: 'LNK',
        DisplayCurrencyIso: 'SAR',
        ...(config.callbackBaseUrl
          ? {
              CallBackUrl: `${config.callbackBaseUrl.replace(/\/$/, '')}/api/payments/callback`,
              ErrorUrl: `${config.callbackBaseUrl.replace(/\/$/, '')}/api/payments/error`,
            }
          : {}),
      }),
      signal: AbortSignal.timeout(config.timeoutMs ?? 8000),
    });

    const json = (await res.json().catch(() => null)) as {
      IsSuccess?: boolean;
      Message?: string;
      Data?: { InvoiceId?: string | number; InvoiceURL?: string };
    } | null;

    if (!res.ok || !json?.Data?.InvoiceId) {
      return {
        ok: false,
        mode: 'live_http',
        error: json?.Message || `رفضت بوابة الدفع الطلب (HTTP ${res.status}).`,
      };
    }

    return {
      ok: true,
      mode: 'live_http',
      invoiceId: String(json.Data.InvoiceId),
      paymentUrl: json.Data.InvoiceURL,
    };
  } catch (err) {
    return {
      ok: false,
      mode: 'live_http',
      error: `تعذر الاتصال ببوابة الدفع: ${(err as Error).message}`,
    };
  }
}

/** Verifies HMAC-SHA256 webhook signature (base64 or hex) using constant-time comparison. */
export function verifyMyFatoorahSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string | undefined
): boolean {
  if (!secret || !signatureHeader) return false;
  const trimmed = signatureHeader.trim();
  const digest = createHmac('sha256', secret).update(rawBody, 'utf8').digest();
  const expectedBase64 = Buffer.from(digest.toString('base64'), 'utf8');
  const expectedHex = Buffer.from(digest.toString('hex'), 'utf8');
  const candidate = Buffer.from(trimmed, 'utf8');
  if (candidate.length === expectedBase64.length && timingSafeEqual(candidate, expectedBase64)) {
    return true;
  }
  if (candidate.length === expectedHex.length && timingSafeEqual(candidate, expectedHex)) {
    return true;
  }
  return false;
}
