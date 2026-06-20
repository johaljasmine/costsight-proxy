import { validateProxyKey, logRequest, checkBudget } from "./lib/supabase";
import { PROVIDER_CONFIGS, getProviderFromPath } from "./lib/providers";
import { calculateCost } from "./lib/costs";
import { parseUsage } from "./lib/parser";

export interface Env {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_KEY: string;
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GOOGLE_API_KEY?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") return corsResponse(new Response(null, { status: 204 }));

    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return corsResponse(new Response(JSON.stringify({ status: "ok", ts: Date.now() }), {
        headers: { "Content-Type": "application/json" },
      }));
    }

    if (url.pathname === "/test") {
      const authHeader = request.headers.get("Authorization") ?? "";
      const costsightKey = authHeader.replace("Bearer ", "").trim();

      if (!costsightKey.startsWith("cs-")) {
        return corsResponse(new Response(JSON.stringify({ error: "Missing or invalid CostSight proxy key" }), {
          status: 401, headers: { "Content-Type": "application/json" },
        }));
      }

      const keyRecord = await validateProxyKey(env, costsightKey);
      if (!keyRecord) {
        return corsResponse(new Response(JSON.stringify({ error: "Invalid proxy key" }), {
          status: 401, headers: { "Content-Type": "application/json" },
        }));
      }

      if (keyRecord.status === "revoked") {
        return corsResponse(new Response(JSON.stringify({ error: "This proxy key has been revoked" }), {
          status: 403, headers: { "Content-Type": "application/json" },
        }));
      }

      await logRequest(env, {
        proxyKeyId: keyRecord.id,
        organizationId: keyRecord.organization_id,
        provider: "openai",
        model: "gpt-4o-mini",
        route: url.pathname,
        status: "success",
        isAuthorized: true,
        promptTokens: 100,
        completionTokens: 50,
        costUsd: 0.001,
        latencyMs: 0,
      });

      return corsResponse(new Response(JSON.stringify({
        id: "test-123",
        model: "gpt-4o-mini",
        choices: [{ message: { role: "assistant", content: "Hello from CostSight test endpoint!" } }],
        usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
      }), {
        headers: { "Content-Type": "application/json" },
      }));
    }

    const provider = getProviderFromPath(url.pathname);
    if (!provider) {
      return corsResponse(new Response(JSON.stringify({ error: "Unknown provider. Use /openai/*, /anthropic/*, or /google/*" }), {
        status: 404, headers: { "Content-Type": "application/json" },
      }));
    }

    const authHeader = request.headers.get("Authorization") ?? "";
    const costsightKey = authHeader.replace("Bearer ", "").trim();

    if (!costsightKey.startsWith("cs-")) {
      return corsResponse(new Response(JSON.stringify({ error: "Missing or invalid CostSight proxy key" }), {
        status: 401, headers: { "Content-Type": "application/json" },
      }));
    }

    const keyRecord = await validateProxyKey(env, costsightKey);
    if (!keyRecord) {
      return corsResponse(new Response(JSON.stringify({ error: "Invalid proxy key" }), {
        status: 401, headers: { "Content-Type": "application/json" },
      }));
    }

    if (keyRecord.status === "revoked") {
      return corsResponse(new Response(JSON.stringify({ error: "This proxy key has been revoked" }), {
        status: 403, headers: { "Content-Type": "application/json" },
      }));
    }

    const budgetOk = await checkBudget(env, keyRecord);
    if (!budgetOk) {
      await logRequest(env, {
        proxyKeyId: keyRecord.id,
        organizationId: keyRecord.organization_id,
        provider, model: "unknown", route: url.pathname,
        status: "budget_exceeded", isAuthorized: false,
        promptTokens: 0, completionTokens: 0, costUsd: 0, latencyMs: 0,
      });
      return corsResponse(new Response(JSON.stringify({ error: "Budget exceeded", message: `Daily budget of $${keyRecord.daily_budget_usd} reached` }), {
        status: 429, headers: { "Content-Type": "application/json" },
      }));
    }

    const config = PROVIDER_CONFIGS[provider];
    const upstreamPath = url.pathname.replace(`/${provider}`, "");
    const upstreamUrl = `${config.baseUrl}${upstreamPath}${url.search}`;

    const upstreamHeaders = new Headers(request.headers);
    upstreamHeaders.delete("Authorization");
    upstreamHeaders.delete("Host");

    const providerKey = keyRecord.provider_key || env[config.envKey as keyof Env] || "";
    if (!providerKey) {
      return corsResponse(new Response(JSON.stringify({ error: `No ${provider} API key configured` }), {
        status: 500, headers: { "Content-Type": "application/json" },
      }));
    }

    config.setAuth(upstreamHeaders, providerKey);

    const startTime = Date.now();
    const requestBody = request.method !== "GET" && request.method !== "HEAD" ? await request.text() : null;

    let upstreamResponse: Response;
    try {
      upstreamResponse = await fetch(upstreamUrl, { method: request.method, headers: upstreamHeaders, body: requestBody });
    } catch (err) {
      return corsResponse(new Response(JSON.stringify({ error: "Upstream provider unreachable", detail: String(err) }), {
        status: 502, headers: { "Content-Type": "application/json" },
      }));
    }

    const latencyMs = Date.now() - startTime;
    const isStreaming = upstreamResponse.headers.get("Content-Type")?.includes("text/event-stream") ?? false;

    let model = "unknown";
    try { if (requestBody) model = JSON.parse(requestBody).model ?? "unknown"; } catch {}

    if (isStreaming) {
      const { readable, writable } = new TransformStream();
      const writer = writable.getWriter();
      const reader = upstreamResponse.body!.getReader();
      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      let accumulated = "";

      (async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = decoder.decode(value, { stream: true });
            accumulated += chunk;
            await writer.write(encoder.encode(chunk));
          }
          const usage = parseUsage(provider, accumulated, true);
          const cost = calculateCost(provider, model, usage?.promptTokens ?? 0, usage?.completionTokens ?? 0);
          logRequest(env, {
            proxyKeyId: keyRecord.id, organizationId: keyRecord.organization_id,
            provider, model, route: url.pathname,
            status: upstreamResponse.ok ? "success" : "error", isAuthorized: true,
            promptTokens: usage?.promptTokens ?? 0, completionTokens: usage?.completionTokens ?? 0,
            costUsd: cost, latencyMs,
          });
        } finally {
          await writer.close();
        }
      })();

      const streamHeaders = new Headers(upstreamResponse.headers);
      addCorsHeaders(streamHeaders);
      return new Response(readable, { status: upstreamResponse.status, headers: streamHeaders });
    }

    const responseBody = await upstreamResponse.text();
    const usage = parseUsage(provider, responseBody, false);
    const cost = calculateCost(provider, model, usage?.promptTokens ?? 0, usage?.completionTokens ?? 0);

    logRequest(env, {
      proxyKeyId: keyRecord.id, organizationId: keyRecord.organization_id,
      provider, model, route: url.pathname,
      status: upstreamResponse.ok ? "success" : "error", isAuthorized: true,
      promptTokens: usage?.promptTokens ?? 0, completionTokens: usage?.completionTokens ?? 0,
      costUsd: cost, latencyMs,
    }).catch(console.error);

    const responseHeaders = new Headers(upstreamResponse.headers);
    addCorsHeaders(responseHeaders);
    return new Response(responseBody, { status: upstreamResponse.status, headers: responseHeaders });
  },
};

function addCorsHeaders(headers: Headers): void {
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function corsResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  addCorsHeaders(headers);
  return new Response(response.body, { status: response.status, headers });
}
