import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import {
  aiNewModelOutputSchema,
  aiSyncModelOutputSchema,
  contextLevelSchema,
  llmProtocolSchema,
  markdownTargetSchema,
  planStepSchema,
  projectExportStateSchema,
  projectTodoSchema,
  todoLifecycleSchema,
  todoStatusSchema,
} from "./schema";

export const storeHealthStatusSchema = z.enum([
  "ok",
  "readonly",
  "corrupt",
  "future-version",
  "io-error",
]);

export const storeHealthSchema = z.object({
  status: storeHealthStatusSchema,
  message: z.string().optional(),
  dataDir: z.string().optional(),
  backupPath: z.string().optional(),
});

export const todosWatchEventSchema = z.object({
  type: z.enum(["snapshot", "update"]),
  storeRevision: z.number().int().nonnegative(),
  todos: z.array(projectTodoSchema),
  projectExports: z.record(z.string(), projectExportStateSchema),
  health: storeHealthSchema,
  emittedAt: z.string(),
});

export const mutationErrorCodeSchema = z.enum([
  "conflict",
  "not_found",
  "readonly",
  "validation",
  "duplicate_anchor",
  "agent_mismatch",
  "invalid_draft",
  "range_invalidated",
  "not_implemented",
]);

export const markdownExportErrorCodeSchema = z.enum([
  "takeover_required",
  "invalid_path",
  "bare_main_repo_disallowed",
  "unclosed_fence",
  "invalid_markers",
  "invalid_encoding",
  "concurrent_edit",
  "symlink_rejected",
  "unconfirmed_project",
  "readonly",
  "io_error",
]);

export const aiErrorCodeSchema = z.enum([
  "l2_not_supported",
  "settings_invalid",
  "settings_changed",
  "unconfirmed_project",
  "profile_missing",
  "profile_blocked",
  "profile_changed",
  "invalid_url",
  "secret_missing",
  "secret_mismatch",
  "secret_error",
  "preview_invalid",
  "preview_expired",
  "draft_invalid",
  "draft_expired",
  "range_invalidated",
  "context_invalidated",
  "needs_resync",
  "no_new_turns",
  "conflict",
  "not_found",
  "readonly",
  "validation",
  "agent_mismatch",
  "redirect_blocked",
  "timeout",
  "http_error",
  "response_too_large",
  "output_truncated",
  "model_refusal",
  "invalid_model_output",
  "network_error",
]);

export const markdownExportResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    projectKey: z.string(),
    targetPath: z.string(),
    action: z.enum(["created", "appended", "updated", "cleared"]),
    fileSha256: z.string(),
    storeRevision: z.number().int().nonnegative(),
    exportState: projectExportStateSchema,
  }),
  z.object({
    ok: z.literal(false),
    code: markdownExportErrorCodeSchema,
    projectKey: z.string(),
    targetPath: z.string().optional(),
    expectedFileSha256: z.string().optional(),
    message: z.string(),
    storeRevision: z.number().int().nonnegative().optional(),
    exportState: projectExportStateSchema.optional(),
  }),
]);

export const projectResolveOutputSchema = z.object({
  status: z.enum(["resolved", "non-git", "unconfirmed"]),
  isGitRepo: z.boolean(),
  isBareRepo: z.boolean(),
  projectKey: z.string(),
  projectName: z.string(),
  workspaceRoot: z.string(),
  mainWorktreeRoot: z.string().nullable(),
  dataDir: z.string(),
  note: z.string().optional(),
});

export const todosCreateOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    todo: projectTodoSchema,
    storeRevision: z.number().int().nonnegative(),
    exportResult: markdownExportResultSchema.optional(),
  }),
  z.object({
    ok: z.literal(false),
    code: mutationErrorCodeSchema,
    message: z.string(),
  }),
]);

export const todosLinkAgentOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    todo: projectTodoSchema,
    storeRevision: z.number().int().nonnegative(),
    appendedToExisting: z.boolean().default(false),
  }),
  z.object({
    ok: z.literal(false),
    code: mutationErrorCodeSchema,
    message: z.string(),
    currentRevision: z.number().int().nonnegative().optional(),
  }),
]);

