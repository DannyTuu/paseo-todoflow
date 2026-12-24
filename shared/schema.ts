import { z } from "zod";

export const llmProtocolSchema = z.enum(["openai_compatible", "anthropic", "ollama"]);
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

export const llmProfileSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(80),
  protocol: llmProtocolSchema,
  baseUrl: z.string().url(),
  apiKeyRef: z.string().default(""),
  model: z.string().min(1).max(120),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().min(128).max(MAX_OUTPUT_TOKENS).default(1500),
  timeoutMs: z.number().int().min(1000).max(120000).default(20000),
  maxInputChars: z.number().int().min(2000).max(MAX_INPUT_CHARS).default(16000),
});

export const aiStepItemSchema = z.union([
  z.object({ text: z.string().trim().min(1).max(300), done: z.boolean() }).strict(),
  z.string().min(1).max(300),
]);

export const aiNewModelOutputSchema = z
  .object({
    title: z.string().min(1).max(200),
    progressNote: z.string().min(1).max(8000),
    nextSteps: z.array(aiStepItemSchema).max(15),
  })
  .strict();

export const aiSyncModelOutputSchema = z
  .object({
    suggestedTitle: z.string().min(1).max(200).optional(),
    progressNote: z.string().min(1).max(8000),
    completeStepIds: z.array(z.string().min(1)).max(50).default([]),
    removeStepIds: z.array(z.string().min(1)).max(50).default([]),
    newSteps: z.array(aiStepItemSchema).max(15).default([]),
  })
  .strict();

export const MAX_OPEN_AI_STEPS = 3;

export function trimAiNewStepsToOpenLimit(
  currentSteps: readonly Pick<PlanStep, "id" | "done">[],
  completeStepIds: readonly string[],
  removeStepIds: readonly string[],
  newSteps: readonly AiStepItem[],
): AiStepItem[] {
  const completeSet = new Set(completeStepIds);
  const removeSet = new Set(removeStepIds);
  const remainingOpen = currentSteps.filter(
    (step) => !removeSet.has(step.id) && !completeSet.has(step.id) && !step.done,
  ).length;
  let openQuota = Math.max(0, MAX_OPEN_AI_STEPS - remainingOpen);
  const result: AiStepItem[] = [];
  for (const item of newSteps) {
    const isDone = typeof item === "string" ? false : item.done;
    if (isDone) {
      result.push(item);
    } else if (openQuota > 0) {
      result.push(item);
      openQuota -= 1;
    }
  }
  return result;
}

export function migrateLegacySettingsInput(raw: unknown): unknown {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return raw;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.autoSyncOnTurn !== undefined) {
    return raw;
  }
  const hasProfiles = Array.isArray(obj.llmProfiles) && obj.llmProfiles.length > 0;
  const hasProjectConfigs =
    obj.projectConfigs !== null &&
    typeof obj.projectConfigs === "object" &&
    !Array.isArray(obj.projectConfigs) &&
    Object.keys(obj.projectConfigs as Record<string, unknown>).length > 0;
  const hasExplicitOneClickOff = obj.oneClickSync === false;
  if (hasProfiles || hasProjectConfigs || hasExplicitOneClickOff) {
    return { ...obj, autoSyncOnTurn: false };
  }
  return raw;
}

export const pluginSettingsSchema = z.preprocess(
  migrateLegacySettingsInput,
  z.object({
    autoSyncOnTurn: z.boolean().default(true),
    oneClickSync: z.boolean().default(true),
    llmProfiles: z.array(llmProfileSchema).default([]),
    defaultProfileId: z.string().optional(),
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
