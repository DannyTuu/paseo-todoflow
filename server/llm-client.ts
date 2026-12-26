import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { AiErrorCode } from "../shared/contracts";
import {
  aiNewModelOutputSchema,
  aiSyncModelOutputSchema,
  type AiNewModelOutput,
  type AiSyncModelOutput,
  type LlmProfile,
} from "../shared/schema";
import { inspectTargetUrl } from "./secrets";

type PaseoApi = PluginHandlerContext["paseo"];

export const MAX_LLM_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface LlmCallOptions {
  profile: LlmProfile;
  apiKey?: string;
  systemPrompt: string;
  userPrompt: string;
  fetchImpl?: typeof fetch;
  paseo?: PaseoApi;
  ephemeralCwd?: string;
}

export type LlmRawResult =
  | {
      ok: true;
      text: string;
      targetUrl: string;
      targetHost: string;
      fallbackUsed: boolean;
      latencyMs: number;
    }
  | {
      ok: false;
      code: Extract<
        AiErrorCode,
        | "validation"
        | "invalid_url"
        | "redirect_blocked"
        | "timeout"
        | "http_error"
        | "response_too_large"
        | "output_truncated"
        | "model_refusal"
        | "network_error"
      >;
      targetHost?: string;
      latencyMs: number;
      message: string;
    };

export type LlmStructuredResult<T> =
  | {
      ok: true;
      data: T;
      targetUrl: string;
      targetHost: string;
      latencyMs: number;
    }
  | {
      ok: false;
      code: Extract<
        AiErrorCode,
        | "validation"
        | "invalid_url"
        | "redirect_blocked"
        | "timeout"
        | "http_error"
        | "response_too_large"
        | "output_truncated"
        | "model_refusal"
        | "invalid_model_output"
        | "network_error"
      >;
      targetHost?: string;
      latencyMs: number;
      message: string;
    };

export type TestLlmProfileResult =
  | {
      ok: true;
      latencyMs: number;
      targetHost: string;
      targetUrl: string;
      model: string;
      protocol: LlmProfile["protocol"];
      message: string;
    }
  | {
      ok: false;
      code: AiErrorCode;
      latencyMs: number;
      targetHost?: string;
      message: string;
    };

export type ListLlmModelsResult =
  | {
      ok: true;
      targetHost: string;
      latencyMs: number;
      models: Array<{ id: string; label?: string }>;
    }
  | {
      ok: false;
      code: AiErrorCode;
      latencyMs: number;
      targetHost?: string;
      message: string;
    };

