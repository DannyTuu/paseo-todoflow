import {
  defineTranslations,
  useAgent,
  useAgents,
  useRpc,
  useTranslation,
  type AgentRef,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  todosDeleteRpc,
  todosLinkAgentRpc,
  todosMarkReadRpc,
  todosUpdateRpc,
} from "../shared/contracts";
import type { PlanStep, ProjectTodo, TodoAnchor } from "../shared/schema";
import {
  errNotice,
  rawNotice,
  resolveSyncCallbackNotice,
  sharedNoticeMessages,
  translateServerMessage,
  type RawNotice,
  type SyncCallbackNotice,
} from "./i18n";
import {
  formatShortDate,
  makeStepId,
} from "./watch-store";

const editorMessages = defineTranslations({
  resources: {
    en: {
      linked: "Linked",
      link: "Link",
      reloaded: "Refreshed to latest version.",
      maxSteps: "At most 100 plan steps are supported.",
      titleRequired: "Task title cannot be empty.",
      saved: "Saved (rev {{rev}})",
      linkedOk: "Chat linked.",
      baselineConfirmedPrefix: "Confirmed new baseline for \"",
      baselineConfirmedMid: "\" (card rev ",
      markedReadPrefix: "Marked \"",
      markedReadMid: "\" as read (card rev ",
      cardRevUnchangedSuffix: " unchanged).",
      unlinkedOk: "Chat unlinked.",
      backToList: "Back",
      editHeader: "Edit task · rev {{rev}}",
      saving: "Saving…",
      save: "Save",
      conflictBanner: "Version conflict: local baseline rev {{baseRev}}, server rev {{serverRev}}. Refresh before editing.",
      remoteChangedBanner: "This task was updated elsewhere (current rev {{currentRev}}, editing rev {{baseRev}}).",
      refreshLatest: "Refresh latest",
      titleLabel: "Title",
      titlePlaceholder: "Task title",
      tagsLabel: "Tags (comma-separated)",
      tagsPlaceholder: "e.g. export, bugfix",
      noteLabel: "Progress note (Markdown supported)",
      notePlaceholder: "Capture key findings, parameters, and gotchas…",
      progressLabel: "Plan progress ({{done}}/{{total}})",
      stepSource: "Source: {{source}}",
      sourceAi: "AI",
      sourceManual: "Manual",
      moveUp: "Up",
      moveDown: "Down",
      delete: "Delete",
      addStepPlaceholder: "Add a next step…",
      add: "Add",
      linkedChatsLabel: "Linked chats ({{count}})",
      linkCurrentChat: "Link current chat",
      hidePicker: "Hide picker",
      selectChat: "Choose chat",
      noLinkedChats: "Manual task with no linked chats yet.",
      baselineSeq: "Baseline seq {{seq}}",
      baselineEmpty: "Baseline set (empty chat)",
      baselineNone: "No baseline",
      archived: "Archived",
      archivedAt: "Archived · {{date}}",
      saveOrRefreshBeforeSync: "Save your edits or refresh to the latest version before syncing.",
      syncing: "Syncing",
      aiSyncProgress: "AI sync",
      processing: "Working…",
      confirmBaseline: "Confirm baseline",
      markRead: "Mark read",
      unlink: "Unlink",
      needsResync: "History changed · Reset baseline",
      unsyncedActivity: "New chat activity pending sync or mark read",
      workspaceChats: "Chats in this workspace:",
      noWorkspaceChats: "No available chats in this workspace.",
      dangerZone: "Danger zone",
      deleteTask: "Delete task",
      cancel: "Cancel",
      confirmDelete: "Confirm delete",
    },
    zh: {
      linked: "已关联",
      link: "关联",
      reloaded: "已刷新为最新版本。",
      maxSteps: "最多支持 100 条后续计划步骤。",
      titleRequired: "任务标题不能为空。",
      saved: "已保存（rev {{rev}}）",
      linkedOk: "已关联会话。",
      baselineConfirmedPrefix: "已确认「",
      baselineConfirmedMid: "」新基线（未改变卡片 rev ",
      markedReadPrefix: "已标记「",
      markedReadMid: "」为已阅（未改变卡片 rev ",
      cardRevUnchangedSuffix: "）。",
      unlinkedOk: "已移除关联会话。",
      backToList: "返回列表",
      editHeader: "编辑任务 · rev {{rev}}",
      saving: "保存中...",
      save: "保存",
      conflictBanner: "版本冲突：本地基线 rev {{baseRev}}，服务端当前为 rev {{serverRev}}。请刷新后重新编辑。",
      remoteChangedBanner: "此任务已在其他位置更新（当前 rev {{currentRev}}，你正在编辑 rev {{baseRev}}）。",
      refreshLatest: "刷新为最新版本",
      titleLabel: "标题",
      titlePlaceholder: "任务标题",
      tagsLabel: "标签（逗号分隔）",
      tagsPlaceholder: "例如: export, bugfix",
      noteLabel: "当前进度快照（支持多行 Markdown）",
      notePlaceholder: "记录关键结论、定位参数与已踩坑点...",
      progressLabel: "计划进度（{{done}}/{{total}}）",
      stepSource: "来源：{{source}}",
      sourceAi: "AI",
      sourceManual: "手动",
      moveUp: "上移",
      moveDown: "下移",
      delete: "删除",
      addStepPlaceholder: "添加下一步计划...",
      add: "添加",
      linkedChatsLabel: "关联对话（{{count}}）",
      linkCurrentChat: "关联当前对话",
      hidePicker: "收起选择",
      selectChat: "选择会话",
      noLinkedChats: "纯手动任务，暂无关联会话。",
      baselineSeq: "基线 seq {{seq}}",
      baselineEmpty: "基线已建立（空会话）",
      baselineNone: "未建立基线",
      archived: "已归档",
      archivedAt: "已归档 · {{date}}",
      saveOrRefreshBeforeSync: "请先保存编辑内容或刷新为最新版本，再同步进度。",
      syncing: "同步中",
      aiSyncProgress: "AI 同步进度",
      processing: "处理中...",
      confirmBaseline: "确认基线",
      markRead: "标记已阅",
      unlink: "解绑",
      needsResync: "历史已回退/重置 · 需重校基线",
      unsyncedActivity: "有新对话进展待同步/已阅",
      workspaceChats: "当前工作区会话：",
      noWorkspaceChats: "当前工作区暂无可选会话。",
      dangerZone: "危险操作",
      deleteTask: "删除任务",
      cancel: "取消",
      confirmDelete: "确认删除",
    },
  },
});

