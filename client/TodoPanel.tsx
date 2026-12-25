import {
  defineTranslations,
  useTranslation,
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
import type { ProjectTodo, TodoAnchor } from "../shared/schema";
import { pluginSettingsDefinition } from "../shared/settings";
import { AiSyncDrawer } from "./AiSyncDrawer";
import {
  errNotice,
  rawNotice,
  resolveAiDrawerSuccessNotice,
  resolveSyncCallbackNotice,
  sharedNoticeMessages,
  translateServerMessage,
  type AiDrawerSuccessNotice,
  type RawNotice,
  type SyncCallbackNotice,
} from "./i18n";
import { TodoCardEditor } from "./TodoCardEditor";
import { formatShortDate, useTodosWatch } from "./watch-store";

const panelMessages = defineTranslations({
  resources: {
    en: {
      allTitle: "All projects · TodoFlow",
      aiNew: "New with AI",
      create: "+ New",
      settings: "Open settings",
      current: "Current project",
      all: "All projects",
      tags: "All tags",
      focus: "Active chat: ",
      none: "None",
      connecting: " · Connecting…",
      unconfirmed: " · Project unconfirmed",
      loading: "Loading tasks…",
      empty: "No matching tasks",
      hint: "Select + New or use /todo to capture a task.",
      collapse: "Show less",
      expand: "Show more",
      progress: "Plan progress: ",
      edit: "Edit",
      sync: "AI sync",
      syncing: "Syncing",
      archived: "Archived",
      currentChat: "Current chat",
      unread: "New chat activity",
      reset: "History changed · Reset baseline",
      read: "Mark read",
      baseline: "Confirm baseline",
      hide: "Hide other chats",
      needsResyncShort: "Needs reset",
      newActivityShort: "New activity",
      processing: "Working…",
      expandMoreAnchors: "Show {{count}} more linked chats",
      expandMoreAnchorsPending: "Show {{count}} more linked chats ({{pending}} pending)",
      baselineConfirmed: "Confirmed new baseline for \"{{chat}}\"",
      markedRead: "Marked \"{{chat}}\" as read",
      titleRequired: "Enter a task title.",
      createdOk: "Created task \"{{title}}\"",
      selectChatRequired: "Select a chat to link first.",
      appendedOk: "Appended progress to \"{{title}}\"",
      linkedOk: "Linked chat to \"{{title}}\"",
      watchError: "Subscription error: {{error}}",
      readOnlyBanner: "Storage is in read-only protection mode ({{status}})",
      backupFile: "Backup file: {{path}}",
      resolveError: "Failed to resolve project: {{error}}",
      expandDoneSteps: "Show {{count}} earlier completed",
      collapseDoneSteps: "Hide earlier completed",
      modalCreateTitle: "New task",
      modalMountTitle: "Link to existing task",
      linkedChat: "Linked chat: ",
      manualOnly: "Manual only (no link)",
      switchToManual: "Switch to manual",
      pickChatFromWorkspace: "Pick a chat from this workspace:",
      titlePlaceholder: "Task title",
      notePlaceholderCreate: "Optional: current progress or quick note",
      notePlaceholderMount: "Optional: progress note to append",
      creating: "Creating…",
      createTask: "Create task",
      multiLinkedHint: "This chat is linked to multiple tasks. Choose the card to append to:",
      noMountCandidates: "No tasks available to link.",
      alreadyLinked: " · Linked (will append note)",
      selected: " · Selected",
      linking: "Linking…",
      confirmAppend: "Append note",
      confirmMount: "Confirm link",
    },
    zh: {
      allTitle: "全部项目 · TodoFlow",
      aiNew: "AI 新建",
      create: "+ 新建",
      settings: "打开设置",
      current: "当前项目",
      all: "全部项目",
      tags: "全部标签",
      focus: "焦点会话：",
      none: "无原生 Agent 焦点",
      connecting: " · 正在连接...",
      unconfirmed: " · 项目身份未确认",
      loading: "正在加载任务...",
      empty: "暂无匹配的任务卡片",
      hint: "点击右上角「+ 新建」或使用 /todo 快速记录",
      collapse: "收起进度",
      expand: "展开全文",
      progress: "计划进度：",
      edit: "编辑",
      sync: "AI 同步",
      syncing: "同步中",
      archived: "已归档",
      currentChat: "当前对话",
      unread: "有新对话进展",
      reset: "历史已回退/重置 · 需重校",
      read: "已阅",
      baseline: "确认基线",
      hide: "收起历史会话",
      needsResyncShort: "需重校",
      newActivityShort: "有新进展",
      processing: "处理中...",
      expandMoreAnchors: "展开其余 {{count}} 个关联会话",
      expandMoreAnchorsPending: "展开其余 {{count}} 个关联会话（{{pending}} 个待处理）",
      baselineConfirmed: "已确认会话「{{chat}}」的新基线",
      markedRead: "已标记会话「{{chat}}」为已阅",
      titleRequired: "请输入任务标题。",
      createdOk: "已创建任务「{{title}}」",
      selectChatRequired: "请先选择一个要关联的对话。",
      appendedOk: "已将进度追加到「{{title}}」",
      linkedOk: "已关联当前对话至「{{title}}」",
      watchError: "订阅异常：{{error}}",
      readOnlyBanner: "存储处于只读保护态（{{status}}）",
      backupFile: "备份文件：{{path}}",
      resolveError: "项目解析失败：{{error}}",
      expandDoneSteps: "展开更早的 {{count}} 项已完成",
      collapseDoneSteps: "收起更早已完成项",
      modalCreateTitle: "新建任务",
      modalMountTitle: "挂载到已有任务",
      linkedChat: "关联对话：",
      manualOnly: "纯手动（不关联）",
      switchToManual: "改为纯手动",
      pickChatFromWorkspace: "从当前工作区选择会话：",
      titlePlaceholder: "任务标题",
      notePlaceholderCreate: "可选：当前进度或快速说明",
      notePlaceholderMount: "可选：追加到目标卡片的进度说明",
      creating: "创建中...",
      createTask: "创建任务",
      multiLinkedHint: "当前对话关联了多个任务，请选择要追加的目标卡片：",
      noMountCandidates: "没有可挂载的任务。",
      alreadyLinked: " · 已关联（将追加说明）",
      selected: " · 已选中",
      linking: "挂载中...",
      confirmAppend: "确认追加说明",
      confirmMount: "确认挂载",
    },
  },
});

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

type PanelNotice =
  | RawNotice
  | { readonly kind: "drawerSuccess"; readonly notice: AiDrawerSuccessNotice }
  | { readonly kind: "syncCallback"; readonly notice: SyncCallbackNotice }
  | { readonly kind: "key"; readonly key: "titleRequired" | "selectChatRequired" }
  | {
      readonly kind: "titled";
      readonly key: "baselineConfirmed" | "markedRead" | "createdOk" | "appendedOk" | "linkedOk";
      readonly value: string;
    };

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
  const { t, locale } = useTranslation(panelMessages);
  const { t: tShared } = useTranslation(sharedNoticeMessages);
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
  const [expandedStepsIds, setExpandedStepsIds] = useState<ReadonlySet<string>>(new Set());
  const [pinnedDoneByTodo, setPinnedDoneByTodo] = useState<
    Record<string, { readonly ids: readonly string[]; readonly revision: number }>
  >({});
  const [stickyFocusedAgentId, setStickyFocusedAgentId] = useState<string | null>(null);
  const [expandedNoteId, setExpandedNoteId] = useState<string | null>(null);
  const flatListRef = useRef<{ scrollToOffset?: (params: { offset: number; animated?: boolean }) => void } | null>(
    null,
  );
  const prevSortAgentIdRef = useRef<string | null>(null);

  const [capture, setCapture] = useState<CaptureModalState>(CLOSED_CAPTURE_STATE);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [captureError, setCaptureError] = useState<PanelNotice | null>(null);

  const [markingAnchorKey, setMarkingAnchorKey] = useState<string | null>(null);
  const togglingTodoIdsRef = useRef<Set<string>>(new Set());
  const [togglingTodoIds, setTogglingTodoIds] = useState<ReadonlySet<string>>(new Set());
  const [bannerError, setBannerError] = useState<PanelNotice | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<PanelNotice | null>(null);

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

  useEffect(() => {
    setStickyFocusedAgentId(null);
  }, [workspaceId]);

  useEffect(() => {
    if (focusedAgentId) {
      setStickyFocusedAgentId(focusedAgentId);
      return;
    }
    const isSelfPanel =
      focusedPanelId === "todos" ||
      Boolean(focusedPanelId && focusedPanelId.endsWith("/todos"));
    if (!isSelfPanel) {
      setStickyFocusedAgentId(null);
    }
  }, [focusedAgentId, focusedPanelId]);

  const sortAgentId = focusedAgentId ?? stickyFocusedAgentId;

  useEffect(() => {
    setPinnedDoneByTodo({});
  }, [sortAgentId]);

  useEffect(() => {
    setPinnedDoneByTodo((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next: Record<string, { readonly ids: readonly string[]; readonly revision: number }> = {};
      for (const todoId of keys) {
        const entry = prev[todoId];
        const todo = allTodos.find((item) => item.id === todoId);
        if (!todo || todo.revision > entry.revision) {
          changed = true;
          continue;
        }
        next[todoId] = entry;
      }
      return changed ? next : prev;
    });
  }, [allTodos]);

  const activeProjectKey = projectInfo?.projectKey ?? null;

  const scopedTodos = useMemo(() => {
    const focusRank = (todo: ProjectTodo): number => {
      if (!sortAgentId) return 2;
      const matched = todo.anchors.find((anchor) => anchor.agentId === sortAgentId);
      if (!matched) return 2;
      return matched.archivedAt ? 1 : 0;
    };
    return allTodos
      .filter((todo) => {
        if (scope === "project" && activeProjectKey && todo.projectKey !== activeProjectKey) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rankDiff = focusRank(a) - focusRank(b);
        if (rankDiff !== 0) return rankDiff;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [allTodos, scope, activeProjectKey, sortAgentId]);

  useEffect(() => {
    const prevAgent = prevSortAgentIdRef.current;
    prevSortAgentIdRef.current = sortAgentId;
    if (!sortAgentId || sortAgentId === prevAgent) return;
    if (scopedTodos.some((todo) => todo.anchors.some((a) => a.agentId === sortAgentId))) {
      flatListRef.current?.scrollToOffset?.({ offset: 0, animated: true });
    }
  }, [sortAgentId, scopedTodos]);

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
        setBannerError(rawNotice(result.message));
        return;
      }
      const chat = anchor.chatTitle || anchor.agentId;
      setBannerSuccess({
        kind: "titled",
        key: anchor.needsResync ? "baselineConfirmed" : "markedRead",
        value: chat,
      });
    } catch (err) {
      setBannerError(errNotice(err));
    } finally {
      setMarkingAnchorKey((prev) => (prev === key ? null : prev));
    }
  }

  async function handleAiSync(
    todo: ProjectTodo,
    agentId: string,
    agentTitle?: string | null,
  ): Promise<{ ok: boolean; notice: SyncCallbackNotice; todo?: ProjectTodo } | void> {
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
          const notice = rawNotice(preview.message);
          setBannerSuccess(notice);
          return { ok: true, notice };
        }
        throw new Error(preview.message);
      }
      if (preview.settingsRevision !== settings.revision || preview.baseRevision !== todo.revision) {
        const notice: SyncCallbackNotice = { kind: "staleSyncError" };
        setBannerError({ kind: "syncCallback", notice });
        return { ok: false, notice };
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
        acceptProgressNote: true,
        acceptCompleteStepIds: draft.diff.completeStepIds,
        acceptRemoveStepIds: draft.diff.removeStepIds,
        acceptNewSteps: draft.diff.newSteps,
        skipOversizedTurn: false,
        deferCursorAdvance: false,
      });
      if (!result.ok) throw new Error(result.message);
      const notice: SyncCallbackNotice = {
        kind: "syncedOk",
        title: result.todo.title,
        hasUnsyncedActivity: result.hasUnsyncedActivity,
      };
      setBannerSuccess({ kind: "syncCallback", notice });
      return { ok: true, notice, todo: result.todo };
    } catch (err) {
      const notice = errNotice(err);
      setBannerError(notice);
      return { ok: false, notice };
    } finally {
      syncInFlight.current = false;
      setSyncingAnchorKey((prev) => (prev === anchorKey ? null : prev));
    }
  }

  async function handleQuickToggleStep(todo: ProjectTodo, stepId: string) {
    if (readOnly || togglingTodoIdsRef.current.has(todo.id)) return;
    const targetStep = todo.nextSteps.find((step) => step.id === stepId);
    if (!targetStep) return;
    togglingTodoIdsRef.current.add(todo.id);
    setTogglingTodoIds((prev) => {
      const next = new Set(prev);
      next.add(todo.id);
      return next;
    });
    const markingDone = !targetStep.done;
    const prevPinnedEntry = pinnedDoneByTodo[todo.id];
    const nextRevision = todo.revision + 1;

    setPinnedDoneByTodo((prev) => {
      const current = prev[todo.id];
      const baseIds = current && todo.revision <= current.revision ? current.ids : [];
      const nextIds = markingDone
        ? baseIds.includes(stepId)
          ? baseIds
          : [...baseIds, stepId]
        : baseIds.filter((id) => id !== stepId);
      if (nextIds.length === 0) {
        if (!(todo.id in prev)) return prev;
        const { [todo.id]: _removed, ...rest } = prev;
        return rest;
      }
      return {
        ...prev,
        [todo.id]: { ids: nextIds, revision: nextRevision },
      };
    });

    const restorePinned = () => {
      setPinnedDoneByTodo((prev) => {
        if (!prevPinnedEntry) {
          const { [todo.id]: _removed, ...rest } = prev;
          return rest;
        }
        return { ...prev, [todo.id]: prevPinnedEntry };
      });
    };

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
        restorePinned();
        setBannerError(rawNotice(result.message));
        return;
      }
      setPinnedDoneByTodo((prev) => {
        const entry = prev[todo.id];
        if (!entry) return prev;
        return {
          ...prev,
          [todo.id]: { ids: entry.ids, revision: result.todo.revision },
        };
      });
    } catch (err) {
      restorePinned();
      setBannerError(errNotice(err));
    } finally {
      togglingTodoIdsRef.current.delete(todo.id);
      setTogglingTodoIds((prev) => {
        if (!prev.has(todo.id)) return prev;
        const next = new Set(prev);
        next.delete(todo.id);
        return next;
      });
    }
  }

  async function submitCreate() {
    if (!activeProjectKey) return;
    const trimmedTitle = capture.title.trim();
    if (!trimmedTitle) {
      setCaptureError({ kind: "key", key: "titleRequired" });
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
        setCaptureError(rawNotice(res.message));
        return;
      }
      setCapture(CLOSED_CAPTURE_STATE);
      setBannerSuccess({ kind: "titled", key: "createdOk", value: res.todo.title });
    } catch (err) {
      setCaptureError(errNotice(err));
    } finally {
      setCaptureBusy(false);
    }
  }

  async function submitMount(todo: ProjectTodo) {
    if (!capture.agentId) {
      setCaptureError({ kind: "key", key: "selectChatRequired" });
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
        setCaptureError(rawNotice(res.message));
        return;
      }
      setCapture(CLOSED_CAPTURE_STATE);
      setBannerSuccess({
        kind: "titled",
        key: res.appendedToExisting ? "appendedOk" : "linkedOk",
        value: res.todo.title,
      });
    } catch (err) {
      setCaptureError(errNotice(err));
    } finally {
      setCaptureBusy(false);
    }
  }

  function renderNotice(notice: PanelNotice): string {
    switch (notice.kind) {
      case "raw":
        return translateServerMessage(notice.text, locale);
      case "drawerSuccess":
        return resolveAiDrawerSuccessNotice(notice.notice, tShared);
      case "syncCallback":
        return resolveSyncCallbackNotice(notice.notice, tShared, locale);
      case "key":
        return t(notice.key);
      case "titled":
        return notice.key === "baselineConfirmed" || notice.key === "markedRead"
          ? t(notice.key, { chat: notice.value })
          : t(notice.key, { title: notice.value });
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

  function toggleExpandedSteps(todoId: string) {
    setExpandedStepsIds((prev) => {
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
          onSuccess={(notice) => {
            setBannerError(null);
            setBannerSuccess({ kind: "drawerSuccess", notice });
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
    const isFocusedTodo = Boolean(
      sortAgentId && todo.anchors.some((anchor) => !anchor.archivedAt && anchor.agentId === sortAgentId),
    );
    // Prioritize focused conversation first, then active anchors needing attention; archived anchors last.
    const sortedAnchors = [...todo.anchors].sort((a, b) => {
      const rank = (anchor: TodoAnchor) =>
        anchor.archivedAt
          ? 4
          : sortAgentId && anchor.agentId === sortAgentId
            ? 0
            : anchor.needsResync
              ? 1
              : anchor.hasUnsyncedActivity
                ? 2
                : 3;
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return b.linkedAt.localeCompare(a.linkedAt);
    });
    const shownAnchors = isExpanded ? sortedAnchors : sortedAnchors.slice(0, 1);
    const hiddenPendingCount = sortedAnchors
      .slice(1)
      .filter((anchor) => !anchor.archivedAt && (anchor.needsResync || anchor.hasUnsyncedActivity)).length;

    return (
      <View style={[styles.card, isFocusedTodo ? { borderColor: theme.colors.accent } : null]}>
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
          {isFocusedTodo ? (
            <View
              style={[
                styles.badge,
                { borderColor: theme.colors.accent, backgroundColor: theme.colors.surface2 },
              ]}
            >
              <Text
                style={{
                  color: theme.colors.accent,
                  fontSize: Math.max(10, styles.fontSm - 1),
                  fontWeight: "600",
                }}
              >
                {t("currentChat")}
              </Text>
            </View>
          ) : null}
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
                {t("reset")}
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
                {t("unread")}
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
                {noteExpanded ? t("collapse") : t("expand")}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {todo.nextSteps.length > 0 ? (() => {
          const pinnedEntry = pinnedDoneByTodo[todo.id];
          const activePinnedIds =
            pinnedEntry && todo.revision <= pinnedEntry.revision
              ? new Set(pinnedEntry.ids)
              : null;
          const foldedDoneList = todo.nextSteps.filter(
            (step) => step.done && !activePinnedIds?.has(step.id),
          );
          const inPlaceSteps = todo.nextSteps.filter(
            (step) => !step.done || Boolean(activePinnedIds?.has(step.id)),
          );
          const hiddenDoneCount = Math.max(0, foldedDoneList.length - 2);
          const stepsExpanded = expandedStepsIds.has(todo.id);
          const visibleDoneSteps =
            stepsExpanded || hiddenDoneCount === 0 ? foldedDoneList : foldedDoneList.slice(-2);
          const shownSteps = [...visibleDoneSteps, ...inPlaceSteps];
          const isTogglingTodo = togglingTodoIds.has(todo.id);
          return (
            <View style={{ gap: 4 }}>
              <Text style={styles.metaText}>
                {t("progress")}{doneSteps}/{todo.nextSteps.length}
              </Text>
              {hiddenDoneCount > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: stepsExpanded }}
                  onPress={() => toggleExpandedSteps(todo.id)}
                  style={{ alignSelf: "flex-start", paddingVertical: 2 }}
                >
                  <Text style={{ color: theme.colors.accent, fontSize: Math.max(10, styles.fontSm - 1) }}>
                    {stepsExpanded
                      ? t("collapseDoneSteps")
                      : t("expandDoneSteps", { count: hiddenDoneCount })}
                  </Text>
                </Pressable>
              ) : null}
              {shownSteps.map((step) => (
                <Pressable
                  key={step.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: step.done }}
                  disabled={readOnly || isTogglingTodo}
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
          );
        })() : null}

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
                          {t("archived")}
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
                        {t("needsResyncShort")}
                      </Text>
                    ) : anchor.hasUnsyncedActivity ? (
                      <Text
                        style={{
                          color: theme.colors.statusDanger,
                          fontSize: Math.max(10, styles.fontSm - 1),
                          fontWeight: "600",
                        }}
                      >
                        {t("newActivityShort")}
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
                        {isMarking ? t("processing") : anchor.needsResync ? t("baseline") : t("read")}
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
                          {isSyncingThis ? t("syncing") : t("sync")}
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
                    ? t("hide")
                    : hiddenPendingCount > 0
                      ? t("expandMoreAnchorsPending", {
                          count: sortedAnchors.length - 1,
                          pending: hiddenPendingCount,
                        })
                      : t("expandMoreAnchors", { count: sortedAnchors.length - 1 })}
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
            <Text style={styles.secondaryBtnText}>{t("edit")}</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  const listControls = (
      <View style={styles.header}>
        <View style={styles.row}>
          <Text numberOfLines={1} style={styles.title}>
            {scope === "project" ? projectInfo?.projectName || workspaceName || "TodoFlow" : t("allTitle")}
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
            <Text style={styles.secondaryBtnText}>{t("aiNew")}</Text>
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
            <Text style={styles.primaryBtnText}>{t("create")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("settings")}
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
            <Text style={scope === "project" ? styles.chipTextActive : styles.chipText}>{t("current")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={[styles.chip, scope === "all" ? styles.chipActive : null]}
            onPress={() => setScope("all")}
          >
            <Text style={scope === "all" ? styles.chipTextActive : styles.chipText}>{t("all")}</Text>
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
                {t("tags")}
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
          {t("focus")}
          {focusedAgentId
            ? `${focusedAgentTitle || focusedAgentId.slice(0, 10)}`
            : `${t("none")}${focusedPanelId ? ` (${focusedPanelId})` : ""}`}
          {watch.status === "connecting" ? t("connecting") : ""}
          {projectInfo?.status === "unconfirmed" ? t("unconfirmed") : ""}
        </Text>
      </View>
  );

  return (
    <View style={styles.root}>
      <FlatList
        ref={flatListRef as never}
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
                <Text style={styles.errorText}>
                  {t("watchError", { error: translateServerMessage(watch.error, locale) })}
                </Text>
              </View>
            ) : null}

            {readOnly ? (
              <View style={styles.bannerWarn}>
                <Text style={[styles.warnText, { fontWeight: "600" }]}>
                  {t("readOnlyBanner", { status: health.status })}
                </Text>
                {health.message ? (
                  <Text style={styles.warnText}>{translateServerMessage(health.message, locale)}</Text>
                ) : null}
                {health.backupPath ? (
                  <Text style={styles.metaText}>{t("backupFile", { path: health.backupPath })}</Text>
                ) : null}
              </View>
            ) : null}

            {resolveError ? (
              <View style={styles.bannerError}>
                <Text style={styles.errorText}>
                  {t("resolveError", { error: translateServerMessage(resolveError, locale) })}
                </Text>
              </View>
            ) : null}

            {bannerError ? (
              <View style={styles.bannerError}>
                <Text style={styles.errorText}>{renderNotice(bannerError)}</Text>
              </View>
            ) : null}

            {bannerSuccess ? (
              <View style={styles.bannerOk}>
                <Text style={styles.okText}>{renderNotice(bannerSuccess)}</Text>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <View style={[styles.card, { alignItems: "center", paddingVertical: 24 }]}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: styles.fontSm }}>
              {watch.status === "connecting" ? t("loading") : t("empty")}
            </Text>
            <Text style={styles.metaText}>{t("hint")}</Text>
          </View>
        }
      />

      <Modal
        title={capture.mode === "create" ? t("modalCreateTitle") : t("modalMountTitle")}
        open={capture.open}
        onOpenChange={(open) => {
          if (!open) setCapture(CLOSED_CAPTURE_STATE);
        }}
      >
        <Modal.Content scrollable={false}>
          <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 12, paddingTop: 16, paddingBottom: 12, gap: 10 }}>
            {captureError ? (
              <Text style={[styles.errorText, { paddingHorizontal: 4 }]}>{renderNotice(captureError)}</Text>
            ) : null}

            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ gap: 10, paddingHorizontal: 4, paddingTop: 3, paddingBottom: 16 }}
            >
              <View style={{ gap: 6 }}>
                <View style={[styles.row, { justifyContent: "space-between" }]}>
                  <Text style={styles.metaText}>
                    {t("linkedChat")}
                    {capture.agentId ? capture.agentTitle || capture.agentId : t("manualOnly")}
                  </Text>
                  {capture.agentId ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setCapture((prev) => ({ ...prev, agentId: null, agentTitle: null }))}
                    >
                      <Text style={{ color: theme.colors.accent, fontSize: Math.max(10, styles.fontSm - 1) }}>
                        {t("switchToManual")}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {!focusedAgentId && workspaceAgentRefs.length > 0 ? (
                  <View style={{ gap: 4 }}>
                    <Text style={styles.metaText}>{t("pickChatFromWorkspace")}</Text>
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
                    placeholder={t("titlePlaceholder")}
                    placeholderTextColor={theme.colors.foregroundMuted}
                    style={styles.input}
                  />
                  <TextInput
                    value={capture.note}
                    onChangeText={(text) => setCapture((prev) => ({ ...prev, note: text }))}
                    placeholder={t("notePlaceholderCreate")}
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
                      {captureBusy ? t("creating") : t("createTask")}
                    </Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <TextInput
                    value={capture.note}
                    onChangeText={(text) => setCapture((prev) => ({ ...prev, note: text }))}
                    placeholder={t("notePlaceholderMount")}
                    placeholderTextColor={theme.colors.foregroundMuted}
                    multiline
                    style={styles.multilineInput}
                  />
                  {capture.onlyLinkedToAgent ? (
                    <Text style={styles.metaText}>
                      {t("multiLinkedHint")}
                    </Text>
                  ) : null}
                  {mountCandidates.length === 0 ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: styles.fontSm }}>
                      {t("noMountCandidates")}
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
                              setCapture((prev) => ({
                                ...prev,
                                selectedTodoId: prev.selectedTodoId === todo.id ? null : todo.id,
                              }))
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
                                {alreadyLinked ? t("alreadyLinked") : ""}
                                {selected ? t("selected") : ""}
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
                            ? t("linking")
                            : selectedMountTodo &&
                                capture.agentId &&
                                selectedMountTodo.anchors.some((a) => a.agentId === capture.agentId)
                              ? t("confirmAppend")
                              : t("confirmMount")}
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
