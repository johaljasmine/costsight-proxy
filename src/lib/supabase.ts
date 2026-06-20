import type { Env } from "../index";
import type { Provider } from "./providers";

export interface ProxyKeyRecord {
  id: string;
  organization_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  team: string | null;
  daily_budget_usd: number;
  status: "active" | "revoked";
  provider_key: string | null;
}

interface LogPayload {
  proxyKeyId: string;
  organizationId: string;
  provider: Provider;
  model: string;
  route: string;
  status: "success" | "error" | "blocked" | "budget_exceeded";
  isAuthorized: boolean;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  latencyMs: number;
}

async function hashKey(key: string): Promise<string> {
  const encoded = new TextEncoder().encode(key);
  const buffer = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function validateProxyKey(
  env: Env,
  costsightKey: string,
): Promise<ProxyKeyRecord | null> {
  const parts = costsightKey.split("-");
  if (parts.length < 3) return null;
  const prefix = `${parts[0]}-${parts[1]}`;

  try {
    const res = await supabaseFetch(env, "/rest/v1/proxy_api_keys", {
      method: "GET",
      params: {
        key_prefix: `eq.${prefix}`,
        status: "eq.active",
        select:
          "id,organization_id,name,key_prefix,key_hash,team,daily_budget_usd,status,provider_key",
        limit: "5",
      },
    });
    if (!res.ok) return null;
    const rows: ProxyKeyRecord[] = await res.json();
    if (rows.length === 0) return null;
    const hash = await hashKey(costsightKey);
    return rows.find((r) => r.key_hash === hash) ?? null;
  } catch {
    return null;
  }
}

function startOfUtcDayIso(): string {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  ).toISOString();
}

export async function checkBudget(env: Env, keyRecord: ProxyKeyRecord): Promise<boolean> {
  if (!keyRecord.daily_budget_usd) return true;

  try {
    const res = await supabaseFetch(env, "/rest/v1/api_logs", {
      method: "GET",
      params: {
        select: "cost_usd",
        proxy_api_key_id: `eq.${keyRecord.id}`,
        created_at: `gte.${startOfUtcDayIso()}`,
      },
    });
    if (!res.ok) return true;
    const rows: { cost_usd: number | null }[] = await res.json();
    const todaySpend = rows.reduce((sum, row) => sum + Number(row.cost_usd ?? 0), 0);
    return todaySpend < keyRecord.daily_budget_usd;
  } catch {
    return true;
  }
}

export async function logRequest(env: Env, payload: LogPayload): Promise<void> {
  try {
    await supabaseFetch(env, "/rest/v1/api_logs", {
      method: "POST",
      body: {
        organization_id: payload.organizationId,
        proxy_api_key_id: payload.proxyKeyId,
        request_id: crypto.randomUUID(),
        provider: payload.provider,
        model: payload.model,
        route: payload.route,
        status: payload.status,
        is_authorized: payload.isAuthorized,
        prompt_tokens: payload.promptTokens,
        completion_tokens: payload.completionTokens,
        cost_usd: payload.costUsd,
        latency_ms: payload.latencyMs,
        metadata: {},
      },
    });
  } catch (err) {
    console.error("Failed to log request:", err);
  }
}

async function supabaseFetch(
  env: Env,
  path: string,
  options: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    params?: Record<string, string>;
    body?: Record<string, unknown>;
    headers?: Record<string, string>;
  },
): Promise<Response> {
  const url = new URL(`${env.SUPABASE_URL}${path}`);
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      url.searchParams.set(k, v);
    }
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    apikey: env.SUPABASE_SERVICE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
    Prefer: "return=minimal",
    ...options.headers,
  };
  const init: RequestInit = { method: options.method, headers };
  if (options.body) {
    init.body = JSON.stringify(options.body);
  }
  return fetch(url.toString(), init);
}
