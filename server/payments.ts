import type { OmsConfig } from './config';

export interface PaymentsStatus {
  provider: 'MyFatoorah';
  /** not_configured: some settings are missing. configured_unverified: all present, but never tested against the provider. */
  state: 'not_configured' | 'configured_unverified';
  missing: string[];
  /** Live calls stay off until the official provider specification is reviewed and a sandbox account is tested. */
  liveCallsEnabled: false;
  note: string;
}

/** Reports only whether each setting is present. Values are never returned. */
export function paymentsStatus(cfg: OmsConfig['payments']): PaymentsStatus {
  const missing: string[] = [];
  if (!cfg.apiBase) missing.push('MYFATOORAH_API_BASE');
  if (!cfg.apiKey) missing.push('MYFATOORAH_API_KEY');
  if (!cfg.webhookSecret) missing.push('MYFATOORAH_WEBHOOK_SECRET');
  return {
    provider: 'MyFatoorah',
    state: missing.length === 0 ? 'configured_unverified' : 'not_configured',
    missing,
    liveCallsEnabled: false,
    note: 'لا يوجد في المستودع استدعاء حي لبوابة الدفع ولا التحقق من توقيع الويبهوك. يتطلب ذلك المواصفة الرسمية للمزود وحساب تجريبي.',
  };
}
