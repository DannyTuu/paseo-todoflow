import {
  useAgent,
  useAgents,
  useRpc,
  useSettings,
  type AgentRef,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  RECENT_TURN_LIMIT,
  aiApplyDiffRpc,
  aiDraftNewRpc,
  aiPreviewContextRpc,
  aiSyncDiffRpc,
  todosCreateRpc,
  type AiDraftNewOutput,
  type AiPreviewContextOutput,
  type AiSyncDiffOutput,
  type HistoryScope,
} from "../shared/contracts";
import type { ContextLevel, PlanStep, ProjectTodo, TodoStatus } from "../shared/schema";
import { pluginSettingsDefinition } from "../shared/settings";
import { STATUS_LABELS, STATUS_OPTIONS, makeStepId } from "./watch-store";

type ReadyPreview = Extract<AiPreviewContextOutput, { ok: true }>;
type ReadyNewDraft = Extract<AiDraftNewOutput, { ok: true }>;
type ReadySyncDiff = Extract<AiSyncDiffOutput, { ok: true }>;

interface AgentPickerChipProps {
  agentRef: AgentRef;
  selected: boolean;
  theme: PluginWorkspacePanelProps["theme"];
  onSelect: (agentId: string, title: string | undefined) => void;
}

function AgentPickerChip({ agentRef, selected, theme, onSelect }: AgentPickerChipProps) {
  const title = useAgent(agentRef, (agent) => agent.title);
  const fontSm = theme.fontSize?.sm ?? 12;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onSelect(agentRef.id, title ?? undefined)}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.accent : theme.colors.surface0,
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: selected ? theme.colors.accentForeground : theme.colors.foreground,
          fontSize: fontSm,
          fontWeight: selected ? "600" : "400",
        }}
      >
        {title || agentRef.id.slice(0, 12)}
      </Text>
    </Pressable>
  );
}

export interface AiSyncDrawerProps {
  mode: "new" | "sync";
  projectKey: string;
  projectName: string;
  workspaceId: string;
  hostId: string;
  initialAgentId: string | null;
  initialAgentTitle?: string | null;
  todo?: ProjectTodo | null;
  readOnly: boolean;
  theme: PluginWorkspacePanelProps["theme"];
  layout: PluginWorkspacePanelProps["layout"];
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function AiSyncDrawer({
  mode,
  projectKey,
  projectName,
  workspaceId,
  hostId,
  initialAgentId,
  initialAgentTitle,
  todo,
  readOnly,
  theme,
  layout,
  onClose,
  onSuccess,
}: AiSyncDrawerProps) {
  const settings = useSettings(pluginSettingsDefinition);
  const workspaceAgentRefs = useAgents({
    where: (agent) => agent.workspaceId === workspaceId && !agent.background,
  });

  const previewContext = useRpc(aiPreviewContextRpc);
  const draftNew = useRpc(aiDraftNewRpc);
  const syncDiff = useRpc(aiSyncDiffRpc);
  const applyDiff = useRpc(aiApplyDiffRpc);
  const createTodo = useRpc(todosCreateRpc);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(initialAgentId);
  const [selectedAgentTitle, setSelectedAgentTitle] = useState<string | null>(
    initialAgentTitle ?? null,
  );
  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  // null lets the server choose the safe default: L1 for cloud hosts, L2 for loopback/private hosts.
  const [explicitContextLevel, setExplicitContextLevel] = useState<ContextLevel | null>(null);
  const [historyScope, setHistoryScope] = useState<HistoryScope>("recent");

  const [preview, setPreview] = useState<ReadyPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewReqSeqRef = useRef(0);
  const [showFullPrompt, setShowFullPrompt] = useState(false);
  const [showSystemPrompt, setShowSystemPrompt] = useState(false);

  const [sending, setSending] = useState(false);
  const [applying, setApplying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newDraft, setNewDraft] = useState<ReadyNewDraft | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftStatus, setDraftStatus] = useState<TodoStatus>("in_progress");
  const [draftNote, setDraftNote] = useState("");
  const [draftSteps, setDraftSteps] = useState<{ text: string; done: boolean; keep: boolean }[]>([]);

  const [syncResult, setSyncResult] = useState<ReadySyncDiff | null>(null);
  const [acceptTitle, setAcceptTitle] = useState(false);
  const [acceptStatus, setAcceptStatus] = useState(false);
  const [acceptProgressNote, setAcceptProgressNote] = useState(true);
  const [acceptCompleteIds, setAcceptCompleteIds] = useState<ReadonlySet<string>>(new Set());
  const [acceptNewStepIndexes, setAcceptNewStepIndexes] = useState<ReadonlySet<number>>(new Set());