function sanitizeErrorText(raw: string, apiKey?: string): string {
  let text = raw.replace(/\r?\n/g, " ").trim();
  if (apiKey && apiKey.length > 0) {
    text = text.split(apiKey).join("[REDACTED]");
  }
  text = text.replace(/Bearer\s+[A-Za-z0-9._\-~+/=]+/gi, "Bearer [REDACTED]");
  text = text.replace(/x-api-key['":\s=]+[A-Za-z0-9._\-~+/=]+/gi, "x-api-key: [REDACTED]");
  text = text.replace(/sk-[A-Za-z0-9_\-]{8,}/g, "sk-[REDACTED]");
  if (text.length > 300) {
    text = `${text.slice(0, 300)}...`;
  }
  return text;
}

export function buildEndpointUrl(profile: Pick<LlmProfile, "protocol" | "baseUrl">):
  | { ok: true; endpointUrl: string; targetHost: string }
  | { ok: false; message: string } {
  const checked = inspectTargetUrl(profile.baseUrl);
  if (!checked.ok) return checked;
  const base = checked.info.normalizedBaseUrl;

  let endpointUrl: string;
  if (profile.protocol === "openai_compatible") {
    endpointUrl = `${base}/chat/completions`;
  } else if (profile.protocol === "anthropic") {
    const pathname = new URL(base).pathname.replace(/\/+$/, "");
    endpointUrl = pathname.endsWith("/v1") ? `${base}/messages` : `${base}/v1/messages`;
  } else {
    endpointUrl = `${base}/api/chat`;
  }

  return {
    ok: true,
    endpointUrl,
    targetHost: checked.info.host,
  };
}

function isUnsupportedResponseFormatError(status: number, bodyText: string): boolean {
  if (status !== 400) return false;
  const mentionsFormat = /response_format|json_object|structured[\s_-]*output/i.test(bodyText);
  const mentionsUnsupported =
    /not[\s_-]*supported|unsupported|unknown|unrecognized|invalid|cannot|does\s+not\s+support/i.test(
      bodyText,
    );
  return mentionsFormat && mentionsUnsupported;
}

function isRedirectFetchError(error: unknown): boolean {
  const parts: string[] = [];
  if (error instanceof Error) {
    parts.push(error.message);
    if (error.cause instanceof Error) parts.push(error.cause.message);
    else if (typeof error.cause === "string") parts.push(error.cause);
  } else {
    parts.push(String(error));
  }
  return /redirect/i.test(parts.join(" "));
}

async function readResponseTextWithLimit(
  response: Response,
  controller: AbortController,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; tooLarge: true }> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      controller.abort();
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, tooLarge: true };
    }
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          controller.abort();
          await reader.cancel().catch(() => undefined);
          return { ok: false, tooLarge: true };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    return { ok: false, tooLarge: true };
  }
  return { ok: true, text: Buffer.from(buffer).toString("utf8") };
}

function buildRequestInit(
  profile: LlmProfile,
  apiKey: string | undefined,
  systemPrompt: string,
  userPrompt: string,
  options: { includeResponseFormat: boolean; maxTokensOverride?: number; forceFormatJson?: boolean },
): { headers: Record<string, string>; body: Record<string, unknown> } {
  const maxTokens = options.maxTokensOverride ?? profile.maxOutputTokens;

  if (profile.protocol === "openai_compatible") {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    const body: Record<string, unknown> = {
      model: profile.model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      max_tokens: maxTokens,
    };
    if (profile.temperature !== undefined) {
      body.temperature = profile.temperature;
    }
    if (options.includeResponseFormat) {
      body.response_format = { type: "json_object" };
    }
    return { headers, body };
  }

  if (profile.protocol === "anthropic") {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      "anthropic-version": "2023-06-01",
    };
    if (apiKey) headers["x-api-key"] = apiKey;
    const body: Record<string, unknown> = {
      model: profile.model,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    };
    if (profile.temperature !== undefined) {
      body.temperature = profile.temperature;
    }
    return { headers, body };
  }

  // ollama
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  const ollamaOptions: Record<string, unknown> = {
    num_predict: maxTokens,
  };
  if (profile.temperature !== undefined) {
    ollamaOptions.temperature = profile.temperature;
  }
  const body: Record<string, unknown> = {
    model: profile.model,
    stream: false,
    ...(options.forceFormatJson !== false ? { format: "json" } : {}),
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
    options: ollamaOptions,
  };
  return { headers, body };
}