interface AgentOptionRowProps {
  agentRef: AgentRef;
  alreadyLinked: boolean;
  disabled: boolean;
  theme: PluginWorkspacePanelProps["theme"];
  onSelect: (agentId: string, title: string | undefined) => void;
}

function AgentOptionRow({
  agentRef,
  alreadyLinked,
  disabled,
  theme,
  onSelect,
}: AgentOptionRowProps) {
  const { t } = useTranslation(editorMessages);
  const title = useAgent(agentRef, (agent) => agent.title);
  const status = useAgent(agentRef, (agent) => agent.status);
  const fontSm = theme.fontSize?.sm ?? 12;

  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || alreadyLinked}
      onPress={() => onSelect(agentRef.id, title ?? undefined)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
        opacity: alreadyLinked ? 0.5 : 1,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foreground, fontSize: fontSm, fontWeight: "500" }}
        >
          {title || agentRef.id}
        </Text>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: Math.max(10, fontSm - 1) }}>
          {agentRef.id.slice(0, 12)} · {status ?? "unknown"}
        </Text>
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSm }}>
        {alreadyLinked ? t("linked") : t("link")}
      </Text>
    </Pressable>
  );
}

type EditorNotice =
  | RawNotice
  | { readonly kind: "syncCallback"; readonly notice: SyncCallbackNotice }
  | {
      readonly kind: "baseline";
      readonly confirmed: boolean;
      readonly chat: string;
      readonly rev: number;
    }
  | {
      readonly kind: "key";
      readonly key:
        | "reloaded"
        | "maxSteps"
        | "titleRequired"
        | "linkedOk"
        | "unlinkedOk"
        | "saveOrRefreshBeforeSync";
    }
  | { readonly kind: "saved"; readonly rev: number };

