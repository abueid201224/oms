/**
 * Every environment variable the server reads, in one place.
 * Values are validated at startup so a bad setting fails fast instead of failing during a request.
 * Secret values are never logged or returned by any endpoint.
 */
export interface OmsConfig {
  port: number;
  production: boolean;
  adminUser: string;
  adminPassword?: string;
  auditFile: string;
  stateFile: string;
  jobsFile: string;
  usersFile: string;
  webDir: string;
  erp: { webhookUrl?: string; apiKey?: string; timeoutMs: number };
  payments: { apiBase?: string; apiKey?: string; webhookSecret?: string };
}

export const DEFAULT_ERP_TIMEOUT_MS = 5000;

export class ConfigError extends Error {}

function optional(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): OmsConfig {
  const portRaw = optional(env, 'PORT') ?? '3001';
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError('PORT must be an integer from 1 to 65535.');

  const timeoutRaw = optional(env, 'OMS_ERP_TIMEOUT_MS');
  const timeoutMs = timeoutRaw === undefined ? DEFAULT_ERP_TIMEOUT_MS : Number(timeoutRaw);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000) {
    throw new ConfigError('OMS_ERP_TIMEOUT_MS must be an integer from 100 to 60000.');
  }

  const webhookUrl = optional(env, 'OMS_ERP_WEBHOOK_URL');
  if (webhookUrl) {
    let parsed: URL;
    try {
      parsed = new URL(webhookUrl);
    } catch {
      throw new ConfigError('OMS_ERP_WEBHOOK_URL is not a valid URL.');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new ConfigError('OMS_ERP_WEBHOOK_URL must use http or https.');
  }

  return {
    port,
    production: env.NODE_ENV === 'production',
    adminUser: optional(env, 'OMS_ADMIN_USER') ?? 'admin',
    adminPassword: optional(env, 'OMS_ADMIN_PASSWORD'),
    auditFile: optional(env, 'OMS_AUDIT_FILE') ?? './data/audit.jsonl',
    stateFile: optional(env, 'OMS_STATE_FILE') ?? './data/state.json',
    jobsFile: optional(env, 'OMS_JOBS_FILE') ?? './data/jobs.json',
    usersFile: optional(env, 'OMS_USERS_FILE') ?? './data/users.json',
    webDir: optional(env, 'OMS_WEB_DIR') ?? './dist',
    erp: { webhookUrl, apiKey: optional(env, 'OMS_ERP_API_KEY'), timeoutMs },
    payments: {
      apiBase: optional(env, 'MYFATOORAH_API_BASE'),
      apiKey: optional(env, 'MYFATOORAH_API_KEY'),
      webhookSecret: optional(env, 'MYFATOORAH_WEBHOOK_SECRET'),
    },
  };
}