function extractOpenAiContent(parsed: unknown):
  | { ok: true; text: string }
  | { ok: false; code: "output_truncated" | "model_refusal" | "network_error"; message: string } {
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, code: "network_error", message: "OpenAI 兼容接口返回了无效 JSON 对象。" };
  }
  const choices = (parsed as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return { ok: false, code: "network_error", message: "OpenAI 兼容接口响应缺少 choices。" };
  }
  const first = choices[0] as {
    finish_reason?: unknown;
    message?: { content?: unknown; refusal?: unknown };
  };
  if (typeof first.message?.refusal === "string" && first.message.refusal.trim().length > 0) {
    return {
      ok: false,
      code: "model_refusal",
      message: "模型拒绝生成该内容（refusal），未进行降级重试。",
    };
  }
  if (first.finish_reason === "length") {
    return {
      ok: false,
      code: "output_truncated",
      message: "模型输出因达到 maxOutputTokens 上限被截断，已拒绝落盘，请提高输出上限或缩小输入范围。",
    };
  }
  const content = first.message?.content;
  if (typeof content === "string") {
    return { ok: true, text: content };
  }
  if (Array.isArray(content)) {
    const joined = content
      .filter(
        (part): part is { type: "text"; text: string } =>
          Boolean(part) &&
          typeof part === "object" &&
          (part as { type?: unknown }).type === "text" &&
          typeof (part as { text?: unknown }).text === "string",
      )
      .map((part) => part.text)
      .join("");
    return { ok: true, text: joined };
  }
  return { ok: false, code: "network_error", message: "OpenAI 兼容接口响应缺少可读文本内容。" };
}

function extractAnthropicContent(parsed: unknown):
  | { ok: true; text: string }
  | { ok: false; code: "output_truncated" | "model_refusal" | "network_error"; message: string } {
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, code: "network_error", message: "Anthropic 接口返回了无效 JSON 对象。" };
  }
  const obj = parsed as { stop_reason?: unknown; content?: unknown };
  if (obj.stop_reason === "refusal") {
    return { ok: false, code: "model_refusal", message: "Anthropic 模型拒绝生成该内容。" };
  }
  if (obj.stop_reason === "max_tokens") {
    return {
      ok: false,
      code: "output_truncated",
      message: "Anthropic 模型输出因达到 max_tokens 上限被截断，已拒绝落盘。",
    };
  }
  if (!Array.isArray(obj.content)) {
    return { ok: false, code: "network_error", message: "Anthropic 响应缺少 content 数组。" };
  }
  const text = obj.content
    .filter(
      (block): block is { type: "text"; text: string } =>
        Boolean(block) &&
        typeof block === "object" &&
        (block as { type?: unknown }).type === "text" &&
        typeof (block as { text?: unknown }).text === "string",
    )
    .map((block) => block.text)
    .join("");
  return { ok: true, text };
}

function extractOllamaContent(parsed: unknown):
  | { ok: true; text: string }
  | { ok: false; code: "output_truncated" | "network_error"; message: string } {
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, code: "network_error", message: "Ollama 接口返回了无效 JSON 对象。" };
  }
  const obj = parsed as { done_reason?: unknown; message?: { content?: unknown } };
  if (obj.done_reason === "length") {
    return {
      ok: false,
      code: "output_truncated",
      message: "Ollama 输出因达到 num_predict 上限被截断，已拒绝落盘。",
    };
  }
  const content = obj.message?.content;
  if (typeof content !== "string") {
    return { ok: false, code: "network_error", message: "Ollama 响应缺少 message.content。" };
  }
  return { ok: true, text: content };
}

type PaseoProviderModelMeta = {
  id: string;
  isDefault?: boolean;
  isSelectable?: boolean;
  thinkingOptions?: Array<{ id: string }>;
  defaultThinkingOptionId?: string | null;
};

function pickDefaultPaseoThinkingOptionId(target?: PaseoProviderModelMeta): string | undefined {
  const opts = target?.thinkingOptions ?? [];
  if (opts.length === 0) return undefined;
  const isOff = (id: string) => {
    const norm = id.trim().toLowerCase();
    return norm === "off" || norm === "none";
  };
  const lowOpt = opts.find((o) => o.id.trim().toLowerCase() === "low");
  if (lowOpt) return lowOpt.id;
  const defId = target?.defaultThinkingOptionId?.trim();
  if (defId && !isOff(defId)) return defId;
  const firstNonOff = opts.find((o) => !isOff(o.id));
  return firstNonOff?.id;
}

function isThinkingRequiredError(errorText: string): boolean {
  return /reasoning_effort|不支持关闭思考|always[- ]?think|thinking.*required/i.test(errorText);
}