export const todosUpdateOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    todo: projectTodoSchema,
    storeRevision: z.number().int().nonnegative(),
    exportResults: z.array(markdownExportResultSchema).optional(),
  }),
  z.object({
    ok: z.literal(false),
    code: mutationErrorCodeSchema,
    message: z.string(),
    currentRevision: z.number().int().nonnegative().optional(),
  }),
]);

export const todosMarkReadOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    todo: projectTodoSchema,
    storeRevision: z.number().int().nonnegative(),
    syncedEpoch: z.string().optional(),
    syncedSeq: z.number().int().nonnegative().optional(),
  }),
  z.object({
    ok: z.literal(false),
    code: mutationErrorCodeSchema,
    message: z.string(),
    currentSyncedEpoch: z.string().optional(),
    currentSyncedSeq: z.number().int().nonnegative().optional(),
  }),
]);

export const todosDeleteOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    deletedId: z.string(),
    storeRevision: z.number().int().nonnegative(),
    exportResults: z.array(markdownExportResultSchema),
  }),
  z.object({
    ok: z.literal(false),
    code: mutationErrorCodeSchema,
    message: z.string(),
    currentRevision: z.number().int().nonnegative().optional(),
  }),
]);

export const secretMaskStatusSchema = z.object({
  configured: z.boolean(),
  hasStoredSecret: z.boolean().optional(),
  masked: z.string().optional(),
  scheme: z.enum(["env", "secret", "none"]),
  boundBaseUrl: z.string().optional(),
  baseUrlMatches: z.boolean().optional(),
  envVarName: z.string().optional(),
  updatedAt: z.string().optional(),
  error: z.string().optional(),
});

export const RECENT_TURN_LIMIT = 10;
const historyScopeSchema = z.enum(["recent", "segment", "all"]);
export type HistoryScope = z.infer<typeof historyScopeSchema>;

export const aiPreviewContextOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    previewId: z.string(),
    expiresAt: z.string(),
    mode: z.enum(["new", "sync"]),
    projectKey: z.string(),
    workspaceRoot: z.string(),
    todoId: z.string().optional(),
    baseRevision: z.number().int().nonnegative().optional(),
    anchorAgentId: z.string(),
    expectedSyncedEpoch: z.string().optional(),
    expectedSyncedSeq: z.number().int().nonnegative().optional(),
    profileId: z.string(),
    profileName: z.string(),
    settingsRevision: z.string(),
    protocol: llmProtocolSchema,
    resolvedTargetUrl: z.string(),
    resolvedTargetHost: z.string(),
    isLoopbackOrPrivateHost: z.boolean(),
    model: z.string(),
    contextLevel: contextLevelSchema,
    historyScope: historyScopeSchema.optional(),
    l2Modules: z.array(z.string()).optional(),
    includedPersistedTodoIds: z.array(z.string()),
    systemPrompt: z.string(),
    previewText: z.string(),
    capturedEpoch: z.string(),
    capturedFromSeq: z.number().int().nonnegative().optional(),
    capturedUpToSeq: z.number().int().nonnegative().optional(),
    turnCount: z.number().int().nonnegative(),
    remainingTurnCount: z.number().int().nonnegative(),
    hasMorePages: z.boolean(),
    truncatedOlderHistory: z.boolean(),
    oversizedFirstTurn: z.boolean(),
    oversizedTurnEndSeq: z.number().int().nonnegative().optional(),
    fullyConsumed: z.boolean(),
    totalChars: z.number().int().nonnegative(),
  }),
  z.object({
    ok: z.literal(false),
    code: aiErrorCodeSchema,
    message: z.string(),
  }),
]);

export const aiDraftNewOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    draftId: z.string(),
    expiresAt: z.string(),
    previewId: z.string(),
    projectKey: z.string(),
    anchorAgentId: z.string(),
    model: z.string(),
    targetHost: z.string(),
    capturedEpoch: z.string(),
    capturedFromSeq: z.number().int().nonnegative().optional(),
    capturedUpToSeq: z.number().int().nonnegative().optional(),
    oversizedFirstTurn: z.boolean(),
    oversizedTurnEndSeq: z.number().int().nonnegative().optional(),
    fullyConsumed: z.boolean(),
    remainingTurnCount: z.number().int().nonnegative(),
    hasMorePages: z.boolean(),
    truncatedOlderHistory: z.boolean(),
    draft: aiNewModelOutputSchema,
  }),
  z.object({
    ok: z.literal(false),
    code: aiErrorCodeSchema,
    message: z.string(),
  }),
]);

