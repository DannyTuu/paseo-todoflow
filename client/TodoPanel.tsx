import {
  useAgent,
  useAgents,
  useRpc,
  useSettings,
  useWorkspace,
  useWorkspaceLayout,
  type AgentRef,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { FlatList, Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";
import {
  aiApplyDiffRpc,
  aiPreviewContextRpc,
  aiSyncDiffRpc,
  markdownExportRpc,
  projectResolveRpc,
  todosCreateRpc,
  todosDeleteRpc,
  todosLinkAgentRpc,
  todosMarkReadRpc,
  todosUpdateRpc,
  type MarkdownExportResult,
  type ProjectResolveOutput,
} from "../shared/contracts";
import type { ProjectTodo, TodoAnchor, TodoStatus } from "../shared/schema";
import { pluginSettingsDefinition } from "../shared/settings";
import { AiSyncDrawer } from "./AiSyncDrawer";
import { TodoCardEditor } from "./TodoCardEditor";
import {
  STATUS_LABELS,
  STATUS_OPTIONS,
  formatShortDate,
  useTodosWatch,
} from "./watch-store";

export const todoPanelParamsSchema = z.object({
  action: z.enum(["open", "create", "mount"]).optional(),
  agentId: z.string().optional(),
  note: z.string().optional(),
});

export type TodoPanelParams = z.infer<typeof todoPanelParamsSchema>;

interface PickerAgentRowProps {
  agentRef: AgentRef;
  selected: boolean;
  theme: PluginWorkspacePanelProps["theme"];
  onSelect: (agentId: string, title: string | undefined) => void;
}

function PickerAgentRow({ agentRef, selected, theme, onSelect }: PickerAgentRowProps) {
  const title = useAgent(agentRef, (agent) => agent.title);
  const fontSm = theme.fontSize?.sm ?? 12;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onSelect(agentRef.id, title ?? undefined)}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface0,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: theme.colors.foreground,
          fontSize: fontSm,
          fontWeight: selected ? "600" : "400",
        }}
      >
        {title || agentRef.id}
      </Text>
    </Pressable>
  );
}

interface PendingTakeover {
  projectKey: string;
  targetPath: string;
  expectedFileSha256: string;
  message: string;
}

interface CaptureModalState {
  open: boolean;
  mode: "create" | "mount";
  agentId: string | null;
  agentTitle: string | null;
  title: string;
  note: string;
  onlyLinkedToAgent: boolean;
}

const CLOSED_CAPTURE_STATE: CaptureModalState = {
  open: false,
  mode: "create",
  agentId: null,
  agentTitle: null,
  title: "",
  note: "",
  onlyLinkedToAgent: false,
};

function selectFocusedPanelId(state: {
  focusedTabId: string | null;
  tabs: readonly { id: string; panelId: string }[];
}): string | null {
  if (!state.focusedTabId) return null;
  const tab = state.tabs.find((item) => item.id === state.focusedTabId);
  return tab?.panelId ?? null;
}

function selectFocusedNativeAgentId(state: {
  focusedTabId: string | null;
  tabs: readonly { id: string; panelId: string; params: Readonly<Record<string, string | number | undefined>> }[];
}): string | null {
  if (!state.focusedTabId) return null;
  const tab = state.tabs.find((item) => item.id === state.focusedTabId);
  // Only treat native Paseo agent tabs as the active conversation; never hijack other plugin panels.
  if (!tab || tab.panelId !== "paseo/agent") return null;
  return typeof tab.params?.agentId === "string" ? tab.params.agentId : null;
}

function selectFocusedNativeAgentTitle(state: {
  focusedTabId: string | null;
  tabs: readonly { id: string; panelId: string; title: string }[];
}): string | null {
  if (!state.focusedTabId) return null;
  const tab = state.tabs.find((item) => item.id === state.focusedTabId);
  if (!tab || tab.panelId !== "paseo/agent") return null;
  return tab.title || null;
}

