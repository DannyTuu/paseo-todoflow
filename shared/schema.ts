import { z } from "zod";

export const llmProtocolSchema = z.enum([
  "openai_compatible",
  "anthropic",
  "ollama",
  "paseo_provider",
]);
export const contextLevelSchema = z.enum(["L1", "L2"]);

export const planStepSchema = z.object({
  id: z.string(),
  text: z.string().min(1).max(500),
  done: z.boolean().default(false),
  source: z.enum(["manual", "ai"]).default("manual"),
  updatedAt: z.string(),
});

export const todoAnchorSchema = z.object({
  agentId: z.string(),
  workspaceId: z.string().optional(),
  serverId: z.string().optional(),
  chatTitle: z.string().optional(),
  linkedAt: z.string(),
  archivedAt: z.string().optional(),
  syncedEpoch: z.string().optional(),
  syncedSeq: z.number().int().nonnegative().optional(),
  hasUnsyncedActivity: z.boolean().default(false),
  needsResync: z.boolean().default(false),
  lastSyncedAt: z.string().optional(),
  note: z.string().max(300).optional(),
});

export const projectTodoSchema = z.object({
  id: z.string(),
  revision: z.number().int().nonnegative().default(1),
  projectKey: z.string(),
  projectName: z.string(),
  title: z.string().min(1).max(200),
  progressNote: z.string().max(16000).default(""),
  nextSteps: z.array(planStepSchema).max(100).default([]),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  anchors: z.array(todoAnchorSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const todoStoreFileSchema = z.object({
  schemaVersion: z.literal(1),
  storeRevision: z.number().int().nonnegative().default(0),
  todos: z.array(projectTodoSchema),
});

export const MAX_INPUT_CHARS = 1_000_000;
export const MAX_OUTPUT_TOKENS = 1_000_000;

export const llmProfileSchema = z
  .object({
    id: z.string(),
    name: z.string().min(1).max(80),
    protocol: llmProtocolSchema,
    baseUrl: z.string().trim(),
    paseoProvider: z.string().trim().min(1).max(80).optional(),
    paseoThinkingOptionId: z.string().trim().max(80).optional(),
    apiKeyRef: z.string().default(""),
    model: z.string().trim().max(120).default(""),
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().min(128).max(MAX_OUTPUT_TOKENS).default(16384),
    timeoutMs: z.number().int().min(1000).max(120000).default(20000),
    maxInputChars: z.number().int().min(2000).max(MAX_INPUT_CHARS).default(16000),
  })
  .superRefine((data, ctx) => {
    if (data.protocol === "paseo_provider") {
      if (!data.paseoProvider) {
        ctx.addIssue({
          code: "custom",
          path: ["paseoProvider"],
          message: "paseoProvider is required when protocol is paseo_provider.",
        });
        return;
      }
      const normalized = data.baseUrl.replace(/\/+$/, "");
      if (normalized && normalized !== `paseo://${data.paseoProvider}`) {
        ctx.addIssue({
          code: "custom",
          path: ["baseUrl"],
          message: `baseUrl must be empty or match paseo://${data.paseoProvider}.`,
        });
      }
      return;
    }

    try {
      const parsed = new URL(data.baseUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        ctx.addIssue({
          code: "custom",
          path: ["baseUrl"],
          message: "baseUrl must use http:// or https://.",
        });
      }
    } catch {
      ctx.addIssue({
        code: "custom",
        path: ["baseUrl"],
        message: "baseUrl must be a valid URL.",
      });
    }

    if (!data.model) {
      ctx.addIssue({
        code: "custom",
        path: ["model"],
        message: "model is required for HTTP protocols.",
      });
    }
  });

export const aiStepItemSchema = z.union([
  z.object({ text: z.string().trim().min(1).max(300), done: z.boolean() }).strict(),
  z.string().min(1).max(300),
]);

export const aiNewModelOutputSchema = z
  .object({
    title: z.string().min(1).max(200),
    progressNote: z.string().min(1).max(8000),
    nextSteps: z.array(aiStepItemSchema).max(50),
  })
  .strict();

export const aiSyncModelOutputSchema = z
  .object({
    suggestedTitle: z.string().min(1).max(200).optional(),
    progressNote: z.string().min(1).max(8000),
    completeStepIds: z.array(z.string().min(1)).max(50).default([]),
    removeStepIds: z.array(z.string().min(1)).max(50).default([]),
    newSteps: z.array(aiStepItemSchema).max(50).default([]),
  })
  .strict();

export function migrateLegacySettingsInput(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }
  const obj = raw as Record<string, unknown>;
  let next: Record<string, unknown> = obj;
  if (obj.defaultProfileId === null || obj.defaultProfileId === "") {
    const { defaultProfileId: _removed, ...rest } = next;
    next = rest;
  }
  if (next.autoSyncOnTurn !== undefined) {
    return next;
  }
  const hasProfiles = Array.isArray(next.llmProfiles) && next.llmProfiles.length > 0;
  const hasProjectConfigs =
    next.projectConfigs !== null &&
    typeof next.projectConfigs === "object" &&
    !Array.isArray(next.projectConfigs) &&
    Object.keys(next.projectConfigs as Record<string, unknown>).length > 0;
  const hasExplicitOneClickOff = next.oneClickSync === false;
  if (hasProfiles || hasProjectConfigs || hasExplicitOneClickOff) {
    return { ...next, autoSyncOnTurn: false };
  }
  return next;
}

export const pluginSettingsSchema = z.preprocess(
  migrateLegacySettingsInput,
  z
    .object({
      autoSyncOnTurn: z.boolean().default(true),
      oneClickSync: z.boolean().default(true),
      llmProfiles: z.array(llmProfileSchema).default([]),
      defaultProfileId: z.string().optional(),
    })
    .superRefine((data, ctx) => {
      const seenIds = new Set<string>();
      for (let i = 0; i < data.llmProfiles.length; i += 1) {
        const id = data.llmProfiles[i].id;
        if (seenIds.has(id)) {
          ctx.addIssue({
            code: "custom",
            path: ["llmProfiles", i, "id"],
            message: `Duplicate LLM profile id: ${id}`,
          });
          continue;
        }
        seenIds.add(id);
      }
    }),
);

export type LlmProtocol = z.infer<typeof llmProtocolSchema>;
export type ContextLevel = z.infer<typeof contextLevelSchema>;
export type PlanStep = z.infer<typeof planStepSchema>;
export type TodoAnchor = z.infer<typeof todoAnchorSchema>;
export type ProjectTodo = z.infer<typeof projectTodoSchema>;
export type TodoStoreFile = z.infer<typeof todoStoreFileSchema>;
export type LlmProfile = z.infer<typeof llmProfileSchema>;
export type AiStepItem = z.infer<typeof aiStepItemSchema>;
export type AiNewModelOutput = z.infer<typeof aiNewModelOutputSchema>;
export type AiSyncModelOutput = z.infer<typeof aiSyncModelOutputSchema>;
export type PluginSettings = z.infer<typeof pluginSettingsSchema>;
