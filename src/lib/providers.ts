export type Provider = "openai" | "anthropic" | "google";

interface ProviderConfig {
  baseUrl: string;
  envKey: string;
  setAuth: (headers: Headers, key: string) => void;
}

export const PROVIDER_CONFIGS: Record<Provider, ProviderConfig> = {
  openai: {
    baseUrl: "https://api.openai.com",
    envKey: "OPENAI_API_KEY",
    setAuth: (headers, key) => {
      headers.set("Authorization", `Bearer ${key}`);
    },
  },
  anthropic: {
    baseUrl: "https://api.anthropic.com",
    envKey: "ANTHROPIC_API_KEY",
    setAuth: (headers, key) => {
      headers.set("x-api-key", key);
      if (!headers.has("anthropic-version")) {
        headers.set("anthropic-version", "2023-06-01");
      }
    },
  },
  google: {
    baseUrl: "https://generativelanguage.googleapis.com",
    envKey: "GOOGLE_API_KEY",
    setAuth: (headers, key) => {
      headers.set("x-goog-api-key", key);
    },
  },
};

export function getProviderFromPath(pathname: string): Provider | null {
  if (pathname.startsWith("/openai")) return "openai";
  if (pathname.startsWith("/anthropic")) return "anthropic";
  if (pathname.startsWith("/google")) return "google";
  return null;
}
