import type { Provider } from "./providers";

interface ModelPricing {
  prompt: number;
  completion: number;
}

const PRICING: Record<string, ModelPricing> = {
  "gpt-4o":                          { prompt: 0.000005,     completion: 0.000015     },
  "gpt-4o-mini":                     { prompt: 0.00000015,   completion: 0.0000006    },
  "gpt-4-turbo":                     { prompt: 0.00001,      completion: 0.00003      },
  "gpt-3.5-turbo":                   { prompt: 0.0000005,    completion: 0.0000015    },
  "o1":                              { prompt: 0.000015,     completion: 0.00006      },
  "o1-mini":                         { prompt: 0.000003,     completion: 0.000012     },
  "o3-mini":                         { prompt: 0.0000011,    completion: 0.0000044    },
  "claude-3-5-sonnet-20241022":      { prompt: 0.000003,     completion: 0.000015     },
  "claude-3-5-haiku-20241022":       { prompt: 0.0000008,    completion: 0.000004     },
  "claude-3-opus-20240229":          { prompt: 0.000015,     completion: 0.000075     },
  "claude-3-haiku-20240307":         { prompt: 0.00000025,   completion: 0.00000125   },
  "gemini-1.5-pro":                  { prompt: 0.00000125,   completion: 0.000005     },
  "gemini-1.5-flash":                { prompt: 0.000000075,  completion: 0.0000003    },
  "gemini-2.0-flash":                { prompt: 0.0000001,    completion: 0.0000004    },
};

const PROVIDER_FALLBACK: Record<Provider, ModelPricing> = {
  openai:    { prompt: 0.000005,   completion: 0.000015  },
  anthropic: { prompt: 0.000003,   completion: 0.000015  },
  google:    { prompt: 0.00000125, completion: 0.000005  },
};

export function calculateCost(
  provider: Provider,
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const pricing = PRICING[model] ?? PROVIDER_FALLBACK[provider];
  const cost = promptTokens * pricing.prompt + completionTokens * pricing.completion;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
