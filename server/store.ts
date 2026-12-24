import crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { StoreHealth, TodosWatchEvent } from "../shared/contracts";
import {
  todoStoreFileSchema,
  type PlanStep,
  type ProjectExportState,
  type ProjectTodo,
  type TodoLifecycle,
  type TodoStatus,
  type TodoStoreFile,
} from "../shared/schema";
import { computeDesiredSetHash } from "./md-export";
import { makeExportKey, normalizePathForPlatform } from "./paths";

import {
  evaluateAnchorTimelineState,
  type TimelineHeadSnapshot,
} from "./timeline";

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

export interface TodoStoreOptions {
  dataDir: string;
  now?: () => string;
  // Optional seam used by tests to deterministically simulate disk write failures.
  writeAtomic?: (filePath: string, content: string) => Promise<void>;
}

export interface CreateTodoStoreInput {
  projectKey: string;
  projectName: string;
  title: string;
  status?: TodoStatus;
  progressNote?: string;
  nextSteps?: PlanStep[];
  lifecycle?: TodoLifecycle;
  tags?: string[];
  anchor?: {
    agentId: string;
    workspaceId?: string;
    serverId?: string;
    chatTitle?: string;
    note?: string;
    syncedEpoch?: string;
    syncedSeq?: number;
    hasUnsyncedActivity?: boolean;
    needsResync?: boolean;
  };
  ensureTargetPaths?: readonly string[];
  beforeCommit?: () => Promise<
    | {
        ok: true;
        anchorCursor?: {
          syncedEpoch?: string;
          syncedSeq?: number;
          hasUnsyncedActivity?: boolean;
          needsResync?: boolean;
        };
      }
    | { ok: false; code: "range_invalidated"; message: string }
  >;
}

export interface LinkAgentStoreInput {
  todoId: string;
  expectedRevision: number;
  agentId: string;
  workspaceId?: string;
  serverId?: string;
  chatTitle?: string;
  appendNote?: string;
  syncedEpoch?: string;
  syncedSeq?: number;
  ensureTargetPaths?: readonly string[];
}

export interface AnchorActivityUpdate {
  todoId: string;
  agentId: string;
  expectedSyncedEpoch?: string;
  expectedSyncedSeq?: number;
  hasUnsyncedActivity: boolean;
  needsResync: boolean;
}

export interface MarkAnchorReadInput {
  todoId: string;
  agentId: string;
  expectedSyncedEpoch?: string;
  expectedSyncedSeq?: number;
  targetEpoch?: string;
  targetSeq?: number;
  confirmBaselineReset?: boolean;
  /** Optional transactional timeline head reader executed inside mutationChain. */
  readHead?: () => Promise<TimelineHeadSnapshot>;
  /** Only set true by server when history was verified invalid (epoch replacement / rewind / truncation). */
  allowBaselineReset?: boolean;
}

export type MarkAnchorReadResult =
  | {
      ok: true;
      storeRevision: number;
      todo: ProjectTodo;
      syncedEpoch?: string;
      syncedSeq?: number;
    }
  | {
      ok: false;
      code: "conflict" | "not_found" | "readonly" | "validation";
      message: string;
      currentSyncedEpoch?: string;
      currentSyncedSeq?: number;
    };

export interface UpdateTodoStoreInput {
  id: string;
  expectedRevision: number;
  title?: string;
  status?: TodoStatus;
  progressNote?: string;
  nextSteps?: PlanStep[];
  lifecycle?: TodoLifecycle;
  tags?: string[];
  removeAnchorAgentIds?: string[];
  ensureTargetPaths?: readonly string[];
}

export interface DeleteTodoStoreInput {
  id: string;
  expectedRevision: number;
  ensureTargetPaths?: readonly string[];
}

export interface RecordExportResultInput {
  projectKey: string;
  targetPath: string;
  ok: boolean;
  desiredSetHash?: string;
  exportedSetHash?: string;
  error?: string;
}

export interface ApplyAiDiffStoreInput {
  todoId: string;
  baseRevision: number;
  agentId: string;
  expectedSyncedEpoch?: string;
  expectedSyncedSeq?: number;
  capturedEpoch: string;
  capturedUpToSeq?: number;
  oversizedFirstTurn: boolean;
  oversizedTurnEndSeq?: number;
  skipOversizedTurn: boolean;
  deferCursorAdvance: boolean;
  suggestedTitle?: string;
  suggestedStatus?: TodoStatus;
  progressNote?: string;
  acceptTitle: boolean;
  acceptStatus: boolean;
  acceptProgressNote: boolean;
  acceptCompleteStepIds: readonly string[];
  acceptNewSteps: readonly string[];
  latestHead?: TimelineHeadSnapshot;
  verifyHistory?: () => Promise<
    | { ok: true; latestHead: TimelineHeadSnapshot }
    | { ok: false; code: "range_invalidated"; message: string }
  >;
  ensureTargetPaths?: readonly string[];
}

export type ApplyAiDiffStoreResult =
  | {
      ok: true;
      storeRevision: number;
      todo: ProjectTodo;
      cursorAdvanced: boolean;
      businessChanged: boolean;
      pendingTargetPaths: string[];
      syncedEpoch?: string;
      syncedSeq?: number;
      hasUnsyncedActivity: boolean;
    }
  | {
      ok: false;
      code: "conflict" | "not_found" | "readonly" | "validation" | "range_invalidated";
      message: string;
      currentRevision?: number;
      currentSyncedEpoch?: string;
      currentSyncedSeq?: number;
    };

export type StoreMutationResult<T> =
  | ({ ok: true; storeRevision: number } & T)
  | {
      ok: false;
      code: "conflict" | "not_found" | "readonly" | "validation" | "duplicate_anchor" | "range_invalidated";
      message: string;
      currentRevision?: number;
    };

