import type { Provider } from "./providers";

interface Usage {
  promptTokens: number;
  completionTokens: number;
}

export function parseUsage(provider: Provider, body: string, streaming: boolean): Usage | null {
  if (streaming) return parseStreamingUsage(provider, body);
  return parseJsonUsage(provider, body);
}

function parseJsonUsage(provider: Provider, body: string): Usage | null {
  try {
    const json = JSON.parse(body);
    switch (provider) {
      case "openai": {
        const u = json?.usage;
        if (!u) return null;
        return { promptTokens: u.prompt_tokens ?? 0, completionTokens: u.completion_tokens ?? 0 };
      }
      case "anthropic": {
        const u = json?.usage;
        if (!u) return null;
        return { promptTokens: u.input_tokens ?? 0, completionTokens: u.output_tokens ?? 0 };
      }
      case "google": {
        const u = json?.usageMetadata;
        if (!u) return null;
        return { promptTokens: u.promptTokenCount ?? 0, completionTokens: u.candidatesTokenCount ?? 0 };
      }
    }
  } catch {
    return null;
  }
}

function parseStreamingUsage(provider: Provider, body: string): Usage | null {
  const lines = body.split("\n");
  switch (provider) {
    case "openai": {
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]?.trim();
        if (!line || !line.startsWith("data: ") || line === "data: [DONE]") continue;
        try {
          const chunk = JSON.parse(line.slice(6));
          if (chunk?.usage?.prompt_tokens !== undefined) {
            return { promptTokens: chunk.usage.prompt_tokens, completionTokens: chunk.usage.completion_tokens ?? 0 };
          }
        } catch {}
      }
      return null;
    }
    case "anthropic": {
      let promptTokens = 0;
      let completionTokens = 0;
      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        try {
          const event = JSON.parse(line.slice(6));
          if (event?.type === "message_start") promptTokens = event?.message?.usage?.input_tokens ?? 0;
          if (event?.type === "message_delta") completionTokens = event?.usage?.output_tokens ?? 0;
        } catch {}
      }
      return promptTokens > 0 || completionTokens > 0 ? { promptTokens, completionTokens } : null;
    }
    case "google": {
      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i]?.trim();
        if (!line) continue;
        try {
          const chunk = JSON.parse(line);
          const u = chunk?.usageMetadata;
          if (u) return { promptTokens: u.promptTokenCount ?? 0, completionTokens: u.candidatesTokenCount ?? 0 };
        } catch {}
      }
      return null;
    }
  }
}