export const aiSyncDiffOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    draftId: z.string(),
    expiresAt: z.string(),
    previewId: z.string(),
    projectKey: z.string(),
    todoId: z.string(),
    baseRevision: z.number().int().nonnegative(),
    anchorAgentId: z.string(),
    expectedSyncedEpoch: z.string().optional(),
    expectedSyncedSeq: z.number().int().nonnegative().optional(),
    model: z.string(),
    targetHost: z.string(),
    capturedEpoch: z.string(),
    capturedFromSeq: z.number().int().nonnegative().optional(),
    capturedUpToSeq: z.number().int().nonnegative().optional(),
    oversizedFirstTurn: z.boolean(),
    oversizedTurnEndSeq: z.number().int().nonnegative().optional(),
    fullyConsumed: z.boolean(),
    remainingTurnCount: z.number().int().nonnegative(),
    hasMorePages: z.boolean(),
    truncatedOlderHistory: z.boolean(),
    currentTodo: z.object({
      title: z.string(),
      status: todoStatusSchema,
      progressNote: z.string(),
      nextSteps: z.array(planStepSchema),
    }),
    diff: aiSyncModelOutputSchema,
  }),
  z.object({
    ok: z.literal(false),
    code: aiErrorCodeSchema,
    message: z.string(),
  }),
]);

export const aiApplyDiffOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    todo: projectTodoSchema,
    storeRevision: z.number().int().nonnegative(),
    cursorAdvanced: z.boolean(),
    syncedEpoch: z.string().optional(),
    syncedSeq: z.number().int().nonnegative().optional(),
    hasUnsyncedActivity: z.boolean(),
  }),
  z.object({
    ok: z.literal(false),
    code: aiErrorCodeSchema,
    message: z.string(),
    currentRevision: z.number().int().nonnegative().optional(),
    currentSyncedEpoch: z.string().optional(),
    currentSyncedSeq: z.number().int().nonnegative().optional(),
  }),
]);

export const secretsSetKeyOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    profileId: z.string(),
    status: secretMaskStatusSchema,
  }),
  z.object({
    ok: z.literal(false),
    code: aiErrorCodeSchema,
    message: z.string(),
  }),
]);

export const secretsClearKeyOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    profileId: z.string(),
    status: secretMaskStatusSchema,
  }),
  z.object({
    ok: z.literal(false),
    code: aiErrorCodeSchema,
    message: z.string(),
  }),
]);

export const secretsMaskStatusOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    backend: z.enum(["dpapi", "file_0600"]),
    statuses: z.record(z.string(), secretMaskStatusSchema),
  }),
  z.object({
    ok: z.literal(false),
    code: aiErrorCodeSchema,
    message: z.string(),
  }),
]);

export const llmTestProfileOutputSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    latencyMs: z.number().nonnegative(),
    targetHost: z.string(),
    targetUrl: z.string(),
    model: z.string(),
    protocol: llmProtocolSchema,
    message: z.string(),
  }),
  z.object({
    ok: z.literal(false),
    code: aiErrorCodeSchema,
    latencyMs: z.number().nonnegative().optional(),
    targetHost: z.string().optional(),
    message: z.string(),
  }),
]);

export const todosWatchSubscription = defineSubscription({
  name: "todos.watch",
  input: z.object({
    projectKey: z.string().optional(),
  }),
  event: todosWatchEventSchema,
});

export const projectResolveRpc = defineRpc({
  name: "project.resolve",
  input: z.object({
    workspaceId: z.string().optional(),
    cwd: z.string().optional(),
  }),
  output: projectResolveOutputSchema,
});

