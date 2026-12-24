import { z } from "zod";

export const todoStatusSchema = z.enum(["todo", "in_progress", "blocked", "done"]);
export const todoLifecycleSchema = z.enum(["ephemeral", "persisted"]);
export const llmProtocolSchema = z.enum(["openai_compatible", "anthropic", "ollama"]);
export const markdownTargetSchema = z.enum(["main_repo", "workspace_cwd"]);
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
  status: todoStatusSchema.default("in_progress"),
  progressNote: z.string().max(16000).default(""),
  nextSteps: z.array(planStepSchema).max(100).default([]),
  lifecycle: todoLifecycleSchema.default("ephemeral"),
  tags: z.array(z.string().min(1).max(40)).max(20).default([]),
  anchors: z.array(todoAnchorSchema).default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const projectExportStateSchema = z.object({
  projectKey: z.string(),
  targetPath: z.string(),
  pendingExport: z.boolean().default(false),
  desiredSetHash: z.string().optional(),
  lastExportedSetHash: z.string().optional(),
  lastExportedAt: z.string().optional(),
  lastError: z.string().optional(),
});

export const todoStoreFileSchema = z.object({
  schemaVersion: z.literal(1),
  storeRevision: z.number().int().nonnegative().default(0),
  todos: z.array(projectTodoSchema),
  projectExports: z.record(z.string(), projectExportStateSchema).default({}),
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

export const projectConfigSchema = z.object({
  projectKey: z.string(),
  markdownTarget: markdownTargetSchema.default("main_repo"),
  markdownPath: z.string().default("todolist.md"),
  autoSyncMarkdown: z.boolean().default(false),
  preferredProfileId: z.string().optional(),
});

export const aiNewModelOutputSchema = z
  .object({
    title: z.string().min(1).max(200),
    status: todoStatusSchema,
    progressNote: z.string().min(1).max(8000),
    nextSteps: z.array(z.union([
      z.object({ text: z.string().trim().min(1).max(300), done: z.boolean() }).strict(),
      z.string().min(1).max(300),
    ])).max(15),
  })
  .strict();

export const aiSyncModelOutputSchema = z
  .object({
    suggestedTitle: z.string().min(1).max(200).optional(),
    suggestedStatus: todoStatusSchema.optional(),
    progressNote: z.string().min(1).max(8000),
    completeStepIds: z.array(z.string().min(1)).max(50).default([]),
    newSteps: z.array(z.string().min(1).max(300)).max(15).default([]),
  })
  .strict();

export const pluginSettingsSchema = z.object({
  oneClickSync: z.boolean().default(true),
  llmProfiles: z.array(llmProfileSchema).default([]),
  defaultProfileId: z.string().optional(),
  projectConfigs: z.record(z.string(), projectConfigSchema).default({}),
});

export type TodoStatus = z.infer<typeof todoStatusSchema>;
export type TodoLifecycle = z.infer<typeof todoLifecycleSchema>;
export type LlmProtocol = z.infer<typeof llmProtocolSchema>;
export type MarkdownTarget = z.infer<typeof markdownTargetSchema>;
export type ContextLevel = z.infer<typeof contextLevelSchema>;
export type PlanStep = z.infer<typeof planStepSchema>;
export type TodoAnchor = z.infer<typeof todoAnchorSchema>;
export type ProjectTodo = z.infer<typeof projectTodoSchema>;
export type ProjectExportState = z.infer<typeof projectExportStateSchema>;
export type TodoStoreFile = z.infer<typeof todoStoreFileSchema>;
export type LlmProfile = z.infer<typeof llmProfileSchema>;
export type ProjectConfig = z.infer<typeof projectConfigSchema>;
export type AiNewModelOutput = z.infer<typeof aiNewModelOutputSchema>;
export type AiSyncModelOutput = z.infer<typeof aiSyncModelOutputSchema>;
export type PluginSettings = z.infer<typeof pluginSettingsSchema>;