async function callPaseoProviderRaw(options: LlmCallOptions): Promise<LlmRawResult> {
  const startedAt = Date.now();
  const paseoProvider = options.profile.paseoProvider?.trim() ?? "";
  if (!paseoProvider) {
    return {
      ok: false,
      code: "invalid_url",
      latencyMs: Date.now() - startedAt,
      message: "Paseo 供应商标识 paseoProvider 不能为空。",
    };
  }
  const targetUrl = `paseo://${paseoProvider}`;
  const targetHost = paseoProvider;

  if (!options.paseo?.agents?.create) {
    return {
      ok: false,
      code: "network_error",
      targetHost,
      latencyMs: Date.now() - startedAt,
      message: "当前宿主未提供 Paseo Agent 创建接口，无法使用 Paseo 供应商模式。",
    };
  }
  if (!options.ephemeralCwd) {
    return {
      ok: false,
      code: "network_error",
      targetHost,
      latencyMs: Date.now() - startedAt,
      message: "缺少安全的空临时工作目录（ephemeralCwd），已拒绝启动后台摘要 Agent。",
    };
  }

  const paseo = options.paseo;
  const ephemeralCwd = options.ephemeralCwd;
  const requestedModel = options.profile.model.trim();
  const explicitThinking = options.profile.paseoThinkingOptionId?.trim() || undefined;
  let models: readonly PaseoProviderModelMeta[] = [];
  if ((!requestedModel || !explicitThinking) && typeof paseo.providers?.listModels === "function") {
    try {
      const res = await paseo.providers.listModels(paseoProvider);
      models = Array.isArray(res?.models) ? res.models : [];
    } catch {
      models = [];
    }
  }
  const matchedModel = requestedModel
    ? models.find((m) => m.id === requestedModel)
    : models.find((m) => m.isDefault === true && m.isSelectable !== false && m.id.trim().length > 0);
  const effectiveModel = requestedModel || matchedModel?.id.trim() || "";
  if (!effectiveModel) {
    return {
      ok: false,
      code: "validation",
      targetHost,
      latencyMs: Date.now() - startedAt,
      message: "无法确定该 Paseo 供应商的默认模型，请在模型方案中显式选择具体模型。",
    };
  }
  const providerSpec = `${paseoProvider}/${effectiveModel}`;
  const initialThinking = explicitThinking ?? pickDefaultPaseoThinkingOptionId(matchedModel);

  const runOnce = async (thinkingOptionId?: string): Promise<LlmRawResult> => {
    let agent: Awaited<ReturnType<PaseoApi["agents"]["create"]>> | null = null;
    try {
      agent = await paseo.agents.create({
        config: {
          provider: providerSpec,
          ...(thinkingOptionId ? { thinkingOptionId } : {}),
          systemPrompt: options.systemPrompt,
          toolPolicy: {
            preapproved: [],
            unmatched: "deny",
            denyMessage:
              "Tools are disabled for TodoFlow summarization. Reply directly with the requested output.",
          },
        },
        cwd: ephemeralCwd,
        title: "TodoFlow AI",
        prompt: options.userPrompt,
        background: true,
        autoArchive: true,
        metadata: { "todoflow.ephemeral": true },
      });

      const finished = await agent.waitForFinish(options.profile.timeoutMs);
      const latencyMs = Date.now() - startedAt;

      if (finished.status === "idle") {
        const text = typeof finished.lastMessage === "string" ? finished.lastMessage : "";
        if (!text.trim()) {
          return {
            ok: false,
            code: "network_error",
            targetHost,
            latencyMs,
            message: "后台 Agent 未返回文本内容。",
          };
        }
        return {
          ok: true,
          text,
          targetUrl,
          targetHost,
          fallbackUsed: false,
          latencyMs,
        };
      }

      if (finished.status === "timeout") {
        return {
          ok: false,
          code: "timeout",
          targetHost,
          latencyMs,
          message: `模型请求超时（${options.profile.timeoutMs} ms）。请在模型方案中调大 timeoutMs，或缩短输入后重试。`,
        };
      }

      if (finished.status === "permission") {
        return {
          ok: false,
          code: "model_refusal",
          targetHost,
          latencyMs,
          message: "后台 Agent 触发了工具权限请求并被安全拒绝，已中止本次摘要。",
        };
      }

      const detail = sanitizeErrorText(finished.error ?? "", options.apiKey);
      return {
        ok: false,
        code: "network_error",
        targetHost,
        latencyMs,
        message: `后台 Agent 执行失败：${detail || "未知错误"}`,
      };
    } catch (error) {
      const detail = sanitizeErrorText(
        error instanceof Error ? error.message : String(error),
        options.apiKey,
      );
      return {
        ok: false,
        code: "network_error",
        targetHost,
        latencyMs: Date.now() - startedAt,
        message: `后台 Agent 调用异常：${detail || "未知错误"}`,
      };
    } finally {
      if (agent) {
        await agent.archive().catch(() => undefined);
      }
    }
  };

  const firstResult = await runOnce(initialThinking);
  if (
    !firstResult.ok &&
    !explicitThinking &&
    !initialThinking &&
    firstResult.code === "network_error" &&
    isThinkingRequiredError(firstResult.message)
  ) {
    return runOnce("low");
  }
  return firstResult;
}