export const todosCreateRpc = defineRpc({
  name: "todos.create",
  input: z.object({
    projectKey: z.string(),
    projectName: z.string().default(""),
    workspaceId: z.string().optional(),
    cwd: z.string().optional(),
    title: z.string().min(1).max(200),
    status: todoStatusSchema.optional(),
    progressNote: z.string().max(16000).optional(),
    nextSteps: z.array(planStepSchema).max(100).optional(),
    lifecycle: todoLifecycleSchema.optional(),
    tags: z.array(z.string().min(1).max(40)).max(20).optional(),
    anchor: z
      .object({
        agentId: z.string(),
        workspaceId: z.string().optional(),
        serverId: z.string().optional(),
        chatTitle: z.string().optional(),
        note: z.string().max(300).optional(),
      })
      .optional(),
    draftId: z.string().optional(),
    skipOversizedTurn: z.boolean().optional(),
    deferCursorAdvance: z.boolean().optional(),
  }),
  output: todosCreateOutputSchema,
});

export const todosLinkAgentRpc = defineRpc({
  name: "todos.link-agent",
  input: z.object({
    todoId: z.string(),
    expectedRevision: z.number().int().nonnegative(),
    agentId: z.string(),
    workspaceId: z.string().optional(),
    serverId: z.string().optional(),
    chatTitle: z.string().optional(),
    appendNote: z.string().max(16000).optional(),
  }),
  output: todosLinkAgentOutputSchema,
});

// 严格排除服务端独占维护字段（anchor 游标、红点、needsResync、projectExports）。
export const todosUpdateRpc = defineRpc({
  name: "todos.update",
  input: z
    .object({
      id: z.string(),
      expectedRevision: z.number().int().nonnegative(),
      workspaceId: z.string().optional(),
      title: z.string().min(1).max(200).optional(),
      status: todoStatusSchema.optional(),
      progressNote: z.string().max(16000).optional(),
      nextSteps: z.array(planStepSchema).max(100).optional(),
      lifecycle: todoLifecycleSchema.optional(),
      tags: z.array(z.string().min(1).max(40)).max(20).optional(),
      removeAnchorAgentIds: z.array(z.string().min(1)).max(100).optional(),
    })
    .strict(),
  output: todosUpdateOutputSchema,
});

export const todosMarkReadRpc = defineRpc({
  name: "todos.mark-read",
  input: z.object({
    todoId: z.string(),
    agentId: z.string(),
    expectedSyncedEpoch: z.string().optional(),
    expectedSyncedSeq: z.number().int().nonnegative().optional(),
    confirmBaselineReset: z.boolean().default(false),
  }),
  output: todosMarkReadOutputSchema,
});

export const todosDeleteRpc = defineRpc({
  name: "todos.delete",
  input: z.object({
    id: z.string(),
    expectedRevision: z.number().int().nonnegative(),
    workspaceId: z.string().optional(),
  }),
  output: todosDeleteOutputSchema,
});

export const markdownExportRpc = defineRpc({
  name: "markdown.export",
  input: z.object({
    projectKey: z.string(),
    workspaceId: z.string().optional(),
    workspaceRoot: z.string().optional(),
    mainWorktreeRoot: z.string().nullable().optional(),
    targetPath: z.string().optional(),
    markdownTarget: markdownTargetSchema.optional(),
    markdownPath: z.string().optional(),
    confirmTakeover: z.boolean().optional(),
    expectedFileSha256: z.string().optional(),
  }),
  output: markdownExportResultSchema,
});

export const aiPreviewContextRpc = defineRpc({
  name: "ai.preview-context",
  input: z.object({
    mode: z.enum(["new", "sync"]),
    projectKey: z.string(),
    workspaceId: z.string().optional(),
    agentId: z.string(),
    todoId: z.string().optional(),
    profileId: z.string().optional(),
    contextLevel: contextLevelSchema.optional(),
    historyScope: historyScopeSchema.optional(),
  }),
  output: aiPreviewContextOutputSchema,
});

export const aiDraftNewRpc = defineRpc({
  name: "ai.draft-new",
  input: z.object({
    previewId: z.string(),
  }),
  output: aiDraftNewOutputSchema,
});

export const aiSyncDiffRpc = defineRpc({
  name: "ai.sync-diff",
  input: z.object({
    previewId: z.string(),
  }),
  output: aiSyncDiffOutputSchema,
});

