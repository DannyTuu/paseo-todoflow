import {
  defineTranslations,
  useAgent,
  useAgents,
  useRpc,
  useSettings,
  useTranslation,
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
import type { ContextLevel, PlanStep, ProjectTodo } from "../shared/schema";
import { pluginSettingsDefinition } from "../shared/settings";
import {
  errNotice,
  rawNotice,
  translateServerMessage,
  type AiDrawerSuccessNotice,
  type RawNotice,
} from "./i18n";
import { makeStepId } from "./watch-store";

const aiDrawerMessages = defineTranslations({
  resources: {
    en: {
      settingsInvalid: "Settings are invalid ({{error}}). Outbound AI requests are blocked.",
      settingsLoadFailed: "Failed to load settings. Outbound AI requests are blocked.",
      titleRequired: "Task title cannot be empty.",
      headerNew: "Draft task with AI",
      headerSync: "AI incremental sync",
      back: "Back",
      saveConflictBanner: "Unresolved settings save error: {{error}}. Previous preview was invalidated.",
      targetTask: "Target task",
      chatPrefix: "Chat: ",
      selectSourceChat: "Select source chat (defaults to L1 for cloud / L2 for local; changeable before sending)",
      noChats: "No available chats in this workspace.",
      switchProfileLabel: "Model profile override (rebuilds immutable snapshot on change)",
      globalDefaultProfile: "Global default",
      historyScopeLabel: "Conversation scope",
      scopeRecent: "Recent {{count}} turns",
      scopeSegment: "Current model segment",
      scopeAll: "All valid history",
      scopeSegmentHint: "Includes only conversation after the latest provider switch. ",
      scopeLimitHint: "When input or page limits apply, the most recent turns are kept.",
      contextLevelLabel: "Context level (rebuilds previewId on change)",
      levelL1: "L1 · Chat only",
      levelL2: "L2 · Light project context",
      contextLevelHint: "Cloud hosts default to L1; loopback/private hosts default to L2. L2 includes only read-only project summary (tree, Git status, recent commits, README snippet).",
      buildingPreview: "Collecting conversation and building immutable preview snapshot (no model call yet)…",
      confirmBeforeSend: "Confirm before sending",
      localTarget: "Local / private host",
      cloudTarget: "External / cloud host",
      paseoTarget: "Paseo background agent",
      protoPaseoProvider: "Paseo provider (background agent)",
      defaultModel: "Default model",
      targetHost: "Target host: {{host}}",
      fullUrl: "Full URL: {{url}}",
      profileLabel: "Profile: ",
      protocolLabel: "Provider: ",
      modelMetaLabel: "Model: ",
      contextLevelMetaLabel: "Context level: ",
      turnsMetaLabel: "Turns: ",
      charsMetaLabel: "Chars: ",
      levelL2Short: "L2 (light project context)",
      levelL1Short: "L1 (chat only)",
      l2NoModules: "L2 modules: no extra safe project summary available",
      l2CloudWarn: "Notice: external/cloud host with L2 project context enabled. Expand below to verify the full outbound payload.",
      budgetWarnTurns: "Input budget reached: sending the first {{turns}} complete turns only; {{remaining}} turns remain for the next sync.",
      budgetWarnPages: "Input budget reached: sending the first {{turns}} complete turns only; more pages remain for the next sync.",
      truncatedOlderWarn: "Earlier conversation was excluded due to scope or input budget limits.",
      oversizedFirstTurnWarn: "Warning: the first turn exceeded the input budget and was truncated. Cursor advance stays disabled unless you explicitly skip the remainder of that turn.",
      previewStaleWarn: "Settings changed or have a conflict. This snapshot is stale; select \"Refresh preview\".",
      hideFullPrompt: "Hide full outbound payload",
      showFullPrompt: "Show full outbound payload",
      hideSystemPrompt: "Hide System Prompt",
      showSystemPrompt: "Show System Prompt",
      refreshPreview: "Refresh preview",
      sendingModel: "Calling model…",
      confirmSend: "Confirm & generate",
      retryPreview: "Retry preview",
      reviewNewDraft: "Review AI task draft",
      sourceLabel: "Source: ",
      baseRevLabel: "base rev ",
      draftRemainingWarn: "{{count}} remaining turns will be processed on the next sync.",
      labelTitle: "Title",
      labelProgressNote: "Progress note",
      labelSteps: "Plan steps (checked = done; unchecked steps are kept too)",
      noSuggestedSteps: "No suggested steps",
      remove: "Remove",
      restore: "Restore",
      skipOversizedDraft: "Oversized first turn was truncated: apply this partial result and skip the remainder of that turn (advance to seq {{seq}})",
      deferCursorDraft: "Do not advance cursor (keep pending sync reminder)",
      discardDraft: "Discard draft",
      creating: "Creating…",
      createTask: "Create task",
      reviewDiffTitle: "Review AI incremental diff",
      reviewDiffHint: "Steps the AI marked complete are preselected and can be unchecked. Select any other changes to apply.",
      diffRemainingWarn: "{{count}} more turns remain for the next sync.",
      acceptTitle: "Accept title change",
      currentValue: "Current: {{value}}",
      suggestedValue: "Suggested: {{value}}",
      acceptProgressNote: "Accept new progress note",
      highImpactComplete: "High-impact change: mark existing steps complete",
      suggestRemoveSteps: "Suggested removal of obsolete steps",
      suggestNewSteps: "Suggested new steps",
      donePrefix: "[Done] {{text}}",
      skipOversizedSync: "Apply this truncated turn and skip the remainder (advance cursor to seq {{seq}})",
      oversizedUnboundedWarn: "The oversized first turn spans past the pagination limit, so its end sequence cannot be confirmed. Skipping is disabled and the cursor will stay unchanged.",
      deferCursorSync: "Do not advance cursor (keep pending sync status for later review)",
      discardChanges: "Discard changes",
      applying: "Applying…",
      applyChanges: "Apply selected changes",
    },
    zh: {
      settingsInvalid: "配置处于无效状态（{{error}}），已硬阻断 AI 外发。",
      settingsLoadFailed: "配置加载失败，已硬阻断 AI 外发。",
      titleRequired: "任务标题不能为空。",
      headerNew: "AI 提炼新任务",
      headerSync: "AI 增量同步进度",
      back: "返回",
      saveConflictBanner: "检测到未解决的设置保存冲突/错误：{{error}}。旧预览已作废。",
      targetTask: "目标任务",
      chatPrefix: "会话：",
      selectSourceChat: "选择来源对话（默认云端 L1 / 本地 L2，发送前可切换）",
      noChats: "当前工作区暂无可用对话。",
      switchProfileLabel: "临时切换模型方案（切换后重新生成不可变快照）",
      globalDefaultProfile: "全局默认方案",
      historyScopeLabel: "对话范围",
      scopeRecent: "最近 {{count}} 轮",
      scopeSegment: "当前模型分段",
      scopeAll: "全部有效历史",
      scopeSegmentHint: "仅采集最近一次切换提供商之后的对话。",
      scopeLimitHint: "超出输入或分页上限时优先保留最近的对话。",
      contextLevelLabel: "上下文级别（切换后重新生成 previewId）",
      levelL1: "L1 · 仅对话",
      levelL2: "L2 · 轻量项目感知",
      contextLevelHint: "云端/公网模型首次默认 L1，本地回环/私网模型默认 L2。L2 仅含只读项目摘要（目录树、Git 状态、近期提交、README 片段）。",
      buildingPreview: "正在采集对话并生成不可变预览快照（尚未调用模型）...",
      confirmBeforeSend: "发送前确认",
      localTarget: "本地/内网目标",
      cloudTarget: "外部/云端目标",
      paseoTarget: "Paseo 后台 Agent",
      protoPaseoProvider: "Paseo 供应商（后台 Agent）",
      defaultModel: "默认模型",
      targetHost: "目标主机：{{host}}",
      fullUrl: "完整地址：{{url}}",
      profileLabel: "方案：",
      protocolLabel: "供应商：",
      modelMetaLabel: "模型：",
      contextLevelMetaLabel: "上下文等级：",
      turnsMetaLabel: "采集轮数：",
      charsMetaLabel: "总字符：",
      levelL2Short: "L2（轻量项目感知）",
      levelL1Short: "L1（仅对话）",
      l2NoModules: "L2 模块：当前无额外安全项目摘要",
      l2CloudWarn: "提示：当前为外部/云端目标并已选择 L2 项目感知，请展开确认下方完整待发送正文。",
      budgetWarnTurns: "超出输入预算：本次仅送审前 {{turns}} 轮完整对话，剩余 {{remaining}} 轮待下次同步。",
      budgetWarnPages: "超出输入预算：本次仅送审前 {{turns}} 轮完整对话，仍有后续分页待下次同步。",
      truncatedOlderWarn: "受采集范围或输入预算限制，未包含更早的对话。",
      oversizedFirstTurnWarn: "告警：队首单轮对话超过输入预算，已截断送审。下一步默认不推进游标，除非你显式勾选跳过该轮剩余部分。",
      previewStaleWarn: "配置已变化或存在冲突，当前快照已失效，请点击「重新预览」。",
      hideFullPrompt: "收起完整待发送正文",
      showFullPrompt: "展开查看完整待发送正文",
      hideSystemPrompt: "收起 System Prompt",
      showSystemPrompt: "查看 System Prompt",
      refreshPreview: "重新预览",
      sendingModel: "请求模型中...",
      confirmSend: "确认并生成建议",
      retryPreview: "重试生成预览",
      reviewNewDraft: "审核 AI 新任务草稿",
      sourceLabel: "来源：",
      baseRevLabel: "基准 rev ",
      draftRemainingWarn: "剩余 {{count}} 轮对话将在下次同步时继续消费。",
      labelTitle: "标题",
      labelProgressNote: "进度快照",
      labelSteps: "计划步骤（勾选表示已完成，未完成的步骤也会保留）",
      noSuggestedSteps: "无建议步骤",
      remove: "移除",
      restore: "恢复",
      skipOversizedDraft: "首轮超长已截断：按本次截断内容处理并跳过该轮剩余部分（推进至 seq {{seq}}）",
      deferCursorDraft: "暂不推进游标（保持该会话未同步提醒）",
      discardDraft: "放弃草稿",
      creating: "创建中...",
      createTask: "创建任务",
      reviewDiffTitle: "审核 AI 增量 Diff 建议",
      reviewDiffHint: "AI 判断已完成的步骤已预选，可取消。其他变更请按需勾选后应用。",
      diffRemainingWarn: "后续仍有 {{count}} 轮对话待下次同步。",
      acceptTitle: "采纳标题修改",
      currentValue: "当前：{{value}}",
      suggestedValue: "建议：{{value}}",
      acceptProgressNote: "采纳新进度快照",
      highImpactComplete: "高影响变更：建议勾选完成的已有步骤",
      suggestRemoveSteps: "建议移除过时步骤",
      suggestNewSteps: "建议新增步骤",
      donePrefix: "[已完成] {{text}}",
      skipOversizedSync: "按本次截断内容处理并跳过该轮剩余部分（推进游标至 seq {{seq}}）",
      oversizedUnboundedWarn: "超长首轮跨越分页上限未能确认结尾序号，本次不可跳过该轮，游标将保持不推进。",
      deferCursorSync: "暂不推进游标（保留待同步状态以便下次继续审阅）",
      discardChanges: "放弃更改",
      applying: "应用中...",
      applyChanges: "应用选中更改",
    },
  },
});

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
  onSuccess: (notice: AiDrawerSuccessNotice) => void;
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
  const { t, locale } = useTranslation(aiDrawerMessages);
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
  const [errorMsg, setErrorMsg] = useState<
    | RawNotice
    | { readonly kind: "settingsInvalid"; readonly error: string }
    | { readonly kind: "settingsLoadFailed" }
    | { readonly kind: "titleRequired" }
    | null
  >(null);

  const [newDraft, setNewDraft] = useState<ReadyNewDraft | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftNote, setDraftNote] = useState("");
  const [draftSteps, setDraftSteps] = useState<{ text: string; done: boolean; keep: boolean }[]>([]);

  const [syncResult, setSyncResult] = useState<ReadySyncDiff | null>(null);
  const [acceptTitle, setAcceptTitle] = useState(false);
  const [acceptProgressNote, setAcceptProgressNote] = useState(true);
  const [acceptCompleteIds, setAcceptCompleteIds] = useState<ReadonlySet<string>>(new Set());
  const [acceptRemoveIds, setAcceptRemoveIds] = useState<ReadonlySet<string>>(new Set());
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
          setErrorMsg(rawNotice(res.message));
          return;
        }
        setPreview(res);
      } catch (err) {
        if (reqSeq !== previewReqSeqRef.current) return;
        setErrorMsg(errNotice(err));
      } finally {
        if (reqSeq === previewReqSeqRef.current) {
          setPreviewBusy(false);
        }
      }
    },
    [readOnly, mode, todo, previewContext, projectKey, workspaceId, historyScope],
  );

  const invalidSettingsError = settings.status === "invalid" ? settings.error : null;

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
        invalidSettingsError !== null
          ? { kind: "settingsInvalid", error: invalidSettingsError }
          : { kind: "settingsLoadFailed" },
      );
      return;
    }
    void loadPreview(selectedAgentId, selectedProfileId || undefined, explicitContextLevel);
  }, [
    selectedAgentId,
    selectedProfileId,
    explicitContextLevel,
    settings.status,
    invalidSettingsError,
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
          setErrorMsg(rawNotice(res.message));
          setPreview(null);
          return;
        }
        setNewDraft(res);
        setDraftTitle(res.draft.title);
        setDraftNote(res.draft.progressNote);
        setDraftSteps(res.draft.nextSteps.map((step) =>
          typeof step === "string" ? { text: step, done: false, keep: true } : { ...step, keep: true },
        ));
        setPreview(null);
      } else {
        const res = await syncDiff({ previewId: preview.previewId });
        if (!res.ok) {
          setErrorMsg(rawNotice(res.message));
          setPreview(null);
          return;
        }
        setSyncResult(res);
        setAcceptTitle(false);
        setAcceptProgressNote(false);
        setAcceptCompleteIds(new Set(res.diff.completeStepIds));
        setAcceptRemoveIds(new Set(res.diff.removeStepIds));
        setAcceptNewStepIndexes(new Set());
        setPreview(null);
      }
    } catch (err) {
      setErrorMsg(errNotice(err));
    } finally {
      setSending(false);
    }
  }

  async function handleCreateFromDraft() {
    if (!newDraft) return;
    const trimmedTitle = draftTitle.trim();
    if (!trimmedTitle) {
      setErrorMsg({ kind: "titleRequired" });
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
        progressNote: draftNote,
        nextSteps,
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
        setErrorMsg(rawNotice(res.message));
        return;
      }
      onSuccess({ kind: "createdFromDraft", title: res.todo.title });
      onClose();
    } catch (err) {
      setErrorMsg(errNotice(err));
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
        acceptProgressNote,
        acceptCompleteStepIds: [...acceptCompleteIds],
        acceptRemoveStepIds: [...acceptRemoveIds],
        acceptNewSteps: selectedNewSteps,
        skipOversizedTurn,
        deferCursorAdvance,
      });
      if (!res.ok) {
        setErrorMsg(rawNotice(res.message));
        return;
      }
      onSuccess({
        kind: "appliedDiff",
        rev: res.todo.revision,
        cursorAdvanced: res.cursorAdvanced,
        syncedSeq: res.syncedSeq,
        hasUnsyncedActivity: res.hasUnsyncedActivity,
      });
      onClose();
    } catch (err) {
      setErrorMsg(errNotice(err));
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

  function toggleRemoveId(stepId: string) {
    setAcceptRemoveIds((prev) => {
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

  const headerText = mode === "new" ? t("headerNew") : t("headerSync");

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={onClose}>
          <View style={styles.row}>
            <Icon name="ArrowLeft" size={14} color={theme.colors.foreground} />
            <Text style={styles.secondaryBtnText}>{t("back")}</Text>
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
              {t("saveConflictBanner", { error: translateServerMessage(settings.saveError, locale) })}
            </Text>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>
              {errorMsg.kind === "raw"
                ? translateServerMessage(errorMsg.text, locale)
                : errorMsg.kind === "settingsInvalid"
                  ? t("settingsInvalid", { error: translateServerMessage(errorMsg.error, locale) })
                  : t(errorMsg.kind)}
            </Text>
          </View>
        ) : null}

        {/* Step 1: Immutable pre-send confirmation */}
        {!newDraft && !syncResult ? (
          <>
            {mode === "sync" && todo ? (
              <View style={styles.card}>
                <Text style={styles.label}>{t("targetTask")}</Text>
                <Text style={[styles.bodyText, { fontWeight: "600" }]}>{todo.title}</Text>
                <Text style={styles.metaText}>
                  rev {todo.revision} · {t("chatPrefix")}
                  {selectedAgentTitle || selectedAgentId}
                </Text>
              </View>
            ) : (
              <View style={styles.card}>
                <Text style={styles.label}>{t("selectSourceChat")}</Text>
                {workspaceAgentRefs.length === 0 ? (
                  <Text style={styles.metaText}>{t("noChats")}</Text>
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
                <Text style={styles.label}>{t("switchProfileLabel")}</Text>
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
                      {t("globalDefaultProfile")}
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
                <Text style={styles.label}>{t("historyScopeLabel")}</Text>
                <View style={styles.wrapRow}>
                  {([
                    { value: "recent", label: t("scopeRecent", { count: RECENT_TURN_LIMIT }) },
                    { value: "segment", label: t("scopeSegment") },
                    { value: "all", label: t("scopeAll") },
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
                  {historyScope === "segment" ? t("scopeSegmentHint") : ""}
                  {t("scopeLimitHint")}
                </Text>
              </View>
            ) : null}

            {selectedAgentId ? (
              <View style={styles.card}>
                <Text style={styles.label}>{t("contextLevelLabel")}</Text>
                <View style={styles.wrapRow}>
                  {(
                    [
                      { value: "L1" as const, label: t("levelL1") },
                      { value: "L2" as const, label: t("levelL2") },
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
                <Text style={styles.metaText}>{t("contextLevelHint")}</Text>
              </View>
            ) : null}

            {previewBusy ? (
              <View style={styles.card}>
                <Text style={styles.metaText}>{t("buildingPreview")}</Text>
              </View>
            ) : null}

            {preview ? (
              <View style={styles.card}>
                <View style={[styles.row, { justifyContent: "space-between" }]}>
                  <Text style={[styles.bodyText, { fontWeight: "600" }]}>{t("confirmBeforeSend")}</Text>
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
                      {preview.protocol === "paseo_provider"
                        ? t("paseoTarget")
                        : preview.isLoopbackOrPrivateHost
                          ? t("localTarget")
                          : t("cloudTarget")}
                    </Text>
                  </View>
                </View>

                <Text style={styles.bodyText}>{t("targetHost", { host: preview.resolvedTargetHost })}</Text>
                <Text style={styles.metaText}>{t("fullUrl", { url: preview.resolvedTargetUrl })}</Text>
                <Text style={styles.metaText}>
                  {t("profileLabel")}
                  {preview.profileName}
                  {" · "}
                  {t("protocolLabel")}
                  {preview.protocol === "paseo_provider"
                    ? t("protoPaseoProvider")
                    : preview.protocol}
                  {" · "}
                  {t("modelMetaLabel")}
                  {preview.model.trim() || t("defaultModel")}
                </Text>
                <Text style={styles.metaText}>
                  {t("contextLevelMetaLabel")}
                  {preview.contextLevel === "L2" ? t("levelL2Short") : t("levelL1Short")}
                  {" · "}
                  {t("turnsMetaLabel")}
                  {preview.turnCount}
                  {" · "}
                  {t("charsMetaLabel")}
                  {preview.totalChars}
                  {preview.capturedFromSeq !== undefined && preview.capturedUpToSeq !== undefined
                    ? ` · seq ${preview.capturedFromSeq}-${preview.capturedUpToSeq}`
                    : ""}
                </Text>

                {preview.contextLevel === "L2" ? (
                  <View style={styles.wrapRow}>
                    {preview.l2Modules && preview.l2Modules.length > 0 ? (
                      preview.l2Modules.map((mod) => (
                        <View key={mod} style={styles.badge}>
                          <Text style={styles.metaText}>{translateServerMessage(mod, locale)}</Text>
                        </View>
                      ))
                    ) : (
                      <Text style={styles.metaText}>{t("l2NoModules")}</Text>
                    )}
                  </View>
                ) : null}

                {preview.contextLevel === "L2" && !preview.isLoopbackOrPrivateHost ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>{t("l2CloudWarn")}</Text>
                  </View>
                ) : null}

                {preview.remainingTurnCount > 0 || preview.hasMorePages ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>
                      {preview.remainingTurnCount > 0
                        ? t("budgetWarnTurns", {
                            turns: preview.turnCount,
                            remaining: preview.remainingTurnCount,
                          })
                        : t("budgetWarnPages", { turns: preview.turnCount })}
                    </Text>
                  </View>
                ) : null}

                {preview.truncatedOlderHistory ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>{t("truncatedOlderWarn")}</Text>
                  </View>
                ) : null}

                {preview.oversizedFirstTurn ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>{t("oversizedFirstTurnWarn")}</Text>
                  </View>
                ) : null}

                {previewStaleBySettings ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>{t("previewStaleWarn")}</Text>
                  </View>
                ) : null}

                <View style={styles.wrapRow}>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.secondaryBtn}
                    onPress={() => setShowFullPrompt((prev) => !prev)}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {showFullPrompt ? t("hideFullPrompt") : t("showFullPrompt")}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    style={styles.secondaryBtn}
                    onPress={() => setShowSystemPrompt((prev) => !prev)}
                  >
                    <Text style={styles.secondaryBtnText}>
                      {showSystemPrompt ? t("hideSystemPrompt") : t("showSystemPrompt")}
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
                    <Text style={styles.secondaryBtnText}>{t("refreshPreview")}</Text>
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
                      {sending ? t("sendingModel") : t("confirmSend")}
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
                <Text style={styles.secondaryBtnText}>{t("retryPreview")}</Text>
              </Pressable>
            ) : null}
          </>
        ) : null}

        {/* Step 2A: New todo draft review */}
        {newDraft ? (
          <View style={styles.card}>
            <Text style={[styles.bodyText, { fontWeight: "600" }]}>{t("reviewNewDraft")}</Text>
            <Text style={styles.metaText}>
              {t("sourceLabel")}
              {newDraft.targetHost}
              {" · "}
              {newDraft.model.trim() || t("defaultModel")}
              {newDraft.capturedFromSeq !== undefined && newDraft.capturedUpToSeq !== undefined
                ? ` · seq ${newDraft.capturedFromSeq}-${newDraft.capturedUpToSeq}`
                : ""}
            </Text>

            {newDraft.remainingTurnCount > 0 ? (
              <Text style={styles.warnText}>
                {t("draftRemainingWarn", { count: newDraft.remainingTurnCount })}
              </Text>
            ) : null}

            <Text style={styles.label}>{t("labelTitle")}</Text>
            <TextInput
              value={draftTitle}
              onChangeText={setDraftTitle}
              style={styles.input}
              placeholderTextColor={theme.colors.foregroundMuted}
            />

            <Text style={styles.label}>{t("labelProgressNote")}</Text>
            <TextInput
              value={draftNote}
              onChangeText={setDraftNote}
              multiline
              style={styles.multilineInput}
              placeholderTextColor={theme.colors.foregroundMuted}
            />

            <Text style={styles.label}>{t("labelSteps")}</Text>
            {draftSteps.length === 0 ? (
              <Text style={styles.metaText}>{t("noSuggestedSteps")}</Text>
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
                    <Text style={styles.secondaryBtnText}>{step.keep ? t("remove") : t("restore")}</Text>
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
                    {t("skipOversizedDraft", { seq: newDraft.oversizedTurnEndSeq ?? "?" })}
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
              <Text style={styles.metaText}>{t("deferCursorDraft")}</Text>
            </Pressable>

            <View style={[styles.row, { justifyContent: "flex-end", marginTop: 4 }]}>
              <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={onClose}>
                <Text style={styles.secondaryBtnText}>{t("discardDraft")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={applying || readOnly}
                style={[styles.primaryBtn, { opacity: applying || readOnly ? 0.5 : 1 }]}
                onPress={() => void handleCreateFromDraft()}
              >
                <Text style={styles.primaryBtnText}>{applying ? t("creating") : t("createTask")}</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* Step 2B: Sync Diff review */}
        {syncResult ? (
          <View style={styles.card}>
            <Text style={[styles.bodyText, { fontWeight: "600" }]}>{t("reviewDiffTitle")}</Text>
            <Text style={styles.metaText}>{t("reviewDiffHint")}</Text>
            <Text style={styles.metaText}>
              {t("sourceLabel")}
              {syncResult.targetHost}
              {" · "}
              {syncResult.model.trim() || t("defaultModel")}
              {" · "}
              {t("baseRevLabel")}
              {syncResult.baseRevision}
              {syncResult.capturedFromSeq !== undefined && syncResult.capturedUpToSeq !== undefined
                ? ` · seq ${syncResult.capturedFromSeq}-${syncResult.capturedUpToSeq}`
                : ""}
            </Text>

            {syncResult.remainingTurnCount > 0 ? (
              <Text style={styles.warnText}>
                {t("diffRemainingWarn", { count: syncResult.remainingTurnCount })}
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
                  <Text style={[styles.bodyText, { fontWeight: "600" }]}>{t("acceptTitle")}</Text>
                </View>
                <Text style={styles.metaText}>{t("currentValue", { value: syncResult.currentTodo.title })}</Text>
                <Text style={styles.bodyText}>{t("suggestedValue", { value: syncResult.diff.suggestedTitle })}</Text>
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
                <Text style={[styles.bodyText, { fontWeight: "600" }]}>{t("acceptProgressNote")}</Text>
              </View>
              <Text style={styles.bodyText}>{syncResult.diff.progressNote}</Text>
            </Pressable>

            {syncResult.diff.completeStepIds.length > 0 ? (
              <View style={styles.warnBox}>
                <Text style={[styles.warnText, { fontWeight: "600" }]}>
                  {t("highImpactComplete")}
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

            {syncResult.diff.removeStepIds.length > 0 ? (
              <View style={styles.warnBox}>
                <Text style={[styles.warnText, { fontWeight: "600" }]}>
                  {t("suggestRemoveSteps")}
                </Text>
                {syncResult.diff.removeStepIds.map((stepId) => {
                  const step = syncResult.currentTodo.nextSteps.find((s) => s.id === stepId);
                  const checked = acceptRemoveIds.has(stepId);
                  return (
                    <Pressable
                      key={stepId}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      style={styles.row}
                      onPress={() => toggleRemoveId(stepId)}
                    >
                      <Icon
                        name={checked ? "CheckSquare" : "Square"}
                        size={16}
                        color={checked ? theme.colors.statusWarning : theme.colors.foregroundMuted}
                      />
                      <Text
                        style={[
                          styles.bodyText,
                          {
                            flex: 1,
                            textDecorationLine: checked ? "line-through" : "none",
                          },
                        ]}
                      >
                        {step?.text ?? stepId}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {syncResult.diff.newSteps.length > 0 ? (
              <View style={styles.card}>
                <Text style={[styles.bodyText, { fontWeight: "600" }]}>{t("suggestNewSteps")}</Text>
                {syncResult.diff.newSteps.map((stepItem, idx) => {
                  const checked = acceptNewStepIndexes.has(idx);
                  const stepText = typeof stepItem === "string" ? stepItem : stepItem.text;
                  const stepDone = typeof stepItem === "string" ? false : stepItem.done;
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
                      <Text style={[styles.bodyText, { flex: 1 }]}>
                        {stepDone ? t("donePrefix", { text: stepText }) : stepText}
                      </Text>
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
                      {t("skipOversizedSync", { seq: syncResult.oversizedTurnEndSeq })}
                    </Text>
                  </View>
                </Pressable>
              ) : (
                <View style={styles.warnBox}>
                  <Text style={styles.warnText}>{t("oversizedUnboundedWarn")}</Text>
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
              <Text style={styles.metaText}>{t("deferCursorSync")}</Text>
            </Pressable>

            <View style={[styles.row, { justifyContent: "flex-end", marginTop: 4 }]}>
              <Pressable accessibilityRole="button" style={styles.secondaryBtn} onPress={onClose}>
                <Text style={styles.secondaryBtnText}>{t("discardChanges")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={applying || readOnly}
                style={[styles.primaryBtn, { opacity: applying || readOnly ? 0.5 : 1 }]}
                onPress={() => void handleApplyDiff()}
              >
                <Text style={styles.primaryBtnText}>
                  {applying ? t("applying") : t("applyChanges")}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}
