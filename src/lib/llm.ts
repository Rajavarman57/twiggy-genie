import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";
import { DomainError } from "@/domain/errors";

export type LlmProvider = "google" | "groq" | "openrouter";

export interface LlmConfig {
  provider: LlmProvider;
  model: string;
  apiKey: string;
}

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return "";
  return raw.split("#")[0]?.trim() ?? "";
}

function parseProvider(raw: string): LlmProvider {
  const lower = raw.toLowerCase();
  if (lower !== "google" && lower !== "groq" && lower !== "openrouter") {
    throw new DomainError(
      "VALIDATION_ERROR",
      `Unsupported LLM_PROVIDER "${raw || "(empty)"}". Expected google, groq, or openrouter.`,
    );
  }
  return lower;
}

export function getLlmConfig(): LlmConfig {
  const rawProvider = cleanEnvValue(process.env.LLM_PROVIDER);
  const model = cleanEnvValue(process.env.LLM_MODEL);
  const apiKey = cleanEnvValue(process.env.LLM_API_KEY);

  if (!apiKey) {
    throw new DomainError(
      "CONFLICT",
      "LLM_API_KEY is not configured. Please set LLM_PROVIDER, LLM_MODEL, and LLM_API_KEY.",
    );
  }
  if (!model) {
    throw new DomainError(
      "CONFLICT",
      "LLM_MODEL is not configured. Please set LLM_MODEL.",
    );
  }

  return { provider: parseProvider(rawProvider), model, apiKey };
}

export function getFallbackLlmConfig(): LlmConfig | null {
  const rawProvider = cleanEnvValue(process.env.LLM_FALLBACK_PROVIDER);
  const model = cleanEnvValue(process.env.LLM_FALLBACK_MODEL);
  const apiKey = cleanEnvValue(process.env.LLM_FALLBACK_API_KEY);

  if (!rawProvider || !model || !apiKey) {
    return null;
  }
  return { provider: parseProvider(rawProvider), model, apiKey };
}

export function createLanguageModel(config?: LlmConfig): LanguageModel {
  const cfg = config ?? getLlmConfig();

  if (cfg.provider === "google") {
    const google = createGoogleGenerativeAI({ apiKey: cfg.apiKey });
    return google(cfg.model);
  }

  if (cfg.provider === "groq") {
    const groq = createOpenAI({
      baseURL: "https://api.groq.com/openai/v1",
      apiKey: cfg.apiKey,
    });
    return groq(cfg.model);
  }

  const openrouter = createOpenAI({
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: cfg.apiKey,
  });
  return openrouter(cfg.model);
}

export function createFallbackLanguageModel(): LanguageModel | null {
  const cfg = getFallbackLlmConfig();
  if (!cfg) return null;
  return createLanguageModel(cfg);
}

export function isRateLimitOrTransientError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { statusCode?: number; status?: number; message?: string };
  const status = e.statusCode ?? e.status;
  if (status === 429 || status === 503 || status === 502 || status === 504) {
    return true;
  }
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("rate limit") ||
    msg.includes("quota") ||
    msg.includes("resource exhausted") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("overloaded")
  );
}

export function isNoOutputError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; message?: string };
  return (
    e.name === "AI_NoOutputGeneratedError" ||
    e.name === "NoOutputGeneratedError" ||
    (e.message ?? "").toLowerCase().includes("no output generated")
  );
}

export async function withLlmRetry<T>(
  fn: () => Promise<T>,
  options?: {
    maxAttempts?: number;
    baseDelayMs?: number;
    canRetry?: (err: unknown) => boolean;
  },
): Promise<T> {
  const maxAttempts = options?.maxAttempts ?? 3;
  const baseDelayMs = options?.baseDelayMs ?? 1000;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const allowedByCaller = options?.canRetry ? options.canRetry(err) : true;
      if (
        !allowedByCaller ||
        !isRateLimitOrTransientError(err) ||
        attempt === maxAttempts
      ) {
        break;
      }
      const jitter = Math.floor(Math.random() * 250);
      const delay = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  if (isRateLimitOrTransientError(lastError)) {
    throw new DomainError(
      "RATE_LIMITED",
      "The AI model is temporarily rate-limited. Please wait a few seconds and try again.",
    );
  }
  throw lastError;
}