export const aiApplyDiffRpc = defineRpc({
  name: "ai.apply-diff",
  input: z.object({
    draftId: z.string(),
    todoId: z.string(),
    baseRevision: z.number().int().nonnegative(),
    agentId: z.string(),
    expectedSyncedEpoch: z.string().optional(),
    expectedSyncedSeq: z.number().int().nonnegative().optional(),
    acceptTitle: z.boolean().default(false),
    acceptStatus: z.boolean().default(false),
    acceptProgressNote: z.boolean().default(false),
    acceptCompleteStepIds: z.array(z.string()).default([]),
    acceptNewSteps: z.array(z.string()).default([]),
    skipOversizedTurn: z.boolean().default(false),
    deferCursorAdvance: z.boolean().default(false),
  }),
  output: aiApplyDiffOutputSchema,
});

export const secretsSetKeyRpc = defineRpc({
  name: "secrets.set-key",
  input: z.object({
    profileId: z.string().min(1),
    apiKey: z.string().min(1),
    expectedBaseUrl: z.string().min(1),
    expectedSettingsRevision: z.string().min(1),
  }),
  output: secretsSetKeyOutputSchema,
});

export const secretsClearKeyRpc = defineRpc({
  name: "secrets.clear-key",
  input: z.object({
    profileId: z.string().min(1),
  }),
  output: secretsClearKeyOutputSchema,
});

export const secretsMaskStatusRpc = defineRpc({
  name: "secrets.mask-status",
  input: z.object({
    profileIds: z.array(z.string()).optional(),
  }),
  output: secretsMaskStatusOutputSchema,
});

export const llmTestProfileRpc = defineRpc({
  name: "llm.test-profile",
  input: z.object({
    profileId: z.string().min(1),
  }),
  output: llmTestProfileOutputSchema,
});

export const ALL_SUBSCRIPTION_CONTRACTS = [todosWatchSubscription] as const;

export const ALL_RPC_CONTRACTS = [
  projectResolveRpc,
  todosCreateRpc,
  todosLinkAgentRpc,
  todosUpdateRpc,
  todosMarkReadRpc,
  todosDeleteRpc,
  markdownExportRpc,
  aiPreviewContextRpc,
  aiDraftNewRpc,
  aiSyncDiffRpc,
  aiApplyDiffRpc,
  secretsSetKeyRpc,
  secretsClearKeyRpc,
  secretsMaskStatusRpc,
  llmTestProfileRpc,
] as const;

export type StoreHealth = z.infer<typeof storeHealthSchema>;
export type TodosWatchEvent = z.infer<typeof todosWatchEventSchema>;
export type ProjectResolveOutput = z.infer<typeof projectResolveOutputSchema>;
export type MarkdownExportResult = z.infer<typeof markdownExportResultSchema>;
export type TodosCreateOutput = z.infer<typeof todosCreateOutputSchema>;
export type TodosLinkAgentOutput = z.infer<typeof todosLinkAgentOutputSchema>;
export type TodosUpdateOutput = z.infer<typeof todosUpdateOutputSchema>;
export type TodosMarkReadOutput = z.infer<typeof todosMarkReadOutputSchema>;
export type TodosDeleteOutput = z.infer<typeof todosDeleteOutputSchema>;
export type AiErrorCode = z.infer<typeof aiErrorCodeSchema>;
export type SecretMaskStatus = z.infer<typeof secretMaskStatusSchema>;
export type AiPreviewContextOutput = z.infer<typeof aiPreviewContextOutputSchema>;
export type AiDraftNewOutput = z.infer<typeof aiDraftNewOutputSchema>;
export type AiSyncDiffOutput = z.infer<typeof aiSyncDiffOutputSchema>;
export type AiApplyDiffOutput = z.infer<typeof aiApplyDiffOutputSchema>;
export type SecretsSetKeyOutput = z.infer<typeof secretsSetKeyOutputSchema>;
export type SecretsClearKeyOutput = z.infer<typeof secretsClearKeyOutputSchema>;
export type SecretsMaskStatusOutput = z.infer<typeof secretsMaskStatusOutputSchema>;
export type LlmTestProfileOutput = z.infer<typeof llmTestProfileOutputSchema>;
