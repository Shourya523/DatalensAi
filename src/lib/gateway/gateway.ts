import { GoogleGenerativeAI } from "@google/generative-ai";
import Groq from "groq-sdk";
import type { z } from "zod";
import { assertNoRowLevelData, extractJsonString } from "@/src/lib/intelligence/ai";
import {
  buildRoutingChain,
  calculateProviderCostUsd,
  estimateTokensFromText,
  resolveQualityTier,
} from "./models";
import type {
  AiProvider,
  GatewayRequest,
  GatewayResponse,
  ModelRouteConfig,
} from "./types";

const DEFAULT_TIMEOUT_MS = 35_000;

function getAvailableProviders(byok?: GatewayRequest["byok"]): Set<AiProvider> {
  const available = new Set<AiProvider>();
  if (process.env.LITELLM_BASE_URL?.trim()) available.add("litellm");
  if (process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    available.add("gemini");
  }
  if (process.env.GROQ_API_KEY) available.add("groq");
  if (process.env.OPENAI_API_KEY) available.add("openai");
  if (process.env.ANTHROPIC_API_KEY) available.add("anthropic");
  if (byok?.apiKey) available.add(byok.provider);
  return available;
}

async function callLiteLlmProxy(params: {
  baseUrl: string;
  apiKey: string;
  modelAlias: string;
  systemInstruction: string;
  prompt: string;
  temperature: number;
  maxOutputTokens?: number;
  timeoutMs: number;
}): Promise<{ text: string; inputTokens: number; outputTokens: number; model: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const url = `${params.baseUrl.replace(/\/+$/, "")}/v1/chat/completions`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: params.modelAlias,
        messages: [
          { role: "system", content: params.systemInstruction },
          { role: "user", content: params.prompt },
        ],
        temperature: params.temperature,
        ...(params.maxOutputTokens ? { max_tokens: params.maxOutputTokens } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`LiteLLM gateway returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = json.choices?.[0]?.message?.content ?? "";
    return {
      text,
      model: json.model || params.modelAlias,
      inputTokens:
        json.usage?.prompt_tokens ?? estimateTokensFromText(params.systemInstruction + params.prompt),
      outputTokens: json.usage?.completion_tokens ?? estimateTokensFromText(text),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAiCompatible(params: {
  url: string;
  apiKey: string;
  model: string;
  systemInstruction: string;
  prompt: string;
  temperature: number;
  maxOutputTokens?: number;
  timeoutMs: number;
}): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const res = await fetch(params.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        messages: [
          { role: "system", content: params.systemInstruction },
          { role: "user", content: params.prompt },
        ],
        temperature: params.temperature,
        ...(params.maxOutputTokens ? { max_tokens: params.maxOutputTokens } : {}),
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Provider HTTP ${res.status}`);
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = json.choices?.[0]?.message?.content ?? "";
    return {
      text,
      inputTokens:
        json.usage?.prompt_tokens ?? estimateTokensFromText(params.systemInstruction + params.prompt),
      outputTokens: json.usage?.completion_tokens ?? estimateTokensFromText(text),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callAnthropic(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  prompt: string;
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
}): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": params.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: params.model,
        system: params.systemInstruction,
        max_tokens: params.maxOutputTokens,
        temperature: params.temperature,
        messages: [{ role: "user", content: params.prompt }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
    const json = (await res.json()) as {
      content?: Array<{ text?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const text = json.content?.map((c) => c.text ?? "").join("") ?? "";
    return {
      text,
      inputTokens:
        json.usage?.input_tokens ?? estimateTokensFromText(params.systemInstruction + params.prompt),
      outputTokens: json.usage?.output_tokens ?? estimateTokensFromText(text),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function invokeSingleRoute(
  route: ModelRouteConfig,
  req: GatewayRequest,
  timeoutMs: number
): Promise<{ text: string; inputTokens: number; outputTokens: number; actualModel: string }> {
  const temp = req.temperature ?? 0.2;
  const byokMatch = req.byok?.provider === route.provider ? req.byok.apiKey : undefined;

  if (route.provider === "gemini") {
    const key =
      byokMatch || process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    if (!key) throw new Error("Gemini API key unavailable.");
    const client = new GoogleGenerativeAI(key);
    const model = client.getGenerativeModel({
      model: route.id,
      systemInstruction: req.systemInstruction,
      generationConfig: {
        temperature: temp,
        ...(req.maxOutputTokens ? { maxOutputTokens: req.maxOutputTokens } : {}),
      },
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await model.generateContent(req.prompt, { signal: controller.signal });
      const text = result.response.text();
      const usageMeta = result.response.usageMetadata;
      return {
        text,
        actualModel: route.id,
        inputTokens:
          usageMeta?.promptTokenCount ?? estimateTokensFromText(req.systemInstruction + req.prompt),
        outputTokens: usageMeta?.candidatesTokenCount ?? estimateTokensFromText(text),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  if (route.provider === "groq") {
    const key = byokMatch || process.env.GROQ_API_KEY;
    if (!key) throw new Error("Groq API key unavailable.");
    const groq = new Groq({ apiKey: key });
    const completion = await groq.chat.completions.create({
      model: route.id,
      temperature: temp,
      max_tokens: req.maxOutputTokens,
      messages: [
        { role: "system", content: req.systemInstruction },
        { role: "user", content: req.prompt },
      ],
    });
    const text = completion.choices[0]?.message?.content ?? "";
    return {
      text,
      actualModel: route.id,
      inputTokens:
        completion.usage?.prompt_tokens ?? estimateTokensFromText(req.systemInstruction + req.prompt),
      outputTokens: completion.usage?.completion_tokens ?? estimateTokensFromText(text),
    };
  }

  if (route.provider === "openai") {
    const key = byokMatch || process.env.OPENAI_API_KEY;
    if (!key) throw new Error("OpenAI API key unavailable.");
    const res = await callOpenAiCompatible({
      url: "https://api.openai.com/v1/chat/completions",
      apiKey: key,
      model: route.id,
      systemInstruction: req.systemInstruction,
      prompt: req.prompt,
      temperature: temp,
      maxOutputTokens: req.maxOutputTokens,
      timeoutMs,
    });
    return { ...res, actualModel: route.id };
  }

  if (route.provider === "anthropic") {
    const key = byokMatch || process.env.ANTHROPIC_API_KEY;
    if (!key) throw new Error("Anthropic API key unavailable.");
    const res = await callAnthropic({
      apiKey: key,
      model: route.id,
      systemInstruction: req.systemInstruction,
      prompt: req.prompt,
      temperature: temp,
      maxOutputTokens: req.maxOutputTokens ?? 4096,
      timeoutMs,
    });
    return { ...res, actualModel: route.id };
  }

  throw new Error(`Unsupported provider: ${route.provider}`);
}

/**
 * Centralized DataLens AI Gateway:
 *  1. Enforces ZERO-ROW PRIVACY (`assertNoRowLevelData`) before any external network call.
 *  2. Routes via LiteLLM Proxy when `LITELLM_BASE_URL` is configured.
 *  3. Falls back cleanly across direct providers (Gemini, Groq, OpenAI, Anthropic) on failure.
 *  4. Measures real token consumption, latency, and USD provider cost for credit settlement.
 */
export async function invokeAiGateway(req: GatewayRequest): Promise<GatewayResponse> {
  if (req.privacyCheckedPayload) {
    assertNoRowLevelData(req.privacyCheckedPayload);
  }

  const startedAt = Date.now();
  const tier = resolveQualityTier(req.operationType, req.qualityTier);
  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const allowFallback = req.allowFallback !== false;

  // 1. Preferred path: LiteLLM Proxy when configured (unless BYOK overrides provider)
  const liteLlmUrl = process.env.LITELLM_BASE_URL?.trim();
  const liteLlmKey = process.env.LITELLM_API_KEY?.trim() || "";
  if (liteLlmUrl && !req.byok) {
    try {
      const alias =
        tier === "fast"
          ? "datalens-fast"
          : tier === "reasoning"
            ? "datalens-reasoning"
            : "datalens-balanced";
      const out = await callLiteLlmProxy({
        baseUrl: liteLlmUrl,
        apiKey: liteLlmKey,
        modelAlias: req.preferredModel || alias,
        systemInstruction: req.systemInstruction,
        prompt: req.prompt,
        temperature: req.temperature ?? 0.2,
        maxOutputTokens: req.maxOutputTokens,
        timeoutMs,
      });
      const providerCostUsd = calculateProviderCostUsd({
        model: out.model,
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
      });
      return {
        text: out.text,
        provider: "litellm",
        model: out.model,
        qualityTier: tier,
        latencyMs: Date.now() - startedAt,
        fallbackUsed: false,
        byokUsed: false,
        usage: {
          inputTokens: out.inputTokens,
          outputTokens: out.outputTokens,
          embeddingTokens: 0,
          providerCostUsd,
        },
      };
    } catch {
      if (!allowFallback) {
        throw new Error("LiteLLM gateway request failed and fallback is disabled.");
      }
    }
  }

  // 2. Direct multi-provider routing with fallback chain
  const available = getAvailableProviders(req.byok);
  const chain = buildRoutingChain({
    tier,
    preferredModel: req.preferredModel,
    availableProviders: available,
  });

  if (chain.length === 0) {
    throw new Error(
      "No AI provider credentials configured. Configure LITELLM_BASE_URL, GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY."
    );
  }

  let lastErr: unknown;
  for (let i = 0; i < chain.length; i++) {
    const route = chain[i];
    try {
      const out = await invokeSingleRoute(route, req, timeoutMs);
      const providerCostUsd = calculateProviderCostUsd({
        model: out.actualModel,
        inputTokens: out.inputTokens,
        outputTokens: out.outputTokens,
      });
      return {
        text: out.text,
        provider: route.provider,
        model: out.actualModel,
        qualityTier: tier,
        latencyMs: Date.now() - startedAt,
        fallbackUsed: i > 0,
        byokUsed: req.byok?.provider === route.provider,
        usage: {
          inputTokens: out.inputTokens,
          outputTokens: out.outputTokens,
          embeddingTokens: 0,
          providerCostUsd,
        },
      };
    } catch (err) {
      lastErr = err;
      if (!allowFallback) break;
    }
  }

  throw lastErr instanceof Error ? lastErr : new Error("All configured AI providers failed.");
}

/**
 * Generates and Zod-validates structured JSON through the centralized AI Gateway.
 */
export async function invokeAiGatewayJson<T>(
  req: GatewayRequest,
  schema: z.ZodType<T>
): Promise<{ data: T; response: GatewayResponse }> {
  const response = await invokeAiGateway(req);
  const jsonText = extractJsonString(response.text);
  const data = schema.parse(JSON.parse(jsonText));
  return { data, response };
}