export async function callLlmRaw(
  options: LlmCallOptions & {
    includeResponseFormat?: boolean;
    maxTokensOverride?: number;
    forceFormatJson?: boolean;
  },
): Promise<LlmRawResult> {
  if (options.profile.protocol === "paseo_provider") {
    return callPaseoProviderRaw(options);
  }
  const startedAt = Date.now();
  const endpoint = buildEndpointUrl(options.profile);
  if (!endpoint.ok) {
    return {
      ok: false,
      code: "invalid_url",
      latencyMs: Date.now() - startedAt,
      message: endpoint.message,
    };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const allowFormatFallback =
    options.profile.protocol === "openai_compatible" && options.includeResponseFormat !== false;

  const executeOnce = async (includeResponseFormat: boolean) => {
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, options.profile.timeoutMs);

    try {
      const { headers, body } = buildRequestInit(
        options.profile,
        options.apiKey,
        options.systemPrompt,
        options.userPrompt,
        {
          includeResponseFormat,
          maxTokensOverride: options.maxTokensOverride,
          forceFormatJson: options.forceFormatJson,
        },
      );

      // Explicitly guarantee zero tool/function declarations on every outbound model call.
      delete body.tools;
      delete body.functions;
      delete body.tool_choice;

      const response = await fetchImpl(endpoint.endpointUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        redirect: "error",
        signal: controller.signal,
      });

      const bodyRead = await readResponseTextWithLimit(
        response,
        controller,
        MAX_LLM_RESPONSE_BYTES,
      );
      if (!bodyRead.ok) {
        return {
          kind: "error" as const,
          code: "response_too_large" as const,
          message: `模型响应超过 ${MAX_LLM_RESPONSE_BYTES} 字节上限，已中止读取。`,
        };
      }

      if (!response.ok) {
        const sanitizedSnippet = sanitizeErrorText(bodyRead.text, options.apiKey);
        return {
          kind: "http_error" as const,
          status: response.status,
          bodyText: bodyRead.text,
          message: `模型请求失败（HTTP ${response.status}）${sanitizedSnippet ? `：${sanitizedSnippet}` : ""}`,
        };
      }

      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(bodyRead.text);
      } catch {
        return {
          kind: "error" as const,
          code: "network_error" as const,
          message: "模型服务端返回了非 JSON 响应。",
        };
      }

      const extracted =
        options.profile.protocol === "openai_compatible"
          ? extractOpenAiContent(parsedJson)
          : options.profile.protocol === "anthropic"
            ? extractAnthropicContent(parsedJson)
            : extractOllamaContent(parsedJson);

      if (!extracted.ok) {
        return {
          kind: "error" as const,
          code: extracted.code,
          message: extracted.message,
        };
      }

      return { kind: "ok" as const, text: extracted.text };
    } catch (error) {
      if (timedOut) {
        return {
          kind: "error" as const,
          code: "timeout" as const,
          message: `模型请求超时（${options.profile.timeoutMs} ms）。请在模型方案中调大 timeoutMs，或缩短输入后重试。`,
        };
      }
      if (isRedirectFetchError(error)) {
        return {
          kind: "error" as const,
          code: "redirect_blocked" as const,
          message: "目标地址返回重定向，已拒绝跨源重定向。",
        };
      }
      const msg = sanitizeErrorText(
        error instanceof Error ? error.message : String(error),
        options.apiKey,
      );
      return {
        kind: "error" as const,
        code: "network_error" as const,
        message: `模型网络请求异常：${msg || "未知错误"}`,
      };
    } finally {
      clearTimeout(timer);
    }
  };

  let fallbackUsed = false;
  let result = await executeOnce(allowFormatFallback);
  if (
    result.kind === "http_error" &&
    allowFormatFallback &&
    isUnsupportedResponseFormatError(result.status, result.bodyText)
  ) {
    fallbackUsed = true;
    result = await executeOnce(false);
  }

  const latencyMs = Date.now() - startedAt;
  if (result.kind === "ok") {
    return {
      ok: true,
      text: result.text,
      targetUrl: endpoint.endpointUrl,
      targetHost: endpoint.targetHost,
      fallbackUsed,
      latencyMs,
    };
  }
  if (result.kind === "http_error") {
    return {
      ok: false,
      code: "http_error",
      targetHost: endpoint.targetHost,
      latencyMs,
      message: result.message,
    };
  }
  return {
    ok: false,
    code: result.code,
    targetHost: endpoint.targetHost,
    latencyMs,
    message: result.message,
  };
}

