import fs from "node:fs/promises";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import type { PluginServerContext, PluginSettingsState } from "@getpaseo/plugin/server";
import {
  RECENT_TURN_LIMIT,
  aiApplyDiffRpc,
  aiDraftNewRpc,
  aiPreviewContextRpc,
  aiSyncDiffRpc,
  llmTestProfileRpc,
  markdownExportRpc,
  projectResolveRpc,
  secretsClearKeyRpc,
  secretsMaskStatusRpc,
  secretsSetKeyRpc,
  todosCreateRpc,
  todosDeleteRpc,
  todosLinkAgentRpc,
  todosMarkReadRpc,
  todosUpdateRpc,
  todosWatchSubscription,
  type MarkdownExportResult,
  type TodosWatchEvent,
} from "../shared/contracts";
import type { ContextLevel, MarkdownTarget, ProjectConfig } from "../shared/schema";
import { pluginSettingsDefinition } from "../shared/settings";
import { callLlmNewTodo, callLlmSyncDiff, testLlmProfile } from "./llm-client";
import { exportProjectMarkdown } from "./md-export";
import {
  isSamePath,
  makeExportKey,
  normalizePathForPlatform,
  resolvePaseoDataDir,
  resolveProjectIdentity,
  validateExportTargetPath,
  type ProjectIdentity,
} from "./paths";
import {
  ContextRegistry,
  collectL2ProjectContext,
  computeContextBudgets,
  resolveLlmProfileForProject,
  validateSyncOutputCompleteStepIds,
} from "./project-context";
import { buildNewTodoPrompt, buildSyncDiffPrompt } from "./prompts";
import { SecretsStore, inspectTargetUrl, type DpapiBridge } from "./secrets";
import { TodoStore, type AnchorActivityUpdate } from "./store";
import {
  collectIncrementalTurns,
  evaluateAnchorTimelineState,
  readTimelineHead,
  validateCapturedRangeOrEpoch,
} from "./timeline";

type SettingsSchema = (typeof pluginSettingsDefinition)["schema"];

export interface RegisterServerOptions {
  fetchImpl?: typeof fetch;
  dpapiBridge?: DpapiBridge;
  nowMs?: () => number;
  autoSyncDebounceMs?: number;
}

const DEFAULT_RECONCILE_MIN_INTERVAL_MS = 10_000;
const DEFAULT_AUTO_SYNC_DEBOUNCE_MS = 1_000;

interface PendingAutoExport {
  timer: ReturnType<typeof setTimeout>;
  projectKey: string;
  targetPath: string;
  identity: ProjectIdentity;
  markdownTarget: MarkdownTarget;
  markdownPath: string;
}

function isMultisetSubset(selected: readonly string[], allowed: readonly string[]): boolean {
  const counts = new Map<string, number>();
  for (const item of allowed) {
    counts.set(item, (counts.get(item) ?? 0) + 1);
  }
  for (const item of selected) {
    const remaining = counts.get(item) ?? 0;
    if (remaining <= 0) return false;
    counts.set(item, remaining - 1);
  }
  return true;
}

