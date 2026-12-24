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
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { z } from "zod";
import {
  aiApplyDiffRpc,
  aiPreviewContextRpc,
  aiSyncDiffRpc,
  projectResolveRpc,
  todosCreateRpc,
  todosLinkAgentRpc,
  todosMarkReadRpc,
  todosUpdateRpc,
  type ProjectResolveOutput,
} from "../shared/contracts";
import { trimAiNewStepsToOpenLimit, type ProjectTodo, type TodoAnchor } from "../shared/schema";
import { pluginSettingsDefinition } from "../shared/settings";
import { AiSyncDrawer } from "./AiSyncDrawer";
import { TodoCardEditor } from "./TodoCardEditor";
import { formatShortDate, useTodosWatch } from "./watch-store";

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

interface CaptureModalState {
  open: boolean;
  mode: "create" | "mount";
  agentId: string | null;
  agentTitle: string | null;
  title: string;
  note: string;
  onlyLinkedToAgent: boolean;
  selectedTodoId: string | null;
}

const CLOSED_CAPTURE_STATE: CaptureModalState = {
  open: false,
  mode: "create",
  agentId: null,
  agentTitle: null,
  title: "",
  note: "",
  onlyLinkedToAgent: false,
  selectedTodoId: null,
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

export interface TodoPanelProps extends PluginWorkspacePanelProps<TodoPanelParams> {
  onOpenSettings?: () => void;
}

export function TodoPanel({
  theme,
  layout,
  host,
  workspaceId,
  params,
  revision,
  navigation,
  onOpenSettings,
}: TodoPanelProps) {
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
  const [syncingAnchorKey, setSyncingAnchorKey] = useState<string | null>(null);
  const resolveProject = useRpc(projectResolveRpc);
  const createTodo = useRpc(todosCreateRpc);
  const linkAgent = useRpc(todosLinkAgentRpc);
  const markRead = useRpc(todosMarkReadRpc);
  const updateTodo = useRpc(todosUpdateRpc);

  const [projectInfo, setProjectInfo] = useState<ProjectResolveOutput | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [scope, setScope] = useState<"project" | "all">("project");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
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

  const [markingAnchorKey, setMarkingAnchorKey] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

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
        selectedTodoId: null,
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
        selectedTodoId: null,
      });
    }
  }, [params.action, params.agentId, params.note, revision, focusedAgentId, focusedAgentTitle]);

  const health = watch.event?.health ?? { status: "ok" as const };
  const readOnly = health.status !== "ok";
  const allTodos = watch.event?.todos ?? [];

  const activeProjectKey = projectInfo?.projectKey ?? null;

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

  const visibleTodos = useMemo(() => {
    if (!selectedTag) return scopedTodos;
    return scopedTodos.filter((todo) => todo.tags.includes(selectedTag));
  }, [scopedTodos, selectedTag]);

  const mountCandidates = useMemo(() => {
    return allTodos.filter((todo) => {
      if (activeProjectKey && todo.projectKey !== activeProjectKey) return false;
      if (capture.onlyLinkedToAgent && capture.agentId) {
        return todo.anchors.some((anchor) => anchor.agentId === capture.agentId);
      }
      return true;
    });
  }, [allTodos, activeProjectKey, capture.onlyLinkedToAgent, capture.agentId]);

  const selectedMountTodo = useMemo(
    () =>
      capture.selectedTodoId
        ? mountCandidates.find((todo) => todo.id === capture.selectedTodoId) ?? null
        : null,
    [mountCandidates, capture.selectedTodoId],
  );

  useEffect(() => {
    if (capture.selectedTodoId && !mountCandidates.some((todo) => todo.id === capture.selectedTodoId)) {
      setCapture((prev) => ({ ...prev, selectedTodoId: null }));
    }
  }, [capture.selectedTodoId, mountCandidates]);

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

  async function handleAiSync(
    todo: ProjectTodo,
    agentId: string,
    agentTitle?: string | null,
  ): Promise<{ ok: boolean; message: string; todo?: ProjectTodo } | void> {
    if (readOnly || syncInFlight.current) return;
    const openReview = () => setAiDrawer({ mode: "sync", agentId, agentTitle, todoId: todo.id });
    if (settings.status !== "ready" || !settings.values.oneClickSync || settings.saveError || settings.saving) {
      openReview();
      return;
    }

    // Start only on the user's click. Settings updates and rerenders must never send a request.
    const anchorKey = `${todo.id}::${agentId}`;
    syncInFlight.current = true;
    setSyncingAnchorKey(anchorKey);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const preview = await previewContext({
        mode: "sync", todoId: todo.id, projectKey: todo.projectKey, workspaceId, agentId,
      });
      if (!preview.ok) {
        if (preview.code === "no_new_turns") {
          setBannerSuccess(preview.message);
          return { ok: true, message: preview.message };
        }
        throw new Error(preview.message);
      }
      if (preview.settingsRevision !== settings.revision || preview.baseRevision !== todo.revision) {
        throw new Error("设置或任务已更新，请刷新后再同步。");
      }
      if (preview.oversizedFirstTurn) {
        openReview();
        return;
      }
      const draft = await syncDiff({ previewId: preview.previewId });
      if (!draft.ok) throw new Error(draft.message);
      const trimmedNewSteps = trimAiNewStepsToOpenLimit(
        draft.currentTodo.nextSteps,
        draft.diff.completeStepIds,
        draft.diff.removeStepIds,
        draft.diff.newSteps,
      );
      const result = await applyDiff({
        draftId: draft.draftId,
        todoId: todo.id,
        baseRevision: draft.baseRevision,
        agentId,
        expectedSyncedEpoch: draft.expectedSyncedEpoch,
        expectedSyncedSeq: draft.expectedSyncedSeq,
        acceptTitle: true,
        acceptProgressNote: true,
        acceptCompleteStepIds: draft.diff.completeStepIds,
        acceptRemoveStepIds: draft.diff.removeStepIds,
        acceptNewSteps: trimmedNewSteps,
        skipOversizedTurn: false,
        deferCursorAdvance: false,
      });
      if (!result.ok) throw new Error(result.message);
      const message = `已同步「${result.todo.title}」${result.hasUnsyncedActivity ? "，仍有新对话待同步" : ""}。`;
      setBannerSuccess(message);
      return { ok: true, message, todo: result.todo };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setBannerError(message);
      return { ok: false, message };
    } finally {
      syncInFlight.current = false;
      setSyncingAnchorKey((prev) => (prev === anchorKey ? null : prev));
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
      );
    }
  }

  if (editingTodo) {
    const editingSyncingAgentId =
      syncingAnchorKey && syncingAnchorKey.startsWith(`${editingTodo.id}::`)
        ? syncingAnchorKey.slice(editingTodo.id.length + 2)
        : null;
    return (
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
        syncingAgentId={editingSyncingAgentId}
        onClose={() => setEditingTodoId(null)}
        onOpenAiSync={(agentId, agentTitle) => handleAiSync(editingTodo, agentId, agentTitle)}
      />
    );
  }

  const renderCard = ({ item: todo }: { item: ProjectTodo }) => {
    const doneSteps = todo.nextSteps.filter((step) => step.done).length;
    const noteExpanded = expandedNoteId === todo.id;
    const isExpanded = expandedAnchorIds.has(todo.id);
    const hasNeedsResync = todo.anchors.some(
      (anchor) => !anchor.archivedAt && anchor.needsResync,
    );
    const hasUnsyncedActivity = todo.anchors.some(
      (anchor) => !anchor.archivedAt && anchor.hasUnsyncedActivity,
    );
    // Prioritize active anchors needing attention; archived anchors always sort after active ones.
    const sortedAnchors = [...todo.anchors].sort((a, b) => {
      const rank = (anchor: TodoAnchor) =>
        anchor.archivedAt ? 3 : anchor.needsResync ? 0 : anchor.hasUnsyncedActivity ? 1 : 2;
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return b.linkedAt.localeCompare(a.linkedAt);
    });
    const shownAnchors = isExpanded ? sortedAnchors : sortedAnchors.slice(0, 1);
    const hiddenPendingCount = sortedAnchors
      .slice(1)
      .filter((anchor) => !anchor.archivedAt && (anchor.needsResync || anchor.hasUnsyncedActivity)).length;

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
              const isArchived = Boolean(anchor.archivedAt);
              const anchorKey = `${todo.id}::${anchor.agentId}`;
              const isMarking = markingAnchorKey === anchorKey;
              const anchorDotColor = isArchived
                ? null
                : anchor.needsResync
                  ? theme.colors.statusWarning
                  : anchor.hasUnsyncedActivity
                    ? theme.colors.statusDanger
                    : null;
              return (
                <View key={anchor.agentId} style={[styles.row, { gap: 6, opacity: isArchived ? 0.78 : 1 }]}>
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
                      color={
                        isArchived
                          ? theme.colors.foregroundMuted
                          : canOpenAgent
                            ? theme.colors.accent
                            : theme.colors.foregroundMuted
                      }
                    />
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        fontSize: styles.fontSm,
                        color: isArchived
                          ? theme.colors.foregroundMuted
                          : canOpenAgent
                            ? theme.colors.accent
                            : theme.colors.foregroundMuted,
                      }}
                    >
                      {anchor.chatTitle || anchor.agentId}
                    </Text>
                    {isArchived ? (
                      <View style={styles.badge}>
                        <Text
                          style={{
                            color: theme.colors.foregroundMuted,
                            fontSize: Math.max(10, styles.fontSm - 2),
                          }}
                        >
                          已归档
                        </Text>
                      </View>
                    ) : anchor.needsResync ? (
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
                  {!isArchived && (anchor.needsResync || anchor.hasUnsyncedActivity) ? (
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
                  {!isArchived && !anchor.needsResync ? (() => {
                    const isSyncingThis = syncingAnchorKey === anchorKey;
                    const isAnySyncing = syncingAnchorKey !== null;
                    return (
                      <Pressable
                        accessibilityRole="button"
                        disabled={readOnly || !todo.projectKey || isAnySyncing}
                        onPress={() => void handleAiSync(todo, anchor.agentId, anchor.chatTitle)}
                        style={[
                          styles.secondaryBtn,
                          styles.row,
                          {
                            gap: 4,
                            paddingHorizontal: 6,
                            paddingVertical: 2,
                            opacity: readOnly || !todo.projectKey || (isAnySyncing && !isSyncingThis) ? 0.5 : 1,
                          },
                        ]}
                      >
                        {isSyncingThis ? (
                          <ActivityIndicator size="small" color={theme.colors.accent} />
                        ) : null}
                        <Text style={{ color: theme.colors.accent, fontSize: Math.max(10, styles.fontSm - 1) }}>
                          {isSyncingThis ? "同步中" : "AI 同步"}
                        </Text>
                      </Pressable>
                    );
                  })() : null}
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
                selectedTodoId: null,
              });
            }}
          >
            <Text style={styles.primaryBtnText}>+ 新建</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="打开设置"
            style={[styles.secondaryBtn, { paddingHorizontal: 7, paddingVertical: 5 }]}
            onPress={() => onOpenSettings?.()}
          >
            <Icon name="Settings" size={14} color={theme.colors.foreground} />
          </Pressable>
        </View>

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
          <View style={[styles.card, { alignItems: "center", paddingVertical: 24 }]}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: styles.fontSm }}>
              {watch.status === "connecting" ? "正在加载任务..." : "暂无匹配的任务卡片"}
            </Text>
            <Text style={styles.metaText}>点击右上角「+ 新建」或使用 /todo 快速记录</Text>
          </View>
        }
      />

      <Modal
        title={capture.mode === "create" ? "新建任务" : "挂载到已有任务"}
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
                onPress={() =>
                  setCapture((prev) => ({
                    ...prev,
                    mode: "create",
                    onlyLinkedToAgent: false,
                    selectedTodoId: null,
                  }))
                }
              >
                <Text style={capture.mode === "create" ? styles.chipTextActive : styles.chipText}>新建任务</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={[styles.chip, capture.mode === "mount" ? styles.chipActive : null, { flex: 1, alignItems: "center" }]}
                onPress={() =>
                  setCapture((prev) => ({
                    ...prev,
                    mode: "mount",
                    selectedTodoId: null,
                  }))
                }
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
                      当前对话关联了多个任务，请选择要追加的目标卡片：
                    </Text>
                  ) : null}
                  {mountCandidates.length === 0 ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: styles.fontSm }}>
                      没有可挂载的任务。
                    </Text>
                  ) : (
                    <>
                      {mountCandidates.map((todo) => {
                        const selected = capture.selectedTodoId === todo.id;
                        const alreadyLinked = Boolean(
                          capture.agentId && todo.anchors.some((a) => a.agentId === capture.agentId),
                        );
                        return (
                          <Pressable
                            key={todo.id}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            disabled={captureBusy || readOnly}
                            onPress={() =>
                              setCapture((prev) => ({ ...prev, selectedTodoId: todo.id }))
                            }
                            style={[
                              styles.card,
                              {
                                borderWidth: selected ? 2 : 1,
                                borderColor: selected ? theme.colors.accent : theme.colors.border,
                                backgroundColor: selected
                                  ? theme.colors.surface2
                                  : theme.colors.surface1,
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 8,
                              },
                            ]}
                          >
                            <Icon
                              name={selected ? "CheckSquare" : "Square"}
                              size={15}
                              color={selected ? theme.colors.accent : theme.colors.foregroundMuted}
                            />
                            <View style={{ flex: 1, gap: 2 }}>
                              <Text style={{ color: theme.colors.foreground, fontSize: styles.fontSm, fontWeight: "600" }}>
                                {todo.title}
                              </Text>
                              <Text style={styles.metaText}>
                                rev {todo.revision}
                                {alreadyLinked ? " · 已关联（将追加说明）" : ""}
                                {selected ? " · 已选中" : ""}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })}
                      <Pressable
                        accessibilityRole="button"
                        disabled={captureBusy || readOnly || !selectedMountTodo || !capture.agentId}
                        style={[
                          styles.primaryBtn,
                          {
                            opacity:
                              captureBusy || readOnly || !selectedMountTodo || !capture.agentId
                                ? 0.5
                                : 1,
                          },
                        ]}
                        onPress={() => {
                          if (!selectedMountTodo) return;
                          void submitMount(selectedMountTodo);
                        }}
                      >
                        <Text style={styles.primaryBtnText}>
                          {captureBusy
                            ? "挂载中..."
                            : selectedMountTodo &&
                                capture.agentId &&
                                selectedMountTodo.anchors.some((a) => a.agentId === capture.agentId)
                              ? "确认追加说明"
                              : "确认挂载"}
                        </Text>
                      </Pressable>
                    </>
                  )}
                </>
              )}
            </ScrollView>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}