export function extractJsonObject(raw: string):
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; message: string } {
  let candidate = raw.trim();
  if (!candidate) {
    return { ok: false, message: "模型返回了空内容。" };
  }

  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(candidate);
  if (fenced) {
    candidate = fenced[1].trim();
  }

  const parseAsPlainObject = (text: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  };

  const direct = parseAsPlainObject(candidate);
  if (direct) return { ok: true, value: direct };

  // Find first balanced JSON object outside string literals.
  const start = candidate.indexOf("{");
  if (start === -1) {
    return { ok: false, message: "模型输出中未找到合法 JSON 对象。" };
  }

  let depth = 0;
  let inString = false;
  let escapeNext = false;
  for (let i = start; i < candidate.length; i += 1) {
    const ch = candidate[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") escapeNext = true;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        const sliced = parseAsPlainObject(candidate.slice(start, i + 1));
        if (sliced) return { ok: true, value: sliced };
        break;
      }
    }
  }

  return { ok: false, message: "模型输出 JSON 无法解析。" };
}

async function callLlmStructured<T>(
  options: LlmCallOptions,
  schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false; error: { issues: readonly { path: PropertyKey[]; message: string }[] } } },
): Promise<LlmStructuredResult<T>> {
  const raw = await callLlmRaw(options);
  if (!raw.ok) return raw;
  const json = extractJsonObject(raw.text);
  if (!json.ok) {
    return {
      ok: false,
      code: "invalid_model_output",
      targetHost: raw.targetHost,
      latencyMs: raw.latencyMs,
      message: json.message,
    };
  }
  const validated = schema.safeParse(json.value);
  if (!validated.success) {
    const firstIssue = validated.error.issues[0];
    return {
      ok: false,
      code: "invalid_model_output",
      targetHost: raw.targetHost,
      latencyMs: raw.latencyMs,
      message: `模型输出不符合严格 Schema（${firstIssue?.path.join(".") || "root"}）：${firstIssue?.message ?? "invalid"}`,
    };
  }
  return {
    ok: true,
    data: validated.data,
    targetUrl: raw.targetUrl,
    targetHost: raw.targetHost,
    latencyMs: raw.latencyMs,
  };
}