export interface TodoCardEditorProps {
  todo: ProjectTodo;
  workspaceId: string;
  focusedAgentId: string | null;
  focusedAgentTitle: string | null;
  hostId: string;
  readOnly: boolean;
  theme: PluginWorkspacePanelProps["theme"];
  layout: PluginWorkspacePanelProps["layout"];
  navigation: PluginWorkspacePanelProps["navigation"];
  syncingAgentId?: string | null;
  onClose: () => void;
  onOpenAiSync?: (
    agentId: string,
    agentTitle?: string | null,
  ) => Promise<{ ok: boolean; notice: SyncCallbackNotice; todo?: ProjectTodo } | void> | void;
}

export function TodoCardEditor({
  todo,
  workspaceId,
  focusedAgentId,
  focusedAgentTitle,
  hostId,
  readOnly,
  theme,
  layout,
  navigation,
  syncingAgentId,
  onClose,
  onOpenAiSync,
}: TodoCardEditorProps) {
  const { t, locale } = useTranslation(editorMessages);
  const { t: tShared } = useTranslation(sharedNoticeMessages);
  const updateTodo = useRpc(todosUpdateRpc);
  const linkAgent = useRpc(todosLinkAgentRpc);
  const markRead = useRpc(todosMarkReadRpc);
  const deleteTodo = useRpc(todosDeleteRpc);

  const [baseRevision, setBaseRevision] = useState(todo.revision);
  const [title, setTitle] = useState(todo.title);
  const [tagsText, setTagsText] = useState(todo.tags.join(", "));
  const [progressNote, setProgressNote] = useState(todo.progressNote);
  const [nextSteps, setNextSteps] = useState<PlanStep[]>(todo.nextSteps);
  const [newStepText, setNewStepText] = useState("");
  const [showAgentPicker, setShowAgentPicker] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [busy, setBusy] = useState(false);
  const [markingAgentId, setMarkingAgentId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<EditorNotice | null>(null);
  const [conflictRev, setConflictRev] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<EditorNotice | null>(null);

  const workspaceAgentRefs = useAgents({
    where: (agent) => agent.workspaceId === workspaceId && !agent.background,
  });

  const isSyncing = Boolean(syncingAgentId);
  const locked = readOnly || isSyncing;
  const actionLocked = locked || busy;

  const remoteChanged = todo.revision !== baseRevision;
  const canOpenAgent = typeof navigation?.openAgent === "function";

  const linkedAgentIds = useMemo(
    () => new Set(todo.anchors.map((anchor) => anchor.agentId)),
    [todo.anchors],
  );

  const styles = useMemo(() => {
    const pad = layout.compact ? 12 : 16;
    const fontBase = theme.fontSize?.base ?? 14;
    const fontSm = theme.fontSize?.sm ?? 12;
    const fontLg = theme.fontSize?.lg ?? 16;
    return {
      root: {
        flex: 1,
        minHeight: 0,
        backgroundColor: theme.colors.surface0,
      },
      content: {
        padding: pad,
        gap: 12,
        paddingBottom: 32,
      },
      header: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
      },
      headerTitle: {
        color: theme.colors.foreground,
        fontSize: fontLg,
        fontWeight: "600" as const,
        flex: 1,
      },
      card: {
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        padding: 12,
        gap: 10,
      },
      label: {
        color: theme.colors.foregroundMuted,
        fontSize: fontSm,
        fontWeight: "500" as const,
      },
      input: {
        color: theme.colors.foreground,
        fontSize: fontBase,
        backgroundColor: theme.colors.surface0,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
      },
      multilineInput: {
        color: theme.colors.foreground,
        fontSize: fontSm,
        backgroundColor: theme.colors.surface0,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
        minHeight: 110,
        textAlignVertical: "top" as const,
      },
      chipRow: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        gap: 6,
      },
      chip: {
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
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
        paddingHorizontal: 14,
        paddingVertical: 8,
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
        paddingHorizontal: 10,
        paddingVertical: 6,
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
        paddingHorizontal: 10,
        paddingVertical: 6,
        alignItems: "center" as const,
        justifyContent: "center" as const,
      },
      dangerText: {
        color: theme.colors.statusDanger,
        fontSize: fontSm,
      },
      warnBox: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.statusWarning,
        borderWidth: 1,
        borderRadius: 8,
        padding: 10,
        gap: 6,
      },
      warnText: {
        color: theme.colors.statusWarning,
        fontSize: fontSm,
      },
      errorBox: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.statusDanger,
        borderWidth: 1,
        borderRadius: 8,
        padding: 10,
        gap: 6,
      },
      okText: {
        color: theme.colors.statusSuccess,
        fontSize: fontSm,
      },
      row: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      stepItem: {
        backgroundColor: theme.colors.surface0,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 6,
        padding: 8,
        gap: 6,
      },
      fontSm,
      fontBase,
    };
  }, [theme, layout.compact]);

  function reloadFromLatest() {
    setBaseRevision(todo.revision);
    setTitle(todo.title);
    setTagsText(todo.tags.join(", "));
    setProgressNote(todo.progressNote);
    setNextSteps(todo.nextSteps);
    setConflictRev(null);
    setErrorMsg(null);
    setStatusMsg({ kind: "key", key: "reloaded" });
  }

  function addStep() {
    const trimmed = newStepText.trim();
    if (!trimmed) return;
    if (nextSteps.length >= 100) {
      setErrorMsg({ kind: "key", key: "maxSteps" });
      return;
    }
    setNextSteps((prev) => [
      ...prev,
      {
        id: makeStepId(),
        text: trimmed,
        done: false,
        source: "manual",
        updatedAt: new Date().toISOString(),
      },
    ]);
    setNewStepText("");
  }

  function toggleStep(id: string) {
    const now = new Date().toISOString();
    setNextSteps((prev) =>
      prev.map((step) => (step.id === id ? { ...step, done: !step.done, updatedAt: now } : step)),
    );
  }

  function updateStepText(id: string, text: string) {
    const now = new Date().toISOString();
    setNextSteps((prev) =>
      prev.map((step) => (step.id === id ? { ...step, text, updatedAt: now } : step)),
    );
  }

  function moveStep(index: number, delta: -1 | 1) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= nextSteps.length) return;
    setNextSteps((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(targetIndex, 0, item);
      return copy;
    });
  }

  function removeStep(id: string) {
    setNextSteps((prev) => prev.filter((step) => step.id !== id));
  }

  async function handleSave() {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg({ kind: "key", key: "titleRequired" });
      return;
    }
    const cleanedSteps = nextSteps
      .map((s) => ({ ...s, text: s.text.trim() }))
      .filter((s) => s.text.length > 0);
    const parsedTags = tagsText
      .split(/[,，]/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .slice(0, 20);

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setConflictRev(null);
    try {
      const result = await updateTodo({
        id: todo.id,
        expectedRevision: baseRevision,
        workspaceId,
        title: trimmedTitle,
        tags: parsedTags,
        progressNote,
        nextSteps: cleanedSteps,
      });
      if (!result.ok) {
        if (result.code === "conflict") {
          setConflictRev(result.currentRevision ?? todo.revision);
        }
        setErrorMsg(rawNotice(result.message));
        return;
      }
      setBaseRevision(result.todo.revision);
      setNextSteps(result.todo.nextSteps);
      setTagsText(result.todo.tags.join(", "));
      setStatusMsg({ kind: "saved", rev: result.todo.revision });
    } catch (err) {
      setErrorMsg(errNotice(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkAgent(agentId: string, chatTitle?: string) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setConflictRev(null);
    try {
      const result = await linkAgent({
        todoId: todo.id,
        expectedRevision: baseRevision,
        agentId,
        workspaceId,
        serverId: hostId,
        chatTitle,
      });
      if (!result.ok) {
        if (result.code === "conflict") {
          setConflictRev(result.currentRevision ?? todo.revision);
        }
        setErrorMsg(rawNotice(result.message));
        return;
      }
      setBaseRevision(result.todo.revision);
      setShowAgentPicker(false);
      setStatusMsg({ kind: "key", key: "linkedOk" });
    } catch (err) {
      setErrorMsg(errNotice(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkAnchorRead(anchor: TodoAnchor) {
    if (readOnly) return;
    setMarkingAgentId(anchor.agentId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const result = await markRead({
        todoId: todo.id,
        agentId: anchor.agentId,
        expectedSyncedEpoch: anchor.syncedEpoch,
        expectedSyncedSeq: anchor.syncedSeq,
        confirmBaselineReset: anchor.needsResync,
      });
      if (!result.ok) {
        setErrorMsg(rawNotice(result.message));
        return;
      }
      // Deliberately keep baseRevision untouched: mark-read only bumps storeRevision, never todo.revision.
      const chat = anchor.chatTitle || anchor.agentId;
      setStatusMsg({
        kind: "baseline",
        confirmed: Boolean(anchor.needsResync),
        chat,
        rev: baseRevision,
      });
    } catch (err) {
      setErrorMsg(errNotice(err));
    } finally {
      setMarkingAgentId((prev) => (prev === anchor.agentId ? null : prev));
    }
  }

  async function handleUnlinkAgent(agentId: string) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setConflictRev(null);
    try {
      const result = await updateTodo({
        id: todo.id,
        expectedRevision: baseRevision,
        workspaceId,
        removeAnchorAgentIds: [agentId],
      });
      if (!result.ok) {
        if (result.code === "conflict") {
          setConflictRev(result.currentRevision ?? todo.revision);
        }
        setErrorMsg(rawNotice(result.message));
        return;
      }
      setBaseRevision(result.todo.revision);
      setStatusMsg({ kind: "key", key: "unlinkedOk" });
    } catch (err) {
      setErrorMsg(errNotice(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    setErrorMsg(null);
    setConflictRev(null);
    try {
      const result = await deleteTodo({
        id: todo.id,
        expectedRevision: baseRevision,
        workspaceId,
      });
      if (!result.ok) {
        if (result.code === "conflict") {
          setConflictRev(result.currentRevision ?? todo.revision);
        }
        setErrorMsg(rawNotice(result.message));
        return;
      }
      onClose();
    } catch (err) {
      setErrorMsg(errNotice(err));
    } finally {
      setBusy(false);
    }
  }

  function renderNotice(notice: EditorNotice): string {
    switch (notice.kind) {
      case "raw":
        return translateServerMessage(notice.text, locale);
      case "syncCallback":
        return resolveSyncCallbackNotice(notice.notice, tShared, locale);
      case "baseline":
        return `${notice.confirmed ? t("baselineConfirmedPrefix") : t("markedReadPrefix")}${notice.chat}${notice.confirmed ? t("baselineConfirmedMid") : t("markedReadMid")}${notice.rev}${t("cardRevUnchangedSuffix")}`;
      case "saved":
        return t("saved", { rev: notice.rev });
      case "key":
        return t(notice.key);
    }
  }

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.header}>
        <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={onClose}>
          <View style={styles.row}>
            <Icon name="ArrowLeft" size={14} color={theme.colors.foreground} />
            <Text style={styles.secondaryBtnText}>{t("backToList")}</Text>
          </View>
        </Pressable>
        <Text numberOfLines={1} style={styles.headerTitle}>
          {t("editHeader", { rev: baseRevision })}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={[styles.primaryBtn, { opacity: actionLocked ? 0.5 : 1 }]}
          disabled={actionLocked}
          onPress={() => void handleSave()}
        >
          <Text style={styles.primaryBtnText}>{busy ? t("saving") : t("save")}</Text>
        </Pressable>
      </View>

      {remoteChanged || conflictRev !== null ? (
        <View style={styles.warnBox}>
          <Text style={styles.warnText}>
            {conflictRev !== null
              ? t("conflictBanner", { baseRev: baseRevision, serverRev: conflictRev })
              : t("remoteChangedBanner", { currentRev: todo.revision, baseRev: baseRevision })}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={isSyncing}
            style={[styles.secondaryBtn, { opacity: isSyncing ? 0.5 : 1 }]}
            onPress={reloadFromLatest}
          >
            <Text style={styles.secondaryBtnText}>{t("refreshLatest")}</Text>
          </Pressable>
        </View>
      ) : null}

      {errorMsg ? (
        <View style={styles.errorBox}>
          <Text style={styles.dangerText}>{renderNotice(errorMsg)}</Text>
        </View>
      ) : null}
      {statusMsg ? <Text style={styles.okText}>{renderNotice(statusMsg)}</Text> : null}

      <View style={styles.card}>
        <Text style={styles.label}>{t("titleLabel")}</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder={t("titlePlaceholder")}
          placeholderTextColor={theme.colors.foregroundMuted}
          editable={!locked}
          style={styles.input}
        />

        <Text style={styles.label}>{t("tagsLabel")}</Text>
        <TextInput
          value={tagsText}
          onChangeText={setTagsText}
          placeholder={t("tagsPlaceholder")}
          placeholderTextColor={theme.colors.foregroundMuted}
          editable={!locked}
          style={styles.input}
        />

        <Text style={styles.label}>{t("noteLabel")}</Text>
        <TextInput
          value={progressNote}
          onChangeText={setProgressNote}
          placeholder={t("notePlaceholder")}
          placeholderTextColor={theme.colors.foregroundMuted}
          multiline
          editable={!locked}
          style={styles.multilineInput}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>
          {t("progressLabel", {
            done: nextSteps.filter((step) => step.done).length,
            total: nextSteps.length,
          })}
        </Text>
        {nextSteps.map((step, index) => (
          <View key={step.id} style={styles.stepItem}>
            <View style={styles.row}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: step.done }}
                disabled={locked}
                onPress={() => toggleStep(step.id)}
                style={{ padding: 4 }}
              >
                <Icon
                  name={step.done ? "CheckSquare" : "Square"}
                  size={16}
                  color={step.done ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
                />
              </Pressable>
              <TextInput
                value={step.text}
                onChangeText={(text) => updateStepText(step.id, text)}
                editable={!locked}
                multiline
                style={{
                  flex: 1,
                  minWidth: 0,
                  lineHeight: styles.fontSm + 5,
                  color: step.done ? theme.colors.foregroundMuted : theme.colors.foreground,
                  fontSize: styles.fontSm,
                  paddingVertical: 2,
                }}
              />
            </View>
            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: Math.max(10, styles.fontSm - 1) }}>
                {t("stepSource", {
                  source: step.source === "ai" ? t("sourceAi") : t("sourceManual"),
                })}
              </Text>
              <View style={styles.row}>
                <Pressable
                  accessibilityRole="button"
                  disabled={locked || index === 0}
                  onPress={() => moveStep(index, -1)}
                  style={[styles.secondaryBtn, { opacity: locked || index === 0 ? 0.4 : 1, paddingHorizontal: 8, paddingVertical: 4 }]}
                >
                  <Text style={styles.secondaryBtnText}>{t("moveUp")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={locked || index === nextSteps.length - 1}
                  onPress={() => moveStep(index, 1)}
                  style={[styles.secondaryBtn, { opacity: locked || index === nextSteps.length - 1 ? 0.4 : 1, paddingHorizontal: 8, paddingVertical: 4 }]}
                >
                  <Text style={styles.secondaryBtnText}>{t("moveDown")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={locked}
                  onPress={() => removeStep(step.id)}
                  style={[styles.dangerBtn, { opacity: locked ? 0.4 : 1, paddingHorizontal: 8, paddingVertical: 4 }]}
                >
                  <Text style={styles.dangerText}>{t("delete")}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ))}

        <View style={styles.row}>
          <TextInput
            value={newStepText}
            onChangeText={setNewStepText}
            placeholder={t("addStepPlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            editable={!locked}
            onSubmitEditing={addStep}
            style={[styles.input, { flex: 1, fontSize: styles.fontSm, paddingVertical: 6 }]}
          />
          <Pressable
            accessibilityRole="button"
            disabled={locked}
            style={[styles.secondaryBtn, { opacity: locked ? 0.5 : 1 }]}
            onPress={addStep}
          >
            <Text style={styles.secondaryBtnText}>{t("add")}</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.card}>
        <View style={[styles.row, { justifyContent: "space-between" }]}>
          <Text style={styles.label}>{t("linkedChatsLabel", { count: todo.anchors.length })}</Text>
          <View style={styles.row}>
            {focusedAgentId && !linkedAgentIds.has(focusedAgentId) ? (
              <Pressable
                accessibilityRole="button"
                disabled={actionLocked}
                style={[styles.secondaryBtn, { opacity: actionLocked ? 0.5 : 1 }]}
                onPress={() => void handleLinkAgent(focusedAgentId, focusedAgentTitle ?? undefined)}
              >
                <Text style={styles.secondaryBtnText}>{t("linkCurrentChat")}</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              disabled={actionLocked}
              style={[styles.secondaryBtn, { opacity: actionLocked ? 0.5 : 1 }]}
              onPress={() => setShowAgentPicker((prev) => !prev)}
            >
              <Text style={styles.secondaryBtnText}>
                {showAgentPicker ? t("hidePicker") : t("selectChat")}
              </Text>
            </Pressable>
          </View>
        </View>

        {todo.anchors.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: styles.fontSm }}>
            {t("noLinkedChats")}
          </Text>
        ) : (
          todo.anchors.map((anchor) => {
            const isArchived = Boolean(anchor.archivedAt);
            const isMarking = markingAgentId === anchor.agentId;
            const baselineText =
              anchor.syncedSeq !== undefined
                ? t("baselineSeq", { seq: anchor.syncedSeq })
                : anchor.syncedEpoch
                  ? t("baselineEmpty")
                  : t("baselineNone");
            const dotColor = isArchived
              ? null
              : anchor.needsResync
                ? theme.colors.statusWarning
                : anchor.hasUnsyncedActivity
                  ? theme.colors.statusDanger
                  : null;
            return (
              <View
                key={anchor.agentId}
                style={{
                  gap: 6,
                  padding: 8,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: isArchived
                    ? theme.colors.border
                    : anchor.needsResync
                      ? theme.colors.statusWarning
                      : anchor.hasUnsyncedActivity
                        ? theme.colors.statusDanger
                        : theme.colors.border,
                  backgroundColor: theme.colors.surface0,
                  opacity: isArchived ? 0.8 : 1,
                }}
              >
                <View
                  style={[
                    styles.row,
                    {
                      flexWrap: "wrap",
                      justifyContent: "space-between",
                      alignItems: layout.compact ? "flex-start" : "center",
                    },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    disabled={!canOpenAgent}
                    onPress={() =>
                      navigation?.openAgent({
                        agentId: anchor.agentId,
                        serverId: anchor.serverId ?? hostId,
                      })
                    }
                    style={{ flex: 1, gap: 2 }}
                  >
                    <View style={styles.row}>
                      {dotColor ? (
                        <View
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: dotColor,
                          }}
                        />
                      ) : null}
                      <Text
                        numberOfLines={1}
                        style={{
                          flex: 1,
                          color: isArchived
                            ? theme.colors.foregroundMuted
                            : canOpenAgent
                              ? theme.colors.accent
                              : theme.colors.foreground,
                          fontSize: styles.fontSm,
                          fontWeight: "500",
                        }}
                      >
                        {anchor.chatTitle || anchor.agentId}
                      </Text>
                      {isArchived ? (
                        <View
                          style={{
                            paddingHorizontal: 6,
                            paddingVertical: 1,
                            borderRadius: 4,
                            backgroundColor: theme.colors.surface2,
                            borderWidth: 1,
                            borderColor: theme.colors.border,
                          }}
                        >
                          <Text
                            style={{
                              color: theme.colors.foregroundMuted,
                              fontSize: Math.max(10, styles.fontSm - 2),
                            }}
                          >
                            {t("archived")}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: Math.max(10, styles.fontSm - 1) }}>
                      {isArchived
                        ? t("archivedAt", { date: formatShortDate(anchor.archivedAt!) })
                        : `${baselineText} · ${formatShortDate(anchor.linkedAt)}`}
                      {anchor.note ? ` · ${anchor.note}` : ""}
                    </Text>
                  </Pressable>
                  <View style={styles.row}>
                    {!isArchived && onOpenAiSync && !anchor.needsResync ? (() => {
                      const isSyncingThis = syncingAgentId === anchor.agentId;
                      const isAnySyncing = Boolean(syncingAgentId);
                      return (
                        <Pressable
                          accessibilityRole="button"
                          disabled={readOnly || busy || isAnySyncing}
                          style={[
                            styles.secondaryBtn,
                            styles.row,
                            {
                              gap: 4,
                              paddingHorizontal: 8,
                              paddingVertical: 4,
                              opacity: readOnly || busy || (isAnySyncing && !isSyncingThis) ? 0.5 : 1,
                            },
                          ]}
                          onPress={() => {
                            if (remoteChanged || title.trim() !== todo.title ||
                              tagsText !== todo.tags.join(", ") ||
                              progressNote !== todo.progressNote || newStepText.trim() ||
                              JSON.stringify(nextSteps) !== JSON.stringify(todo.nextSteps)) {
                              setErrorMsg({ kind: "key", key: "saveOrRefreshBeforeSync" });
                              return;
                            }
                            setErrorMsg(null);
                            setStatusMsg(null);
                            void Promise.resolve(onOpenAiSync(anchor.agentId, anchor.chatTitle ?? null)).then((res) => {
                              if (!res) return;
                              if (!res.ok) {
                                setErrorMsg({ kind: "syncCallback", notice: res.notice });
                                return;
                              }
                              if (res.todo) {
                                setBaseRevision(res.todo.revision);
                                setTitle(res.todo.title);
                                setTagsText(res.todo.tags.join(", "));
                                setProgressNote(res.todo.progressNote);
                                setNextSteps(res.todo.nextSteps);
                                setConflictRev(null);
                              }
                              setStatusMsg({ kind: "syncCallback", notice: res.notice });
                            });
                          }}
                        >
                          {isSyncingThis ? (
                            <ActivityIndicator size="small" color={theme.colors.accent} />
                          ) : null}
                          <Text style={[styles.secondaryBtnText, { color: theme.colors.accent }]}>
                            {isSyncingThis ? t("syncing") : t("aiSyncProgress")}
                          </Text>
                        </Pressable>
                      );
                    })() : null}
                    {!isArchived && (anchor.needsResync || anchor.hasUnsyncedActivity) ? (
                      <Pressable
                        accessibilityRole="button"
                        disabled={locked || isMarking}
                        style={[
                          styles.secondaryBtn,
                          {
                            paddingHorizontal: 8,
                            paddingVertical: 4,
                            opacity: locked || isMarking ? 0.5 : 1,
                          },
                        ]}
                        onPress={() => void handleMarkAnchorRead(anchor)}
                      >
                        <Text style={styles.secondaryBtnText}>
                          {isMarking ? t("processing") : anchor.needsResync ? t("confirmBaseline") : t("markRead")}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      accessibilityRole="button"
                      disabled={actionLocked}
                      style={[styles.dangerBtn, { opacity: actionLocked ? 0.5 : 1, paddingHorizontal: 8, paddingVertical: 4 }]}
                      onPress={() => void handleUnlinkAgent(anchor.agentId)}
                    >
                      <Text style={styles.dangerText}>{t("unlink")}</Text>
                    </Pressable>
                  </View>
                </View>
                {!isArchived && anchor.needsResync ? (
                  <Text style={styles.warnText}>{t("needsResync")}</Text>
                ) : !isArchived && anchor.hasUnsyncedActivity ? (
                  <Text style={{ color: theme.colors.statusDanger, fontSize: Math.max(10, styles.fontSm - 1) }}>
                    {t("unsyncedActivity")}
                  </Text>
                ) : null}
              </View>
            );
          })
        )}

        {showAgentPicker ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.label}>{t("workspaceChats")}</Text>
            {workspaceAgentRefs.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: styles.fontSm }}>
                {t("noWorkspaceChats")}
              </Text>
            ) : (
              workspaceAgentRefs.map((agentRef) => (
                <AgentOptionRow
                  key={agentRef.id}
                  agentRef={agentRef}
                  alreadyLinked={linkedAgentIds.has(agentRef.id)}
                  disabled={actionLocked}
                  theme={theme}
                  onSelect={(id, agentTitle) => void handleLinkAgent(id, agentTitle)}
                />
              ))
            )}
          </View>
        ) : null}
      </View>

      <View style={styles.card}>
        <View style={[styles.row, { justifyContent: "space-between" }]}>
          <Text style={styles.label}>{t("dangerZone")}</Text>
          {!confirmDelete ? (
            <Pressable
              accessibilityRole="button"
              disabled={actionLocked}
              style={[styles.dangerBtn, { opacity: actionLocked ? 0.5 : 1 }]}
              onPress={() => setConfirmDelete(true)}
            >
              <Text style={styles.dangerText}>{t("deleteTask")}</Text>
            </Pressable>
          ) : (
            <View style={styles.row}>
              <Pressable
                accessibilityRole="button"
                disabled={isSyncing}
                style={[styles.secondaryBtn, { opacity: isSyncing ? 0.5 : 1 }]}
                onPress={() => setConfirmDelete(false)}
              >
                <Text style={styles.secondaryBtnText}>{t("cancel")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={actionLocked}
                style={[styles.dangerBtn, { backgroundColor: theme.colors.statusDanger, opacity: actionLocked ? 0.5 : 1 }]}
                onPress={() => void handleDelete()}
              >
                <Text style={{ color: theme.colors.accentForeground, fontSize: styles.fontSm, fontWeight: "600" }}>
                  {t("confirmDelete")}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </ScrollView>
  );
}