  const [skipOversizedTurn, setSkipOversizedTurn] = useState(false);
  const [deferCursorAdvance, setDeferCursorAdvance] = useState(false);

  const profiles = settings.status === "ready" ? settings.values.llmProfiles : [];
  const currentSettingsRevision = settings.status === "ready" ? settings.revision : null;

  const styles = useMemo(() => {
    const pad = layout.compact ? 10 : 14;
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
        gap: 10,
        paddingBottom: 32,
      },
      header: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
        paddingHorizontal: pad,
        paddingVertical: 10,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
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
        padding: layout.compact ? 10 : 12,
        gap: 8,
      },
      promptBox: {
        backgroundColor: theme.colors.surface0,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 6,
        padding: 8,
        maxHeight: 240,
      },
      label: {
        color: theme.colors.foregroundMuted,
        fontSize: fontSm,
        fontWeight: "500" as const,
      },
      bodyText: {
        color: theme.colors.foreground,
        fontSize: fontSm,
        lineHeight: fontSm + 5,
      },
      metaText: {
        color: theme.colors.foregroundMuted,
        fontSize: Math.max(10, fontSm - 1),
      },
      warnBox: {
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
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
        borderWidth: 1,
        borderColor: theme.colors.statusDanger,
        borderRadius: 8,
        padding: 10,
        gap: 4,
      },
      errorText: {
        color: theme.colors.statusDanger,
        fontSize: fontSm,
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
      wrapRow: {
        flexDirection: "row" as const,
        flexWrap: "wrap" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      chip: {
        paddingHorizontal: 8,
        paddingVertical: 5,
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
      badge: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
      },
      input: {
        color: theme.colors.foreground,
        fontSize: fontBase,
        backgroundColor: theme.colors.surface0,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
      },
      multilineInput: {
        color: theme.colors.foreground,
        fontSize: fontSm,
        backgroundColor: theme.colors.surface0,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
        minHeight: 96,
        textAlignVertical: "top" as const,
      },
      primaryBtn: {
        backgroundColor: theme.colors.accent,
        borderRadius: 6,
        paddingHorizontal: 12,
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
        borderWidth: 1,
        borderColor: theme.colors.border,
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
      fontSm,
    };
  }, [theme, layout.compact]);

  const loadPreview = useCallback(
    async (
      agentId: string,
      profileIdOverride?: string,
      contextLevelOverride?: ContextLevel | null,
    ) => {
      if (readOnly) return;
      if (mode === "sync" && !todo?.id) return;
      // P1 #20: Monotonic request sequence discards stale out-of-order preview responses.
      const reqSeq = previewReqSeqRef.current + 1;
      previewReqSeqRef.current = reqSeq;
      setPreviewBusy(true);
      setErrorMsg(null);
      setPreview(null);
      setShowFullPrompt(false);
      setShowSystemPrompt(false);
      try {
        const res = await previewContext({
          mode,
          projectKey,
          workspaceId,
          agentId,
          ...(mode === "sync" && todo ? { todoId: todo.id } : {}),
          ...(profileIdOverride ? { profileId: profileIdOverride } : {}),
          ...(contextLevelOverride ? { contextLevel: contextLevelOverride } : {}),
          ...(mode === "new" ? { historyScope } : {}),
        });
        if (reqSeq !== previewReqSeqRef.current) return;
        if (!res.ok) {
          setErrorMsg(res.message);
          return;
        }
        setPreview(res);
      } catch (err) {
        if (reqSeq !== previewReqSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqSeq === previewReqSeqRef.current) {
          setPreviewBusy(false);
        }
      }
    },
    [readOnly, mode, todo, previewContext, projectKey, workspaceId, historyScope],
  );

  // Automatically fetch immutable preview (zero LLM call) whenever agent/profile/level changes in step 1.
  useEffect(() => {
    if (newDraft || syncResult) return;
    if (!selectedAgentId) {
      previewReqSeqRef.current += 1;
      setPreview(null);
      setPreviewBusy(false);
      return;
    }
    if (settings.status === "loading") return;
    if (settings.status !== "ready") {
      previewReqSeqRef.current += 1;
      setPreview(null);
      setPreviewBusy(false);
      setErrorMsg(
        settings.status === "invalid"
          ? `配置处于无效状态（${settings.error}），已硬阻断 AI 外发。`
          : "配置加载失败，已硬阻断 AI 外发。",
      );
      return;
    }
    void loadPreview(selectedAgentId, selectedProfileId || undefined, explicitContextLevel);
  }, [
    selectedAgentId,
    selectedProfileId,
    explicitContextLevel,
    settings.status,
    newDraft,
    syncResult,
    loadPreview,
  ]);