export async function callLlmNewTodo(
  options: LlmCallOptions,
): Promise<LlmStructuredResult<AiNewModelOutput>> {
  return callLlmStructured(options, aiNewModelOutputSchema);
}

export async function callLlmSyncDiff(
  options: LlmCallOptions,
): Promise<LlmStructuredResult<AiSyncModelOutput>> {
  return callLlmStructured(options, aiSyncModelOutputSchema);
}

export async function testLlmProfile(options: {
  profile: LlmProfile;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  paseo?: PaseoApi;
  ephemeralCwd?: string;
}): Promise<TestLlmProfileResult> {
  // Reasoning models may spend the first tokens on internal reasoning before returning OK.
  const probeTokens = Math.min(options.profile.maxOutputTokens, 512);
  const raw = await callLlmRaw({
    profile: options.profile,
    apiKey: options.apiKey,
    systemPrompt: "Reply with OK.",
    userPrompt: "ping",
    includeResponseFormat: false,
    forceFormatJson: false,
    maxTokensOverride: probeTokens,
    fetchImpl: options.fetchImpl,
    paseo: options.paseo,
    ephemeralCwd: options.ephemeralCwd,
  });
  if (!raw.ok) {
    return {
      ok: false,
      code: raw.code,
      latencyMs: raw.latencyMs,
      targetHost: raw.targetHost,
      message: raw.code === "output_truncated"
        ? `已收到模型响应，但连接测试达到 ${probeTokens} token 上限，回复被截断。`
        : raw.message,
    };
  }
  return {
    ok: true,
    latencyMs: raw.latencyMs,
    targetHost: raw.targetHost,
    targetUrl: raw.targetUrl,
    model: options.profile.model,
    protocol: options.profile.protocol,
    message: "连接测试成功",
  };
}

const MAX_LISTED_MODELS = 200;
const LIST_MODELS_TIMEOUT_MS = 15_000;

function buildModelsEndpointUrl(
  protocol: "openai_compatible" | "anthropic" | "ollama",
  baseUrl: string,
): { ok: true; endpointUrl: string; targetHost: string } | { ok: false; message: string } {
  const checked = inspectTargetUrl(baseUrl);
  if (!checked.ok) return checked;
  const base = checked.info.normalizedBaseUrl;
  let endpointUrl: string;
  if (protocol === "openai_compatible") {
    endpointUrl = `${base}/models`;
  } else if (protocol === "anthropic") {
    const pathname = new URL(base).pathname.replace(/\/+$/, "");
    endpointUrl = pathname.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
  } else {
    endpointUrl = `${base}/api/tags`;
  }
  return {
    ok: true,
    endpointUrl,
    targetHost: checked.info.host,
  };
}