export function TodoPanel({
  theme,
  layout,
  host,
  workspaceId,
  params,
  revision,
  navigation,
}: PluginWorkspacePanelProps<TodoPanelParams>) {
  const workspaceDir = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const workspaceName = useWorkspace(workspaceId, (workspace) => workspace.name);

  // Atomic primitive selectors prevent extra useSyncExternalStore re-renders.
  const focusedPanelId = useWorkspaceLayout(workspaceId, selectFocusedPanelId);
  const focusedAgentId = useWorkspaceLayout(workspaceId, selectFocusedNativeAgentId);
  const focusedAgentTitle = useWorkspaceLayout(workspaceId, selectFocusedNativeAgentTitle);

  const workspaceAgentRefs = useAgents({
    where: (agent) => agent.workspaceId === workspaceId && !agent.background,
  });

  const watch = useTodosWatch();
  const settings = useSettings(pluginSettingsDefinition);
  const previewContext = useRpc(aiPreviewContextRpc);
  const syncDiff = useRpc(aiSyncDiffRpc);
  const applyDiff = useRpc(aiApplyDiffRpc);
  const syncInFlight = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const resolveProject = useRpc(projectResolveRpc);
  const createTodo = useRpc(todosCreateRpc);
  const deleteTodo = useRpc(todosDeleteRpc);
  const linkAgent = useRpc(todosLinkAgentRpc);
  const markRead = useRpc(todosMarkReadRpc);
  const updateTodo = useRpc(todosUpdateRpc);
  const exportMarkdown = useRpc(markdownExportRpc);

  const [projectInfo, setProjectInfo] = useState<ProjectResolveOutput | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [scope, setScope] = useState<"project" | "all">("project");
  const [statusFilter, setStatusFilter] = useState<TodoStatus | "all">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [doneExpanded, setDoneExpanded] = useState(false);
  const [confirmCleanupOpen, setConfirmCleanupOpen] = useState(false);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [editingTodoId, setEditingTodoId] = useState<string | null>(null);
  const [aiDrawer, setAiDrawer] = useState<{
    mode: "new" | "sync";
    agentId: string | null;
    agentTitle?: string | null;
    todoId?: string;
  } | null>(null);
  const [expandedAnchorIds, setExpandedAnchorIds] = useState<ReadonlySet<string>>(new Set());
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);

  const [capture, setCapture] = useState<CaptureModalState>(CLOSED_CAPTURE_STATE);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const [exportBusy, setExportBusy] = useState(false);
  const [markingAnchorKey, setMarkingAnchorKey] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [pendingTakeover, setPendingTakeover] = useState<PendingTakeover | null>(null);

  const lastHandledRevisionRef = useRef<number>(-1);

  useEffect(() => {
    let active = true;
    setResolveError(null);
    void resolveProject({
      workspaceId,
      ...(workspaceDir ? { cwd: workspaceDir } : {}),
    })
      .then((info) => {
        if (!active) return;
        setProjectInfo(info);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setResolveError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [resolveProject, workspaceId, workspaceDir]);

  // Handle /todo slash command handoff via panel params + revision.
  useEffect(() => {
    if (!params.action || revision === lastHandledRevisionRef.current) return;
    lastHandledRevisionRef.current = revision;
    if (params.action === "create") {
      setEditingTodoId(null);
      setCaptureError(null);
      setCapture({
        open: true,
        mode: "create",
        agentId: params.agentId ?? focusedAgentId,
        agentTitle: params.agentId === focusedAgentId ? focusedAgentTitle : null,
        title: "",
        note: params.note ?? "",
        onlyLinkedToAgent: false,
      });
    } else if (params.action === "mount") {
      setEditingTodoId(null);
      setCaptureError(null);
      setCapture({
        open: true,
        mode: "mount",
        agentId: params.agentId ?? focusedAgentId,
        agentTitle: params.agentId === focusedAgentId ? focusedAgentTitle : null,
        title: "",
        note: params.note ?? "",
        onlyLinkedToAgent: Boolean(params.agentId),
      });
    }
  }, [params.action, params.agentId, params.note, revision, focusedAgentId, focusedAgentTitle]);

  const health = watch.event?.health ?? { status: "ok" as const };
  const readOnly = health.status !== "ok";
  const allTodos = watch.event?.todos ?? [];
  const allExports = watch.event?.projectExports ?? {};

  const activeProjectKey = projectInfo?.projectKey ?? null;

  const projectExportEntries = useMemo(() => {
    if (!activeProjectKey) return [];
    return Object.values(allExports).filter((entry) => entry.projectKey === activeProjectKey);
  }, [allExports, activeProjectKey]);

  const hasPendingOrFailedExport = useMemo(
    () => projectExportEntries.some((entry) => entry.pendingExport || Boolean(entry.lastError)),
    [projectExportEntries],
  );

  const scopedTodos = useMemo(() => {
    return allTodos
      .filter((todo) => {
        if (scope === "project" && activeProjectKey && todo.projectKey !== activeProjectKey) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [allTodos, scope, activeProjectKey]);

  const availableTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const todo of scopedTodos) {
      for (const tag of todo.tags) {
        if (tag.trim()) tagSet.add(tag.trim());
      }
    }
    return [...tagSet].sort((a, b) => a.localeCompare(b));
  }, [scopedTodos]);

  useEffect(() => {
    if (selectedTag && !availableTags.includes(selectedTag)) {
      setSelectedTag(null);
    }
  }, [selectedTag, availableTags]);

  const filteredTodos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedTodos.filter((todo) => {
      if (selectedTag && !todo.tags.includes(selectedTag)) {
        return false;
      }
      if (q) {
        const hitTitle = todo.title.toLowerCase().includes(q);
        const hitNote = todo.progressNote.toLowerCase().includes(q);
        const hitTag = todo.tags.some((tag) => tag.toLowerCase().includes(q));
        if (!hitTitle && !hitNote && !hitTag) {
          return false;
        }
      }
      if (statusFilter !== "all" && todo.status !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [scopedTodos, selectedTag, searchQuery, statusFilter]);

  const visibleTodos = useMemo(() => {
    if (statusFilter === "all") {
      return filteredTodos.filter((todo) => todo.status !== "done");
    }
    return filteredTodos;
  }, [filteredTodos, statusFilter]);

  const archivedDoneTodos = useMemo(() => {
    if (statusFilter !== "all") return [];
    return filteredTodos.filter((todo) => todo.status === "done");
  }, [filteredTodos, statusFilter]);

  const doneEphemeralInProject = useMemo(() => {
    if (!activeProjectKey) return [];
    return allTodos.filter(
      (todo) =>
        todo.projectKey === activeProjectKey &&
        todo.lifecycle === "ephemeral" &&
        todo.status === "done",
    );
  }, [allTodos, activeProjectKey]);

  const unfinishedForMount = useMemo(() => {
    return allTodos.filter((todo) => {
      if (activeProjectKey && todo.projectKey !== activeProjectKey) return false;
      if (todo.status === "done") return false;
      if (capture.onlyLinkedToAgent && capture.agentId) {
        return todo.anchors.some((anchor) => anchor.agentId === capture.agentId);
      }
      return true;
    });
  }, [allTodos, activeProjectKey, capture.onlyLinkedToAgent, capture.agentId]);

  const editingTodo = useMemo(
    () => (editingTodoId ? allTodos.find((item) => item.id === editingTodoId) ?? null : null),
    [editingTodoId, allTodos],
  );

  const canOpenAgent = typeof navigation?.openAgent === "function";

  const styles = useMemo(() => {
    const pad = layout.compact ? 10 : 12;
    const fontBase = theme.fontSize?.base ?? 14;
    const fontSm = theme.fontSize?.sm ?? 12;
    const fontLg = theme.fontSize?.lg ?? 16;
    return {
      root: {
        flex: 1,
        minHeight: 0,
        backgroundColor: theme.colors.surface0,
      },
      header: {
        paddingBottom: 8,
        gap: 8,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      },
      row: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      wrapRow: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      title: {
        color: theme.colors.foreground,
        fontSize: fontLg,
        fontWeight: "600" as const,
        flex: 1,
      },
      metaText: {
        color: theme.colors.foregroundMuted,
        fontSize: Math.max(10, fontSm - 1),
      },
      chip: {
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      chipActive: {
        borderColor: theme.colors.accent,
        backgroundColor: theme.colors.accent,
      },
      chipText: {
        color: theme.colors.foreground,
        fontSize: fontSm,
      },
      chipTextActive: {
        color: theme.colors.accentForeground,
        fontSize: fontSm,
        fontWeight: "600" as const,
      },
      primaryBtn: {
        backgroundColor: theme.colors.accent,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      primaryBtnText: {
        color: theme.colors.accentForeground,
        fontSize: fontSm,
        fontWeight: "600" as const,
      },
      secondaryBtn: {
        backgroundColor: theme.colors.surface2,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 9,
        paddingVertical: 5,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      secondaryBtnText: {
        color: theme.colors.foreground,
        fontSize: fontSm,
      },
      dangerBtn: {
        borderColor: theme.colors.statusDanger,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 9,
        paddingVertical: 5,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      dangerBtnText: {
        color: theme.colors.statusDanger,
        fontSize: fontSm,
      },
      bannerWarn: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.statusWarning,
        borderWidth: 1,
        borderRadius: 8,
        padding: 10,
        gap: 6,
      },
      bannerError: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.statusDanger,
        borderWidth: 1,
        borderRadius: 8,
        padding: 10,
        gap: 4,
      },
      bannerOk: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.statusSuccess,
        borderWidth: 1,
        borderRadius: 8,
        padding: 8,
      },
      warnText: {
        color: theme.colors.statusWarning,
        fontSize: fontSm,
      },
      errorText: {
        color: theme.colors.statusDanger,
        fontSize: fontSm,
      },
      okText: {
        color: theme.colors.statusSuccess,
        fontSize: fontSm,
      },
      card: {
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        padding: layout.compact ? 10 : 12,
        gap: 8,
      },
      cardTitle: {
        color: theme.colors.foreground,
        fontSize: fontBase,
        fontWeight: "600" as const,
        flex: 1,
      },
      badge: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        backgroundColor: theme.colors.surface2,
        borderWidth: 1,
        borderColor: theme.colors.border,
      },
      input: {
        color: theme.colors.foreground,
        fontSize: fontSm,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
      },
      multilineInput: {
        color: theme.colors.foreground,
        fontSize: fontSm,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
        minHeight: 76,
        textAlignVertical: "top" as const,
      },
      fontSm,
      pad,
    };
  }, [theme, layout.compact]);

  function handleExportResults(results: MarkdownExportResult[]) {
    for (const result of results) {
      if (result.ok) {
        setBannerError(null);
        setBannerSuccess(`已导出至 ${result.targetPath}（${result.action}）`);
      } else if (result.code === "takeover_required" && result.targetPath && result.expectedFileSha256) {
        setPendingTakeover({
          projectKey: result.projectKey,
          targetPath: result.targetPath,
          expectedFileSha256: result.expectedFileSha256,
          message: result.message,
        });
      } else {
        setBannerSuccess(null);
        setBannerError(result.message);
      }
    }
  }

  async function runExport(options?: {
    targetPath?: string;
    confirmTakeover?: { targetPath: string; expectedFileSha256: string };
  }) {
    if (!activeProjectKey) return;
    setExportBusy(true);
    setBannerError(null);
    setBannerSuccess(null);
    const explicitTarget = options?.confirmTakeover?.targetPath ?? options?.targetPath;
    try {
      const result = await exportMarkdown({
        projectKey: activeProjectKey,
        workspaceId,
        workspaceRoot: projectInfo?.workspaceRoot,
        mainWorktreeRoot: projectInfo?.mainWorktreeRoot,
        ...(explicitTarget ? { targetPath: explicitTarget } : {}),
        ...(options?.confirmTakeover
          ? {
              confirmTakeover: true,
              expectedFileSha256: options.confirmTakeover.expectedFileSha256,
            }
          : {}),
      });
      setPendingTakeover(null);
      handleExportResults([result]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setExportBusy(false);
    }
  }

  async function handleCleanupDoneEphemeral() {
    if (readOnly || !activeProjectKey || doneEphemeralInProject.length === 0) {
      setConfirmCleanupOpen(false);
      return;
    }
    setCleanupBusy(true);
    setBannerError(null);
    setBannerSuccess(null);
    let deletedCount = 0;
    const failures: string[] = [];
    for (const todo of doneEphemeralInProject) {
      try {
        const res = await deleteTodo({
          id: todo.id,
          expectedRevision: todo.revision,
          workspaceId,
        });
        if (res.ok) {
          deletedCount += 1;
        } else {
          failures.push(`${todo.title}：${res.message}`);
        }
      } catch (err) {
        failures.push(`${todo.title}：${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setCleanupBusy(false);
    setConfirmCleanupOpen(false);
    if (deletedCount > 0) {
      setBannerSuccess(`已清理 ${deletedCount} 条已完成临时项`);
    }
    if (failures.length > 0) {
      setBannerError(`部分清理失败（${failures.length} 条）：${failures[0]}`);
    }
  }

  async function handleMarkAnchorRead(todo: ProjectTodo, anchor: TodoAnchor) {
    if (readOnly) return;
    const key = `${todo.id}::${anchor.agentId}`;
    setMarkingAnchorKey(key);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const result = await markRead({
        todoId: todo.id,
        agentId: anchor.agentId,
        expectedSyncedEpoch: anchor.syncedEpoch,
        expectedSyncedSeq: anchor.syncedSeq,
        confirmBaselineReset: anchor.needsResync,
      });
      if (!result.ok) {
        setBannerError(result.message);
        return;
      }
      setBannerSuccess(
        anchor.needsResync
          ? `已确认会话「${anchor.chatTitle || anchor.agentId}」的新基线`
          : `已标记会话「${anchor.chatTitle || anchor.agentId}」为已阅`,
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setMarkingAnchorKey((prev) => (prev === key ? null : prev));
    }
  }

  async function handleAiSync(todo: ProjectTodo, agentId: string, agentTitle?: string | null) {
    if (readOnly || syncInFlight.current) return;
    const openReview = () => setAiDrawer({ mode: "sync", agentId, agentTitle, todoId: todo.id });
    if (settings.status !== "ready" || !settings.values.oneClickSync || settings.saveError || settings.saving) {
      openReview();
      return;
    }

    // Start only on the user's click. Settings updates and rerenders must never send a request.
    syncInFlight.current = true;
    setSyncing(true);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const preview = await previewContext({
        mode: "sync", todoId: todo.id, projectKey: todo.projectKey, workspaceId, agentId,
      });
      if (!preview.ok) throw new Error(preview.message);
      if (preview.settingsRevision !== settings.revision || preview.baseRevision !== todo.revision) {
        throw new Error("设置或任务已更新，请刷新后再同步。");
      }
      if (preview.oversizedFirstTurn) {
        openReview();
        return;
      }
      const draft = await syncDiff({ previewId: preview.previewId });
      if (!draft.ok) throw new Error(draft.message);
      const result = await applyDiff({
        draftId: draft.draftId,
        todoId: todo.id,
        baseRevision: draft.baseRevision,
        agentId,
        expectedSyncedEpoch: draft.expectedSyncedEpoch,
        expectedSyncedSeq: draft.expectedSyncedSeq,
        acceptTitle: true,
        acceptStatus: true,
        acceptProgressNote: true,
        acceptCompleteStepIds: draft.diff.completeStepIds,
        acceptNewSteps: draft.diff.newSteps,
        skipOversizedTurn: false,
        deferCursorAdvance: false,
      });
      if (!result.ok) throw new Error(result.message);
      if (result.todo.status === "done") setDoneExpanded(true);
      setBannerSuccess(`已同步「${result.todo.title}」${result.hasUnsyncedActivity ? "，仍有新对话待同步" : ""}。`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      syncInFlight.current = false;
      setSyncing(false);
      setEditingTodoId(null);
    }
  }

  async function handleQuickToggleStep(todo: ProjectTodo, stepId: string) {
    if (readOnly) return;
    const now = new Date().toISOString();
    const nextSteps = todo.nextSteps.map((step) =>
      step.id === stepId ? { ...step, done: !step.done, updatedAt: now } : step,
    );
    try {
      const result = await updateTodo({
        id: todo.id,
        expectedRevision: todo.revision,
        workspaceId,
        nextSteps,
      });
      if (!result.ok) {
        setBannerError(result.message);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleToggleLifecycle(todo: ProjectTodo) {
    if (readOnly) return;
    const nextLifecycle = todo.lifecycle === "persisted" ? "ephemeral" : "persisted";
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const result = await updateTodo({
        id: todo.id,
        expectedRevision: todo.revision,
        workspaceId,
        lifecycle: nextLifecycle,
      });
      if (!result.ok) {
        setBannerError(result.message);
        return;
      }
      if (result.exportResults && result.exportResults.length > 0) {
        handleExportResults(result.exportResults);
      } else if (nextLifecycle === "persisted") {
        setBannerSuccess("已标记为沉淀；点击「导出到项目」写入 todolist.md。");
      } else {
        setBannerSuccess("已切回仅插件保存。");
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  }

  async function submitCreate() {
    if (!activeProjectKey) return;
    const trimmedTitle = capture.title.trim();
    if (!trimmedTitle) {
      setCaptureError("请输入任务标题。");
      return;
    }
    setCaptureBusy(true);
    setCaptureError(null);
    try {
      const res = await createTodo({
        projectKey: activeProjectKey,
        projectName: projectInfo?.projectName || workspaceName || activeProjectKey,
        workspaceId,
        title: trimmedTitle,
        progressNote: capture.note.trim(),
        lifecycle: "ephemeral",
        ...(capture.agentId
          ? {
              anchor: {
                agentId: capture.agentId,
                workspaceId,
                serverId: host.id,
                chatTitle: capture.agentTitle ?? undefined,
              },
            }
          : {}),
      });
      if (!res.ok) {
        setCaptureError(res.message);
        return;
      }
      setCapture(CLOSED_CAPTURE_STATE);
      setBannerSuccess(`已创建任务「${res.todo.title}」`);
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : String(err));
    } finally {
      setCaptureBusy(false);
    }
  }

  async function submitMount(todo: ProjectTodo) {
    if (!capture.agentId) {
      setCaptureError("请先选择一个要关联的对话。");
      return;
    }
    setCaptureBusy(true);
    setCaptureError(null);
    try {
      const res = await linkAgent({
        todoId: todo.id,
        expectedRevision: todo.revision,
        agentId: capture.agentId,
        workspaceId,
        serverId: host.id,
        chatTitle: capture.agentTitle ?? undefined,
        appendNote: capture.note.trim() || undefined,
      });
      if (!res.ok) {
        setCaptureError(res.message);
        return;
      }
      setCapture(CLOSED_CAPTURE_STATE);
      setBannerSuccess(
        res.appendedToExisting
          ? `已将进度追加到「${res.todo.title}」`
          : `已关联当前对话至「${res.todo.title}」`,
      );
    } catch (err) {
      setCaptureError(err instanceof Error ? err.message : String(err));
    } finally {
      setCaptureBusy(false);
    }
  }

  function toggleExpandedAnchors(todoId: string) {
    setExpandedAnchorIds((prev) => {
      const next = new Set(prev);
      if (next.has(todoId)) next.delete(todoId);
      else next.add(todoId);
      return next;
    });
  }

  function statusColor(status: TodoStatus): string {
    if (status === "done") return theme.colors.statusSuccess;
    if (status === "blocked") return theme.colors.statusDanger;
    if (status === "in_progress") return theme.colors.accent;
    return theme.colors.foregroundMuted;
  }

  const takeoverModal = (
    <Modal
      title="确认接管已有受控区块"
      open={Boolean(pendingTakeover)}
      onOpenChange={(open) => {
        if (!open) setPendingTakeover(null);
      }}
    >
      <Modal.Content>
        <View style={{ gap: 10 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: styles.fontSm }}>
            {pendingTakeover?.message}
          </Text>
          <Text style={styles.metaText}>目标文件：{pendingTakeover?.targetPath}</Text>
          <Text style={styles.metaText}>文件 SHA-256：{pendingTakeover?.expectedFileSha256}</Text>
          <Text style={styles.warnText}>
            确认后仅替换受控标记之间的内容，区块外内容保持不变；若文件在确认前发生变化需重新确认。
          </Text>
          <View style={[styles.row, { justifyContent: "flex-end" }]}>
            <Pressable
              accessibilityRole="button"
              style={styles.secondaryBtn}
              onPress={() => setPendingTakeover(null)}
            >
              <Text style={styles.secondaryBtnText}>取消</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={exportBusy}
              style={[styles.primaryBtn, { opacity: exportBusy ? 0.5 : 1 }]}
              onPress={() => {
                if (!pendingTakeover) return;
                void runExport({
                  confirmTakeover: {
                    targetPath: pendingTakeover.targetPath,
                    expectedFileSha256: pendingTakeover.expectedFileSha256,
                  },
                });
              }}
            >
              <Text style={styles.primaryBtnText}>确认接管并导出</Text>
            </Pressable>
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );

  if (syncing) {
    return (
      <View style={[styles.root, { padding: styles.pad }]}>
        <Text style={styles.metaText}>正在同步对话进度和计划步骤…</Text>
      </View>
    );
  }

  if (aiDrawer) {
    const syncTodo = aiDrawer.todoId
      ? allTodos.find((item) => item.id === aiDrawer.todoId) ?? null
      : null;
    // P1 #22: When syncing an existing card from "All Projects", bind to that card's own project identity.
    const drawerProjectKey =
      aiDrawer.mode === "sync" && syncTodo ? syncTodo.projectKey : activeProjectKey;
    const drawerProjectName =
      aiDrawer.mode === "sync" && syncTodo
        ? syncTodo.projectName
        : projectInfo?.projectName || workspaceName || drawerProjectKey || "";
    if (drawerProjectKey) {
      return (
        <>
          <AiSyncDrawer
            mode={aiDrawer.mode}
            projectKey={drawerProjectKey}
            projectName={drawerProjectName}
            workspaceId={workspaceId}
            hostId={host.id}
            initialAgentId={aiDrawer.agentId}
            initialAgentTitle={aiDrawer.agentTitle}
            todo={syncTodo}
            readOnly={readOnly}
            theme={theme}
            layout={layout}
            onClose={() => setAiDrawer(null)}
            onSuccess={(message) => {
              setBannerError(null);
              setBannerSuccess(message);
              if (aiDrawer.mode === "sync") {
                setEditingTodoId(null);
              }
            }}
          />
          {takeoverModal}
        </>
      );
    }
  }

  if (editingTodo) {
    return (
      <>
        <TodoCardEditor
          todo={editingTodo}
          workspaceId={workspaceId}
          focusedAgentId={focusedAgentId}
          focusedAgentTitle={focusedAgentTitle}
          hostId={host.id}
          readOnly={readOnly}
          theme={theme}
          layout={layout}
          navigation={navigation}
          onClose={() => setEditingTodoId(null)}
          onExportResult={handleExportResults}
          onOpenAiSync={(agentId, agentTitle) => void handleAiSync(editingTodo, agentId, agentTitle)}
        />
        {takeoverModal}
      </>
    );
  }

  const renderCard = ({ item: todo }: { item: ProjectTodo }) => {
    const doneSteps = todo.nextSteps.filter((step) => step.done).length;
    const noteExpanded = expandedNoteId === todo.id;
    const isExpanded = expandedAnchorIds.has(todo.id);
    const hasNeedsResync = todo.anchors.some((anchor) => anchor.needsResync);
    const hasUnsyncedActivity = todo.anchors.some((anchor) => anchor.hasUnsyncedActivity);
    // Prioritize anchors needing attention so collapsed cards still expose actionable status.
    const sortedAnchors = [...todo.anchors].sort((a, b) => {
      const rank = (anchor: TodoAnchor) =>
        anchor.needsResync ? 0 : anchor.hasUnsyncedActivity ? 1 : 2;
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return b.linkedAt.localeCompare(a.linkedAt);
    });
    const shownAnchors = isExpanded ? sortedAnchors : sortedAnchors.slice(0, 1);
    const hiddenPendingCount = sortedAnchors
      .slice(1)
      .filter((anchor) => anchor.needsResync || anchor.hasUnsyncedActivity).length;

    return (
      <View style={styles.card}>
        <View style={[styles.row, { justifyContent: "space-between", alignItems: "flex-start" }]}>
          <Pressable
            accessibilityRole="button"
            style={{ flex: 1 }}
            onPress={() => setEditingTodoId(todo.id)}
          >
            <Text style={styles.cardTitle}>{todo.title}</Text>
          </Pressable>
          <View style={styles.badge}>
            <Text style={{ color: statusColor(todo.status), fontSize: Math.max(10, styles.fontSm - 1), fontWeight: "600" }}>
              {STATUS_LABELS[todo.status]}
            </Text>
          </View>
        </View>

        <View style={styles.wrapRow}>
          {hasNeedsResync ? (
            <View
              style={[
                styles.badge,
                styles.row,
                { borderColor: theme.colors.statusWarning, gap: 4 },
              ]}
            >
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: theme.colors.statusWarning,
                }}
              />
              <Text
                style={{
                  color: theme.colors.statusWarning,
                  fontSize: Math.max(10, styles.fontSm - 1),
                  fontWeight: "600",
                }}
              >
                历史已回退/重置 · 需重校
              </Text>
            </View>
          ) : hasUnsyncedActivity ? (
            <View
              style={[
                styles.badge,
                styles.row,
                { borderColor: theme.colors.statusDanger, gap: 4 },
              ]}
            >
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: theme.colors.statusDanger,
                }}
              />
              <Text
                style={{
                  color: theme.colors.statusDanger,
                  fontSize: Math.max(10, styles.fontSm - 1),
                  fontWeight: "600",
                }}
              >
                有新对话进展
              </Text>
            </View>
          ) : null}
          <View style={styles.badge}>
            <Text
              style={{
                color:
                  todo.lifecycle === "persisted"
                    ? theme.colors.statusSuccess
                    : theme.colors.foregroundMuted,
                fontSize: Math.max(10, styles.fontSm - 1),
              }}
            >
              {todo.lifecycle === "persisted" ? "已导出到项目" : "仅插件保存"}
            </Text>
          </View>
          {scope === "all" ? (
            <View style={styles.badge}>
              <Text style={styles.metaText}>{todo.projectName}</Text>
            </View>
          ) : null}
          {todo.tags.map((tag) => (
            <View key={tag} style={styles.badge}>
              <Text style={styles.metaText}>#{tag}</Text>
            </View>
          ))}
          <Text style={styles.metaText}>
            rev {todo.revision} · {formatShortDate(todo.updatedAt)}
          </Text>
        </View>

        {todo.progressNote.trim().length > 0 ? (
          <View style={{ gap: 4 }}>
            <Text
              numberOfLines={noteExpanded ? undefined : 3}
              style={{ color: theme.colors.foreground, fontSize: styles.fontSm, lineHeight: styles.fontSm + 5 }}
            >
              {todo.progressNote.trim()}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: noteExpanded }}
              onPress={() => setExpandedNoteId(noteExpanded ? null : todo.id)}
              style={{ alignSelf: "flex-start", paddingVertical: 4 }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: styles.fontSm }}>
                {noteExpanded ? "收起进度" : "展开全文"}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {todo.nextSteps.length > 0 ? (
          <View style={{ gap: 4 }}>
            <Text style={styles.metaText}>
              计划进度：{doneSteps}/{todo.nextSteps.length}
            </Text>
            {todo.nextSteps.map((step) => (
              <Pressable
                key={step.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: step.done }}
                disabled={readOnly}
                onPress={() => void handleQuickToggleStep(todo, step.id)}
                style={[styles.row, { alignItems: "flex-start", paddingVertical: 4 }]}
              >
                <Icon
                  name={step.done ? "CheckSquare" : "Square"}
                  size={14}
                  color={step.done ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
                />
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    lineHeight: styles.fontSm + 5,
                    fontSize: styles.fontSm,
                    color: step.done ? theme.colors.foregroundMuted : theme.colors.foreground,
                    textDecorationLine: step.done ? "line-through" : "none",
                  }}
                >
                  {step.text}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {shownAnchors.length > 0 ? (
          <View style={{ gap: 4 }}>
            {shownAnchors.map((anchor) => {
              const anchorKey = `${todo.id}::${anchor.agentId}`;
              const isMarking = markingAnchorKey === anchorKey;
              const anchorDotColor = anchor.needsResync
                ? theme.colors.statusWarning
                : anchor.hasUnsyncedActivity
                  ? theme.colors.statusDanger
                  : null;
              return (
                <View key={anchor.agentId} style={[styles.row, { gap: 6 }]}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={!canOpenAgent}
                    onPress={() =>
                      navigation?.openAgent({
                        agentId: anchor.agentId,
                        serverId: anchor.serverId ?? host.id,
                      })
                    }
                    style={[styles.row, { flex: 1, minWidth: 0 }]}
                  >
                    {anchorDotColor ? (
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: anchorDotColor,
                        }}
                      />
                    ) : null}
                    <Icon
                      name="MessageSquare"
                      size={13}
                      color={canOpenAgent ? theme.colors.accent : theme.colors.foregroundMuted}
                    />
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        fontSize: styles.fontSm,
                        color: canOpenAgent ? theme.colors.accent : theme.colors.foregroundMuted,
                      }}
                    >
                      {anchor.chatTitle || anchor.agentId}
                    </Text>
                    {anchor.needsResync ? (
                      <Text
                        style={{
                          color: theme.colors.statusWarning,
                          fontSize: Math.max(10, styles.fontSm - 1),
                          fontWeight: "600",
                        }}
                      >
                        需重校
                      </Text>
                    ) : anchor.hasUnsyncedActivity ? (
                      <Text
                        style={{
                          color: theme.colors.statusDanger,
                          fontSize: Math.max(10, styles.fontSm - 1),
                          fontWeight: "600",
                        }}
                      >
                        有新进展
                      </Text>
                    ) : (
                      <Text style={styles.metaText}>{formatShortDate(anchor.linkedAt)}</Text>
                    )}
                  </Pressable>
                  {anchor.needsResync || anchor.hasUnsyncedActivity ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={readOnly || isMarking}
                      onPress={() => void handleMarkAnchorRead(todo, anchor)}
                      style={[
                        styles.secondaryBtn,
                        {
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          opacity: readOnly || isMarking ? 0.5 : 1,
                        },
                      ]}
                    >
                      <Text style={{ color: theme.colors.foreground, fontSize: Math.max(10, styles.fontSm - 1) }}>
                        {isMarking ? "处理中..." : anchor.needsResync ? "确认基线" : "已阅"}
                      </Text>
                    </Pressable>
                  ) : null}
                  {!anchor.needsResync ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={readOnly || !todo.projectKey}
                      onPress={() => void handleAiSync(todo, anchor.agentId, anchor.chatTitle)}
                      style={[
                        styles.secondaryBtn,
                        {
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          opacity: readOnly || !todo.projectKey ? 0.5 : 1,
                        },
                      ]}
                    >
                      <Text style={{ color: theme.colors.accent, fontSize: Math.max(10, styles.fontSm - 1) }}>
                        AI 同步
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
            {sortedAnchors.length > 1 ? (
              <Pressable accessibilityRole="button" onPress={() => toggleExpandedAnchors(todo.id)}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: Math.max(10, styles.fontSm - 1) }}>
                  {isExpanded
                    ? "收起历史会话"
                    : `展开其余 ${sortedAnchors.length - 1} 个关联会话${hiddenPendingCount > 0 ? `（${hiddenPendingCount} 个待处理）` : ""}`}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={[styles.wrapRow, { justifyContent: "flex-end" }]}>
          <Pressable
            accessibilityRole="button"
            disabled={readOnly}
            style={[styles.secondaryBtn, { opacity: readOnly ? 0.5 : 1 }]}
            onPress={() => void handleToggleLifecycle(todo)}
          >
            <Text style={styles.secondaryBtnText}>
              {todo.lifecycle === "persisted" ? "取消沉淀" : "沉淀到项目"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={styles.secondaryBtn}
            onPress={() => setEditingTodoId(todo.id)}
          >
            <Text style={styles.secondaryBtnText}>编辑</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  const listControls = (
      <View style={styles.header}>
        <View style={styles.row}>
          <Text numberOfLines={1} style={styles.title}>
            {scope === "project" ? projectInfo?.projectName || workspaceName || "TodoFlow" : "全部项目 · TodoFlow"}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={readOnly || !activeProjectKey}
            style={[styles.secondaryBtn, { opacity: readOnly || !activeProjectKey ? 0.5 : 1 }]}
            onPress={() =>
              setAiDrawer({
                mode: "new",
                agentId: focusedAgentId,
                agentTitle: focusedAgentTitle,
              })
            }
          >
            <Text style={styles.secondaryBtnText}>AI 新建</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={readOnly || !activeProjectKey}
            style={[styles.primaryBtn, { opacity: readOnly || !activeProjectKey ? 0.5 : 1 }]}
            onPress={() => {
              setCaptureError(null);
              setCapture({
                open: true,
                mode: "create",
                agentId: focusedAgentId,
                agentTitle: focusedAgentTitle,
                title: "",
                note: "",
                onlyLinkedToAgent: false,
              });
            }}
          >
            <Text style={styles.primaryBtnText}>+ 新建</Text>
          </Pressable>
        </View>

        <View style={[styles.wrapRow, { justifyContent: "space-between" }]}>
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              style={[styles.chip, scope === "project" ? styles.chipActive : null]}
              onPress={() => setScope("project")}
            >
              <Text style={scope === "project" ? styles.chipTextActive : styles.chipText}>当前项目</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              style={[styles.chip, scope === "all" ? styles.chipActive : null]}
              onPress={() => setScope("all")}
            >
              <Text style={scope === "all" ? styles.chipTextActive : styles.chipText}>全部项目</Text>
            </Pressable>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={exportBusy || readOnly || !activeProjectKey}
            style={[
              styles.secondaryBtn,
              { opacity: exportBusy || readOnly || !activeProjectKey ? 0.5 : 1 },
            ]}
            onPress={() => void runExport()}
          >
            <Text style={styles.secondaryBtnText}>
              {exportBusy ? "导出中..." : "导出到项目"}
            </Text>
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
          <Pressable
            accessibilityRole="button"
            style={[styles.chip, statusFilter === "all" ? styles.chipActive : null]}
            onPress={() => setStatusFilter("all")}
          >
            <Text style={statusFilter === "all" ? styles.chipTextActive : styles.chipText}>全部</Text>
          </Pressable>
          {STATUS_OPTIONS.map((opt) => (
            <Pressable
              key={opt.value}
              accessibilityRole="button"
              style={[styles.chip, statusFilter === opt.value ? styles.chipActive : null]}
              onPress={() => setStatusFilter(opt.value)}
            >
              <Text style={statusFilter === opt.value ? styles.chipTextActive : styles.chipText}>
                {opt.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        <View style={styles.row}>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="搜索标题、进度或标签..."
            placeholderTextColor={theme.colors.foregroundMuted}
            style={[styles.input, { flex: 1, paddingVertical: layout.compact ? 6 : 7 }]}
          />
          {searchQuery.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              style={styles.secondaryBtn}
              onPress={() => setSearchQuery("")}
            >
              <Text style={styles.secondaryBtnText}>清空</Text>
            </Pressable>
          ) : null}
        </View>

        {availableTags.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            <Pressable
              accessibilityRole="button"
              style={[styles.chip, selectedTag === null ? styles.chipActive : null]}
              onPress={() => setSelectedTag(null)}
            >
              <Text style={selectedTag === null ? styles.chipTextActive : styles.chipText}>
                全部标签
              </Text>
            </Pressable>
            {availableTags.map((tag) => {
              const active = selectedTag === tag;
              return (
                <Pressable
                  key={tag}
                  accessibilityRole="button"
                  style={[styles.chip, active ? styles.chipActive : null]}
                  onPress={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                >
                  <Text style={active ? styles.chipTextActive : styles.chipText}>#{tag}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        <Text numberOfLines={1} style={styles.metaText}>
          焦点会话：
          {focusedAgentId
            ? `${focusedAgentTitle || focusedAgentId.slice(0, 10)}`
            : `无原生 Agent 焦点${focusedPanelId ? ` (${focusedPanelId})` : ""}`}
          {watch.status === "connecting" ? " · 正在连接..." : ""}
          {projectInfo?.status === "unconfirmed" ? " · 项目身份未确认" : ""}
          {projectInfo?.isBareRepo ? " · Bare 仓（请在设置切换 workspace_cwd）" : ""}
        </Text>
      </View>
  );

  return (
    <View style={styles.root}>
      <FlatList
        data={visibleTodos}
        keyExtractor={(item) => item.id}
        renderItem={renderCard}
        style={{ flex: 1, minHeight: 0 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: styles.pad, gap: 10, paddingBottom: 28 }}
        ListHeaderComponent={
          <View style={{ gap: 8 }}>
            {listControls}
            {watch.status === "error" && watch.error ? (
              <View style={styles.bannerError}>
                <Text style={styles.errorText}>订阅异常：{watch.error}</Text>
              </View>
            ) : null}

            {readOnly ? (
              <View style={styles.bannerWarn}>
                <Text style={[styles.warnText, { fontWeight: "600" }]}>
                  存储处于只读保护态（{health.status}）
                </Text>
                {health.message ? <Text style={styles.warnText}>{health.message}</Text> : null}
                {health.backupPath ? (
                  <Text style={styles.metaText}>备份文件：{health.backupPath}</Text>
                ) : null}
              </View>
            ) : null}

            {resolveError ? (
              <View style={styles.bannerError}>
                <Text style={styles.errorText}>项目解析失败：{resolveError}</Text>
              </View>
            ) : null}

            {hasPendingOrFailedExport ? (
              <View style={styles.bannerWarn}>
                <Text style={[styles.warnText, { fontWeight: "600" }]}>
                  项目存在待导出或导出失败的目标
                </Text>
                {projectExportEntries
                  .filter((entry) => entry.pendingExport || Boolean(entry.lastError))
                  .map((entry) => (
                    <View
                      key={`${entry.projectKey}::${entry.targetPath}`}
                      style={[styles.row, { justifyContent: "space-between", alignItems: "center" }]}
                    >
                      <Text style={[styles.metaText, { flex: 1 }]}>
                        {entry.targetPath}：{entry.lastError ? entry.lastError : "待同步写入受控区块"}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={exportBusy || readOnly}
                        style={[styles.secondaryBtn, { opacity: exportBusy || readOnly ? 0.5 : 1 }]}
                        onPress={() => void runExport({ targetPath: entry.targetPath })}
                      >
                        <Text style={styles.secondaryBtnText}>重试</Text>
                      </Pressable>
                    </View>
                  ))}
              </View>
            ) : null}

            {bannerError ? (
              <View style={styles.bannerError}>
                <Text style={styles.errorText}>{bannerError}</Text>
              </View>
            ) : null}

            {bannerSuccess ? (
              <View style={styles.bannerOk}>
                <Text style={styles.okText}>{bannerSuccess}</Text>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          archivedDoneTodos.length > 0 ? null : (
            <View style={[styles.card, { alignItems: "center", paddingVertical: 24 }]}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: styles.fontSm }}>
                {watch.status === "connecting" ? "正在加载任务..." : "暂无匹配的任务卡片"}
              </Text>
              <Text style={styles.metaText}>点击右上角「+ 新建」或使用 /todo 快速记录</Text>
            </View>
          )
        }
        ListFooterComponent={
          archivedDoneTodos.length > 0 || doneEphemeralInProject.length > 0 ? (
            <View style={{ gap: 8, marginTop: 4 }}>
              {archivedDoneTodos.length > 0 ? (
                <View style={{ gap: 8 }}>
                  <View style={[styles.wrapRow, { justifyContent: "space-between" }]}>
                    <Pressable
                      accessibilityRole="button"
                      style={[styles.secondaryBtn, styles.row, { flexShrink: 1 }]}
                      onPress={() => setDoneExpanded((prev) => !prev)}
                    >
                      <Icon
                        name={doneExpanded ? "ChevronDown" : "ChevronRight"}
                        size={14}
                        color={theme.colors.foreground}
                      />
                      <Text style={styles.secondaryBtnText}>
                        已完成（{archivedDoneTodos.length}）
                      </Text>
                    </Pressable>
                    {doneEphemeralInProject.length > 0 ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={readOnly || cleanupBusy}
                        style={[
                          styles.dangerBtn,
                          { opacity: readOnly || cleanupBusy ? 0.5 : 1 },
                        ]}
                        onPress={() => setConfirmCleanupOpen(true)}
                      >
                        <Text style={styles.dangerBtnText}>
                          清理已完成临时项（{doneEphemeralInProject.length}）
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {doneExpanded
                    ? archivedDoneTodos.map((item) => (
                        <View key={item.id}>{renderCard({ item })}</View>
                      ))
                    : null}
                </View>
              ) : (
                <View style={[styles.row, { justifyContent: "flex-end" }]}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={readOnly || cleanupBusy}
                    style={[
                      styles.dangerBtn,
                      { opacity: readOnly || cleanupBusy ? 0.5 : 1 },
                    ]}
                    onPress={() => setConfirmCleanupOpen(true)}
                  >
                    <Text style={styles.dangerBtnText}>
                      清理已完成临时项（{doneEphemeralInProject.length}）
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          ) : null
        }
      />

      <Modal
        title="确认清理已完成临时项"
        open={confirmCleanupOpen}
        onOpenChange={(open) => {
          if (!open && !cleanupBusy) setConfirmCleanupOpen(false);
        }}
      >
        <Modal.Content>
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: styles.fontSm }}>
              将永久删除当前项目下 {doneEphemeralInProject.length} 条状态为「已完成」且「仅插件保存」的任务。
            </Text>
            <Text style={styles.metaText}>
              已导出到项目的任务（persisted）和未完成任务不会被删除。
            </Text>
            <View style={[styles.row, { justifyContent: "flex-end" }]}>
              <Pressable
                accessibilityRole="button"
                disabled={cleanupBusy}
                style={styles.secondaryBtn}
                onPress={() => setConfirmCleanupOpen(false)}
              >
                <Text style={styles.secondaryBtnText}>取消</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={cleanupBusy || readOnly}
                style={[
                  styles.dangerBtn,
                  {
                    backgroundColor: theme.colors.statusDanger,
                    opacity: cleanupBusy || readOnly ? 0.5 : 1,
                  },
                ]}
                onPress={() => void handleCleanupDoneEphemeral()}
              >
                <Text
                  style={{
                    color: theme.colors.accentForeground,
                    fontSize: styles.fontSm,
                    fontWeight: "600",
                  }}
                >
                  {cleanupBusy ? "清理中..." : "确认清理"}
                </Text>
              </Pressable>
            </View>
          </View>
        </Modal.Content>
      </Modal>

      <Modal
        title={capture.mode === "create" ? "新建任务" : "挂载到已有未完成任务"}
        open={capture.open}
        onOpenChange={(open) => {
          if (!open) setCapture(CLOSED_CAPTURE_STATE);
        }}
      >
        <Modal.Content scrollable={false}>
          <View style={{ flex: 1, minHeight: 0, padding: 16, gap: 10 }}>
            <View style={styles.row}>
              <Pressable
                accessibilityRole="button"
                style={[styles.chip, capture.mode === "create" ? styles.chipActive : null, { flex: 1, alignItems: "center" }]}
                onPress={() => setCapture((prev) => ({ ...prev, mode: "create", onlyLinkedToAgent: false }))}
              >
                <Text style={capture.mode === "create" ? styles.chipTextActive : styles.chipText}>新建任务</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={[styles.chip, capture.mode === "mount" ? styles.chipActive : null, { flex: 1, alignItems: "center" }]}
                onPress={() => setCapture((prev) => ({ ...prev, mode: "mount" }))}
              >
                <Text style={capture.mode === "mount" ? styles.chipTextActive : styles.chipText}>挂载已有</Text>
              </Pressable>
            </View>

            {captureError ? <Text style={styles.errorText}>{captureError}</Text> : null}

            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 10, paddingBottom: 16 }}>
              <View style={{ gap: 6 }}>
                <View style={[styles.row, { justifyContent: "space-between" }]}>
                  <Text style={styles.metaText}>
                    关联对话：{capture.agentId ? capture.agentTitle || capture.agentId : "纯手动（不关联）"}
                  </Text>
                  {capture.agentId ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setCapture((prev) => ({ ...prev, agentId: null, agentTitle: null }))}
                    >
                      <Text style={{ color: theme.colors.accent, fontSize: Math.max(10, styles.fontSm - 1) }}>
                        改为纯手动
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {!focusedAgentId && workspaceAgentRefs.length > 0 ? (
                  <View style={{ gap: 4 }}>
                    <Text style={styles.metaText}>从当前工作区选择会话：</Text>
                    {workspaceAgentRefs.map((agentRef) => (
                      <PickerAgentRow
                        key={agentRef.id}
                        agentRef={agentRef}
                        selected={capture.agentId === agentRef.id}
                        theme={theme}
                        onSelect={(id, agentTitle) =>
                          setCapture((prev) => ({ ...prev, agentId: id, agentTitle: agentTitle ?? null }))
                        }
                      />
                    ))}
                  </View>
                ) : null}
              </View>

              {capture.mode === "create" ? (
                <>
                  <TextInput
                    value={capture.title}
                    onChangeText={(text) => setCapture((prev) => ({ ...prev, title: text }))}
                    placeholder="任务标题"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={styles.input}
                  />
                  <TextInput
                    value={capture.note}
                    onChangeText={(text) => setCapture((prev) => ({ ...prev, note: text }))}
                    placeholder="可选：当前进度或快速说明"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    multiline
                    style={styles.multilineInput}
                  />
                  <Pressable
                    accessibilityRole="button"
                    disabled={captureBusy || readOnly}
                    style={[styles.primaryBtn, { opacity: captureBusy || readOnly ? 0.5 : 1 }]}
                    onPress={() => void submitCreate()}
                  >
                    <Text style={styles.primaryBtnText}>
                      {captureBusy ? "创建中..." : "创建任务"}
                    </Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <TextInput
                    value={capture.note}
                    onChangeText={(text) => setCapture((prev) => ({ ...prev, note: text }))}
                    placeholder="可选：追加到目标卡片的进度说明"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    multiline
                    style={styles.multilineInput}
                  />
                  {capture.onlyLinkedToAgent ? (
                    <Text style={styles.metaText}>
                      当前对话关联了多个未完成任务，请选择要追加的目标卡片：
                    </Text>
                  ) : null}
                  {unfinishedForMount.length === 0 ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: styles.fontSm }}>
                      没有可挂载的未完成任务。
                    </Text>
                  ) : (
                    unfinishedForMount.map((todo) => (
                      <Pressable
                        key={todo.id}
                        accessibilityRole="button"
                        disabled={captureBusy || readOnly}
                        onPress={() => void submitMount(todo)}
                        style={styles.card}
                      >
                        <Text style={{ color: theme.colors.foreground, fontSize: styles.fontSm, fontWeight: "600" }}>
                          {todo.title}
                        </Text>
                        <Text style={styles.metaText}>
                          {STATUS_LABELS[todo.status]} · rev {todo.revision}
                          {capture.agentId && todo.anchors.some((a) => a.agentId === capture.agentId)
                            ? " · 已关联（将追加说明）"
                            : ""}
                        </Text>
                      </Pressable>
                    ))
                  )}
                </>
              )}
            </ScrollView>
          </View>
        </Modal.Content>
      </Modal>

      {takeoverModal}
    </View>
  );
}