function emptyStore(): TodoStoreFile {
  return {
    schemaVersion: 1,
    storeRevision: 0,
    todos: [],
    projectExports: {},
  };
}

export async function defaultAtomicWriteFile(filePath: string, content: string): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const base = path.basename(filePath);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`);
  let renamed = false;
  try {
    const flags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY;
    const handle = await fs.open(tmpPath, flags, 0o600);
    try {
      await handle.writeFile(content, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmpPath, filePath);
    renamed = true;
  } finally {
    if (!renamed) {
      await fs.unlink(tmpPath).catch(() => undefined);
    }
  }
}

async function writeCorruptBackupOnce(dataDir: string, rawBytes: Buffer): Promise<string> {
  const hash12 = crypto.createHash("sha256").update(rawBytes).digest("hex").slice(0, 12);
  const backupPath = path.join(dataDir, `todos.json.corrupt.${hash12}.bak`);
  const flags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY;
  try {
    const handle = await fs.open(backupPath, flags, 0o600);
    try {
      await handle.writeFile(rawBytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code !== "EEXIST") {
      throw error;
    }
  }
  return backupPath;
}

export class TodoStore {
  readonly dataDir: string;
  readonly storePath: string;
  private readonly now: () => string;
  private readonly writeAtomic: (filePath: string, content: string) => Promise<void>;

  private state: TodoStoreFile = emptyStore();
  private health: StoreHealth;
  private readOnly = false;
  private initialized = false;
  private mutationChain: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<(event: TodosWatchEvent) => void>();
  private unfinishedAgentIndex = new Map<string, Set<string>>();

  constructor(options: TodoStoreOptions) {
    this.dataDir = path.resolve(options.dataDir);
    this.storePath = path.join(this.dataDir, "todos.json");
    this.now = options.now ?? (() => new Date().toISOString());
    this.writeAtomic = options.writeAtomic ?? defaultAtomicWriteFile;
    this.health = { status: "ok", dataDir: this.dataDir };
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.mutationChain.then(task, task);
    // Isolate failures so one rejected operation never poisons subsequent queued writes.
    this.mutationChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async init(): Promise<StoreHealth> {
    return this.enqueue(async () => {
      if (this.initialized) {
        return structuredClone(this.health);
      }

      let rawBytes: Buffer;
      try {
        rawBytes = await fs.readFile(this.storePath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code;
        if (code === "ENOENT") {
          this.state = emptyStore();
          this.readOnly = false;
          this.health = { status: "ok", dataDir: this.dataDir };
          this.initialized = true;
          return structuredClone(this.health);
        }
        const message = `Failed to read todos.json (${code ?? "IO"}): ${
          error instanceof Error ? error.message : String(error)
        }`;
        this.readOnly = true;
        this.health = { status: "io-error", dataDir: this.dataDir, message };
        this.initialized = true;
        return structuredClone(this.health);
      }

      let parsed: unknown;
      try {
        const decoded = UTF8_DECODER.decode(rawBytes);
        parsed = JSON.parse(decoded);
      } catch (error) {
        return this.enterCorruptMode(
          rawBytes,
          `todos.json is corrupt JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      if (
        parsed !== null &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        "schemaVersion" in parsed &&
        typeof (parsed as { schemaVersion?: unknown }).schemaVersion === "number" &&
        (parsed as { schemaVersion: number }).schemaVersion > 1
      ) {
        const version = (parsed as { schemaVersion: number }).schemaVersion;
        this.readOnly = true;
        this.state = emptyStore();
        this.health = {
          status: "future-version",
          dataDir: this.dataDir,
          message: `todos.json uses schemaVersion ${version}, newer than supported version 1. Entered read-only mode to prevent data loss.`,
        };
        this.initialized = true;
        return structuredClone(this.health);
      }

      const validated = todoStoreFileSchema.safeParse(parsed);
      if (!validated.success) {
        return this.enterCorruptMode(
          rawBytes,
          `todos.json failed schema validation: ${validated.error.issues[0]?.message ?? "invalid format"}`,
        );
      }

      this.state = validated.data;
      this.rebuildUnfinishedAgentIndex();
      this.readOnly = false;
      this.health = { status: "ok", dataDir: this.dataDir };
      this.initialized = true;
      return structuredClone(this.health);
    });
  }

  private async enterCorruptMode(rawBytes: Buffer, reason: string): Promise<StoreHealth> {
    this.readOnly = true;
    this.state = emptyStore();
    let backupPath: string | undefined;
    let message = `${reason} Entered read-only mode; original file preserved.`;
    try {
      backupPath = await writeCorruptBackupOnce(this.dataDir, rawBytes);
      message = `${reason} Backed up to ${backupPath}. Entered read-only mode; original file preserved.`;
    } catch (backupError) {
      message = `${reason} Backup failed: ${
        backupError instanceof Error ? backupError.message : String(backupError)
      }. Entered read-only mode; original file preserved.`;
    }
    this.health = {
      status: "corrupt",
      dataDir: this.dataDir,
      backupPath,
      message,
    };
    this.initialized = true;
    return structuredClone(this.health);
  }

  getHealth(): StoreHealth {
    return structuredClone(this.health);
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  getTodo(id: string): ProjectTodo | undefined {
    const found = this.state.todos.find((item) => item.id === id);
    return found ? structuredClone(found) : undefined;
  }

  getTodosForProject(projectKey: string): ProjectTodo[] {
    return structuredClone(this.state.todos.filter((item) => item.projectKey === projectKey));
  }

  private rebuildUnfinishedAgentIndex(): void {
    const next = new Map<string, Set<string>>();
    for (const todo of this.state.todos) {
      if (todo.status === "done") continue;
      for (const anchor of todo.anchors) {
        let todoIds = next.get(anchor.agentId);
        if (!todoIds) {
          todoIds = new Set<string>();
          next.set(anchor.agentId, todoIds);
        }
        todoIds.add(todo.id);
      }
    }
    this.unfinishedAgentIndex = next;
  }

  hasUnfinishedTodoForAgent(agentId: string): boolean {
    const todoIds = this.unfinishedAgentIndex.get(agentId);
    return Boolean(todoIds && todoIds.size > 0);
  }

  getUnfinishedAgentIds(): string[] {
    return [...this.unfinishedAgentIndex.keys()];
  }

  getUnfinishedTodosByAgentId(agentId: string): ProjectTodo[] {
    const todoIds = this.unfinishedAgentIndex.get(agentId);
    if (!todoIds || todoIds.size === 0) return [];
    const matches: ProjectTodo[] = [];
    for (const todo of this.state.todos) {
      if (todo.status !== "done" && todoIds.has(todo.id)) {
        matches.push(todo);
      }
    }
    return structuredClone(matches);
  }

  getExportStatesForProject(projectKey: string): ProjectExportState[] {
    return structuredClone(
      Object.values(this.state.projectExports).filter((entry) => entry.projectKey === projectKey),
    );
  }

  getExportState(projectKey: string, targetPath: string): ProjectExportState | undefined {
    const key = makeExportKey(projectKey, normalizePathForPlatform(targetPath));
    const entry = this.state.projectExports[key];
    return entry ? structuredClone(entry) : undefined;
  }

  buildWatchEvent(type: TodosWatchEvent["type"], projectKey?: string): TodosWatchEvent {
    const todos = projectKey
      ? this.state.todos.filter((item) => item.projectKey === projectKey)
      : this.state.todos;
    const projectExports: Record<string, ProjectExportState> = {};
    for (const [key, value] of Object.entries(this.state.projectExports)) {
      if (!projectKey || value.projectKey === projectKey) {
        projectExports[key] = value;
      }
    }
    return structuredClone({
      type,
      storeRevision: this.state.storeRevision,
      todos,
      projectExports,
      health: this.health,
      emittedAt: this.now(),
    });
  }

  subscribe(listener: (event: TodosWatchEvent) => void): () => void {
    this.listeners.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.listeners.delete(listener);
    };
  }

  private broadcastUpdate(): void {
    if (this.listeners.size === 0) return;
    const event = this.buildWatchEvent("update");
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        console.error("[paseo-project-todos] watch listener threw:", err);
      }
    }
  }

  private async persistAndCommit(nextState: TodoStoreFile): Promise<void> {
    const serialized = `${JSON.stringify(nextState, null, 2)}\n`;
    await this.writeAtomic(this.storePath, serialized);
    this.state = nextState;
    this.rebuildUnfinishedAgentIndex();
    this.broadcastUpdate();
  }

  private collectProjectExportKeys(
    projectExports: Record<string, ProjectExportState>,
    projectKey: string,
    ensureTargetPaths?: readonly string[],
  ): Array<{ key: string; targetPath: string }> {
    const result = new Map<string, string>();
    for (const [key, entry] of Object.entries(projectExports)) {
      if (entry.projectKey === projectKey) {
        result.set(key, entry.targetPath);
      }
    }
    if (ensureTargetPaths) {
      for (const rawTarget of ensureTargetPaths) {
        const normalizedTarget = normalizePathForPlatform(rawTarget);
        const key = makeExportKey(projectKey, normalizedTarget);
        result.set(key, normalizedTarget);
      }
    }
    return [...result.entries()].map(([key, targetPath]) => ({ key, targetPath }));
  }

  private markProjectExportsPending(
    nextState: TodoStoreFile,
    projectKey: string,
    forcePending: boolean,
    ensureTargetPaths?: readonly string[],
  ): string[] {
    const targets = this.collectProjectExportKeys(
      nextState.projectExports,
      projectKey,
      ensureTargetPaths,
    );
    if (targets.length === 0) return [];

    const projectTodos = nextState.todos.filter((item) => item.projectKey === projectKey);
    const desiredSetHash = computeDesiredSetHash(projectTodos);

    for (const { key, targetPath } of targets) {
      const existing = nextState.projectExports[key];
      const pendingExport =
        forcePending ||
        !existing ||
        existing.pendingExport ||
        existing.lastExportedSetHash !== desiredSetHash;

      nextState.projectExports[key] = {
        projectKey,
        targetPath,
        pendingExport,
        desiredSetHash,
        ...(existing?.lastExportedSetHash !== undefined
          ? { lastExportedSetHash: existing.lastExportedSetHash }
          : {}),
        ...(existing?.lastExportedAt !== undefined ? { lastExportedAt: existing.lastExportedAt } : {}),
        ...(existing?.lastError !== undefined ? { lastError: existing.lastError } : {}),
      };
    }

    return targets.map((t) => t.targetPath);
  }

  private readonlyError(): { ok: false; code: "readonly"; message: string } {
    return {
      ok: false,
      code: "readonly",
      message: this.health.message || "Store is in read-only mode.",
    };
  }

  async createTodo(
    input: CreateTodoStoreInput,
  ): Promise<StoreMutationResult<{ todo: ProjectTodo; pendingTargetPaths: string[] }>> {
    return this.enqueue(async () => {
      if (this.readOnly) return this.readonlyError();

      let anchorOverride:
        | {
            syncedEpoch?: string;
            syncedSeq?: number;
            hasUnsyncedActivity?: boolean;
            needsResync?: boolean;
          }
        | undefined;
      if (input.beforeCommit) {
        const verified = await input.beforeCommit();
        if (!verified.ok) {
          return verified;
        }
        anchorOverride = verified.anchorCursor;
      }

      const now = this.now();
      const nextState = structuredClone(this.state);
      const effectiveAnchor =
        input.anchor && anchorOverride ? { ...input.anchor, ...anchorOverride } : input.anchor;
      const todo: ProjectTodo = {
        id: crypto.randomUUID(),
        revision: 1,
        projectKey: input.projectKey,
        projectName: input.projectName || input.projectKey,
        title: input.title.trim(),
        status: input.status ?? "in_progress",
        progressNote: input.progressNote ?? "",
        nextSteps: input.nextSteps ? structuredClone(input.nextSteps) : [],
        lifecycle: input.lifecycle ?? "ephemeral",
        tags: input.tags ? [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))] : [],
        anchors: effectiveAnchor
          ? [
              {
                agentId: effectiveAnchor.agentId,
                ...(effectiveAnchor.workspaceId !== undefined
                  ? { workspaceId: effectiveAnchor.workspaceId }
                  : {}),
                ...(effectiveAnchor.serverId !== undefined ? { serverId: effectiveAnchor.serverId } : {}),
                ...(effectiveAnchor.chatTitle !== undefined ? { chatTitle: effectiveAnchor.chatTitle } : {}),
                ...(effectiveAnchor.note !== undefined ? { note: effectiveAnchor.note } : {}),
                ...(effectiveAnchor.syncedEpoch !== undefined ? { syncedEpoch: effectiveAnchor.syncedEpoch } : {}),
                ...(effectiveAnchor.syncedSeq !== undefined ? { syncedSeq: effectiveAnchor.syncedSeq } : {}),
                linkedAt: now,
                hasUnsyncedActivity: effectiveAnchor.hasUnsyncedActivity ?? false,
                needsResync: effectiveAnchor.needsResync ?? false,
              },
            ]
          : [],
        createdAt: now,
        updatedAt: now,
      };

      if (!todo.title) {
        return { ok: false, code: "validation", message: "Todo title cannot be empty." };
      }

      nextState.todos.push(todo);
      nextState.storeRevision += 1;

      const pendingTargetPaths =
        todo.lifecycle === "persisted"
          ? this.markProjectExportsPending(nextState, todo.projectKey, true, input.ensureTargetPaths)
          : [];

      await this.persistAndCommit(nextState);
      return {
        ok: true,
        todo: structuredClone(todo),
        storeRevision: nextState.storeRevision,
        pendingTargetPaths,
      };
    });
  }

  async linkAgent(
    input: LinkAgentStoreInput,
  ): Promise<
    StoreMutationResult<{
      todo: ProjectTodo;
      appendedToExisting: boolean;
      pendingTargetPaths: string[];
    }>
  > {
    return this.enqueue(async () => {
      if (this.readOnly) return this.readonlyError();

      const nextState = structuredClone(this.state);
      const index = nextState.todos.findIndex((item) => item.id === input.todoId);
      if (index === -1) {
        return { ok: false, code: "not_found", message: `Todo "${input.todoId}" was not found.` };
      }

      const todo = nextState.todos[index];
      if (todo.revision !== input.expectedRevision) {
        return {
          ok: false,
          code: "conflict",
          message: `Revision conflict: expected ${input.expectedRevision}, current is ${todo.revision}. Refresh and retry.`,
          currentRevision: todo.revision,
        };
      }

      const now = this.now();
      const existingAnchor = todo.anchors.find((a) => a.agentId === input.agentId);
      const trimmedNote = input.appendNote?.trim() ?? "";

      if (existingAnchor) {
        if (!trimmedNote) {
          return {
            ok: false,
            code: "duplicate_anchor",
            message: `Agent "${input.agentId}" is already linked to this todo.`,
          };
        }
        if (input.chatTitle && !existingAnchor.chatTitle) {
          existingAnchor.chatTitle = input.chatTitle;
        }
        if (input.workspaceId && !existingAnchor.workspaceId) {
          existingAnchor.workspaceId = input.workspaceId;
        }
        if (input.serverId && !existingAnchor.serverId) {
          existingAnchor.serverId = input.serverId;
        }
      } else {
        todo.anchors.push({
          agentId: input.agentId,
          ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
          ...(input.serverId !== undefined ? { serverId: input.serverId } : {}),
          ...(input.chatTitle !== undefined ? { chatTitle: input.chatTitle } : {}),
          ...(input.syncedEpoch !== undefined ? { syncedEpoch: input.syncedEpoch } : {}),
          ...(input.syncedSeq !== undefined ? { syncedSeq: input.syncedSeq } : {}),
          linkedAt: now,
          hasUnsyncedActivity: false,
          needsResync: false,
        });
      }

      if (trimmedNote) {
        const nextNote = todo.progressNote.trim()
          ? `${todo.progressNote.trimEnd()}\n\n- ${trimmedNote}`
          : trimmedNote;
        if (nextNote.length > 16000) {
          return {
            ok: false,
            code: "validation",
            message: "Appending note exceeds the 16000-character progressNote limit.",
          };
        }
        todo.progressNote = nextNote;
      }

      todo.revision += 1;
      todo.updatedAt = now;
      nextState.storeRevision += 1;

      const pendingTargetPaths =
        todo.lifecycle === "persisted"
          ? this.markProjectExportsPending(nextState, todo.projectKey, false, input.ensureTargetPaths)
          : [];

      await this.persistAndCommit(nextState);
      return {
        ok: true,
        todo: structuredClone(todo),
        storeRevision: nextState.storeRevision,
        appendedToExisting: Boolean(existingAnchor),
        pendingTargetPaths,
      };
    });
  }

  async updateTodo(
    input: UpdateTodoStoreInput,
  ): Promise<
    StoreMutationResult<{
      todo: ProjectTodo;
      lifecycleChanged: boolean;
      pendingTargetPaths: string[];
    }>
  > {
    return this.enqueue(async () => {
      if (this.readOnly) return this.readonlyError();

      const nextState = structuredClone(this.state);
      const index = nextState.todos.findIndex((item) => item.id === input.id);
      if (index === -1) {
        return { ok: false, code: "not_found", message: `Todo "${input.id}" was not found.` };
      }

      const todo = nextState.todos[index];
      if (todo.revision !== input.expectedRevision) {
        return {
          ok: false,
          code: "conflict",
          message: `Revision conflict: expected ${input.expectedRevision}, current is ${todo.revision}. Refresh and retry.`,
          currentRevision: todo.revision,
        };
      }

      const prevLifecycle = todo.lifecycle;
      // Explicitly copy only business fields; never allow callers to touch server-owned cursor/export state.
      if (input.title !== undefined) {
        const trimmedTitle = input.title.trim();
        if (!trimmedTitle) {
          return { ok: false, code: "validation", message: "Todo title cannot be empty." };
        }
        todo.title = trimmedTitle;
      }
      if (input.status !== undefined) {
        todo.status = input.status;
      }
      if (input.progressNote !== undefined) {
        todo.progressNote = input.progressNote;
      }
      if (input.nextSteps !== undefined) {
        todo.nextSteps = structuredClone(input.nextSteps);
      }
      if (input.lifecycle !== undefined) {
        todo.lifecycle = input.lifecycle;
      }
      if (input.tags !== undefined) {
        todo.tags = [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))];
      }
      if (input.removeAnchorAgentIds && input.removeAnchorAgentIds.length > 0) {
        const removeSet = new Set(input.removeAnchorAgentIds);
        todo.anchors = todo.anchors.filter((anchor) => !removeSet.has(anchor.agentId));
      }

      const lifecycleChanged = todo.lifecycle !== prevLifecycle;
      todo.revision += 1;
      todo.updatedAt = this.now();
      nextState.storeRevision += 1;

      const pendingTargetPaths =
        lifecycleChanged || todo.lifecycle === "persisted"
          ? this.markProjectExportsPending(
              nextState,
              todo.projectKey,
              lifecycleChanged,
              input.ensureTargetPaths,
            )
          : [];

      await this.persistAndCommit(nextState);
      return {
        ok: true,
        todo: structuredClone(todo),
        storeRevision: nextState.storeRevision,
        lifecycleChanged,
        pendingTargetPaths,
      };
    });
  }

  async deleteTodo(
    input: DeleteTodoStoreInput,
  ): Promise<
    StoreMutationResult<{
      deletedId: string;
      deletedProjectKey: string;
      wasPersisted: boolean;
      pendingTargetPaths: string[];
    }>
  > {
    return this.enqueue(async () => {
      if (this.readOnly) return this.readonlyError();

      const nextState = structuredClone(this.state);
      const index = nextState.todos.findIndex((item) => item.id === input.id);
      if (index === -1) {
        return { ok: false, code: "not_found", message: `Todo "${input.id}" was not found.` };
      }

      const target = nextState.todos[index];
      if (target.revision !== input.expectedRevision) {
        return {
          ok: false,
          code: "conflict",
          message: `Revision conflict: expected ${input.expectedRevision}, current is ${target.revision}. Refresh and retry.`,
          currentRevision: target.revision,
        };
      }

      nextState.todos.splice(index, 1);
      nextState.storeRevision += 1;

      const wasPersisted = target.lifecycle === "persisted";
      const pendingTargetPaths = wasPersisted
        ? this.markProjectExportsPending(nextState, target.projectKey, true, input.ensureTargetPaths)
        : [];

      await this.persistAndCommit(nextState);
      return {
        ok: true,
        deletedId: target.id,
        deletedProjectKey: target.projectKey,
        wasPersisted,
        storeRevision: nextState.storeRevision,
        pendingTargetPaths,
      };
    });
  }

  async recordExportResult(
    input: RecordExportResultInput,
  ): Promise<StoreMutationResult<{ exportState: ProjectExportState }>> {
    return this.enqueue(async () => {
      if (this.readOnly) return this.readonlyError();

      const nextState = structuredClone(this.state);
      const normalizedTarget = normalizePathForPlatform(input.targetPath);
      const key = makeExportKey(input.projectKey, normalizedTarget);
      const existing = nextState.projectExports[key];

      let nextEntry: ProjectExportState;
      if (input.ok) {
        const exportedHash = input.exportedSetHash ?? input.desiredSetHash;
        const desiredHash = existing?.desiredSetHash ?? input.desiredSetHash;
        // Keep pendingExport true if a newer mutation changed desiredSetHash while export was in flight.
        const stillPending =
          desiredHash !== undefined && exportedHash !== undefined && desiredHash !== exportedHash;
        nextEntry = {
          projectKey: input.projectKey,
          targetPath: normalizedTarget,
          pendingExport: stillPending,
          ...(desiredHash !== undefined ? { desiredSetHash: desiredHash } : {}),
          ...(exportedHash !== undefined ? { lastExportedSetHash: exportedHash } : {}),
          lastExportedAt: this.now(),
        };
      } else {
        const desiredHash = input.desiredSetHash ?? existing?.desiredSetHash;
        nextEntry = {
          projectKey: input.projectKey,
          targetPath: normalizedTarget,
          pendingExport: true,
          ...(desiredHash !== undefined ? { desiredSetHash: desiredHash } : {}),
          ...(existing?.lastExportedSetHash !== undefined
            ? { lastExportedSetHash: existing.lastExportedSetHash }
            : {}),
          ...(existing?.lastExportedAt !== undefined ? { lastExportedAt: existing.lastExportedAt } : {}),
          lastError: input.error || "Markdown export failed.",
        };
      }

      // Only touch this specific (projectKey, normalizedTargetPath) entry and storeRevision;
      // never touch other worktree targets or any todo's business revision.
      nextState.projectExports[key] = nextEntry;
      nextState.storeRevision += 1;

      await this.persistAndCommit(nextState);
      return {
        ok: true,
        storeRevision: nextState.storeRevision,
        exportState: structuredClone(nextEntry),
      };
    });
  }

  async updateAnchorActivity(
    updates: readonly AnchorActivityUpdate[],
  ): Promise<StoreMutationResult<{ changedCount: number; skippedStaleCount: number }>> {
    return this.enqueue(async () => {
      if (this.readOnly) return this.readonlyError();
      if (updates.length === 0) {
        return {
          ok: true,
          storeRevision: this.state.storeRevision,
          changedCount: 0,
          skippedStaleCount: 0,
        };
      }

      const nextState = structuredClone(this.state);
      let changedCount = 0;
      let skippedStaleCount = 0;

      for (const update of updates) {
        const todo = nextState.todos.find((item) => item.id === update.todoId);
        if (!todo) continue;
        const anchor = todo.anchors.find((item) => item.agentId === update.agentId);
        if (!anchor) continue;
        // Discard stale activity updates if the anchor cursor moved while reconciling.
        if (
          ("expectedSyncedEpoch" in update && update.expectedSyncedEpoch !== anchor.syncedEpoch) ||
          ("expectedSyncedSeq" in update && update.expectedSyncedSeq !== anchor.syncedSeq)
        ) {
          skippedStaleCount += 1;
          continue;
        }
        if (
          anchor.hasUnsyncedActivity === update.hasUnsyncedActivity &&
          anchor.needsResync === update.needsResync
        ) {
          continue;
        }
        anchor.hasUnsyncedActivity = update.hasUnsyncedActivity;
        anchor.needsResync = update.needsResync;
        changedCount += 1;
      }

      if (changedCount === 0) {
        return {
          ok: true,
          storeRevision: this.state.storeRevision,
          changedCount: 0,
          skippedStaleCount,
        };
      }

      // Activity flags only bump top-level storeRevision so active edits and AI drafts never hit revision conflicts.
      nextState.storeRevision += 1;
      await this.persistAndCommit(nextState);
      return { ok: true, storeRevision: nextState.storeRevision, changedCount, skippedStaleCount };
    });
  }

  async markAnchorRead(input: MarkAnchorReadInput): Promise<MarkAnchorReadResult> {
    return this.enqueue(async () => {
      if (this.readOnly) return this.readonlyError();

      const nextState = structuredClone(this.state);
      const todo = nextState.todos.find((item) => item.id === input.todoId);
      if (!todo) {
        return { ok: false, code: "not_found", message: `Todo "${input.todoId}" was not found.` };
      }

      const anchor = todo.anchors.find((item) => item.agentId === input.agentId);
      if (!anchor) {
        return {
          ok: false,
          code: "not_found",
          message: `Agent "${input.agentId}" is not linked to todo "${input.todoId}".`,
        };
      }

      if (
        input.expectedSyncedEpoch !== undefined &&
        input.expectedSyncedEpoch !== anchor.syncedEpoch
      ) {
        return {
          ok: false,
          code: "conflict",
          message: `Anchor epoch conflict: expected "${input.expectedSyncedEpoch}", current is "${anchor.syncedEpoch ?? "none"}". Refresh and retry.`,
          ...(anchor.syncedEpoch !== undefined ? { currentSyncedEpoch: anchor.syncedEpoch } : {}),
          ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
        };
      }

      if (
        input.expectedSyncedSeq !== undefined &&
        input.expectedSyncedSeq !== anchor.syncedSeq
      ) {
        return {
          ok: false,
          code: "conflict",
          message: `Anchor cursor conflict: expected seq ${input.expectedSyncedSeq}, current is ${anchor.syncedSeq ?? "none"}. Refresh and retry.`,
          ...(anchor.syncedEpoch !== undefined ? { currentSyncedEpoch: anchor.syncedEpoch } : {}),
          ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
        };
      }

      // R3-#2 / P1 #14: Always check LIVE transactional anchor.needsResync inside mutationChain so
      // a delayed ordinary mark-read can never clear a concurrently set needsResync flag.
      if (anchor.needsResync && input.confirmBaselineReset !== true && input.allowBaselineReset !== true) {
        return {
          ok: false,
          code: "conflict",
          message:
            "该会话已进入需重校状态，普通「已阅」无法重置基线；请刷新后点击「确认基线」显式确认。",
          ...(anchor.syncedEpoch !== undefined ? { currentSyncedEpoch: anchor.syncedEpoch } : {}),
          ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
        };
      }

      let targetEpoch = input.targetEpoch;
      let targetSeq = input.targetSeq;
      let allowBaselineReset = Boolean(input.allowBaselineReset);

      if (input.readHead) {
        let head: TimelineHeadSnapshot;
        try {
          head = await input.readHead();
        } catch (error) {
          return {
            ok: false,
            code: "validation",
            message: `Failed to read timeline head for agent "${input.agentId}": ${
              error instanceof Error ? error.message : String(error)
            }`,
          };
        }

        const evalNow = evaluateAnchorTimelineState(anchor, head);
        if (!anchor.needsResync && evalNow.needsResync) {
          anchor.hasUnsyncedActivity = false;
          anchor.needsResync = true;
          nextState.storeRevision += 1;
          await this.persistAndCommit(nextState);
          return {
            ok: false,
            code: "conflict",
            message: `检测到对话历史已重置或回退（${evalNow.reason ?? "history_invalidated"}，拒绝静默 rollback/覆盖基线），已切换为需重校状态，请先核对后再点击「确认基线」。`,
            ...(anchor.syncedEpoch !== undefined ? { currentSyncedEpoch: anchor.syncedEpoch } : {}),
            ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
          };
        }

        targetEpoch = head.epoch;
        targetSeq = head.tailSeq;
        allowBaselineReset = anchor.needsResync && input.confirmBaselineReset === true;
      }

      if (!targetEpoch) {
        return {
          ok: false,
          code: "validation",
          message: "Missing targetEpoch for markAnchorRead.",
        };
      }

      if (!allowBaselineReset && anchor.syncedEpoch !== undefined) {
        if (targetEpoch !== anchor.syncedEpoch) {
          return {
            ok: false,
            code: "conflict",
            message: `Refusing silent epoch change ("${anchor.syncedEpoch}" -> "${targetEpoch}") without explicit baseline confirmation.`,
            currentSyncedEpoch: anchor.syncedEpoch,
            ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
          };
        }
        if (anchor.syncedSeq !== undefined) {
          if (targetSeq === undefined) {
            return {
              ok: false,
              code: "conflict",
              message: `Refusing to clear syncedSeq (${anchor.syncedSeq}) within the same epoch "${anchor.syncedEpoch}".`,
              currentSyncedEpoch: anchor.syncedEpoch,
              currentSyncedSeq: anchor.syncedSeq,
            };
          }
          if (targetSeq < anchor.syncedSeq) {
            return {
              ok: false,
              code: "conflict",
              message: `Refusing cursor rollback within epoch "${anchor.syncedEpoch}": target seq ${targetSeq} is behind current syncedSeq ${anchor.syncedSeq}.`,
              currentSyncedEpoch: anchor.syncedEpoch,
              currentSyncedSeq: anchor.syncedSeq,
            };
          }
        }
      }

      anchor.syncedEpoch = targetEpoch;
      if (targetSeq !== undefined) {
        anchor.syncedSeq = targetSeq;
      } else {
        delete anchor.syncedSeq;
      }
      anchor.lastSyncedAt = this.now();
      anchor.hasUnsyncedActivity = false;
      anchor.needsResync = false;

      // Only bump top-level storeRevision; never bump todo.revision or alter sibling anchors.
      nextState.storeRevision += 1;
      await this.persistAndCommit(nextState);
      return {
        ok: true,
        storeRevision: nextState.storeRevision,
        todo: structuredClone(todo),
        ...(anchor.syncedEpoch !== undefined ? { syncedEpoch: anchor.syncedEpoch } : {}),
        ...(anchor.syncedSeq !== undefined ? { syncedSeq: anchor.syncedSeq } : {}),
      };
    });
  }

  async applyAiDiff(input: ApplyAiDiffStoreInput): Promise<ApplyAiDiffStoreResult> {
    return this.enqueue(async () => {
      if (this.readOnly) return this.readonlyError();

      const nextState = structuredClone(this.state);
      const todo = nextState.todos.find((item) => item.id === input.todoId);
      if (!todo) {
        return { ok: false, code: "not_found", message: `Todo "${input.todoId}" was not found.` };
      }

      if (todo.revision !== input.baseRevision) {
        return {
          ok: false,
          code: "conflict",
          message: `Revision conflict: expected ${input.baseRevision}, current is ${todo.revision}. Refresh and retry.`,
          currentRevision: todo.revision,
        };
      }

      const anchor = todo.anchors.find((item) => item.agentId === input.agentId);
      if (!anchor) {
        return {
          ok: false,
          code: "not_found",
          message: `Agent "${input.agentId}" is not linked to todo "${input.todoId}".`,
        };
      }

      if (anchor.needsResync) {
        return {
          ok: false,
          code: "range_invalidated",
          message: "关联对话已进入需重校状态（历史回退或重置），已拒绝提交旧草稿，请先确认基线后再同步。",
          ...(anchor.syncedEpoch !== undefined ? { currentSyncedEpoch: anchor.syncedEpoch } : {}),
          ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
        };
      }

      if (input.expectedSyncedEpoch !== anchor.syncedEpoch) {
        return {
          ok: false,
          code: "conflict",
          message: `Anchor epoch conflict: expected "${input.expectedSyncedEpoch ?? "none"}", current is "${anchor.syncedEpoch ?? "none"}".`,
          ...(anchor.syncedEpoch !== undefined ? { currentSyncedEpoch: anchor.syncedEpoch } : {}),
          ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
        };
      }

      if (input.expectedSyncedSeq !== anchor.syncedSeq) {
        return {
          ok: false,
          code: "conflict",
          message: `Anchor cursor conflict: expected seq ${input.expectedSyncedSeq ?? "none"}, current is ${anchor.syncedSeq ?? "none"}.`,
          ...(anchor.syncedEpoch !== undefined ? { currentSyncedEpoch: anchor.syncedEpoch } : {}),
          ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
        };
      }

      const stepById = new Map(todo.nextSteps.map((step) => [step.id, step]));
      const uniqueCompleteIds: string[] = [];
      const seenCompleteIds = new Set<string>();
      for (const stepId of input.acceptCompleteStepIds) {
        if (!stepById.has(stepId)) {
          return {
            ok: false,
            code: "validation",
            message: `Step ID "${stepId}" does not belong to todo "${input.todoId}".`,
          };
        }
        if (!seenCompleteIds.has(stepId)) {
          seenCompleteIds.add(stepId);
          uniqueCompleteIds.push(stepId);
        }
      }

      const cleanedNewSteps = input.acceptNewSteps
        .map((text) => text.trim())
        .filter((text) => text.length > 0);
      if (todo.nextSteps.length + cleanedNewSteps.length > 100) {
        return {
          ok: false,
          code: "validation",
          message: "Adding the selected steps exceeds the 100-step limit.",
        };
      }

      let latestHead = input.latestHead;
      if (input.verifyHistory) {
        const historyVerified = await input.verifyHistory();
        if (!historyVerified.ok) {
          return historyVerified;
        }
        latestHead = historyVerified.latestHead;
      }
      if (!latestHead) {
        return {
          ok: false,
          code: "range_invalidated",
          message: "缺少最新的对话历史快照，已拒绝提交旧草稿。",
        };
      }

      let cursorAdvanced = false;
      if (!input.deferCursorAdvance && (!input.oversizedFirstTurn || input.skipOversizedTurn)) {
        const targetSeq =
          input.oversizedFirstTurn && input.skipOversizedTurn
            ? input.oversizedTurnEndSeq
            : input.capturedUpToSeq;

        if (input.oversizedFirstTurn && input.skipOversizedTurn && targetSeq === undefined) {
          return {
            ok: false,
            code: "validation",
            message: "无法确认超长首轮的完整结尾序号，拒绝跳过半轮，请暂不推进游标或先在卡片手动确认基线。",
          };
        }

        if (anchor.syncedEpoch !== undefined && input.capturedEpoch !== anchor.syncedEpoch) {
          return {
            ok: false,
            code: "conflict",
            message: `Refusing to advance cursor across epochs ("${anchor.syncedEpoch}" -> "${input.capturedEpoch}").`,
            currentSyncedEpoch: anchor.syncedEpoch,
            ...(anchor.syncedSeq !== undefined ? { currentSyncedSeq: anchor.syncedSeq } : {}),
          };
        }

        if (anchor.syncedEpoch === input.capturedEpoch && anchor.syncedSeq !== undefined) {
          if (targetSeq === undefined || targetSeq < anchor.syncedSeq) {
            return {
              ok: false,
              code: "conflict",
              message: `Refusing cursor rollback within epoch "${anchor.syncedEpoch}": target seq ${targetSeq ?? "none"} is behind current syncedSeq ${anchor.syncedSeq}.`,
              currentSyncedEpoch: anchor.syncedEpoch,
              currentSyncedSeq: anchor.syncedSeq,
            };
          }
        }

        anchor.syncedEpoch = input.capturedEpoch;
        if (targetSeq !== undefined) {
          anchor.syncedSeq = targetSeq;
        }
        anchor.lastSyncedAt = this.now();
        cursorAdvanced = true;
      }

      const now = this.now();
      let businessChanged = false;

      if (input.acceptTitle && input.suggestedTitle !== undefined) {
        const trimmedTitle = input.suggestedTitle.trim();
        if (!trimmedTitle) {
          return { ok: false, code: "validation", message: "Suggested title cannot be empty." };
        }
        if (trimmedTitle !== todo.title) {
          todo.title = trimmedTitle;
          businessChanged = true;
        }
      }

      if (input.acceptStatus && input.suggestedStatus !== undefined) {
        if (input.suggestedStatus !== todo.status) {
          todo.status = input.suggestedStatus;
          businessChanged = true;
        }
      }

      if (input.acceptProgressNote && input.progressNote !== undefined) {
        if (input.progressNote.length > 16000) {
          return {
            ok: false,
            code: "validation",
            message: "progressNote exceeds the 16000-character limit.",
          };
        }
        if (input.progressNote !== todo.progressNote) {
          todo.progressNote = input.progressNote;
          businessChanged = true;
        }
      }

      for (const stepId of uniqueCompleteIds) {
        const step = stepById.get(stepId)!;
        if (!step.done) {
          step.done = true;
          step.updatedAt = now;
          businessChanged = true;
        }
      }

      for (const text of cleanedNewSteps) {
        todo.nextSteps.push({
          id: `step-${crypto.randomUUID().slice(0, 8)}`,
          text: text.slice(0, 500),
          done: false,
          source: "ai",
          updatedAt: now,
        });
        businessChanged = true;
      }

      // Recompute activity strictly for this anchor against the latest head; never disturb sibling anchors.
      const prevUnsynced = anchor.hasUnsyncedActivity;
      const prevNeedsResync = anchor.needsResync;
      if (cursorAdvanced) {
        const evalState = evaluateAnchorTimelineState(anchor, latestHead);
        anchor.hasUnsyncedActivity = evalState.hasUnsyncedActivity;
        anchor.needsResync = evalState.needsResync;
      } else if (input.oversizedFirstTurn && !input.skipOversizedTurn) {
        anchor.hasUnsyncedActivity = true;
        anchor.needsResync = false;
      } else if (input.deferCursorAdvance) {
        const evalState = evaluateAnchorTimelineState(anchor, latestHead);
        anchor.hasUnsyncedActivity = evalState.hasUnsyncedActivity;
        anchor.needsResync = evalState.needsResync;
      }

      const activityChanged =
        anchor.hasUnsyncedActivity !== prevUnsynced || anchor.needsResync !== prevNeedsResync;

      let pendingTargetPaths: string[] = [];
      if (businessChanged) {
        todo.revision += 1;
        todo.updatedAt = now;
        if (todo.lifecycle === "persisted") {
          pendingTargetPaths = this.markProjectExportsPending(
            nextState,
            todo.projectKey,
            false,
            input.ensureTargetPaths,
          );
        }
      }

      if (businessChanged || cursorAdvanced || activityChanged) {
        nextState.storeRevision += 1;
        await this.persistAndCommit(nextState);
      }

      return {
        ok: true,
        storeRevision: nextState.storeRevision,
        todo: structuredClone(todo),
        cursorAdvanced,
        businessChanged,
        pendingTargetPaths,
        ...(anchor.syncedEpoch !== undefined ? { syncedEpoch: anchor.syncedEpoch } : {}),
        ...(anchor.syncedSeq !== undefined ? { syncedSeq: anchor.syncedSeq } : {}),
        hasUnsyncedActivity: anchor.hasUnsyncedActivity,
      };
    });
  }
}