  // T11: invalidate stale preview immediately if client settings changed or hit save conflict/error.
  const previewStaleBySettings = Boolean(
    preview &&
      (settings.status !== "ready" ||
        Boolean(settings.saveError) ||
        (currentSettingsRevision !== null && preview.settingsRevision !== currentSettingsRevision)),
  );

  // P1 #20: Ensure displayed preview strictly matches the active agent, profile, and context level selection.
  const previewMatchesSelection = Boolean(
    preview &&
      preview.anchorAgentId === selectedAgentId &&
      (mode !== "new" || preview.historyScope === historyScope) &&
      (selectedProfileId === "" || preview.profileId === selectedProfileId) &&
      (explicitContextLevel === null || preview.contextLevel === explicitContextLevel),
  );

  async function handleConfirmSend() {
    if (!preview || previewBusy || previewStaleBySettings || !previewMatchesSelection) return;
    setSending(true);
    setErrorMsg(null);
    setSkipOversizedTurn(false);
    setDeferCursorAdvance(false);
    try {
      if (mode === "new") {
        const res = await draftNew({ previewId: preview.previewId });
        if (!res.ok) {
          setErrorMsg(res.message);
          setPreview(null);
          return;
        }
        setNewDraft(res);
        setDraftTitle(res.draft.title);
        setDraftStatus(res.draft.status);
        setDraftNote(res.draft.progressNote);
        setDraftSteps(res.draft.nextSteps.map((step) =>
          typeof step === "string" ? { text: step, done: false, keep: true } : { ...step, keep: true },
        ));
        setPreview(null);
      } else {
        const res = await syncDiff({ previewId: preview.previewId });
        if (!res.ok) {
          setErrorMsg(res.message);
          setPreview(null);
          return;
        }
        setSyncResult(res);
        setAcceptTitle(false);
        setAcceptStatus(false);
        setAcceptProgressNote(false);
        setAcceptCompleteIds(new Set(res.diff.completeStepIds));
        setAcceptNewStepIndexes(new Set());
        setPreview(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  async function handleCreateFromDraft() {
    if (!newDraft) return;
    const trimmedTitle = draftTitle.trim();
    if (!trimmedTitle) {
      setErrorMsg("任务标题不能为空。");
      return;
    }
    const now = new Date().toISOString();
    const nextSteps: PlanStep[] = draftSteps
      .filter((step) => step.keep && step.text.trim().length > 0)
      .map((step) => ({
        id: makeStepId(),
        text: step.text.trim(),
        done: step.done,
        source: "ai",
        updatedAt: now,
      }));

    setApplying(true);
    setErrorMsg(null);
    try {
      const res = await createTodo({
        projectKey: newDraft.projectKey,
        projectName,
        workspaceId,
        title: trimmedTitle,
        status: draftStatus,
        progressNote: draftNote,
        nextSteps,
        lifecycle: "ephemeral",
        anchor: {
          agentId: newDraft.anchorAgentId,
          workspaceId,
          serverId: hostId,
          chatTitle:
            newDraft.anchorAgentId === selectedAgentId
              ? (selectedAgentTitle ?? undefined)
              : undefined,
        },
        draftId: newDraft.draftId,
        skipOversizedTurn,
        deferCursorAdvance,
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      onSuccess(`已从 AI 草稿创建任务「${res.todo.title}」`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  }

  async function handleApplyDiff() {
    if (!syncResult) return;
    setApplying(true);
    setErrorMsg(null);
    try {
      const selectedNewSteps = syncResult.diff.newSteps.filter((_, idx) =>
        acceptNewStepIndexes.has(idx),
      );
      const res = await applyDiff({
        draftId: syncResult.draftId,
        todoId: syncResult.todoId,
        baseRevision: syncResult.baseRevision,
        agentId: syncResult.anchorAgentId,
        expectedSyncedEpoch: syncResult.expectedSyncedEpoch,
        expectedSyncedSeq: syncResult.expectedSyncedSeq,
        acceptTitle,
        acceptStatus,
        acceptProgressNote,
        acceptCompleteStepIds: [...acceptCompleteIds],
        acceptNewSteps: selectedNewSteps,
        skipOversizedTurn,
        deferCursorAdvance,
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      const cursorNote = res.cursorAdvanced
        ? `游标推进至 seq ${res.syncedSeq ?? "最新"}`
        : "游标未推进";
      onSuccess(
        `已应用 AI 同步更改（rev ${res.todo.revision}，${cursorNote}${res.hasUnsyncedActivity ? "，仍有新对话待同步" : ""}）`,
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  }

  function toggleCompleteId(stepId: string) {
    setAcceptCompleteIds((prev) => {
      const next = new Set(prev);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      return next;
    });
  }

  function toggleNewStepIndex(index: number) {
    setAcceptNewStepIndexes((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  const headerText = mode === "new" ? "AI 提炼新任务" : "AI 增量同步进度";

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={onClose}>
          <View style={styles.row}>
            <Icon name="ArrowLeft" size={14} color={theme.colors.foreground} />
            <Text style={styles.secondaryBtnText}>返回</Text>
          </View>
        </Pressable>
        <Text numberOfLines={1} style={styles.headerTitle}>
          {headerText}
        </Text>
      </View>

      <ScrollView style={{ flex: 1, minHeight: 0 }} contentContainerStyle={styles.content}>
        {settings.saveError ? (
          <View style={styles.warnBox}>
            <Text style={styles.warnText}>
              检测到未解决的设置保存冲突/错误：{settings.saveError}。旧预览已作废。
            </Text>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {/* Step 1: Immutable pre-send confirmation */}
        {!newDraft && !syncResult ? (
          <>
            {mode === "sync" && todo ? (
              <View style={styles.card}>
                <Text style={styles.label}>目标任务</Text>
                <Text style={[styles.bodyText, { fontWeight: "600" }]}>{todo.title}</Text>
                <Text style={styles.metaText}>
                  rev {todo.revision} · {STATUS_LABELS[todo.status]} · 会话：
                  {selectedAgentTitle || selectedAgentId}
                </Text>
              </View>
            ) : (
              <View style={styles.card}>
                <Text style={styles.label}>选择来源对话（默认云端 L1 / 本地 L2，发送前可切换）</Text>
                {workspaceAgentRefs.length === 0 ? (
                  <Text style={styles.metaText}>当前工作区暂无可用对话。</Text>
                ) : (
                  <View style={styles.wrapRow}>
                    {workspaceAgentRefs.map((agentRef) => (
                      <AgentPickerChip
                        key={agentRef.id}
                        agentRef={agentRef}
                        selected={selectedAgentId === agentRef.id}
                        theme={theme}
                        onSelect={(id, title) => {
                          setSelectedAgentId(id);
                          setSelectedAgentTitle(title ?? null);
                          setExplicitContextLevel(null);
                        }}
                      />
                    ))}
                  </View>
                )}
              </View>
            )}

            {profiles.length > 0 ? (
              <View style={styles.card}>
                <Text style={styles.label}>临时切换模型方案（切换后重新生成不可变快照）</Text>
                <View style={styles.wrapRow}>
                  <Pressable
                    accessibilityRole="button"
                    style={[styles.chip, selectedProfileId === "" ? styles.chipActive : null]}
                    onPress={() => {
                      setSelectedProfileId("");
                      setExplicitContextLevel(null);
                    }}
                  >
                    <Text
                      style={selectedProfileId === "" ? styles.chipTextActive : styles.chipText}
                    >
                      按项目/默认路由
                    </Text>
                  </Pressable>
                  {profiles.map((profile) => {
                    const active = selectedProfileId === profile.id;
                    return (
                      <Pressable
                        key={profile.id}
                        accessibilityRole="button"
                        style={[styles.chip, active ? styles.chipActive : null]}
                        onPress={() => {
                          setSelectedProfileId(profile.id);
                          setExplicitContextLevel(null);
                        }}
                      >
                        <Text style={active ? styles.chipTextActive : styles.chipText}>
                          {profile.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {mode === "new" && selectedAgentId ? (
              <View style={styles.card}>
                <Text style={styles.label}>对话范围</Text>
                <View style={styles.wrapRow}>
                  {([
                    { value: "recent", label: `最近 ${RECENT_TURN_LIMIT} 轮` },
                    { value: "segment", label: "当前模型分段" },
                    { value: "all", label: "全部有效历史" },
                  ] as const).map((opt) => (
                    <Pressable
                      key={opt.value}
                      accessibilityRole="button"
                      accessibilityState={{ selected: opt.value === historyScope }}
                      disabled={sending || readOnly}
                      onPress={() => setHistoryScope(opt.value)}
                      style={[styles.chip, opt.value === historyScope ? styles.chipActive : null]}
                    >
                      <Text style={opt.value === historyScope ? styles.chipTextActive : styles.chipText}>
                        {opt.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.metaText}>
                  {historyScope === "segment" ? "仅采集最近一次切换提供商之后的对话。" : ""}
                  超出输入或分页上限时优先保留最近的对话。
                </Text>
              </View>
            ) : null}

            {selectedAgentId ? (
              <View style={styles.card}>
                <Text style={styles.label}>上下文级别（切换后重新生成 previewId）</Text>
                <View style={styles.wrapRow}>
                  {(
                    [
                      { value: "L1" as const, label: "L1 · 仅对话" },
                      { value: "L2" as const, label: "L2 · 轻量项目感知" },
                    ] as const
                  ).map((opt) => {
                    const activeLevel = explicitContextLevel ?? preview?.contextLevel ?? null;
                    const active = activeLevel === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        accessibilityRole="button"
                        disabled={previewBusy || readOnly}
                        style={[styles.chip, active ? styles.chipActive : null]}
                        onPress={() => setExplicitContextLevel(opt.value)}
                      >
                        <Text style={active ? styles.chipTextActive : styles.chipText}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Text style={styles.metaText}>
                  云端/公网模型首次默认 L1，本地回环/私网模型默认 L2。L2 仅含只读项目摘要，严禁读取 todolist.md 或其他未沉淀私有任务。
                </Text>
              </View>
            ) : null}

            {previewBusy ? (
              <View style={styles.card}>
                <Text style={styles.metaText}>正在采集对话并生成不可变预览快照（尚未调用模型）...</Text>
              </View>
            ) : null}

            {preview ? (
              <View style={styles.card}>
                <View style={[styles.row, { justifyContent: "space-between" }]}>
                  <Text style={[styles.bodyText, { fontWeight: "600" }]}>发送前确认</Text>
                  <View
                    style={[
                      styles.badge,
                      {
                        borderColor: preview.isLoopbackOrPrivateHost
                          ? theme.colors.statusSuccess
                          : theme.colors.statusWarning,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: Math.max(10, styles.fontSm - 1),
                        color: preview.isLoopbackOrPrivateHost
                          ? theme.colors.statusSuccess
                          : theme.colors.statusWarning,
                        fontWeight: "600",
                      }}
                    >
                      {preview.isLoopbackOrPrivateHost ? "本地/内网目标" : "外部/云端目标"}
                    </Text>
                  </View>
                </View>

                <Text style={styles.bodyText}>目标主机：{preview.resolvedTargetHost}</Text>
                <Text style={styles.metaText}>完整地址：{preview.resolvedTargetUrl}</Text>
                <Text style={styles.metaText}>
                  方案：{preview.profileName} · 协议：{preview.protocol} · 模型：{preview.model}
                </Text>
                <Text style={styles.metaText}>
                  上下文等级：
                  {preview.contextLevel === "L2" ? "L2（轻量项目感知）" : "L1（仅对话）"} ·
                  采集轮数：{preview.turnCount} · 总字符：{preview.totalChars}
                  {preview.capturedFromSeq !== undefined && preview.capturedUpToSeq !== undefined
                    ? ` · seq ${preview.capturedFromSeq}-${preview.capturedUpToSeq}`
                    : ""}
                </Text>

                {preview.contextLevel === "L2" ? (
                  <View style={styles.wrapRow}>
                    {preview.l2Modules && preview.l2Modules.length > 0 ? (
                      preview.l2Modules.map((mod) => (
                        <View key={mod} style={styles.badge}>
                          <Text style={styles.metaText}>{mod}</Text>
                        </View>
                      ))
                    ) : (
                      <Text style={styles.metaText}>L2 模块：当前无额外安全项目摘要</Text>
                    )}
                  </View>
                ) : null}

                {preview.contextLevel === "L2" && !preview.isLoopbackOrPrivateHost ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>
                      提示：当前为外部/云端目标并已选择 L2 项目感知，请展开确认下方完整待发送正文。
                    </Text>
                  </View>
                ) : null}

                {preview.remainingTurnCount > 0 || preview.hasMorePages ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>
                      超出输入预算：本次仅送审前 {preview.turnCount} 轮完整对话，
                      {preview.remainingTurnCount > 0
                        ? `剩余 ${preview.remainingTurnCount} 轮待下次同步。`
                        : "仍有后续分页待下次同步。"}
                    </Text>
                  </View>
                ) : null}

                {preview.truncatedOlderHistory ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>受采集范围或输入预算限制，未包含更早的对话。</Text>
                  </View>
                ) : null}

                {preview.oversizedFirstTurn ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>
                      告警：队首单轮对话超过输入预算，已截断送审。下一步默认不推进游标，除非你显式勾选跳过该轮剩余部分。
                    </Text>
                  </View>
                ) : null}

                {previewStaleBySettings ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>
                      配置已变化或存在冲突，当前快照已失效，请点击「重新预览」。
                    </Text>
                  </View>
                ) : null}

                <View style={styles.wrapRow}>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.secondaryBtn}
                    onPress={() => setShowFullPrompt((prev) => !prev)}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {showFullPrompt ? "收起完整待发送正文" : "展开查看完整待发送正文"}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.secondaryBtn}
                    onPress={() => setShowSystemPrompt((prev) => !prev)}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {showSystemPrompt ? "收起 System Prompt" : "查看 System Prompt"}
                    </Text>
                  </Pressable>
                </View>

                {showFullPrompt ? (
                  <ScrollView style={styles.promptBox} nestedScrollEnabled>
                    <Text selectable style={styles.metaText}>
                      {preview.previewText}
                    </Text>
                  </ScrollView>
                ) : null}

                {showSystemPrompt ? (
                  <ScrollView style={styles.promptBox} nestedScrollEnabled>
                    <Text selectable style={styles.metaText}>
                      {preview.systemPrompt}
                    </Text>
                  </ScrollView>
                ) : null}

                <View style={[styles.row, { justifyContent: "flex-end", marginTop: 4 }]}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={previewBusy || sending || !selectedAgentId}
                    style={styles.secondaryBtn}
                    onPress={() =>
                      selectedAgentId
                        ? void loadPreview(
                            selectedAgentId,
                            selectedProfileId || undefined,
                            explicitContextLevel,
                          )
                        : undefined
                    }
                  >
                    <Text style={styles.secondaryBtnText}>重新预览</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={
                      previewBusy ||
                      sending ||
                      previewStaleBySettings ||
                      !previewMatchesSelection ||
                      readOnly
                    }
                    style={[
                      styles.primaryBtn,
                      {
                        opacity:
                          previewBusy ||
                          sending ||
                          previewStaleBySettings ||
                          !previewMatchesSelection ||
                          readOnly
                            ? 0.5
                            : 1,
                      },
                    ]}
                    onPress={() => void handleConfirmSend()}
                  >
                    <Text style={styles.primaryBtnText}>
                      {sending ? "请求模型中..." : "确认并生成建议"}
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : !previewBusy && selectedAgentId ? (
              <Pressable
                accessibilityRole="button"
                disabled={readOnly}
                style={styles.secondaryBtn}
                onPress={() =>
                  void loadPreview(
                    selectedAgentId,
                    selectedProfileId || undefined,
                    explicitContextLevel,
                  )
                }
              >
                <Text style={styles.secondaryBtnText}>重试生成预览</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}

        {/* Step 2A: New todo draft review */}
        {newDraft ? (
          <View style={styles.card}>
            <Text style={[styles.bodyText, { fontWeight: "600" }]}>审核 AI 新任务草稿</Text>
            <Text style={styles.metaText}>
              来源：{newDraft.targetHost} · {newDraft.model}
              {newDraft.capturedFromSeq !== undefined && newDraft.capturedUpToSeq !== undefined
                ? ` · seq ${newDraft.capturedFromSeq}-${newDraft.capturedUpToSeq}`
                : ""}
            </Text>

            {newDraft.remainingTurnCount > 0 ? (
              <Text style={styles.warnText}>
                剩余 {newDraft.remainingTurnCount} 轮对话将在下次同步时继续消费。
              </Text>
            ) : null}

            <Text style={styles.label}>标题</Text>
            <TextInput
              value={draftTitle}
              onChangeText={setDraftTitle}
              style={styles.input}
              placeholderTextColor={theme.colors.foregroundMuted}
            />

            <Text style={styles.label}>状态</Text>
            <View style={styles.wrapRow}>
              {STATUS_OPTIONS.map((opt) => (
                <Pressable
                  key={opt.value}
                  accessibilityRole="button"
                  style={[styles.chip, draftStatus === opt.value ? styles.chipActive : null]}
                  onPress={() => setDraftStatus(opt.value)}
                >
                  <Text style={draftStatus === opt.value ? styles.chipTextActive : styles.chipText}>
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.label}>进度快照</Text>
            <TextInput
              value={draftNote}
              onChangeText={setDraftNote}
              multiline
              style={styles.multilineInput}
              placeholderTextColor={theme.colors.foregroundMuted}
            />

            <Text style={styles.label}>计划步骤（勾选表示已完成，未完成的步骤也会保留）</Text>
            {draftSteps.length === 0 ? (
              <Text style={styles.metaText}>无建议步骤</Text>
            ) : (
              draftSteps.map((step, idx) => (
                <View key={idx} style={styles.row}>
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: step.done }}
                    disabled={!step.keep}
                    onPress={() =>
                      setDraftSteps((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, done: !item.done } : item,
                        ),
                      )
                    }
                  >
                    <Icon
                      name={step.done ? "CheckSquare" : "Square"}
                      size={16}
                      color={step.done ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
                    />
                  </Pressable>
                  <TextInput
                    value={step.text}
                    multiline
                    editable={step.keep}
                    onChangeText={(text) =>
                      setDraftSteps((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, text } : item)),
                      )
                    }
                    style={[styles.input, { flex: 1, minWidth: 0, fontSize: styles.fontSm, paddingVertical: 6, opacity: step.keep ? 1 : 0.5 }]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    style={styles.secondaryBtn}
                    onPress={() => setDraftSteps((prev) =>
                      prev.map((item, i) => i === idx ? { ...item, keep: !item.keep } : item),
                    )}
                  >
                    <Text style={styles.secondaryBtnText}>{step.keep ? "移除" : "恢复"}</Text>
                  </Pressable>
                </View>
              ))
            )}

            {newDraft.oversizedFirstTurn ? (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: skipOversizedTurn }}
                style={styles.warnBox}
                onPress={() => setSkipOversizedTurn((prev) => !prev)}
              >
                <View style={styles.row}>
                  <Icon
                    name={skipOversizedTurn ? "CheckSquare" : "Square"}
                    size={16}
                    color={theme.colors.statusWarning}
                  />
                  <Text style={[styles.warnText, { flex: 1 }]}>
                    首轮超长已截断：按本次截断内容处理并跳过该轮剩余部分（推进至 seq{" "}
                    {newDraft.oversizedTurnEndSeq ?? "?"}）
                  </Text>
                </View>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: deferCursorAdvance }}
              style={styles.row}
              onPress={() => setDeferCursorAdvance((prev) => !prev)}
            >
              <Icon
                name={deferCursorAdvance ? "CheckSquare" : "Square"}
                size={16}
                color={theme.colors.foregroundMuted}
              />
              <Text style={styles.metaText}>暂不推进游标（保持该会话未同步提醒）</Text>
            </Pressable>

            <View style={[styles.row, { justifyContent: "flex-end", marginTop: 4 }]}>
              <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={onClose}>
                <Text style={styles.secondaryBtnText}>放弃草稿</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={applying || readOnly}
                style={[styles.primaryBtn, { opacity: applying || readOnly ? 0.5 : 1 }]}
                onPress={() => void handleCreateFromDraft()}
              >
                <Text style={styles.primaryBtnText}>{applying ? "创建中..." : "创建任务"}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Step 2B: Sync Diff review */}
        {syncResult ? (
          <View style={styles.card}>
            <Text style={[styles.bodyText, { fontWeight: "600" }]}>审核 AI 增量 Diff 建议</Text>
            <Text style={styles.metaText}>
              AI 判断已完成的步骤已预选，可取消。其他变更请按需勾选后应用。
            </Text>
            <Text style={styles.metaText}>
              来源：{syncResult.targetHost} · {syncResult.model} · 基准 rev {syncResult.baseRevision}
              {syncResult.capturedFromSeq !== undefined && syncResult.capturedUpToSeq !== undefined
                ? ` · seq ${syncResult.capturedFromSeq}-${syncResult.capturedUpToSeq}`
                : ""}
            </Text>

            {syncResult.remainingTurnCount > 0 ? (
              <Text style={styles.warnText}>
                后续仍有 {syncResult.remainingTurnCount} 轮对话待下次同步。
              </Text>
            ) : null}

            {syncResult.diff.suggestedTitle &&
            syncResult.diff.suggestedTitle !== syncResult.currentTodo.title ? (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: acceptTitle }}
                style={styles.card}
                onPress={() => setAcceptTitle((prev) => !prev)}
              >
                <View style={styles.row}>
                  <Icon
                    name={acceptTitle ? "CheckSquare" : "Square"}
                    size={16}
                    color={acceptTitle ? theme.colors.accent : theme.colors.foregroundMuted}
                  />
                  <Text style={[styles.bodyText, { fontWeight: "600" }]}>采纳标题修改</Text>
                </View>
                <Text style={styles.metaText}>当前：{syncResult.currentTodo.title}</Text>
                <Text style={styles.bodyText}>建议：{syncResult.diff.suggestedTitle}</Text>
              </Pressable>
            ) : null}

            {syncResult.diff.suggestedStatus &&
            syncResult.diff.suggestedStatus !== syncResult.currentTodo.status ? (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: acceptStatus }}
                style={
                  syncResult.diff.suggestedStatus === "done" ||
                  syncResult.diff.suggestedStatus === "blocked"
                    ? styles.warnBox
                    : styles.card
                }
                onPress={() => setAcceptStatus((prev) => !prev)}
              >
                <View style={styles.row}>
                  <Icon
                    name={acceptStatus ? "CheckSquare" : "Square"}
                    size={16}
                    color={
                      syncResult.diff.suggestedStatus === "done" ||
                      syncResult.diff.suggestedStatus === "blocked"
                        ? theme.colors.statusWarning
                        : theme.colors.accent
                    }
                  />
                  <Text style={[styles.bodyText, { fontWeight: "600" }]}>
                    采纳状态变更：{STATUS_LABELS[syncResult.currentTodo.status]} →{" "}
                    {STATUS_LABELS[syncResult.diff.suggestedStatus]}
                  </Text>
                </View>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: acceptProgressNote }}
              style={styles.card}
              onPress={() => setAcceptProgressNote((prev) => !prev)}
            >
              <View style={styles.row}>
                <Icon
                  name={acceptProgressNote ? "CheckSquare" : "Square"}
                  size={16}
                  color={acceptProgressNote ? theme.colors.accent : theme.colors.foregroundMuted}
                />
                <Text style={[styles.bodyText, { fontWeight: "600" }]}>采纳新进度快照</Text>
              </View>
              <Text style={styles.bodyText}>{syncResult.diff.progressNote}</Text>
            </Pressable>

            {syncResult.diff.completeStepIds.length > 0 ? (
              <View style={styles.warnBox}>
                <Text style={[styles.warnText, { fontWeight: "600" }]}>
                  高影响变更：建议勾选完成的已有步骤
                </Text>
                {syncResult.diff.completeStepIds.map((stepId) => {
                  const step = syncResult.currentTodo.nextSteps.find((s) => s.id === stepId);
                  const checked = acceptCompleteIds.has(stepId);
                  return (
                    <Pressable
                      key={stepId}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      style={styles.row}
                      onPress={() => toggleCompleteId(stepId)}
                    >
                      <Icon
                        name={checked ? "CheckSquare" : "Square"}
                        size={16}
                        color={checked ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
                      />
                      <Text style={[styles.bodyText, { flex: 1 }]}>{step?.text ?? stepId}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {syncResult.diff.newSteps.length > 0 ? (
              <View style={styles.card}>
                <Text style={[styles.bodyText, { fontWeight: "600" }]}>建议新增后续步骤</Text>
                {syncResult.diff.newSteps.map((stepText, idx) => {
                  const checked = acceptNewStepIndexes.has(idx);
                  return (
                    <Pressable
                      key={idx}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      style={styles.row}
                      onPress={() => toggleNewStepIndex(idx)}
                    >
                      <Icon
                        name={checked ? "CheckSquare" : "Square"}
                        size={16}
                        color={checked ? theme.colors.accent : theme.colors.foregroundMuted}
                      />
                      <Text style={[styles.bodyText, { flex: 1 }]}>{stepText}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {syncResult.oversizedFirstTurn ? (
              syncResult.oversizedTurnEndSeq !== undefined ? (
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: skipOversizedTurn }}
                  style={styles.warnBox}
                  onPress={() => setSkipOversizedTurn((prev) => !prev)}
                >
                  <View style={styles.row}>
                    <Icon
                      name={skipOversizedTurn ? "CheckSquare" : "Square"}
                      size={16}
                      color={theme.colors.statusWarning}
                    />
                    <Text style={[styles.warnText, { flex: 1 }]}>
                      按本次截断内容处理并跳过该轮剩余部分（推进游标至 seq{" "}
                      {syncResult.oversizedTurnEndSeq}）
                    </Text>
                  </View>
                </Pressable>
              ) : (
                <View style={styles.warnBox}>
                  <Text style={styles.warnText}>
                    超长首轮跨越分页上限未能确认结尾序号，本次不可跳过该轮，游标将保持不推进。
                  </Text>
                </View>
              )
            ) : null}

            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: deferCursorAdvance }}
              style={styles.row}
              onPress={() => setDeferCursorAdvance((prev) => !prev)}
            >
              <Icon
                name={deferCursorAdvance ? "CheckSquare" : "Square"}
                size={16}
                color={theme.colors.foregroundMuted}
              />
              <Text style={styles.metaText}>暂不推进游标（保留待同步状态以便下次继续审阅）</Text>
            </Pressable>

            <View style={[styles.row, { justifyContent: "flex-end", marginTop: 4 }]}>
              <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={onClose}>
                <Text style={styles.secondaryBtnText}>放弃更改</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={applying || readOnly}
                style={[styles.primaryBtn, { opacity: applying || readOnly ? 0.5 : 1 }]}
                onPress={() => void handleApplyDiff()}
              >
                <Text style={styles.primaryBtnText}>
                  {applying ? "应用中..." : "应用选中更改"}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