function parseListedModels(
  protocol: "openai_compatible" | "anthropic" | "ollama",
  parsed: unknown,
): Array<{ id: string; label?: string }> {
  const out: Array<{ id: string; label?: string }> = [];
  const seen = new Set<string>();
  const push = (idRaw: unknown, labelRaw?: unknown) => {
    if (typeof idRaw !== "string") return;
    const id = idRaw.trim();
    if (!id || seen.has(id) || out.length >= MAX_LISTED_MODELS) return;
    seen.add(id);
    const label = typeof labelRaw === "string" && labelRaw.trim() && labelRaw.trim() !== id
      ? labelRaw.trim()
      : undefined;
    out.push(label ? { id, label } : { id });
  };

  if (protocol === "ollama") {
    const items =
      parsed && typeof parsed === "object" && Array.isArray((parsed as { models?: unknown }).models)
        ? ((parsed as { models: unknown[] }).models)
        : [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const obj = item as { name?: unknown; model?: unknown };
      push(obj.name ?? obj.model);
    }
    return out;
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { data?: unknown }).data)
      ? (parsed as { data: unknown[] }).data
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { models?: unknown }).models)
        ? (parsed as { models: unknown[] }).models
        : [];

  for (const item of rawList) {
    if (typeof item === "string") {
      push(item);
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const obj = item as { id?: unknown; name?: unknown; display_name?: unknown };
    push(obj.id ?? obj.name, obj.display_name);
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

export async function listLlmModels(options: {
  protocol: "openai_compatible" | "anthropic" | "ollama";
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<ListLlmModelsResult> {
  const startedAt = Date.now();
  const endpoint = buildModelsEndpointUrl(options.protocol, options.baseUrl);
  if (!endpoint.ok) {
    return {
      ok: false,
      code: "invalid_url",
      latencyMs: Date.now() - startedAt,
      message: endpoint.message,
    };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? LIST_MODELS_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const headers: Record<string, string> = { accept: "application/json" };
    const apiKey = options.apiKey?.trim();
    if (options.protocol === "anthropic") {
      headers["anthropic-version"] = "2023-06-01";
      if (apiKey) headers["x-api-key"] = apiKey;
    } else if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`;
    }

    const response = await fetchImpl(endpoint.endpointUrl, {
      method: "GET",
      headers,
      redirect: "error",
      signal: controller.signal,
    });

    const bodyRead = await readResponseTextWithLimit(response, controller, MAX_LLM_RESPONSE_BYTES);
    const latencyMs = Date.now() - startedAt;
    if (!bodyRead.ok) {
      return {
        ok: false,
        code: "response_too_large",
        targetHost: endpoint.targetHost,
        latencyMs,
        message: `模型列表响应超过 ${MAX_LLM_RESPONSE_BYTES} 字节上限，已中止读取。`,
      };
    }

    if (!response.ok) {
      const snippet = sanitizeErrorText(bodyRead.text, apiKey);
      return {
        ok: false,
        code: "http_error",
        targetHost: endpoint.targetHost,
        latencyMs,
        message: `获取模型列表失败（HTTP ${response.status}）${snippet ? `：${snippet}` : ""}`,
      };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(bodyRead.text);
    } catch {
      return {
        ok: false,
        code: "network_error",
        targetHost: endpoint.targetHost,
        latencyMs,
        message: "模型列表接口返回了非 JSON 响应。",
      };
    }

    const parsedModels = parseListedModels(options.protocol, parsedJson);
    const models = apiKey
      ? parsedModels.flatMap((model) => {
          if (model.id.includes(apiKey)) return [];
          if (model.label && model.label.includes(apiKey)) {
            return [{ id: model.id }];
          }
          return [model];
        })
      : parsedModels;
    return {
      ok: true,
      targetHost: endpoint.targetHost,
      latencyMs,
      models,
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    if (timedOut) {
      return {
        ok: false,
        code: "timeout",
        targetHost: endpoint.targetHost,
        latencyMs,
        message: `获取模型列表超时（${timeoutMs} ms）。`,
      };
    }
    if (isRedirectFetchError(error)) {
      return {
        ok: false,
        code: "redirect_blocked",
        targetHost: endpoint.targetHost,
        latencyMs,
        message: "目标地址返回重定向，已拒绝跨源重定向。",
      };
    }
    const msg = sanitizeErrorText(
      error instanceof Error ? error.message : String(error),
      options.apiKey,
    );
    return {
      ok: false,
      code: "network_error",
      targetHost: endpoint.targetHost,
      latencyMs,
      message: `获取模型列表失败：${msg || "未知错误"}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