export function registerServer(server: PluginServerContext, options?: RegisterServerOptions) {
  let disposed = false;
  const dataDir = resolvePaseoDataDir();
  const store = new TodoStore({ dataDir });
  const secretsStore = new SecretsStore({
    dataDir,
    ...(options?.dpapiBridge ? { dpapiBridge: options.dpapiBridge } : {}),
  });
  const contextRegistry = new ContextRegistry({
    ...(options?.nowMs ? { nowMs: options.nowMs } : {}),
  });
  const initPromise = store.init().then(
    (health) => {
      console.log("[todoflow] store initialized", {
        status: health.status,
        dataDir: health.dataDir,
        ...(health.backupPath ? { backupPath: health.backupPath } : {}),
        ...(health.message ? { message: health.message } : {}),
      });
      return health;
    },
    (error: unknown) => {
      console.error("[todoflow] store initialization error", error);
      return store.getHealth();
    },
  );

  let latestSettings: PluginSettingsState<SettingsSchema> | null = null;
  const settings = server.registerSettings(pluginSettingsDefinition);
  const stopSettings = settings.subscribe((state) => {
    if (disposed) return;
    latestSettings = state;
  });
  const settingsReadyPromise = settings
    .read()
    .then((state) => {
      if (disposed) return;
      latestSettings = state;
    })
    .catch((err: unknown) => {
      console.error("[todoflow] settings.read failed", err);
    });

  async function getFreshSettings(): Promise<PluginSettingsState<SettingsSchema> | null> {
    try {
      const state = await settings.read();
      if (!disposed) latestSettings = state;
      return state;
    } catch (err) {
      console.error("[todoflow] settings.read failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  // In-memory hint cache of last resolved roots per projectKey for automatic export on lifecycle change.
  const identityCache = new Map<string, ProjectIdentity>();
  const lastReconciledAtByAgent = new Map<string, number>();
  const reconcileChainsByAgent = new Map<string, Promise<void>>();
  const pendingAutoExports = new Map<string, PendingAutoExport>();
  const autoSyncDebounceMs = options?.autoSyncDebounceMs ?? DEFAULT_AUTO_SYNC_DEBOUNCE_MS;

  function cacheIdentity(identity: ProjectIdentity) {
    if (identity.status !== "unconfirmed" && identity.projectKey) {
      identityCache.set(identity.projectKey, identity);
    }
  }

  async function tryReadInitialBaseline(
    paseo: PaseoApi,
    agentId: string,
  ): Promise<{ syncedEpoch?: string; syncedSeq?: number }> {
    try {
      const head = await readTimelineHead(paseo, agentId);
      return {
        syncedEpoch: head.epoch,
        ...(head.tailSeq !== undefined ? { syncedSeq: head.tailSeq } : {}),
      };
    } catch (err) {
      console.error("[todoflow] initial baseline read failed", {
        agentId,
        error: err instanceof Error ? err.message : String(err),
      });
      return {};
    }
  }

  function serializeAgentReconcile<T>(agentId: string, task: () => Promise<T>): Promise<T> {
    const prev = reconcileChainsByAgent.get(agentId) ?? Promise.resolve();
    const run = prev.then(task, task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    reconcileChainsByAgent.set(agentId, tail);
    void tail.finally(() => {
      if (reconcileChainsByAgent.get(agentId) === tail) {
        reconcileChainsByAgent.delete(agentId);
      }
    });
    return run;
  }

  async function reconcileAgentAnchors(
    paseo: PaseoApi,
    agentIds: readonly string[],
    options?: {
      force?: boolean;
      minIntervalMs?: number;
      outcomeKind?: "completed" | "failed" | "canceled";
    },
  ): Promise<number | undefined> {
    if (disposed || agentIds.length === 0) return undefined;
    const minIntervalMs = options?.minIntervalMs ?? DEFAULT_RECONCILE_MIN_INTERVAL_MS;
    const uniqueAgentIds = [...new Set(agentIds.filter(Boolean))];
    let latestStoreRevision: number | undefined;

    for (const agentId of uniqueAgentIds) {
      if (disposed) return latestStoreRevision;
      const rev = await serializeAgentReconcile(agentId, async () => {
        if (disposed) return undefined;
        if (!store.hasUnfinishedTodoForAgent(agentId)) return undefined;
        const nowMs = Date.now();
        if (!options?.force) {
          const prevMs = lastReconciledAtByAgent.get(agentId);
          if (prevMs !== undefined && nowMs - prevMs < minIntervalMs) {
            return undefined;
          }
        }
        lastReconciledAtByAgent.set(agentId, nowMs);

        // R3-#1 / P1 #13: Snapshot anchor cursors BEFORE awaiting readTimelineHead; if any cursor
        // moves during the await (forward OR reverse race with mark-read), discard the ambiguous read
        // and re-reconcile against the latest cursor (bounded retries) so neither false needsResync
        // nor lost red dots can occur.
        const MAX_CURSOR_DRIFT_ATTEMPTS = 3;
        let latestRevForAgent: number | undefined;
        for (let attempt = 0; attempt < MAX_CURSOR_DRIFT_ATTEMPTS; attempt += 1) {
          if (disposed) return latestRevForAgent;
          const preReadCursors = new Map<
            string,
            { syncedEpoch?: string; syncedSeq?: number }
          >();
          for (const todo of store.getUnfinishedTodosByAgentId(agentId)) {
            const anchor = todo.anchors.find((item) => item.agentId === agentId);
            if (anchor) {
              preReadCursors.set(todo.id, {
                syncedEpoch: anchor.syncedEpoch,
                syncedSeq: anchor.syncedSeq,
              });
            }
          }
          if (preReadCursors.size === 0) return latestRevForAgent;

          let head;
          try {
            head = await readTimelineHead(paseo, agentId);
          } catch (err) {
            console.error("[todoflow] timeline head reconcile failed", {
              agentId,
              error: err instanceof Error ? err.message : String(err),
            });
            return latestRevForAgent;
          }
          if (disposed) return latestRevForAgent;

          const matchedTodos = store.getUnfinishedTodosByAgentId(agentId);
          const agentUpdates: AnchorActivityUpdate[] = [];
          let cursorDrifted = false;
          for (const todo of matchedTodos) {
            const anchor = todo.anchors.find((item) => item.agentId === agentId);
            if (!anchor) continue;
            const preCursor = preReadCursors.get(todo.id);
            if (
              !preCursor ||
              anchor.syncedEpoch !== preCursor.syncedEpoch ||
              anchor.syncedSeq !== preCursor.syncedSeq
            ) {
              cursorDrifted = true;
              continue;
            }
            const evaluation = evaluateAnchorTimelineState(preCursor, head);

            if (options?.outcomeKind === "failed" || options?.outcomeKind === "canceled") {
              if (evaluation.needsResync) {
                agentUpdates.push({
                  todoId: todo.id,
                  agentId,
                  expectedSyncedEpoch: preCursor.syncedEpoch,
                  expectedSyncedSeq: preCursor.syncedSeq,
                  hasUnsyncedActivity: false,
                  needsResync: true,
                });
                continue;
              }
              if (evaluation.hasUnsyncedActivity) {
                const hasNewReadable =
                  preCursor.syncedEpoch === undefined || preCursor.syncedSeq === undefined
                    ? head.latestReadableSeq !== undefined
                    : (head.latestReadableSeq !== undefined && head.latestReadableSeq > preCursor.syncedSeq) ||
                      (head.hasOlder && head.firstSeq !== undefined && head.firstSeq > preCursor.syncedSeq + 1);
                if (!hasNewReadable) {
                  continue;
                }
              }
            }

            agentUpdates.push({
              todoId: todo.id,
              agentId,
              expectedSyncedEpoch: preCursor.syncedEpoch,
              expectedSyncedSeq: preCursor.syncedSeq,
              hasUnsyncedActivity: evaluation.hasUnsyncedActivity,
              needsResync: evaluation.needsResync,
            });
          }

          if (agentUpdates.length > 0 && !disposed) {
            const result = await store.updateAnchorActivity(agentUpdates);
            if (!result.ok) {
              console.error("[todoflow] updateAnchorActivity failed", result.message);
              return latestRevForAgent;
            }
            latestRevForAgent = result.storeRevision;
            if (result.skippedStaleCount > 0) {
              cursorDrifted = true;
            }
          }

          if (!cursorDrifted) {
            return latestRevForAgent;
          }
        }
        return latestRevForAgent;
      });
      if (rev !== undefined) {
        latestStoreRevision = rev;
      }
    }

    return latestStoreRevision;
  }

  function getProjectConfig(projectKey: string): ProjectConfig {
    if (latestSettings?.status === "ready") {
      const cfg = latestSettings.values.projectConfigs[projectKey];
      if (cfg) return cfg;
    }
    return {
      projectKey,
      markdownTarget: "main_repo",
      markdownPath: "todolist.md",
      autoSyncMarkdown: false,
    };
  }

  async function resolveWorkspaceCwd(paseo: PaseoApi, workspaceId: string): Promise<string | null> {
    try {
      const ws = await paseo.workspaces.ref(workspaceId).refresh();
      return ws?.workspaceDirectory ?? null;
    } catch {
      return null;
    }
  }

  async function resolveIdentityFromRequest(
    paseo: PaseoApi,
    input: { workspaceId?: string; cwd?: string },
  ): Promise<ProjectIdentity> {
    let cwd = input.cwd?.trim() || "";
    if (!cwd && input.workspaceId) {
      cwd = (await resolveWorkspaceCwd(paseo, input.workspaceId)) ?? "";
    }
    if (!cwd) {
      return {
        status: "unconfirmed",
        isGitRepo: false,
        isBareRepo: false,
        projectKey: "",
        projectName: "",
        workspaceRoot: "",
        mainWorktreeRoot: null,
        gitCommonDir: null,
        gitDir: null,
        note: "Neither cwd nor a resolvable workspaceId was provided.",
      };
    }
    const identity = await resolveProjectIdentity(cwd);
    cacheIdentity(identity);
    return identity;
  }

  async function verifyAgentOwnership(
    paseo: PaseoApi,
    agentId: string,
  ): Promise<
    | { ok: true; agentId: string; workspaceId?: string; cwd: string; title?: string; identity: ProjectIdentity }
    | { ok: false; code: "unconfirmed_project" | "agent_mismatch"; message: string }
  > {
    try {
      const refreshed = await paseo.agents.ref(agentId).refresh();
      if (!refreshed?.agent) {
        return {
          ok: false,
          code: "agent_mismatch",
          message: `Agent "${agentId}" was not found on this host.`,
        };
      }
      const identity = await resolveProjectIdentity(refreshed.agent.cwd);
      cacheIdentity(identity);
      if (identity.status === "unconfirmed") {
        return {
          ok: false,
          code: "unconfirmed_project",
          message: identity.note || `Unable to confirm project identity for agent "${agentId}".`,
        };
      }
      return {
        ok: true,
        agentId: refreshed.agent.id,
        workspaceId: refreshed.agent.workspaceId,
        cwd: refreshed.agent.cwd,
        title: refreshed.agent.title ?? undefined,
        identity,
      };
    } catch (error) {
      return {
        ok: false,
        code: "agent_mismatch",
        message: `Failed to verify agent "${agentId}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
  }

  type ConfiguredTargetResolution =
    | { status: "resolved"; targetPath: string }
    | { status: "unconfirmed" }
    | {
        status: "error";
        code: "bare_main_repo_disallowed" | "invalid_path" | "symlink_rejected";
        message: string;
      };

  async function resolveConfiguredTargetPath(
    projectKey: string,
    identity: ProjectIdentity | undefined,
  ): Promise<ConfiguredTargetResolution> {
    if (!identity || identity.status === "unconfirmed") {
      return { status: "unconfirmed" };
    }
    const cfg = getProjectConfig(projectKey);
    if (cfg.markdownTarget === "main_repo" && !identity.mainWorktreeRoot) {
      return {
        status: "error",
        code: "bare_main_repo_disallowed",
        message: identity.isBareRepo
          ? "当前仓库为主仓 Bare 仓，禁止使用 main_repo 导出；请先在插件设置中切换为 workspace_cwd。"
          : "当前目录不存在主仓工作树根目录，请先在插件设置中切换为 workspace_cwd。",
      };
    }
    const baseDir =
      cfg.markdownTarget === "main_repo" ? identity.mainWorktreeRoot! : identity.workspaceRoot;
    const validated = await validateExportTargetPath({
      baseDir,
      expectedBaseDir: baseDir,
      markdownPath: cfg.markdownPath,
      gitCommonDir: identity.gitCommonDir,
      gitDir: identity.gitDir,
      dataDir,
    });
    if (!validated.ok) {
      return {
        status: "error",
        code: validated.code,
        message: validated.message,
      };
    }
    return { status: "resolved", targetPath: validated.targetPath };
  }

  async function executeSingleExport(options: {
    projectKey: string;
    identity: ProjectIdentity;
    markdownTarget: MarkdownTarget;
    markdownPath: string;
    confirmTakeover?: boolean;
    expectedFileSha256?: string;
  }): Promise<MarkdownExportResult> {
    // P0 #6: Never write or clear Markdown on disk while Store is in read-only protection mode.
    if (store.isReadOnly()) {
      return {
        ok: false,
        code: "readonly",
        projectKey: options.projectKey,
        message:
          store.getHealth().message ||
          "Store is in read-only protection mode; Markdown export is disabled to prevent data loss.",
      };
    }

    const todosForProject = store.getTodosForProject(options.projectKey);
    const baseDir =
      options.markdownTarget === "main_repo"
        ? options.identity.mainWorktreeRoot
        : options.identity.workspaceRoot;
    const previewTarget = baseDir
      ? await validateExportTargetPath({
          baseDir,
          expectedBaseDir: baseDir,
          markdownPath: options.markdownPath,
          gitCommonDir: options.identity.gitCommonDir,
          gitDir: options.identity.gitDir,
          dataDir,
        })
      : null;

    const existingExportState = previewTarget?.ok
      ? store.getExportState(options.projectKey, previewTarget.targetPath)
      : undefined;

    const outcome = await exportProjectMarkdown({
      projectKey: options.projectKey,
      identity: options.identity,
      markdownTarget: options.markdownTarget,
      markdownPath: options.markdownPath,
      todosForProject,
      existingExportState,
      confirmTakeover: options.confirmTakeover,
      expectedFileSha256: options.expectedFileSha256,
      dataDir,
    });

    if (outcome.ok) {
      const recorded = await store.recordExportResult({
        projectKey: options.projectKey,
        targetPath: outcome.targetPath,
        ok: true,
        desiredSetHash: outcome.desiredSetHash,
        exportedSetHash: outcome.desiredSetHash,
      });
      if (!recorded.ok) {
        return {
          ok: false,
          code: "readonly",
          projectKey: options.projectKey,
          targetPath: outcome.targetPath,
          message: recorded.message,
        };
      }
      return {
        ok: true,
        projectKey: options.projectKey,
        targetPath: outcome.targetPath,
        action: outcome.action,
        fileSha256: outcome.fileSha256,
        storeRevision: recorded.storeRevision,
        exportState: recorded.exportState,
      };
    }

    if (outcome.targetPath) {
      const recorded = await store.recordExportResult({
        projectKey: options.projectKey,
        targetPath: outcome.targetPath,
        ok: false,
        desiredSetHash: outcome.desiredSetHash,
        error: outcome.message,
      });
      return {
        ok: false,
        code: outcome.code,
        projectKey: options.projectKey,
        targetPath: outcome.targetPath,
        ...(outcome.expectedFileSha256 ? { expectedFileSha256: outcome.expectedFileSha256 } : {}),
        message: outcome.message,
        ...(recorded.ok
          ? { storeRevision: recorded.storeRevision, exportState: recorded.exportState }
          : {}),
      };
    }

    return {
      ok: false,
      code: outcome.code,
      projectKey: options.projectKey,
      message: outcome.message,
    };
  }

  // P0 #5: Match raw targetPath against a known root WITHOUT dereferencing relative segments below root,
  // so symlinks/junctions inside the workspace remain visible to lstat in validateExportTargetPath.
  async function extractRawRelativeUnderRoot(
    rawTargetPath: string,
    candidateRoot: string,
  ): Promise<string | null> {
    const normalizedRaw = normalizePathForPlatform(path.resolve(rawTargetPath));
    const normalizedRoot = normalizePathForPlatform(candidateRoot);
    const prefix = normalizedRoot.endsWith("/") ? normalizedRoot : `${normalizedRoot}/`;
    const rawCmp = process.platform === "win32" ? normalizedRaw.toLowerCase() : normalizedRaw;
    const prefixCmp = process.platform === "win32" ? prefix.toLowerCase() : prefix;
    if (rawCmp.startsWith(prefixCmp)) {
      const rel = normalizedRaw.slice(prefix.length);
      return rel.length > 0 ? rel : null;
    }

    // Handle Windows 8.3 short paths (e.g. ADMINI~1) ONLY on the root ancestor prefix, never on child segments.
    const rawHasLeadingSlash = normalizedRaw.startsWith("/");
    const rootHasLeadingSlash = normalizedRoot.startsWith("/");
    if (rawHasLeadingSlash !== rootHasLeadingSlash) return null;
    const rawParts = normalizedRaw.split("/").filter(Boolean);
    const rootParts = normalizedRoot.split("/").filter(Boolean);
    if (rawParts.length <= rootParts.length) return null;

    const rawRootPrefix = `${rawHasLeadingSlash ? "/" : ""}${rawParts.slice(0, rootParts.length).join("/")}`;
    try {
      const realPrefix = normalizePathForPlatform(await fs.realpath(rawRootPrefix));
      if (isSamePath(realPrefix, normalizedRoot)) {
        const rel = rawParts.slice(rootParts.length).join("/");
        return rel.length > 0 ? rel : null;
      }
    } catch {
      return null;
    }
    return null;
  }

  async function deriveExportSpecForTarget(
    projectKey: string,
    targetPath: string,
    hintIdentity?: ProjectIdentity,
  ): Promise<{ identity: ProjectIdentity; markdownTarget: MarkdownTarget; markdownPath: string } | null> {
    const candidates: Array<{ identity: ProjectIdentity; target: MarkdownTarget; baseDir: string }> = [];

    const addCandidate = (id: ProjectIdentity | undefined) => {
      if (!id || id.status === "unconfirmed" || id.projectKey !== projectKey) return;
      if (id.mainWorktreeRoot) {
        candidates.push({ identity: id, target: "main_repo", baseDir: id.mainWorktreeRoot });
      }
      candidates.push({ identity: id, target: "workspace_cwd", baseDir: id.workspaceRoot });
    };

    addCandidate(hintIdentity);
    addCandidate(identityCache.get(projectKey));

    for (const candidate of candidates) {
      const rel = await extractRawRelativeUnderRoot(targetPath, candidate.baseDir);
      if (rel) {
        return {
          identity: candidate.identity,
          markdownTarget: candidate.target,
          markdownPath: rel,
        };
      }
    }

    // Fallback when targetPath comes from persisted projectExports after daemon restart.
    // Walk up raw parents (refusing to resolve child symlinks/junctions) until an existing workspace root is found.
    let probeDir = path.dirname(path.resolve(targetPath));
    let probed: ProjectIdentity | null = null;
    for (let depth = 0; depth < 8; depth += 1) {
      let skipDir = false;
      try {
        const st = await fs.lstat(probeDir);
        if (st.isSymbolicLink()) skipDir = true;
      } catch {
        skipDir = true;
      }
      if (!skipDir) {
        const candidate = await resolveProjectIdentity(probeDir);
        if (candidate.status !== "unconfirmed" && candidate.projectKey === projectKey) {
          probed = candidate;
          break;
        }
      }
      const nextParent = path.dirname(probeDir);
      if (nextParent === probeDir) break;
      probeDir = nextParent;
    }
    if (probed && probed.projectKey === projectKey) {
      cacheIdentity(probed);
      const isMain = probed.mainWorktreeRoot !== null && isSamePath(probed.mainWorktreeRoot, probed.workspaceRoot);
      const base = isMain ? (probed.mainWorktreeRoot as string) : probed.workspaceRoot;
      const rel = await extractRawRelativeUnderRoot(targetPath, base);
      if (rel) {
        return {
          identity: probed,
          markdownTarget: isMain ? "main_repo" : "workspace_cwd",
          markdownPath: rel,
        };
      }
    }

    return null;
  }

  async function triggerExportsForTargets(
    projectKey: string,
    targetPaths: readonly string[],
    hintIdentity?: ProjectIdentity,
  ): Promise<MarkdownExportResult[]> {
    const results: MarkdownExportResult[] = [];
    for (const targetPath of targetPaths) {
      const spec = await deriveExportSpecForTarget(projectKey, targetPath, hintIdentity);
      if (!spec) {
        results.push({
          ok: false,
          code: "unconfirmed_project",
          projectKey,
          targetPath,
          message: `Cannot locate workspace root for target "${targetPath}" to run export. Open the workspace and retry.`,
        });
        continue;
      }
      results.push(
        await executeSingleExport({
          projectKey,
          identity: spec.identity,
          markdownTarget: spec.markdownTarget,
          markdownPath: spec.markdownPath,
        }),
      );
    }
    return results;
  }

  async function scheduleAutoExports(
    projectKey: string,
    targetPaths: readonly string[],
    hintIdentity?: ProjectIdentity,
  ): Promise<void> {
    if (disposed || targetPaths.length === 0) return;
    if (!getProjectConfig(projectKey).autoSyncMarkdown) return;

    for (const rawTargetPath of targetPaths) {
      const normalizedTarget = normalizePathForPlatform(rawTargetPath);
      const key = makeExportKey(projectKey, normalizedTarget);
      const existing = pendingAutoExports.get(key);

      let lockedSpec: {
        identity: ProjectIdentity;
        markdownTarget: MarkdownTarget;
        markdownPath: string;
      } | null;

      if (existing) {
        lockedSpec = {
          identity: existing.identity,
          markdownTarget: existing.markdownTarget,
          markdownPath: existing.markdownPath,
        };
      } else {
        lockedSpec = await deriveExportSpecForTarget(projectKey, normalizedTarget, hintIdentity);
      }

      if (disposed) return;
      if (!lockedSpec) {
        console.error("[todoflow] auto-sync skipped: unable to lock target root", {
          projectKey,
          targetPath: normalizedTarget,
        });
        continue;
      }

      // P1 #16: Re-check pendingAutoExports AFTER await so concurrent first-enqueue calls coalesce cleanly.
      const latestExisting = pendingAutoExports.get(key);
      if (latestExisting) {
        clearTimeout(latestExisting.timer);
      }
      const spec = latestExisting
        ? {
            identity: latestExisting.identity,
            markdownTarget: latestExisting.markdownTarget,
            markdownPath: latestExisting.markdownPath,
          }
        : lockedSpec;

      const timer = setTimeout(() => {
        if (pendingAutoExports.get(key)?.timer === timer) {
          pendingAutoExports.delete(key);
        }
        if (disposed) return;
        void executeSingleExport({
          projectKey,
          identity: spec.identity,
          markdownTarget: spec.markdownTarget,
          markdownPath: spec.markdownPath,
        }).catch((err: unknown) => {
          console.error("[todoflow] debounced auto-sync failed", {
            projectKey,
            targetPath: normalizedTarget,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      }, autoSyncDebounceMs);

      pendingAutoExports.set(key, {
        timer,
        projectKey,
        targetPath: normalizedTarget,
        identity: spec.identity,
        markdownTarget: spec.markdownTarget,
        markdownPath: spec.markdownPath,
      });
    }
  }

  // P1 #15: Always resolve the currently configured target path so config changes (e.g. new markdownPath)
  // are added even when older projectExports records already exist for the project.
  async function resolveCurrentAutoSyncTarget(
    projectKey: string,
    identityHint: ProjectIdentity | undefined,
  ): Promise<string | undefined> {
    const res = await resolveConfiguredTargetPath(projectKey, identityHint);
    return res.status === "resolved" ? res.targetPath : undefined;
  }

  // Must remain async and explicitly return cleanup bound to signal to stay open in Paseo 0.21.4+.
  server.handle(todosWatchSubscription, async (input, context) => {
    await initPromise;
    let closed = false;
    const projectFilter = input.projectKey?.trim() || undefined;

    const pushEvent = (event: TodosWatchEvent) => {
      if (closed || context.signal.aborted) return;
      const filtered = projectFilter
        ? store.buildWatchEvent(event.type, projectFilter)
        : event;
      void context.push(filtered).catch((err: unknown) => {
        if (!closed && !context.signal.aborted) {
          console.error("[todoflow] todos.watch push failed", err);
        }
      });
    };

    const unsubscribe = store.subscribe(pushEvent);
    const cleanup = () => {
      if (closed) return;
      closed = true;
      unsubscribe();
      context.signal.removeEventListener("abort", cleanup);
    };

    if (context.signal.aborted) {
      cleanup();
      return cleanup;
    }

    context.signal.addEventListener("abort", cleanup, { once: true });

    try {
      await context.push(store.buildWatchEvent("snapshot", projectFilter));
    } catch (err) {
      cleanup();
      throw err;
    }

    const unfinishedAgentIds = store.getUnfinishedAgentIds();
    if (unfinishedAgentIds.length > 0 && !disposed) {
      void reconcileAgentAnchors(context.paseo, unfinishedAgentIds, {
        minIntervalMs: DEFAULT_RECONCILE_MIN_INTERVAL_MS,
      }).catch((err: unknown) => {
        console.error("[todoflow] watch reconnect reconcile failed", err);
      });
    }

    return cleanup;
  });

  server.handle(projectResolveRpc, async (input, { paseo }) => {
    await initPromise;
    const identity = await resolveIdentityFromRequest(paseo, input);
    return {
      status: identity.status,
      isGitRepo: identity.isGitRepo,
      isBareRepo: identity.isBareRepo,
      projectKey: identity.projectKey,
      projectName: identity.projectName,
      workspaceRoot: identity.workspaceRoot,
      mainWorktreeRoot: identity.mainWorktreeRoot,
      dataDir,
      ...(identity.note ? { note: identity.note } : {}),
    };
  });

  server.handle(todosCreateRpc, async (input, { paseo }) => {
    await initPromise;
    await settingsReadyPromise;
    let resolvedIdentity: ProjectIdentity | undefined;
    let resolvedProjectKey = input.projectKey.trim();
    let resolvedProjectName = input.projectName.trim();
    let anchor = input.anchor;

    let claimedDraft: Extract<ReturnType<ContextRegistry["getDraft"]>, { mode: "new" }> | null =
      null;
    let draftDeleted = false;

    if (input.draftId) {
      // P1 #10: Atomically claim draftId so concurrent requests cannot create duplicate todos.
      const claimed = contextRegistry.claimDraft(input.draftId);
      if (!claimed.ok) {
        return {
          ok: false as const,
          code: claimed.code === "conflict" ? ("conflict" as const) : ("invalid_draft" as const),
          message: claimed.message,
        };
      }
      if (claimed.draft.mode !== "new") {
        contextRegistry.releaseDraftClaim(input.draftId);
        return {
          ok: false as const,
          code: "invalid_draft" as const,
          message: "新建任务草稿类型不匹配，请重新生成。",
        };
      }
      claimedDraft = claimed.draft;
    }

    try {
      if (claimedDraft) {
        if (input.anchor?.agentId && input.anchor.agentId !== claimedDraft.anchorAgentId) {
          return {
            ok: false as const,
            code: "agent_mismatch" as const,
            message: "指定的关联对话与新建草稿采集的对话不一致。",
          };
        }
        if (resolvedProjectKey && resolvedProjectKey !== claimedDraft.projectKey) {
          return {
            ok: false as const,
            code: "agent_mismatch" as const,
            message: "指定的 projectKey 与新建草稿所属项目不一致。",
          };
        }
        if (
          claimedDraft.oversizedFirstTurn &&
          input.skipOversizedTurn === true &&
          claimedDraft.oversizedTurnEndSeq === undefined
        ) {
          return {
            ok: false as const,
            code: "validation" as const,
            message: "无法确认超长首轮的完整结尾序号，拒绝跳过半轮。",
          };
        }
        resolvedProjectKey = claimedDraft.projectKey;
        anchor = {
          ...input.anchor,
          agentId: claimedDraft.anchorAgentId,
        };
      }

      if (anchor?.agentId) {
        const verified = await verifyAgentOwnership(paseo, anchor.agentId);
        if (!verified.ok) {
          return { ok: false as const, code: "agent_mismatch" as const, message: verified.message };
        }
        if (resolvedProjectKey && resolvedProjectKey !== verified.identity.projectKey) {
          return {
            ok: false as const,
            code: "agent_mismatch" as const,
            message: `Agent "${anchor.agentId}" belongs to a different project (${verified.identity.projectName}).`,
          };
        }
        resolvedIdentity = verified.identity;
        resolvedProjectKey = verified.identity.projectKey;
        if (!resolvedProjectName) resolvedProjectName = verified.identity.projectName;
        anchor = {
          ...anchor,
          agentId: verified.agentId,
          workspaceId: anchor.workspaceId ?? verified.workspaceId,
          chatTitle: anchor.chatTitle ?? verified.title,
        };
      } else if (input.workspaceId || input.cwd) {
        const identity = await resolveIdentityFromRequest(paseo, {
          workspaceId: input.workspaceId,
          cwd: input.cwd,
        });
        if (identity.status !== "unconfirmed") {
          if (resolvedProjectKey && resolvedProjectKey !== identity.projectKey) {
            return {
              ok: false as const,
              code: "agent_mismatch" as const,
              message: "Workspace does not match the specified projectKey.",
            };
          }
          resolvedIdentity = identity;
          resolvedProjectKey = identity.projectKey;
          if (!resolvedProjectName) resolvedProjectName = identity.projectName;
        }
      }

      if (!resolvedProjectKey) {
        return { ok: false as const, code: "validation" as const, message: "projectKey is required." };
      }

      const identityHint = resolvedIdentity ?? identityCache.get(resolvedProjectKey);
      const configuredTargetRes =
        input.lifecycle === "persisted"
          ? await resolveConfiguredTargetPath(resolvedProjectKey, identityHint)
          : ({ status: "unconfirmed" } as const);

      // P1 #17: Reject persisted creation when configured target is explicitly invalid/disallowed,
      // or when project root is unconfirmed and no historical export target exists yet.
      if (configuredTargetRes.status === "error") {
        return {
          ok: false as const,
          code: "validation" as const,
          message: configuredTargetRes.message,
        };
      }
      if (
        input.lifecycle === "persisted" &&
        configuredTargetRes.status === "unconfirmed" &&
        store.getExportStatesForProject(resolvedProjectKey).length === 0
      ) {
        return {
          ok: false as const,
          code: "validation" as const,
          message:
            "尚未确认该项目的本地工作区根目录，无法首次沉淀导出；请先打开该项目对应的工作区后再沉淀。",
        };
      }
      const configuredTarget =
        configuredTargetRes.status === "resolved" ? configuredTargetRes.targetPath : undefined;

      let initialAnchor:
        | {
            agentId: string;
            workspaceId?: string;
            serverId?: string;
            chatTitle?: string;
            note?: string;
            syncedEpoch?: string;
            syncedSeq?: number;
            hasUnsyncedActivity?: boolean;
            needsResync?: boolean;
          }
        | undefined = anchor;
      if (anchor?.agentId && !claimedDraft) {
        const baseline = await tryReadInitialBaseline(paseo, anchor.agentId);
        initialAnchor = { ...anchor, ...baseline };
      }

      const activeDraft = claimedDraft;
      const created = await store.createTodo({
        projectKey: resolvedProjectKey,
        projectName: resolvedProjectName || identityHint?.projectName || resolvedProjectKey,
        title: input.title,
        status: input.status,
        progressNote: input.progressNote,
        nextSteps: input.nextSteps,
        lifecycle: input.lifecycle,
        tags: input.tags,
        anchor: initialAnchor,
        ensureTargetPaths: configuredTarget ? [configuredTarget] : undefined,
        // P1 #11: Verify draft history range inside Store's serial commit critical section.
        ...(activeDraft
          ? {
              beforeCommit: async () => {
                let head;
                try {
                  head = await readTimelineHead(paseo, activeDraft.anchorAgentId);
                } catch (error) {
                  return {
                    ok: false as const,
                    code: "range_invalidated" as const,
                    message: `校验新建草稿历史区间失败：${error instanceof Error ? error.message : String(error)}`,
                  };
                }
                const rangeCheck = validateCapturedRangeOrEpoch(activeDraft, head);
                if (!rangeCheck.valid) {
                  contextRegistry.deleteDraft(activeDraft.draftId);
                  draftDeleted = true;
                  return {
                    ok: false as const,
                    code: "range_invalidated" as const,
                    message: `新建草稿覆盖的历史区间已失效（${rangeCheck.reason ?? "history_invalidated"}），已拒绝创建，请重新生成。`,
                  };
                }
                const skipOversized = input.skipOversizedTurn === true;
                const deferCursor = input.deferCursorAdvance === true;
                if (deferCursor) {
                  const evalState = evaluateAnchorTimelineState({}, head);
                  return {
                    ok: true as const,
                    anchorCursor: {
                      hasUnsyncedActivity: evalState.hasUnsyncedActivity,
                      needsResync: evalState.needsResync,
                    },
                  };
                }
                if (activeDraft.oversizedFirstTurn && !skipOversized) {
                  return {
                    ok: true as const,
                    anchorCursor: {
                      hasUnsyncedActivity: true,
                      needsResync: false,
                    },
                  };
                }
                const targetSeq =
                  activeDraft.oversizedFirstTurn && skipOversized
                    ? activeDraft.oversizedTurnEndSeq
                    : activeDraft.capturedUpToSeq;
                const evalState = evaluateAnchorTimelineState(
                  {
                    syncedEpoch: activeDraft.capturedEpoch,
                    ...(targetSeq !== undefined ? { syncedSeq: targetSeq } : {}),
                  },
                  head,
                );
                return {
                  ok: true as const,
                  anchorCursor: {
                    syncedEpoch: activeDraft.capturedEpoch,
                    ...(targetSeq !== undefined ? { syncedSeq: targetSeq } : {}),
                    hasUnsyncedActivity: evalState.hasUnsyncedActivity,
                    needsResync: evalState.needsResync,
                  },
                };
              },
            }
          : {}),
      });

      if (!created.ok) {
        return { ok: false as const, code: created.code, message: created.message };
      }

      if (claimedDraft) {
        contextRegistry.deleteDraft(claimedDraft.draftId);
        draftDeleted = true;
      }

      let exportResult: MarkdownExportResult | undefined;
      if (created.todo.lifecycle === "persisted" && created.pendingTargetPaths.length > 0) {
        if (getProjectConfig(created.todo.projectKey).autoSyncMarkdown) {
          await scheduleAutoExports(created.todo.projectKey, created.pendingTargetPaths, identityHint);
        } else {
          const results = await triggerExportsForTargets(
            created.todo.projectKey,
            created.pendingTargetPaths,
            identityHint,
          );
          exportResult = results[0];
        }
      }

      return {
        ok: true as const,
        todo: created.todo,
        storeRevision: created.storeRevision,
        ...(exportResult ? { exportResult } : {}),
      };
    } finally {
      if (claimedDraft && !draftDeleted) {
        contextRegistry.releaseDraftClaim(claimedDraft.draftId);
      }
    }
  });

  server.handle(todosLinkAgentRpc, async (input, { paseo }) => {
    await initPromise;
    await settingsReadyPromise;
    const existing = store.getTodo(input.todoId);
    if (!existing) {
      return { ok: false as const, code: "not_found" as const, message: `Todo "${input.todoId}" was not found.` };
    }

    const verified = await verifyAgentOwnership(paseo, input.agentId);
    if (!verified.ok) {
      return { ok: false as const, code: "agent_mismatch" as const, message: verified.message };
    }
    if (verified.identity.projectKey !== existing.projectKey) {
      return {
        ok: false as const,
        code: "agent_mismatch" as const,
        message: `Agent "${input.agentId}" belongs to a different project (${verified.identity.projectName}).`,
      };
    }

    const alreadyLinked = existing.anchors.some((a) => a.agentId === verified.agentId);
    const baseline = alreadyLinked ? {} : await tryReadInitialBaseline(paseo, verified.agentId);
    const ensureTarget =
      existing.lifecycle === "persisted" && getProjectConfig(existing.projectKey).autoSyncMarkdown
        ? await resolveCurrentAutoSyncTarget(existing.projectKey, verified.identity)
        : undefined;

    const linked = await store.linkAgent({
      todoId: input.todoId,
      expectedRevision: input.expectedRevision,
      agentId: verified.agentId,
      workspaceId: input.workspaceId ?? verified.workspaceId,
      serverId: input.serverId,
      chatTitle: input.chatTitle ?? verified.title,
      appendNote: input.appendNote,
      ...baseline,
      ...(ensureTarget ? { ensureTargetPaths: [ensureTarget] } : {}),
    });

    if (!linked.ok) {
      return linked;
    }

    if (
      linked.todo.lifecycle === "persisted" &&
      linked.pendingTargetPaths.length > 0 &&
      getProjectConfig(linked.todo.projectKey).autoSyncMarkdown
    ) {
      await scheduleAutoExports(linked.todo.projectKey, linked.pendingTargetPaths, verified.identity);
    }

    return {
      ok: true as const,
      todo: linked.todo,
      storeRevision: linked.storeRevision,
      appendedToExisting: linked.appendedToExisting,
    };
  });

  server.handle(todosUpdateRpc, async (input, { paseo }) => {
    await initPromise;
    await settingsReadyPromise;
    const existing = store.getTodo(input.id);
    if (!existing) {
      return { ok: false as const, code: "not_found" as const, message: `Todo "${input.id}" was not found.` };
    }

    let identityHint = identityCache.get(existing.projectKey);
    if (input.workspaceId) {
      const wsIdentity = await resolveIdentityFromRequest(paseo, { workspaceId: input.workspaceId });
      if (wsIdentity.status !== "unconfirmed" && wsIdentity.projectKey === existing.projectKey) {
        identityHint = wsIdentity;
      }
    }

    const lifecycleWillChange =
      input.lifecycle !== undefined && input.lifecycle !== existing.lifecycle;
    const autoSyncEnabled = getProjectConfig(existing.projectKey).autoSyncMarkdown;
    const configuredTargetRes = lifecycleWillChange
      ? await resolveConfiguredTargetPath(existing.projectKey, identityHint)
      : autoSyncEnabled && existing.lifecycle === "persisted"
        ? await resolveConfiguredTargetPath(existing.projectKey, identityHint)
        : ({ status: "unconfirmed" } as const);

    // P1 #17: Refuse promoting to persisted if the configured export target is explicitly invalid/disallowed,
    // or if project root is unconfirmed and no historical export target exists yet.
    if (lifecycleWillChange && input.lifecycle === "persisted") {
      if (configuredTargetRes.status === "error") {
        return {
          ok: false as const,
          code: "validation" as const,
          message: configuredTargetRes.message,
        };
      }
      if (
        configuredTargetRes.status === "unconfirmed" &&
        store.getExportStatesForProject(existing.projectKey).length === 0
      ) {
        return {
          ok: false as const,
          code: "validation" as const,
          message:
            "尚未确认该项目的本地工作区根目录，无法首次沉淀导出；请先打开该项目对应的工作区后再沉淀。",
        };
      }
    }

    const configuredTarget =
      configuredTargetRes.status === "resolved" ? configuredTargetRes.targetPath : undefined;

    const updated = await store.updateTodo({
      id: input.id,
      expectedRevision: input.expectedRevision,
      title: input.title,
      status: input.status,
      progressNote: input.progressNote,
      nextSteps: input.nextSteps,
      lifecycle: input.lifecycle,
      tags: input.tags,
      removeAnchorAgentIds: input.removeAnchorAgentIds,
      ensureTargetPaths: configuredTarget ? [configuredTarget] : undefined,
    });

    if (!updated.ok) {
      return updated;
    }

    let exportResults: MarkdownExportResult[] | undefined;
    if (updated.pendingTargetPaths.length > 0) {
      if (autoSyncEnabled && (updated.lifecycleChanged || updated.todo.lifecycle === "persisted")) {
        await scheduleAutoExports(
          updated.todo.projectKey,
          updated.pendingTargetPaths,
          identityHint,
        );
      } else if (updated.lifecycleChanged) {
        exportResults = await triggerExportsForTargets(
          updated.todo.projectKey,
          updated.pendingTargetPaths,
          identityHint,
        );
      }
    }

    // P0 #7: Always bind the response todo to THIS transaction's committed business revision.
    // Reconcile only merges server-owned activity flags; never leak a later concurrent client's revision!
    const responseTodo = structuredClone(updated.todo);
    let latestStoreRevision = updated.storeRevision;
    if (
      existing.status === "done" &&
      updated.todo.status !== "done" &&
      updated.todo.anchors.length > 0
    ) {
      const reconciledRevision = await reconcileAgentAnchors(
        paseo,
        updated.todo.anchors.map((a) => a.agentId),
        { force: true },
      );
      if (reconciledRevision !== undefined) {
        latestStoreRevision = reconciledRevision;
        const freshAfterReconcile = store.getTodo(updated.todo.id);
        if (freshAfterReconcile) {
          for (const respAnchor of responseTodo.anchors) {
            const freshAnchor = freshAfterReconcile.anchors.find(
              (a) => a.agentId === respAnchor.agentId,
            );
            if (
              freshAnchor &&
              freshAnchor.syncedEpoch === respAnchor.syncedEpoch &&
              freshAnchor.syncedSeq === respAnchor.syncedSeq
            ) {
              respAnchor.hasUnsyncedActivity = freshAnchor.hasUnsyncedActivity;
              respAnchor.needsResync = freshAnchor.needsResync;
            }
          }
        }
      }
    }

    return {
      ok: true as const,
      todo: responseTodo,
      storeRevision: latestStoreRevision,
      ...(exportResults ? { exportResults } : {}),
    };
  });

  server.handle(todosMarkReadRpc, async (input, { paseo }) => {
    await initPromise;
    // R3-#2 / P1 #14: Execute live needsResync check, timeline head read, and baseline reset gate
    // atomically inside Store's serial mutationChain so concurrent rewinds/Hooks cannot be cleared
    // by a delayed ordinary mark-read request.
    return store.markAnchorRead({
      todoId: input.todoId,
      agentId: input.agentId,
      expectedSyncedEpoch: input.expectedSyncedEpoch,
      expectedSyncedSeq: input.expectedSyncedSeq,
      confirmBaselineReset: input.confirmBaselineReset === true,
      readHead: () => readTimelineHead(paseo, input.agentId),
    });
  });

  server.handle(todosDeleteRpc, async (input, { paseo }) => {
    await initPromise;
    await settingsReadyPromise;
    const existing = store.getTodo(input.id);
    if (!existing) {
      return { ok: false as const, code: "not_found" as const, message: `Todo "${input.id}" was not found.` };
    }

    let identityHint = identityCache.get(existing.projectKey);
    if (input.workspaceId) {
      const wsIdentity = await resolveIdentityFromRequest(paseo, { workspaceId: input.workspaceId });
      if (wsIdentity.status !== "unconfirmed" && wsIdentity.projectKey === existing.projectKey) {
        identityHint = wsIdentity;
      }
    }

    const configuredTargetRes =
      existing.lifecycle === "persisted"
        ? await resolveConfiguredTargetPath(existing.projectKey, identityHint)
        : ({ status: "unconfirmed" } as const);
    const configuredTarget =
      configuredTargetRes.status === "resolved" ? configuredTargetRes.targetPath : undefined;

    const deleted = await store.deleteTodo({
      id: input.id,
      expectedRevision: input.expectedRevision,
      ensureTargetPaths: configuredTarget ? [configuredTarget] : undefined,
    });

    if (!deleted.ok) {
      return deleted;
    }

    let exportResults: MarkdownExportResult[] = [];
    if (deleted.wasPersisted && deleted.pendingTargetPaths.length > 0) {
      if (getProjectConfig(deleted.deletedProjectKey).autoSyncMarkdown) {
        await scheduleAutoExports(
          deleted.deletedProjectKey,
          deleted.pendingTargetPaths,
          identityHint,
        );
      } else {
        exportResults = await triggerExportsForTargets(
          deleted.deletedProjectKey,
          deleted.pendingTargetPaths,
          identityHint,
        );
      }
    }

    return {
      ok: true as const,
      deletedId: deleted.deletedId,
      storeRevision: deleted.storeRevision,
      exportResults,
    };
  });

  server.handle(markdownExportRpc, async (input, { paseo }) => {
    await initPromise;
    await settingsReadyPromise;
    const cfg = getProjectConfig(input.projectKey);

    if (input.targetPath?.trim()) {
      let hintIdentity = identityCache.get(input.projectKey);
      if (input.workspaceId) {
        const wsIdentity = await resolveIdentityFromRequest(paseo, { workspaceId: input.workspaceId });
        if (wsIdentity.status !== "unconfirmed" && wsIdentity.projectKey === input.projectKey) {
          hintIdentity = wsIdentity;
        }
      } else if (input.workspaceRoot) {
        const probed = await resolveProjectIdentity(input.workspaceRoot);
        cacheIdentity(probed);
        if (probed.status !== "unconfirmed" && probed.projectKey === input.projectKey) {
          hintIdentity = probed;
        }
      }
      const spec = await deriveExportSpecForTarget(
        input.projectKey,
        input.targetPath.trim(),
        hintIdentity,
      );
      if (!spec) {
        return {
          ok: false as const,
          code: "unconfirmed_project" as const,
          projectKey: input.projectKey,
          targetPath: normalizePathForPlatform(input.targetPath.trim()),
          message: `Cannot locate workspace root for target "${input.targetPath.trim()}" to run export.`,
        };
      }
      return executeSingleExport({
        projectKey: input.projectKey,
        identity: spec.identity,
        markdownTarget: spec.markdownTarget,
        markdownPath: spec.markdownPath,
        confirmTakeover: input.confirmTakeover,
        expectedFileSha256: input.expectedFileSha256,
      });
    }

    const markdownTarget = input.markdownTarget ?? cfg.markdownTarget;
    const markdownPath = input.markdownPath ?? cfg.markdownPath;

    let identity: ProjectIdentity | undefined;
    if (input.workspaceId) {
      const wsIdentity = await resolveIdentityFromRequest(paseo, { workspaceId: input.workspaceId });
      if (wsIdentity.status === "unconfirmed") {
        return {
          ok: false as const,
          code: "unconfirmed_project" as const,
          projectKey: input.projectKey,
          message: wsIdentity.note || "Unable to resolve workspace identity for export.",
        };
      }
      if (wsIdentity.projectKey !== input.projectKey) {
        return {
          ok: false as const,
          code: "unconfirmed_project" as const,
          projectKey: input.projectKey,
          message: "Resolved workspace belongs to a different projectKey.",
        };
      }
      identity = wsIdentity;
    } else if (input.workspaceRoot) {
      const probed = await resolveProjectIdentity(input.workspaceRoot);
      cacheIdentity(probed);
      if (probed.status === "unconfirmed") {
        return {
          ok: false as const,
          code: "unconfirmed_project" as const,
          projectKey: input.projectKey,
          message: probed.note || "Unable to confirm project identity for export.",
        };
      }
      if (probed.projectKey !== input.projectKey) {
        return {
          ok: false as const,
          code: "unconfirmed_project" as const,
          projectKey: input.projectKey,
          message: "Specified workspaceRoot belongs to a different projectKey.",
        };
      }
      identity = probed;
    } else {
      identity = identityCache.get(input.projectKey);
    }

    if (!identity) {
      return {
        ok: false as const,
        code: "unconfirmed_project" as const,
        projectKey: input.projectKey,
        message: "Open a workspace for this project or supply workspaceRoot before exporting.",
      };
    }

    return executeSingleExport({
      projectKey: input.projectKey,
      identity,
      markdownTarget,
      markdownPath,
      confirmTakeover: input.confirmTakeover,
      expectedFileSha256: input.expectedFileSha256,
    });
  });

  const stopTurnHook = server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
    if (disposed) return;
    try {
      await initPromise;
      if (!store.hasUnfinishedTodoForAgent(agent.id)) return;
      await reconcileAgentAnchors(paseo, [agent.id], {
        force: true,
        outcomeKind: outcome.kind,
      });
    } catch (err) {
      console.error("[todoflow] agent.turn.after hook failed", {
        agentId: agent.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Stage 3 RPCs: Secrets, LLM connectivity test, immutable preview, draft/sync, atomic apply-diff.
  server.handle(secretsSetKeyRpc, async (input) => {
    await initPromise;
    const currentSettings = await getFreshSettings();
    if (!currentSettings || currentSettings.status !== "ready") {
      return {
        ok: false as const,
        code: "settings_invalid" as const,
        message: "配置状态无效或未就绪，请先修复并保存配置后再录入密钥。",
      };
    }
    // P0 #1: Verify settings revision and normalized baseUrl match what the user confirmed before binding key.
    if (currentSettings.revision !== input.expectedSettingsRevision) {
      return {
        ok: false as const,
        code: "settings_changed" as const,
        message: "配置版本已变化，拒绝绑定旧表单密钥；请先重新加载设置并确认目标地址后再录入。",
      };
    }
    const profile = currentSettings.values.llmProfiles.find((item) => item.id === input.profileId);
    if (!profile) {
      return {
        ok: false as const,
        code: "profile_missing" as const,
        message: `模型方案 "${input.profileId}" 尚未保存，请先保存该 Profile 后再录入密钥。`,
      };
    }
    const expectedUrlCheck = inspectTargetUrl(input.expectedBaseUrl);
    const currentUrlCheck = inspectTargetUrl(profile.baseUrl);
    if (
      !expectedUrlCheck.ok ||
      !currentUrlCheck.ok ||
      expectedUrlCheck.info.normalizedBaseUrl !== currentUrlCheck.info.normalizedBaseUrl
    ) {
      return {
        ok: false as const,
        code: "profile_changed" as const,
        message: "目标模型地址已发生变更，拒绝将密钥绑定到新地址；请刷新并确认最新地址后重新录入。",
      };
    }
    const result = await secretsStore.setKey({
      profileId: input.profileId,
      apiKey: input.apiKey,
      baseUrl: profile.baseUrl,
    });
    if (!result.ok) {
      return { ok: false as const, code: result.code, message: result.message };
    }
    return {
      ok: true as const,
      profileId: input.profileId,
      status: result.status,
    };
  });

  server.handle(secretsClearKeyRpc, async (input) => {
    await initPromise;
    const result = await secretsStore.clearKey(input.profileId);
    if (!result.ok) {
      return { ok: false as const, code: result.code, message: result.message };
    }
    return {
      ok: true as const,
      profileId: input.profileId,
      status: result.status,
    };
  });

  server.handle(secretsMaskStatusRpc, async (input) => {
    await initPromise;
    const currentSettings = await getFreshSettings();
    if (!currentSettings || currentSettings.status !== "ready") {
      return {
        ok: false as const,
        code: "settings_invalid" as const,
        message: "配置状态无效或未就绪，暂无法查询密钥状态。",
      };
    }
    const filterSet = input.profileIds ? new Set(input.profileIds) : null;
    const profiles = filterSet
      ? currentSettings.values.llmProfiles.filter((item) => filterSet.has(item.id))
      : currentSettings.values.llmProfiles;
    return secretsStore.getMaskStatuses(profiles, { includeOrphans: !filterSet });
  });

  server.handle(llmTestProfileRpc, async (input) => {
    await initPromise;
    const currentSettings = await getFreshSettings();
    if (!currentSettings || currentSettings.status !== "ready") {
      return {
        ok: false as const,
        code: "settings_invalid" as const,
        message: "配置状态无效或未就绪，无法测试模型连接。",
      };
    }
    const profile = currentSettings.values.llmProfiles.find((item) => item.id === input.profileId);
    if (!profile) {
      return {
        ok: false as const,
        code: "profile_missing" as const,
        message: `模型方案 "${input.profileId}" 不存在，请先保存后再测试。`,
      };
    }
    const secret = await secretsStore.resolveKeyForProfile(profile);
    if (!secret.ok) {
      return {
        ok: false as const,
        code: secret.code,
        message: secret.message,
      };
    }
    return testLlmProfile({
      profile,
      apiKey: secret.apiKey,
      fetchImpl: options?.fetchImpl,
    });
  });

  server.handle(aiPreviewContextRpc, async (input, { paseo }) => {
    await initPromise;

    const currentSettings = await getFreshSettings();
    const verifiedAgent = await verifyAgentOwnership(paseo, input.agentId);
    if (!verifiedAgent.ok) {
      return { ok: false as const, code: verifiedAgent.code, message: verifiedAgent.message };
    }

    const resolvedProjectKey = input.projectKey.trim() || verifiedAgent.identity.projectKey;
    if (resolvedProjectKey !== verifiedAgent.identity.projectKey) {
      return {
        ok: false as const,
        code: "agent_mismatch" as const,
        message: `会话 "${input.agentId}" 属于不同项目（${verifiedAgent.identity.projectName}）。`,
      };
    }

    const routed = resolveLlmProfileForProject({
      settings: currentSettings,
      identity: verifiedAgent.identity,
      projectKey: resolvedProjectKey,
      explicitProfileId: input.profileId,
    });
    if (!routed.ok) {
      return { ok: false as const, code: routed.code, message: routed.message };
    }

    const secret = await secretsStore.resolveKeyForProfile(routed.profile);
    if (!secret.ok) {
      return { ok: false as const, code: secret.code, message: secret.message };
    }

    let currentTodo;
    let targetAnchor;
    if (input.mode === "sync") {
      if (!input.todoId) {
        return {
          ok: false as const,
          code: "validation" as const,
          message: "同步模式必须提供 todoId。",
        };
      }
      currentTodo = store.getTodo(input.todoId);
      if (!currentTodo) {
        return {
          ok: false as const,
          code: "not_found" as const,
          message: `未找到任务 "${input.todoId}"。`,
        };
      }
      if (currentTodo.projectKey !== resolvedProjectKey) {
        return {
          ok: false as const,
          code: "agent_mismatch" as const,
          message: "目标任务与当前会话不属于同一项目。",
        };
      }
      targetAnchor = currentTodo.anchors.find((item) => item.agentId === verifiedAgent.agentId);
      if (!targetAnchor) {
        return {
          ok: false as const,
          code: "not_found" as const,
          message: `会话 "${verifiedAgent.agentId}" 未关联到该任务。`,
        };
      }
    }

    // Cloud/non-private profiles default to L1; loopback/private profiles default to L2.
    const effectiveContextLevel: ContextLevel =
      input.contextLevel ?? (routed.isLoopbackOrPrivateHost ? "L2" : "L1");

    // P1 #21: Measure exact fixed prompt shell (systemPrompt + card body + framing) before allocating L1/L2 budgets.
    const baselinePrompt =
      input.mode === "new"
        ? buildNewTodoPrompt({
            projectName: verifiedAgent.identity.projectName,
            turns: [],
            truncatedOlderHistory: false,
            oversizedFirstTurn: false,
            remainingTurnCount: 0,
          })
        : buildSyncDiffPrompt({
            projectName: verifiedAgent.identity.projectName,
            currentTodo: {
              title: currentTodo!.title,
              status: currentTodo!.status,
              progressNote: currentTodo!.progressNote,
              nextSteps: currentTodo!.nextSteps,
            },
            turns: [],
            truncatedOlderHistory: false,
            oversizedFirstTurn: false,
            remainingTurnCount: 0,
          });
    const fixedPromptChars = baselinePrompt.systemPrompt.length + baselinePrompt.userPrompt.length;
    const budgets = computeContextBudgets(
      routed.profile.maxInputChars,
      effectiveContextLevel,
      currentTodo,
      fixedPromptChars,
    );
    if (budgets.overBudget) {
      return {
        ok: false as const,
        code: "validation" as const,
        message: `固定提示词与当前任务卡片正文（${fixedPromptChars} 字符）已接近或超过模型方案 maxInputChars（${routed.profile.maxInputChars}），无法安全装配对话上下文；请精简卡片内容或调大 maxInputChars。`,
      };
    }
    const collectMode =
      input.mode === "sync" && targetAnchor?.syncedEpoch ? "incremental" : "initial";
    // A sync without a baseline also uses initial collection, but must not skip unsynced turns.
    const historyScope = input.mode === "new" ? input.historyScope ?? "recent" : undefined;

    let collected;
    try {
      collected = await collectIncrementalTurns(paseo, verifiedAgent.agentId, {
        mode: collectMode,
        charBudget: budgets.l1CharBudget,
        ...(historyScope === "recent" ? { maxTurns: RECENT_TURN_LIMIT } : {}),
        currentSegmentOnly: historyScope === "segment",
        ...(collectMode === "incremental" && targetAnchor
          ? {
              syncedEpoch: targetAnchor.syncedEpoch,
              syncedSeq: targetAnchor.syncedSeq,
            }
          : {}),
      });
    } catch (error) {
      return {
        ok: false as const,
        code: "range_invalidated" as const,
        message: `采集对话上下文失败：${error instanceof Error ? error.message : String(error)}`,
      };
    }

    if (collected.status === "needs_resync") {
      return {
        ok: false as const,
        code: "needs_resync" as const,
        message: `对话历史已重置或发生回退（${collected.reason}），请先在卡片上「确认基线」后再进行增量同步。`,
      };
    }

    if (collected.turns.length === 0) {
      return {
        ok: false as const,
        code: "no_new_turns" as const,
        message:
          input.mode === "sync"
            ? "当前没有新的可读对话轮次可供同步。"
            : "所选范围内暂无可读对话，请切换范围或稍后重试。",
      };
    }

    // P1 #21: Dynamically trim turns if per-turn "[Turn N | seq A-B]" headers push the assembled
    // prompt past maxInputChars, instead of rejecting multi-turn syncs that fit fewer complete turns.
    let selectedTurns = [...collected.turns];
    let extraRemainingTurns = 0;
    let extraTruncatedOlder = false;
    let effectiveOversizedFirstTurn = collected.oversizedFirstTurn;
    let effectiveOversizedTurnEndSeq = collected.oversizedTurnEndSeq;

    const assemblePrompt = (
      turnsToRender: typeof selectedTurns,
      meta: {
        truncatedOlderHistory: boolean;
        oversizedFirstTurn: boolean;
        remainingTurnCount: number;
      },
      l2Text?: string,
    ) =>
      input.mode === "new"
        ? buildNewTodoPrompt({
            projectName: verifiedAgent.identity.projectName,
            turns: turnsToRender,
            ...(l2Text ? { projectContextText: l2Text } : {}),
            truncatedOlderHistory: meta.truncatedOlderHistory,
            oversizedFirstTurn: meta.oversizedFirstTurn,
            remainingTurnCount: meta.remainingTurnCount,
          })
        : buildSyncDiffPrompt({
            projectName: verifiedAgent.identity.projectName,
            currentTodo: {
              title: currentTodo!.title,
              status: currentTodo!.status,
              progressNote: currentTodo!.progressNote,
              nextSteps: currentTodo!.nextSteps,
            },
            turns: turnsToRender,
            ...(l2Text ? { projectContextText: l2Text } : {}),
            truncatedOlderHistory: meta.truncatedOlderHistory,
            oversizedFirstTurn: meta.oversizedFirstTurn,
            remainingTurnCount: meta.remainingTurnCount,
          });

    const getPromptMeta = () => ({
      truncatedOlderHistory: collected.truncatedOlderHistory || extraTruncatedOlder,
      oversizedFirstTurn: effectiveOversizedFirstTurn,
      remainingTurnCount: collected.remainingTurnCount + extraRemainingTurns,
    });

    let l1OnlyBuilt = assemblePrompt(selectedTurns, getPromptMeta(), undefined);
    let l1OnlyTotalChars = l1OnlyBuilt.systemPrompt.length + l1OnlyBuilt.userPrompt.length;

    while (l1OnlyTotalChars > routed.profile.maxInputChars && selectedTurns.length > 1) {
      if (collectMode === "incremental") {
        selectedTurns.pop();
        extraRemainingTurns += 1;
      } else {
        selectedTurns.shift();
        extraTruncatedOlder = true;
      }
      l1OnlyBuilt = assemblePrompt(selectedTurns, getPromptMeta(), undefined);
      l1OnlyTotalChars = l1OnlyBuilt.systemPrompt.length + l1OnlyBuilt.userPrompt.length;
    }

    if (l1OnlyTotalChars > routed.profile.maxInputChars && selectedTurns.length === 1) {
      const excess = l1OnlyTotalChars - routed.profile.maxInputChars;
      const single = selectedTurns[0];
      const keepChars = single.text.length - excess - 24;
      if (keepChars >= 100) {
        const suffix = "\n…[单轮超长已截断]";
        const trimmedText = `${single.text.slice(0, Math.max(1, keepChars - suffix.length))}${suffix}`;
        selectedTurns = [{ ...single, text: trimmedText, charCount: trimmedText.length }];
        effectiveOversizedFirstTurn = true;
        if (effectiveOversizedTurnEndSeq === undefined && !collected.oversizedFirstTurn) {
          effectiveOversizedTurnEndSeq = single.seqEnd;
        }
        l1OnlyBuilt = assemblePrompt(selectedTurns, getPromptMeta(), undefined);
        l1OnlyTotalChars = l1OnlyBuilt.systemPrompt.length + l1OnlyBuilt.userPrompt.length;
      }
    }

    if (l1OnlyTotalChars > routed.profile.maxInputChars) {
      return {
        ok: false as const,
        code: "validation" as const,
        message: `组装后的提示词总长（${l1OnlyTotalChars} 字符）超过模型方案 maxInputChars（${routed.profile.maxInputChars}），请精简任务卡片或调大 maxInputChars。`,
      };
    }

    const promptMeta = getPromptMeta();
    const effectiveCapturedFromSeq = selectedTurns[0]?.seqStart ?? collected.capturedFromSeq;
    const effectiveCapturedUpToSeq =
      selectedTurns[selectedTurns.length - 1]?.seqEnd ?? collected.capturedUpToSeq;
    const effectiveFullyConsumed =
      collected.fullyConsumed &&
      extraRemainingTurns === 0 &&
      !extraTruncatedOlder &&
      !effectiveOversizedFirstTurn;

    const remainingForL2 = Math.min(
      budgets.l2CharBudget,
      Math.max(0, routed.profile.maxInputChars - l1OnlyTotalChars - 40),
    );
    let l2Context =
      effectiveContextLevel === "L2" && remainingForL2 > 80
        ? await collectL2ProjectContext({
            identity: verifiedAgent.identity,
            store,
            projectKey: resolvedProjectKey,
            currentTodoId: currentTodo?.id,
            maxChars: remainingForL2,
          })
        : null;

    let built = l2Context?.text
      ? assemblePrompt(selectedTurns, promptMeta, l2Context.text)
      : l1OnlyBuilt;
    let totalContextChars = built.systemPrompt.length + built.userPrompt.length;
    if (totalContextChars > routed.profile.maxInputChars && l2Context) {
      l2Context = null;
      built = l1OnlyBuilt;
      totalContextChars = l1OnlyTotalChars;
    }

    const snapshot = contextRegistry.createPreview({
      mode: input.mode,
      projectKey: resolvedProjectKey,
      workspaceRoot: verifiedAgent.identity.workspaceRoot,
      workspaceIdentity: verifiedAgent.identity,
      ...(currentTodo ? { todoId: currentTodo.id, baseRevision: currentTodo.revision } : {}),
      anchorAgentId: verifiedAgent.agentId,
      ...(targetAnchor?.syncedEpoch !== undefined
        ? { expectedSyncedEpoch: targetAnchor.syncedEpoch }
        : {}),
      ...(targetAnchor?.syncedSeq !== undefined
        ? { expectedSyncedSeq: targetAnchor.syncedSeq }
        : {}),
      profileId: routed.profile.id,
      profileName: routed.profile.name,
      profileSnapshot: {
        id: routed.profile.id,
        protocol: routed.profile.protocol,
        model: routed.profile.model,
        apiKeyRef: routed.profile.apiKeyRef,
        baseUrl: routed.profile.baseUrl,
        ...(routed.profile.temperature !== undefined
          ? { temperature: routed.profile.temperature }
          : {}),
        maxOutputTokens: routed.profile.maxOutputTokens,
        timeoutMs: routed.profile.timeoutMs,
        maxInputChars: routed.profile.maxInputChars,
      },
      settingsRevision: routed.settingsRevision,
      protocol: routed.profile.protocol,
      resolvedTargetUrl: routed.resolvedTargetUrl,
      resolvedTargetHost: routed.resolvedTargetHost,
      isLoopbackOrPrivateHost: routed.isLoopbackOrPrivateHost,
      model: routed.profile.model,
      contextLevel: effectiveContextLevel,
      ...(l2Context ? { l2Modules: l2Context.modules } : {}),
      includedPersistedTodoIds: l2Context ? l2Context.includedPersistedTodoIds : [],
      secretToken: secret.secretToken,
      systemPrompt: built.systemPrompt,
      userPrompt: built.userPrompt,
      capturedEpoch: collected.capturedEpoch,
      ...(effectiveCapturedFromSeq !== undefined
        ? { capturedFromSeq: effectiveCapturedFromSeq }
        : {}),
      ...(effectiveCapturedUpToSeq !== undefined
        ? { capturedUpToSeq: effectiveCapturedUpToSeq }
        : {}),
      turnCount: selectedTurns.length,
      remainingTurnCount: promptMeta.remainingTurnCount,
      hasMorePages: collected.hasMorePages,
      truncatedOlderHistory: promptMeta.truncatedOlderHistory,
      oversizedFirstTurn: effectiveOversizedFirstTurn,
      ...(effectiveOversizedTurnEndSeq !== undefined
        ? { oversizedTurnEndSeq: effectiveOversizedTurnEndSeq }
        : {}),
      fullyConsumed: effectiveFullyConsumed,
      totalChars: totalContextChars,
    });

    return {
      ok: true as const,
      previewId: snapshot.previewId,
      expiresAt: snapshot.expiresAt,
      mode: snapshot.mode,
      projectKey: snapshot.projectKey,
      workspaceRoot: snapshot.workspaceRoot,
      ...(snapshot.todoId !== undefined ? { todoId: snapshot.todoId } : {}),
      ...(snapshot.baseRevision !== undefined ? { baseRevision: snapshot.baseRevision } : {}),
      anchorAgentId: snapshot.anchorAgentId,
      ...(snapshot.expectedSyncedEpoch !== undefined
        ? { expectedSyncedEpoch: snapshot.expectedSyncedEpoch }
        : {}),
      ...(snapshot.expectedSyncedSeq !== undefined
        ? { expectedSyncedSeq: snapshot.expectedSyncedSeq }
        : {}),
      profileId: snapshot.profileId,
      profileName: snapshot.profileName,
      settingsRevision: snapshot.settingsRevision,
      protocol: snapshot.protocol,
      resolvedTargetUrl: snapshot.resolvedTargetUrl,
      resolvedTargetHost: snapshot.resolvedTargetHost,
      isLoopbackOrPrivateHost: snapshot.isLoopbackOrPrivateHost,
      model: snapshot.model,
      contextLevel: snapshot.contextLevel,
      ...(historyScope ? { historyScope } : {}),
      ...(snapshot.l2Modules ? { l2Modules: [...snapshot.l2Modules] } : {}),
      includedPersistedTodoIds: [...snapshot.includedPersistedTodoIds],
      systemPrompt: snapshot.systemPrompt,
      previewText: snapshot.userPrompt,
      capturedEpoch: snapshot.capturedEpoch,
      ...(snapshot.capturedFromSeq !== undefined
        ? { capturedFromSeq: snapshot.capturedFromSeq }
        : {}),
      ...(snapshot.capturedUpToSeq !== undefined
        ? { capturedUpToSeq: snapshot.capturedUpToSeq }
        : {}),
      turnCount: snapshot.turnCount,
      remainingTurnCount: snapshot.remainingTurnCount,
      hasMorePages: snapshot.hasMorePages,
      truncatedOlderHistory: snapshot.truncatedOlderHistory,
      oversizedFirstTurn: snapshot.oversizedFirstTurn,
      ...(snapshot.oversizedTurnEndSeq !== undefined
        ? { oversizedTurnEndSeq: snapshot.oversizedTurnEndSeq }
        : {}),
      fullyConsumed: snapshot.fullyConsumed,
      totalChars: snapshot.totalChars,
    };
  });

  server.handle(aiDraftNewRpc, async (input, { paseo }) => {
    await initPromise;
    const currentSettings = await getFreshSettings();
    const validated = await contextRegistry.validatePreviewBeforeSend({
      previewId: input.previewId,
      expectedMode: "new",
      settings: currentSettings,
      getLatestSettings: () => latestSettings,
      getFreshSettings,
      secrets: secretsStore,
      store,
      paseo,
      consume: true,
    });
    if (!validated.ok) {
      return { ok: false as const, code: validated.code, message: validated.message };
    }

    const llmResult = await callLlmNewTodo({
      profile: validated.profile,
      apiKey: validated.apiKey,
      systemPrompt: validated.preview.systemPrompt,
      userPrompt: validated.preview.userPrompt,
      fetchImpl: options?.fetchImpl,
    });
    if (!llmResult.ok) {
      return { ok: false as const, code: llmResult.code, message: llmResult.message };
    }

    const draft = contextRegistry.createDraft({
      mode: "new",
      projectKey: validated.preview.projectKey,
      workspaceIdentity: validated.preview.workspaceIdentity,
      anchorAgentId: validated.preview.anchorAgentId,
      capturedEpoch: validated.preview.capturedEpoch,
      ...(validated.preview.capturedFromSeq !== undefined
        ? { capturedFromSeq: validated.preview.capturedFromSeq }
        : {}),
      ...(validated.preview.capturedUpToSeq !== undefined
        ? { capturedUpToSeq: validated.preview.capturedUpToSeq }
        : {}),
      oversizedFirstTurn: validated.preview.oversizedFirstTurn,
      ...(validated.preview.oversizedTurnEndSeq !== undefined
        ? { oversizedTurnEndSeq: validated.preview.oversizedTurnEndSeq }
        : {}),
      fullyConsumed: validated.preview.fullyConsumed,
      modelOutput: llmResult.data,
    });

    return {
      ok: true as const,
      draftId: draft.draftId,
      expiresAt: draft.expiresAt,
      previewId: validated.preview.previewId,
      projectKey: draft.projectKey,
      anchorAgentId: draft.anchorAgentId,
      model: validated.preview.model,
      targetHost: llmResult.targetHost,
      capturedEpoch: draft.capturedEpoch,
      ...(draft.capturedFromSeq !== undefined ? { capturedFromSeq: draft.capturedFromSeq } : {}),
      ...(draft.capturedUpToSeq !== undefined ? { capturedUpToSeq: draft.capturedUpToSeq } : {}),
      oversizedFirstTurn: draft.oversizedFirstTurn,
      ...(draft.oversizedTurnEndSeq !== undefined
        ? { oversizedTurnEndSeq: draft.oversizedTurnEndSeq }
        : {}),
      fullyConsumed: draft.fullyConsumed,
      remainingTurnCount: validated.preview.remainingTurnCount,
      hasMorePages: validated.preview.hasMorePages,
      truncatedOlderHistory: validated.preview.truncatedOlderHistory,
      draft: llmResult.data,
    };
  });

  server.handle(aiSyncDiffRpc, async (input, { paseo }) => {
    await initPromise;
    const currentSettings = await getFreshSettings();
    const validated = await contextRegistry.validatePreviewBeforeSend({
      previewId: input.previewId,
      expectedMode: "sync",
      settings: currentSettings,
      getLatestSettings: () => latestSettings,
      getFreshSettings,
      secrets: secretsStore,
      store,
      paseo,
      consume: true,
    });
    if (!validated.ok) {
      return { ok: false as const, code: validated.code, message: validated.message };
    }

    const currentTodo = validated.currentTodo!;

    const llmResult = await callLlmSyncDiff({
      profile: validated.profile,
      apiKey: validated.apiKey,
      systemPrompt: validated.preview.systemPrompt,
      userPrompt: validated.preview.userPrompt,
      fetchImpl: options?.fetchImpl,
    });
    if (!llmResult.ok) {
      return { ok: false as const, code: llmResult.code, message: llmResult.message };
    }

    const stepCheck = validateSyncOutputCompleteStepIds(llmResult.data, currentTodo);
    if (!stepCheck.ok) {
      return { ok: false as const, code: stepCheck.code, message: stepCheck.message };
    }

    const draft = contextRegistry.createDraft({
      mode: "sync",
      projectKey: validated.preview.projectKey,
      workspaceIdentity: validated.preview.workspaceIdentity,
      todoId: currentTodo.id,
      baseRevision: validated.preview.baseRevision!,
      anchorAgentId: validated.preview.anchorAgentId,
      ...(validated.preview.expectedSyncedEpoch !== undefined
        ? { expectedSyncedEpoch: validated.preview.expectedSyncedEpoch }
        : {}),
      ...(validated.preview.expectedSyncedSeq !== undefined
        ? { expectedSyncedSeq: validated.preview.expectedSyncedSeq }
        : {}),
      capturedEpoch: validated.preview.capturedEpoch,
      ...(validated.preview.capturedFromSeq !== undefined
        ? { capturedFromSeq: validated.preview.capturedFromSeq }
        : {}),
      ...(validated.preview.capturedUpToSeq !== undefined
        ? { capturedUpToSeq: validated.preview.capturedUpToSeq }
        : {}),
      oversizedFirstTurn: validated.preview.oversizedFirstTurn,
      ...(validated.preview.oversizedTurnEndSeq !== undefined
        ? { oversizedTurnEndSeq: validated.preview.oversizedTurnEndSeq }
        : {}),
      fullyConsumed: validated.preview.fullyConsumed,
      modelOutput: llmResult.data,
    });

    return {
      ok: true as const,
      draftId: draft.draftId,
      expiresAt: draft.expiresAt,
      previewId: validated.preview.previewId,
      projectKey: draft.projectKey,
      todoId: currentTodo.id,
      baseRevision: validated.preview.baseRevision!,
      anchorAgentId: draft.anchorAgentId,
      ...(draft.expectedSyncedEpoch !== undefined
        ? { expectedSyncedEpoch: draft.expectedSyncedEpoch }
        : {}),
      ...(draft.expectedSyncedSeq !== undefined
        ? { expectedSyncedSeq: draft.expectedSyncedSeq }
        : {}),
      model: validated.preview.model,
      targetHost: llmResult.targetHost,
      capturedEpoch: draft.capturedEpoch,
      ...(draft.capturedFromSeq !== undefined ? { capturedFromSeq: draft.capturedFromSeq } : {}),
      ...(draft.capturedUpToSeq !== undefined ? { capturedUpToSeq: draft.capturedUpToSeq } : {}),
      oversizedFirstTurn: draft.oversizedFirstTurn,
      ...(draft.oversizedTurnEndSeq !== undefined
        ? { oversizedTurnEndSeq: draft.oversizedTurnEndSeq }
        : {}),
      fullyConsumed: draft.fullyConsumed,
      remainingTurnCount: validated.preview.remainingTurnCount,
      hasMorePages: validated.preview.hasMorePages,
      truncatedOlderHistory: validated.preview.truncatedOlderHistory,
      currentTodo: {
        title: currentTodo.title,
        status: currentTodo.status,
        progressNote: currentTodo.progressNote,
        nextSteps: currentTodo.nextSteps,
      },
      diff: llmResult.data,
    };
  });

  server.handle(aiApplyDiffRpc, async (input, { paseo }) => {
    await initPromise;
    await settingsReadyPromise;
    const claimed = contextRegistry.claimDraft(input.draftId);
    if (!claimed.ok) {
      return {
        ok: false as const,
        code: claimed.code,
        message: claimed.message,
      };
    }
    if (claimed.draft.mode !== "sync") {
      contextRegistry.releaseDraftClaim(input.draftId);
      return {
        ok: false as const,
        code: "draft_invalid" as const,
        message: "增量 Diff 草稿类型不匹配，请重新生成。",
      };
    }
    const draft = claimed.draft;
    let draftDeleted = false;

    try {
      if (
        draft.todoId !== input.todoId ||
        draft.baseRevision !== input.baseRevision ||
        draft.anchorAgentId !== input.agentId
      ) {
        return {
          ok: false as const,
          code: "conflict" as const,
          message: "提交参数与服务端草稿绑定信息不一致，已拒绝应用。",
        };
      }

      if (
        (input.expectedSyncedEpoch !== undefined &&
          input.expectedSyncedEpoch !== draft.expectedSyncedEpoch) ||
        (input.expectedSyncedSeq !== undefined &&
          input.expectedSyncedSeq !== draft.expectedSyncedSeq)
      ) {
        return {
          ok: false as const,
          code: "conflict" as const,
          message: "预期游标与服务端草稿绑定基线不一致，已拒绝应用。",
        };
      }

      const allowedCompleteIds = new Set(draft.modelOutput.completeStepIds);
      for (const stepId of input.acceptCompleteStepIds) {
        if (!allowedCompleteIds.has(stepId)) {
          return {
            ok: false as const,
            code: "validation" as const,
            message: `步骤 ID "${stepId}" 不在当前 AI Diff 建议列表中。`,
          };
        }
      }

      if (!isMultisetSubset(input.acceptNewSteps, draft.modelOutput.newSteps)) {
        return {
          ok: false as const,
          code: "validation" as const,
          message: "提交的新增步骤不在当前 AI Diff 建议列表中。",
        };
      }

      // P1 #15: Derive auto-sync target strictly from the draft's bound workspaceIdentity,
      // never from mutable project-wide identityCache (which another client's worktree could overwrite).
      const existingBeforeApply = store.getTodo(draft.todoId);
      const autoSyncForProject = getProjectConfig(draft.projectKey).autoSyncMarkdown;
      const ensureTargetForApply =
        existingBeforeApply?.lifecycle === "persisted" && autoSyncForProject
          ? await resolveCurrentAutoSyncTarget(draft.projectKey, draft.workspaceIdentity)
          : undefined;

      // P1 #11: Perform real-time timeline range check inside Store's serial commit critical section.
      const applied = await store.applyAiDiff({
        todoId: draft.todoId,
        baseRevision: draft.baseRevision,
        agentId: draft.anchorAgentId,
        expectedSyncedEpoch: draft.expectedSyncedEpoch,
        expectedSyncedSeq: draft.expectedSyncedSeq,
        capturedEpoch: draft.capturedEpoch,
        capturedUpToSeq: draft.capturedUpToSeq,
        oversizedFirstTurn: draft.oversizedFirstTurn,
        oversizedTurnEndSeq: draft.oversizedTurnEndSeq,
        skipOversizedTurn: input.skipOversizedTurn,
        deferCursorAdvance: input.deferCursorAdvance,
        suggestedTitle: draft.modelOutput.suggestedTitle,
        suggestedStatus: draft.modelOutput.suggestedStatus,
        progressNote: draft.modelOutput.progressNote,
        acceptTitle: input.acceptTitle,
        acceptStatus: input.acceptStatus,
        acceptProgressNote: input.acceptProgressNote,
        acceptCompleteStepIds: input.acceptCompleteStepIds,
        acceptNewSteps: input.acceptNewSteps,
        verifyHistory: async () => {
          let head;
          try {
            head = await readTimelineHead(paseo, draft.anchorAgentId);
          } catch (error) {
            return {
              ok: false as const,
              code: "range_invalidated" as const,
              message: `提交前校验对话历史失败：${error instanceof Error ? error.message : String(error)}`,
            };
          }
          const rangeCheck = validateCapturedRangeOrEpoch(draft, head);
          if (!rangeCheck.valid) {
            return {
              ok: false as const,
              code: "range_invalidated" as const,
              message: `草稿依赖的历史区间已失效（${rangeCheck.reason ?? "history_invalidated"}），已拒绝提交，请重新同步。`,
            };
          }
          return { ok: true as const, latestHead: head };
        },
        ...(ensureTargetForApply ? { ensureTargetPaths: [ensureTargetForApply] } : {}),
      });

      if (!applied.ok) {
        if (
          applied.code === "conflict" ||
          applied.code === "not_found" ||
          applied.code === "range_invalidated"
        ) {
          contextRegistry.deleteDraft(draft.draftId);
          draftDeleted = true;
        }
        return {
          ok: false as const,
          code: applied.code,
          message: applied.message,
          ...(applied.currentRevision !== undefined
            ? { currentRevision: applied.currentRevision }
            : {}),
          ...(applied.currentSyncedEpoch !== undefined
            ? { currentSyncedEpoch: applied.currentSyncedEpoch }
            : {}),
          ...(applied.currentSyncedSeq !== undefined
            ? { currentSyncedSeq: applied.currentSyncedSeq }
            : {}),
        };
      }

      contextRegistry.deleteDraft(draft.draftId);
      draftDeleted = true;
      if (
        applied.businessChanged &&
        applied.todo.lifecycle === "persisted" &&
        applied.pendingTargetPaths.length > 0 &&
        autoSyncForProject
      ) {
        await scheduleAutoExports(
          draft.projectKey,
          applied.pendingTargetPaths,
          draft.workspaceIdentity,
        );
      }

      return {
        ok: true as const,
        todo: applied.todo,
        storeRevision: applied.storeRevision,
        cursorAdvanced: applied.cursorAdvanced,
        ...(applied.syncedEpoch !== undefined ? { syncedEpoch: applied.syncedEpoch } : {}),
        ...(applied.syncedSeq !== undefined ? { syncedSeq: applied.syncedSeq } : {}),
        hasUnsyncedActivity: applied.hasUnsyncedActivity,
      };
    } finally {
      if (!draftDeleted) {
        contextRegistry.releaseDraftClaim(draft.draftId);
      }
    }
  });

  return async () => {
    disposed = true;
    for (const pending of pendingAutoExports.values()) {
      clearTimeout(pending.timer);
    }
    pendingAutoExports.clear();
    stopTurnHook();
    stopSettings();
    contextRegistry.clear();
    secretsStore.clearMemoryCache();
  };
}
