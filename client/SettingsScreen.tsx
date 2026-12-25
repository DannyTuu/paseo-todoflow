import {
  defineTranslations,
  usePaseo,
  useRpc,
  useSettings,
  useTranslation,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import {
  Icon,
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSelect,
  TextInput,
  useToast,
  type ToastApi,
  type ToastVariant,
} from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import {
  llmListModelsRpc,
  llmTestProfileRpc,
  secretsClearKeyRpc,
  secretsMaskStatusRpc,
  secretsSetKeyRpc,
  type SecretMaskStatus,
} from "../shared/contracts";
import {
  MAX_INPUT_CHARS,
  MAX_OUTPUT_TOKENS,
  type LlmProfile,
  type LlmProtocol,
  type PluginSettings,
} from "../shared/schema";
import { pluginSettingsDefinition } from "../shared/settings";
import {
  errNotice,
  rawNotice,
  translateServerMessage,
  type RawNotice,
} from "./i18n";
import { useTodosWatch } from "./watch-store";

const settingsMessages = defineTranslations({
  resources: {
    en: {
      saveConflictFallback: "Save failed or settings were updated elsewhere. Reload the latest settings first (existing AI previews are invalidated).",
      defaultProfileUpdated: "Global default model switched to \"{{name}}\".",
      requiredFields: "Profile name, baseUrl, and model are required.",
      requiredPaseoFields: "Profile name and Paseo provider are required.",
      invalidUrlProtocol: "baseUrl only supports http:// or https://.",
      noUrlCredentials: "baseUrl must not embed a username or password.",
      invalidUrl: "baseUrl is not a valid URL.",
      invalidTemp: "temperature must be a number between 0 and 2, or blank.",
      invalidMaxOut: "maxOutputTokens must be an integer between 128 and {{max}}.",
      invalidTimeout: "timeoutMs must be an integer between 1000 and 120000.",
      invalidMaxIn: "maxInputChars must be an integer between 2000 and {{max}}.",
      profileSavedUrlChanged: "Saved model profile \"{{name}}\". Because baseUrl changed, the previous key is locked; re-enter or clear it.",
      profileSaved: "Saved model profile \"{{name}}\".",
      profileAndKeySavedPrefix: "Saved model profile \"",
      profileAndKeySavedSuffix: "\" and API Key ({{masked}}).",
      profileSavedKeyFailedPrefix: "Model profile was saved, but storing the API Key failed: ",
      profileSavedRevUnavailable: "Model profile was saved, but could not confirm the latest settings revision to bind the API Key. Click Save again to retry.",
      profileDeleted: "Deleted model profile \"{{name}}\".",
      maskedFallback: "masked",
      keyCleared: "Cleared API Key from keychain.",
      clearedPartialCleared: "Cleared ",
      clearedPartialFailed: ", failed ",
      clearedPartialColon: ": ",
      clearedAll: "Cleared all {{count}} stored API keys.",
      testConnectedPrefix: "Connected · ",
      sectionStatus: "Settings status",
      statusHealthyTitle: "Settings healthy",
      statusHealthyEmpty: "Synced with host · No model profiles yet (manual tasks only)",
      statusHealthyCount: "Synced with host · {{count}} model profiles",
      statusHealthyDefaultPrefix: " (default: ",
      statusHealthyDefaultSuffix: ")",
      statusRevPrefix: "rev ",
      statusLoading: "Loading…",
      statusInvalid: "Invalid",
      statusError: "Error",
      errorDetailsBlocked: "Error details (outbound AI requests blocked)",
      reloadAction: "Reload",
      sectionSync: "AI sync mode",
      sectionProfiles: "Model profiles",
      syncModeAutoTitle: "Auto sync",
      syncModeAutoHint: "Automatically updates linked tasks after each chat turn finishes (L1 for cloud / L2 for local). Manual AI sync also applies directly.",
      syncModeManualDirectTitle: "Manual one-click",
      syncModeManualDirectHint: "Only shows an unread dot after turns without spending quota. Clicking AI sync sends to the default model and applies directly.",
      syncModeManualReviewTitle: "Manual with review",
      syncModeManualReviewHint: "Only shows an unread dot after turns. Clicking AI sync opens the preview drawer so you can inspect context and confirm each diff item.",
      syncModeSavedAuto: "AI sync mode set to Auto sync.",
      syncModeSavedManualDirect: "AI sync mode set to Manual one-click.",
      syncModeSavedManualReview: "AI sync mode set to Manual with review.",
      syncModeLegacyMixedHint: "Legacy mixed config detected: chats auto-sync after each turn, while manual AI sync still opens the review drawer. Click any mode above to switch to a standard setting.",
      syncModeNewWithAiNote: "New with AI always opens the preview and review drawer regardless of mode.",
      keychainBackendLabel: "Keychain backend",
      backendDpapi: "Windows DPAPI (CurrentUser, stdin/stdout pipe isolated)",
      backendFile: "Unix credential file secrets.json (0o600 / dir 0o700, unencrypted)",
      reading: "Loading…",
      defaultProfileLabel: "Global default profile",
      defaultProfileHint: "Model profile used by default for New with AI and AI sync.",
      noProfilesHint: "No model profiles added yet. Manual task tracking still works; add a profile to enable AI sync (L1/L2).",
      defaultBadge: " (default)",
      keyPrefix: "Key: ",
      keyRefNone: "None",
      keyConfigured: "Stored ({{masked}})",
      keyNotConfigured: "Not configured",
      testing: "Testing…",
      testConnection: "Test connection",
      edit: "Edit",
      collapseEdit: "Collapse",
      delete: "Delete",
      clearing: "Clearing…",
      clearStoredKey: "Clear key",
      addProfile: "Add model profile",
      collapseAddProfile: "Hide new profile form",
      newProfileHeading: "New model profile",
      editProfileHeading: "Edit profile",
      profileNameLabel: "Profile name",
      profileNamePlaceholder: "e.g. Paseo Antigravity / DeepSeek / Local Ollama",
      providerLabel: "Provider",
      providerHint: "Reuse a logged-in Paseo provider with zero key setup, or connect a custom HTTP API.",
      protoPaseoShort: "Paseo configured (No key)",
      protoOpenAiShort: "OpenAI-compatible",
      protoAnthropicShort: "Anthropic",
      protoOllamaShort: "Ollama",
      paseoHint: "No API key needed. Runs via a background Agent in an empty temp folder with tools denied. Cold start is slower and uses the selected provider quota; a lightweight model is recommended.",
      paseoServiceLabel: "Logged-in Paseo provider",
      paseoServicePlaceholder: "Select above or enter provider ID (e.g. antigravity)",
      paseoLoadingProviders: "Loading available Paseo providers…",
      paseoNoProvidersDetected: "No active Paseo provider detected automatically; you can still enter an ID manually.",
      baseUrlLabel: "Base URL",
      baseUrlHint: "Do not append /chat/completions. Changing Base URL invalidates the previous bound key.",
      urlChangedError: "Base URL changed: enter a new API Key below to re-bind, or leave blank and clear the old key.",
      apiKeyLabel: "API Key (optional)",
      apiKeyPlaceholderNew: "Optional (leave blank for local Ollama)",
      apiKeyPlaceholderEdit: "Leave blank to keep existing key, or enter a new key to replace",
      apiKeySavedHint: "Currently stored: {{masked}}. Never written to Settings or logs; bound to this Base URL.",
      apiKeyUnsavedHint: "Encrypted/stored in local keychain on Save; never written to Settings, todos.json, or logs.",
      modelLabel: "Model",
      paseoModelLabel: "Model (optional)",
      modelPlaceholder: "Detect below or enter model ID (e.g. deepseek-chat / qwen2.5:14b)",
      paseoModelPlaceholder: "Leave blank for provider default, or select / enter model ID",
      paseoThinkingLabel: "Thinking level (optional)",
      paseoThinkingAuto: "Auto (prefer low)",
      paseoThinkingHint: "Auto picks low (or model default) for thinking-capable models to stay fast and avoid always-thinking errors.",
      detectModels: "Detect models",
      detectingModels: "Detecting…",
      refreshModels: "Refresh",
      detectedModelsHint: "Detected {{count}} models (click to fill, or type your own):",
      detectedModelsFilteredHint: "Showing {{shown}} of {{total}} models (type above to filter):",
      detectEmptyHint: "Endpoint responded, but no models were listed. Enter a model ID manually.",
      detectNeedUrlError: "Enter a valid Base URL before detecting models.",
      useProviderDefaultModel: "Use provider default",
      defaultModel: "default",
      paseoNoKeyNeeded: "No API key required (background Agent)",
      advancedToggleShow: "Advanced settings (maxOut {{maxOut}} · timeout {{timeoutSec}}s · maxIn {{maxIn}})",
      advancedToggleHide: "Hide advanced settings",
      tempLabel: "temperature (optional)",
      tempHint: "Leave blank to omit (compatible with reasoning models)",
      tempPlaceholder: "Blank",
      maxOutLabel: "maxOutputTokens",
      maxOutHint: "128–{{max}} tokens (default 16384).",
      timeoutLabel: "timeoutMs",
      timeoutHint: "1000–120000 ms",
      maxInLabel: "maxInputChars",
      maxInHint: "2000–{{max}} chars, including prompt and context.",
      cancel: "Cancel",
      saving: "Saving…",
      saveProfile: "Save profile",
      sectionData: "Local data & keys",
      dataDirLabel: "Storage directory",
      totalTasksLabel: "Local task count",
      totalTasksHint: "{{count}}",
      storedKeysLabel: "Stored API keys",
      storedKeysHint: "{{count}}",
      healthStatusLabel: "Storage health",
      backupFileLabel: "Corrupt backup file",
      backupRetentionLabel: "Backup & retention",
      backupRetentionHint: "Tasks live in todos.json; keys live separately in secrets.json. Corrupt files are deduplicated by SHA-256 and backed up as todos.json.corrupt.<hash12>.bak in read-only mode.",
      clearAllKeysBtn: "Clear all stored UI keys ({{count}})",
      confirmClearAllKeys: "Clear all {{count}} stored keys in secrets.json?",
      confirmClear: "Confirm clear",
      uninstallGuide: "Uninstall cleanup: after removing the plugin, {{dir}} and its todos.json, secrets.json, and .bak backups may remain. Delete that directory manually to remove all local plugin data.",
    },
    zh: {
      saveConflictFallback: "保存失败或配置已被其他端更新，已保留未保存提示，请先重新加载最新配置（现有 AI 预览已作废）。",
      defaultProfileUpdated: "全局默认模型已切换为「{{name}}」。",
      requiredFields: "方案名称、接口地址与模型名均为必填项。",
      requiredPaseoFields: "方案名称与 Paseo 供应商均为必填项。",
      invalidUrlProtocol: "接口地址仅支持 http:// 或 https://。",
      noUrlCredentials: "接口地址严禁内嵌用户名或密码。",
      invalidUrl: "接口地址不是合法 URL。",
      invalidTemp: "temperature 必须是 0 到 2 之间的数字，或留空。",
      invalidMaxOut: "maxOutputTokens 必须是 128~{{max}} 的整数。",
      invalidTimeout: "timeoutMs 必须是 1000~120000 的整数。",
      invalidMaxIn: "maxInputChars 必须是 2000~{{max}} 的整数。",
      profileSavedUrlChanged: "已保存模型方案「{{name}}」；因接口地址已变更，旧密钥已锁定，请重新录入或清除。",
      profileSaved: "已保存模型方案「{{name}}」。",
      profileAndKeySavedPrefix: "已保存模型方案「",
      profileAndKeySavedSuffix: "」与 API Key（{{masked}}）。",
      profileSavedKeyFailedPrefix: "模型方案已保存，但 API Key 写入失败：",
      profileSavedRevUnavailable: "模型方案已保存，但暂未确认最新配置修订号以绑定密钥，请再次点击「保存方案」重试。",
      profileDeleted: "已删除模型方案「{{name}}」。",
      maskedFallback: "已脱敏",
      keyCleared: "已清除密钥库中保存的 API Key。",
      clearedPartialCleared: "已清除 ",
      clearedPartialFailed: " 项，失败 ",
      clearedPartialColon: " 项：",
      clearedAll: "已清除全部 {{count}} 项已存密钥。",
      testConnectedPrefix: "连接成功 · ",
      sectionStatus: "配置状态",
      statusHealthyTitle: "配置正常",
      statusHealthyEmpty: "当前主机已同步 · 尚未添加模型方案（当前仅使用手动待办）",
      statusHealthyCount: "当前主机已同步 · 共 {{count}} 个模型方案",
      statusHealthyDefaultPrefix: "（默认：",
      statusHealthyDefaultSuffix: "）",
      statusRevPrefix: "修订 ",
      statusLoading: "正在读取配置...",
      statusInvalid: "配置无效",
      statusError: "读取异常",
      errorDetailsBlocked: "异常详情（AI 外发已硬阻断）",
      reloadAction: "重新加载",
      sectionSync: "AI 同步方式",
      sectionProfiles: "模型配置方案",
      syncModeAutoTitle: "自动同步",
      syncModeAutoHint: "每轮对话完成后自动调用默认模型更新任务（云端 L1 / 本地 L2）；手动点击「AI 同步」也直接更新。",
      syncModeManualDirectTitle: "手动一键同步",
      syncModeManualDirectHint: "对话完成后仅标红点提醒，不自动消耗额度；需要时点击卡片「AI 同步」直接更新。",
      syncModeManualReviewTitle: "手动审核同步",
      syncModeManualReviewHint: "对话完成后仅标红点提醒；点击「AI 同步」先预览将发送的上下文并逐项勾选确认后再应用。",
      syncModeSavedAuto: "已切换为「自动同步」。",
      syncModeSavedManualDirect: "已切换为「手动一键同步」。",
      syncModeSavedManualReview: "已切换为「手动审核同步」。",
      syncModeLegacyMixedHint: "当前为历史混合配置：对话完成后会自动同步，但手动点击「AI 同步」仍打开审核抽屉；点击上方任一模式即可切换为标准配置。",
      syncModeNewWithAiNote: "注：「AI 新建」始终会先预览和审核草稿，不受上述同步方式影响。",
      keychainBackendLabel: "密钥库机制",
      backendDpapi: "Windows DPAPI（CurrentUser，stdin/stdout 管道隔离）",
      backendFile: "Unix 独立凭据文件 secrets.json（0o600 / 父目录 0o700，非加密）",
      reading: "读取中...",
      defaultProfileLabel: "全局默认方案",
      defaultProfileHint: "AI 新建与同步默认使用的模型方案。",
      noProfilesHint: "尚未添加任何模型方案。纯手动待办功能不受影响；添加后即可使用 AI 自动同步（L1/L2）。",
      defaultBadge: "（默认）",
      keyPrefix: "密钥：",
      keyRefNone: "无",
      keyConfigured: "已配置 ({{masked}})",
      keyNotConfigured: "未配置",
      testing: "测试中...",
      testConnection: "测试连接",
      edit: "编辑",
      collapseEdit: "收起",
      delete: "删除",
      clearing: "清除中...",
      clearStoredKey: "清除密钥",
      addProfile: "新增模型方案",
      collapseAddProfile: "收起新增表单",
      newProfileHeading: "新建模型方案",
      editProfileHeading: "编辑方案",
      profileNameLabel: "方案名称",
      profileNamePlaceholder: "例如：Paseo Antigravity / DeepSeek / 本地 Ollama",
      providerLabel: "供应商",
      providerHint: "可直接复用 Paseo 已登录的供应商（免配密钥），或接入自定义 HTTP API。",
      protoPaseoShort: "Paseo 已配置（免密钥）",
      protoOpenAiShort: "OpenAI 兼容",
      protoAnthropicShort: "Anthropic",
      protoOllamaShort: "Ollama",
      paseoHint: "免配 API Key，通过后台 Agent 在空临时目录执行且禁用工具；冷启动较慢并消耗对应供应商配额，建议选择轻量模型。",
      paseoServiceLabel: "已登录的 Paseo 供应商",
      paseoServicePlaceholder: "点选上方或手动输入供应商 ID（如 antigravity）",
      paseoLoadingProviders: "正在加载可用 Paseo 供应商...",
      paseoNoProvidersDetected: "暂未自动检测到可用 Paseo 供应商，仍可手动输入 ID。",
      baseUrlLabel: "接口地址 (baseUrl)",
      baseUrlHint: "不要重复添加 /chat/completions；修改地址会锁定旧密钥",
      urlChangedError: "接口地址已变更：请在下方填写新 API Key 以重新绑定，或保存后清除旧密钥。",
      apiKeyLabel: "API Key（可选）",
      apiKeyPlaceholderNew: "可选（本地 Ollama 等无需密钥可留空）",
      apiKeyPlaceholderEdit: "留空保持原密钥不变，输入新值将覆盖保存",
      apiKeySavedHint: "当前已保存：{{masked}}。明文不写入 Settings 或日志，仅绑定到本地址。",
      apiKeyUnsavedHint: "保存方案时自动写入本地安全密钥库，不落盘到 Settings、todos.json 或日志。",
      modelLabel: "模型名",
      paseoModelLabel: "模型（可选）",
      modelPlaceholder: "可点右侧检测后选择，或直接输入（如 deepseek-chat / qwen2.5:14b）",
      paseoModelPlaceholder: "留空使用供应商默认模型，或点选 / 手动输入模型 ID",
      paseoThinkingLabel: "思考强度（可选）",
      paseoThinkingAuto: "自动（优先低思考）",
      paseoThinkingHint: "自动模式会为支持思考的模型优先选择 low（或模型默认档位），兼顾速度并避免强制思考模型报 400。",
      detectModels: "检测模型",
      detectingModels: "检测中...",
      refreshModels: "刷新列表",
      detectedModelsHint: "已检测到 {{count}} 个模型（点击填入，也可直接手写）：",
      detectedModelsFilteredHint: "匹配 {{shown}} / {{total}} 个模型（可在上方输入关键词过滤）：",
      detectEmptyHint: "接口响应成功但未返回模型列表，请直接手动输入模型名。",
      detectNeedUrlError: "请先填写合法的接口地址再检测模型。",
      useProviderDefaultModel: "使用供应商默认模型",
      defaultModel: "默认模型",
      paseoNoKeyNeeded: "免配密钥（后台 Agent 执行）",
      advancedToggleShow: "高级参数（最大输出 {{maxOut}} · 超时 {{timeoutSec}}s · 输入上限 {{maxIn}}）",
      advancedToggleHide: "收起高级参数",
      tempLabel: "temperature（可选）",
      tempHint: "留空则不传该参数（兼容推理模型）",
      tempPlaceholder: "留空",
      maxOutLabel: "maxOutputTokens",
      maxOutHint: "128~{{max}} token（默认 16384）。",
      timeoutLabel: "timeoutMs",
      timeoutHint: "1000~120000 毫秒",
      maxInLabel: "maxInputChars",
      maxInHint: "2000~{{max}} 字符，包含提示词和上下文",
      cancel: "取消",
      saving: "保存中...",
      saveProfile: "保存方案",
      sectionData: "本地数据与密钥",
      dataDirLabel: "存储目录",
      totalTasksLabel: "本地任务总数",
      totalTasksHint: "{{count}} 条",
      storedKeysLabel: "已存 API 密钥数",
      storedKeysHint: "{{count}} 项",
      healthStatusLabel: "存储健康状态",
      backupFileLabel: "损坏备份文件",
      backupRetentionLabel: "备份与保留提示",
      backupRetentionHint: "任务真相源保存在 todos.json；密钥独立保存在 secrets.json。若检测到损坏会按内容 SHA-256 去重备份为 todos.json.corrupt.<hash12>.bak 并进入只读态。",
      clearAllKeysBtn: "清除全部已存 UI 密钥（{{count}}）",
      confirmClearAllKeys: "确认清除 secrets.json 中全部 {{count}} 项已存密钥？",
      confirmClear: "确认清除",
      uninstallGuide: "卸载清理指引：移除插件后，{{dir}} 目录及其中的 todos.json、secrets.json 与 .bak 备份可能保留；如需彻底清空本地插件数据，请手动删除该目录。",
    },
  },
});

const PROVIDER_ORDER: readonly LlmProtocol[] = [
  "paseo_provider",
  "openai_compatible",
  "anthropic",
  "ollama",
];

interface ProfileDraft {
  isNew: boolean;
  id: string;
  name: string;
  protocol: LlmProtocol;
  baseUrl: string;
  paseoProvider: string;
  paseoThinkingOptionId: string;
  model: string;
  hasExistingSecretRef: boolean;
  temperature: string;
  maxOutputTokens: string;
  timeoutMs: string;
  maxInputChars: string;
  originalBaseUrl: string;
}

function makeProfileId(): string {
  return `llm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function profileToDraft(profile: LlmProfile): ProfileDraft {
  return {
    isNew: false,
    id: profile.id,
    name: profile.name,
    protocol: profile.protocol,
    baseUrl: profile.protocol === "paseo_provider" ? profile.baseUrl : profile.baseUrl,
    paseoProvider: profile.paseoProvider ?? "",
    paseoThinkingOptionId: profile.paseoThinkingOptionId ?? "",
    model: profile.model,
    hasExistingSecretRef: profile.apiKeyRef.trim().startsWith("secret:"),
    temperature: profile.temperature !== undefined ? String(profile.temperature) : "",
    maxOutputTokens: String(profile.maxOutputTokens),
    timeoutMs: String(profile.timeoutMs),
    maxInputChars: String(profile.maxInputChars),
    originalBaseUrl: profile.baseUrl,
  };
}

function makeEmptyProfileDraft(defaultPaseoProvider?: string): ProfileDraft {
  const provider = defaultPaseoProvider?.trim() || "";
  return {
    isNew: true,
    id: makeProfileId(),
    name: "",
    protocol: "openai_compatible",
    baseUrl: "",
    paseoProvider: provider,
    paseoThinkingOptionId: "",
    model: "",
    hasExistingSecretRef: false,
    temperature: "",
    maxOutputTokens: "16384",
    timeoutMs: "20000",
    maxInputChars: "16000",
    originalBaseUrl: "",
  };
}

function normalizeUrlForCompare(raw: string): string {
  try {
    const parsed = new URL(raw.trim());
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return raw.trim();
  }
}

function formatShortRevision(revision: string): string {
  const trimmed = revision.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/^(sha256|md5|v):/i, "");
  if (stripped.length <= 12) return stripped;
  return `#${stripped.slice(0, 8)}`;
}

function baseUrlPlaceholderFor(protocol: LlmProtocol): string {
  if (protocol === "anthropic") return "https://api.anthropic.com";
  if (protocol === "ollama") return "http://127.0.0.1:11434";
  return "https://api.openai.com/v1";
}

type AiSyncMode = "auto" | "manual_direct" | "manual_review";

const SYNC_MODE_OPTIONS: readonly {
  readonly mode: AiSyncMode;
  readonly titleKey: "syncModeAutoTitle" | "syncModeManualDirectTitle" | "syncModeManualReviewTitle";
  readonly hintKey: "syncModeAutoHint" | "syncModeManualDirectHint" | "syncModeManualReviewHint";
  readonly savedKey: "syncModeSavedAuto" | "syncModeSavedManualDirect" | "syncModeSavedManualReview";
  readonly patch: Pick<PluginSettings, "autoSyncOnTurn" | "oneClickSync">;
}[] = [
  {
    mode: "auto",
    titleKey: "syncModeAutoTitle",
    hintKey: "syncModeAutoHint",
    savedKey: "syncModeSavedAuto",
    patch: { autoSyncOnTurn: true, oneClickSync: true },
  },
  {
    mode: "manual_direct",
    titleKey: "syncModeManualDirectTitle",
    hintKey: "syncModeManualDirectHint",
    savedKey: "syncModeSavedManualDirect",
    patch: { autoSyncOnTurn: false, oneClickSync: true },
  },
  {
    mode: "manual_review",
    titleKey: "syncModeManualReviewTitle",
    hintKey: "syncModeManualReviewHint",
    savedKey: "syncModeSavedManualReview",
    patch: { autoSyncOnTurn: false, oneClickSync: false },
  },
];

function resolveAiSyncMode(values: Pick<PluginSettings, "autoSyncOnTurn" | "oneClickSync">): AiSyncMode {
  if (values.autoSyncOnTurn) return "auto";
  return values.oneClickSync ? "manual_direct" : "manual_review";
}

function stripUndefinedForJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

type SettingsNoticeKey =
  | "saveConflictFallback"
  | "requiredFields"
  | "requiredPaseoFields"
  | "invalidUrlProtocol"
  | "noUrlCredentials"
  | "invalidUrl"
  | "invalidTemp"
  | "profileSavedRevUnavailable"
  | "keyCleared"
  | "syncModeSavedAuto"
  | "syncModeSavedManualDirect"
  | "syncModeSavedManualReview";

type SettingsNotice =
  | RawNotice
  | { readonly kind: "key"; readonly key: SettingsNoticeKey }
  | { readonly kind: "defaultProfileUpdated"; readonly name: string; readonly model: string }
  | { readonly kind: "invalidMaxOut"; readonly max: number }
  | { readonly kind: "invalidTimeout" }
  | { readonly kind: "invalidMaxIn"; readonly max: number }
  | { readonly kind: "profileDeleted"; readonly name: string; readonly model: string }
  | { readonly kind: "profileSaved"; readonly name: string; readonly model: string }
  | { readonly kind: "profileSavedUrlChanged"; readonly name: string; readonly model: string }
  | {
      readonly kind: "profileAndKeySaved";
      readonly name: string;
      readonly model: string;
      readonly masked: string | null;
    }
  | { readonly kind: "profileSavedKeyFailed"; readonly error: string }
  | { readonly kind: "clearedAll"; readonly count: number }
  | {
      readonly kind: "clearedPartial";
      readonly cleared: number;
      readonly failed: number;
      readonly firstProfileId: string;
      readonly firstError: string;
    };

type DetectFeedback =
  | { readonly kind: "empty" }
  | { readonly kind: "needUrl" }
  | { readonly kind: "error"; readonly message: string };

type SectionFeedback = {
  readonly kind: "ok" | "warning" | "error";
  readonly notice: SettingsNotice;
};

// Keep hook call unconditional even when a test harness mock omits useToast.
const useOptionalToast: () => ToastApi | null =
  typeof useToast === "function" ? useToast : () => null;

type TestFeedbackEntry =
  | { readonly ok: true; readonly targetHost: string; readonly latencyMs: number }
  | { readonly ok: false; readonly targetHost?: string; readonly message: string };

export function SettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t, locale } = useTranslation(settingsMessages);
  const toast = useOptionalToast();
  const paseo = usePaseo();
  const settings = useSettings(pluginSettingsDefinition);
  const watch = useTodosWatch();

  const fetchMaskStatuses = useRpc(secretsMaskStatusRpc);
  const setSecretKey = useRpc(secretsSetKeyRpc);
  const clearSecretKey = useRpc(secretsClearKeyRpc);
  const testProfile = useRpc(llmTestProfileRpc);
  const listHttpModels = useRpc(llmListModelsRpc);

  const [confirmClearAllSecrets, setConfirmClearAllSecrets] = useState(false);
  const [clearingAllSecrets, setClearingAllSecrets] = useState(false);

  const [formError, setFormError] = useState<SettingsNotice | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<SectionFeedback | null>(null);
  const [defaultProfileFeedback, setDefaultProfileFeedback] = useState<SectionFeedback | null>(null);
  const [profileFeedback, setProfileFeedback] = useState<SectionFeedback | null>(null);
  const [dataFeedback, setDataFeedback] = useState<SectionFeedback | null>(null);
  const [optimisticSyncPatch, setOptimisticSyncPatch] = useState<
    Pick<PluginSettings, "autoSyncOnTurn" | "oneClickSync"> | null
  >(null);
  const [optimisticDefaultProfileId, setOptimisticDefaultProfileId] = useState<string | null>(null);
  const lastReadyRef = useRef<{ values: PluginSettings; revision: string } | null>(null);

  const [editingProfile, setEditingProfile] = useState<ProfileDraft | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [secretInput, setSecretInput] = useState("");
  const [savingAll, setSavingAll] = useState(false);

  const [paseoProviders, setPaseoProviders] = useState<Array<{ value: string; label: string }>>([]);
  const [paseoProvidersLoading, setPaseoProvidersLoading] = useState(false);
  const [paseoModelsState, setPaseoModelsState] = useState<{
    provider: string;
    models: Array<{
      id: string;
      label?: string;
      isDefault?: boolean;
      thinkingOptions?: Array<{ id: string; label: string }>;
    }>;
  }>({ provider: "", models: [] });
  const [paseoModelsLoading, setPaseoModelsLoading] = useState(false);
  const [paseoModelsRefreshNonce, setPaseoModelsRefreshNonce] = useState(0);

  const [httpModels, setHttpModels] = useState<Array<{ id: string; label?: string }>>([]);
  const [httpModelsLoading, setHttpModelsLoading] = useState(false);
  const [httpDetectFeedback, setHttpDetectFeedback] = useState<DetectFeedback | null>(null);
  const httpDetectSeqRef = useRef(0);

  const [secretStatuses, setSecretStatuses] = useState<Record<string, SecretMaskStatus>>({});
  const [secretBackend, setSecretBackend] = useState<"dpapi" | "file_0600" | null>(null);
  const [secretBusyId, setSecretBusyId] = useState<string | null>(null);
  const [testBusyId, setTestBusyId] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Record<string, TestFeedbackEntry>>({});

  if (settings.status === "ready") {
    lastReadyRef.current = { values: settings.values, revision: settings.revision };
  }
  const effectiveReady =
    settings.status === "ready"
      ? { values: settings.values, revision: settings.revision }
      : settings.status === "loading"
        ? lastReadyRef.current
        : null;
  const hasEffectiveReady = effectiveReady !== null;
  const profiles = effectiveReady?.values.llmProfiles ?? [];
  const defaultProfileId =
    optimisticDefaultProfileId ?? effectiveReady?.values.defaultProfileId ?? "";
  const secretProfileSignature = profiles
    .map((p) => `${p.id}|${p.protocol}|${p.baseUrl}|${p.apiKeyRef}`)
    .join("\n");

  const liveAutoSyncOnTurn = settings.status === "ready" ? settings.values.autoSyncOnTurn : null;
  const liveOneClickSync = settings.status === "ready" ? settings.values.oneClickSync : null;
  const liveDefaultProfileId =
    settings.status === "ready" ? (settings.values.defaultProfileId ?? "") : null;

  useEffect(() => {
    if (
      liveAutoSyncOnTurn !== null &&
      liveOneClickSync !== null &&
      optimisticSyncPatch &&
      liveAutoSyncOnTurn === optimisticSyncPatch.autoSyncOnTurn &&
      liveOneClickSync === optimisticSyncPatch.oneClickSync
    ) {
      setOptimisticSyncPatch(null);
    }
  }, [liveAutoSyncOnTurn, liveOneClickSync, optimisticSyncPatch]);

  useEffect(() => {
    if (
      liveDefaultProfileId !== null &&
      optimisticDefaultProfileId !== null &&
      liveDefaultProfileId === optimisticDefaultProfileId
    ) {
      setOptimisticDefaultProfileId(null);
    }
  }, [liveDefaultProfileId, optimisticDefaultProfileId]);

  const refreshSecretStatuses = useCallback(async () => {
    if (!hasEffectiveReady) return null;
    try {
      const res = await fetchMaskStatuses({});
      if (res.ok) {
        setSecretStatuses(res.statuses);
        setSecretBackend(res.backend);
        return res;
      }
    } catch {
      // Keep UI usable even if mask-status check fails transiently.
    }
    return null;
  }, [fetchMaskStatuses, hasEffectiveReady]);

  useEffect(() => {
    if (hasEffectiveReady) {
      void refreshSecretStatuses();
    }
  }, [hasEffectiveReady, secretProfileSignature, refreshSecretStatuses]);

  const isEditingPaseo = editingProfile?.protocol === "paseo_provider";
  const editingPaseoProvider = editingProfile?.paseoProvider.trim() ?? "";

  useEffect(() => {
    if (!isEditingPaseo || !paseo?.providers) return;
    let active = true;
    setPaseoProvidersLoading(true);
    void Promise.all([
      typeof paseo.providers.listAvailable === "function"
        ? paseo.providers.listAvailable().catch(() => null)
        : Promise.resolve(null),
      typeof paseo.providers.snapshot === "function"
        ? paseo.providers.snapshot().catch(() => null)
        : Promise.resolve(null),
    ])
      .then(([availRes, snapRes]) => {
        if (!active) return;
        const labels = new Map<string, string>();
        for (const entry of snapRes?.entries ?? []) {
          if (entry.enabled !== false && entry.status !== "unavailable") {
            labels.set(
              entry.provider,
              entry.label && entry.label !== entry.provider
                ? `${entry.label} (${entry.provider})`
                : entry.provider,
            );
          }
        }
        const options: Array<{ value: string; label: string }> = [];
        const seen = new Set<string>();
        for (const item of availRes?.providers ?? []) {
          if (!item.available || seen.has(item.provider)) continue;
          seen.add(item.provider);
          options.push({ value: item.provider, label: labels.get(item.provider) ?? item.provider });
        }
        if (options.length === 0) {
          for (const [provider, label] of labels.entries()) {
            options.push({ value: provider, label });
          }
        }
        setPaseoProviders(options);
        if (options.length > 0) {
          setEditingProfile((prev) => {
            if (!prev || prev.protocol !== "paseo_provider" || prev.paseoProvider.trim()) {
              return prev;
            }
            const first = options[0].value;
            return { ...prev, paseoProvider: first, baseUrl: `paseo://${first}` };
          });
        }
      })
      .finally(() => {
        if (active) setPaseoProvidersLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isEditingPaseo, paseo]);

  const paseoModels =
    !paseoModelsLoading && paseoModelsState.provider === editingPaseoProvider
      ? paseoModelsState.models
      : [];

  useEffect(() => {
    if (!isEditingPaseo || !editingPaseoProvider || !paseo?.providers?.listModels) {
      setPaseoModelsState({ provider: "", models: [] });
      setPaseoModelsLoading(false);
      return;
    }
    let active = true;
    setPaseoModelsState({ provider: "", models: [] });
    setPaseoModelsLoading(true);
    void paseo.providers
      .listModels(editingPaseoProvider)
      .then((res) => {
        if (!active) return;
        const nextModels: Array<{
          id: string;
          label?: string;
          isDefault?: boolean;
          thinkingOptions?: Array<{ id: string; label: string }>;
        }> = [];
        const seen = new Set<string>();
        for (const m of res?.models ?? []) {
          if (m.isSelectable === false || seen.has(m.id)) continue;
          seen.add(m.id);
          const thinkingOptions = Array.isArray(m.thinkingOptions) && m.thinkingOptions.length > 0
            ? m.thinkingOptions.map((o) => ({ id: o.id, label: o.label || o.id }))
            : undefined;
          nextModels.push({
            id: m.id,
            ...(m.label && m.label !== m.id ? { label: m.label } : {}),
            ...(m.isDefault ? { isDefault: true } : {}),
            ...(thinkingOptions ? { thinkingOptions } : {}),
          });
        }
        setPaseoModelsState({ provider: editingPaseoProvider, models: nextModels });
      })
      .catch(() => {
        if (!active) return;
        setPaseoModelsState({ provider: "", models: [] });
      })
      .finally(() => {
        if (active) setPaseoModelsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isEditingPaseo, editingPaseoProvider, paseo, paseoModelsRefreshNonce]);

  const styles = useMemo(() => {
    const fontBase = theme.fontSize?.base ?? 14;
    const fontSm = theme.fontSize?.sm ?? 12;
    const fontLg = theme.fontSize?.lg ?? 17;
    return {
      fontBase,
      fontSm,
      fontLg,
      root: {
        flex: 1,
        backgroundColor: theme.colors.surface0,
      },
      content: {
        padding: layout.compact ? 12 : 20,
        gap: 20,
        paddingBottom: 32,
      },
      sectionBlock: {
        gap: 8,
      },
      sectionTitle: {
        color: theme.colors.foreground,
        fontSize: fontLg,
        fontWeight: "700" as const,
        paddingHorizontal: 2,
      },
      feedbackBanner: {
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderLeftWidth: 3,
        backgroundColor: theme.colors.surface1,
        paddingHorizontal: 10,
        paddingVertical: 8,
      },
      formErrorBanner: {
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.statusDanger,
        borderLeftWidth: 3,
        borderLeftColor: theme.colors.statusDanger,
        backgroundColor: theme.colors.surface0,
        paddingHorizontal: 10,
        paddingVertical: 8,
      },
      row: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        flexWrap: "wrap" as const,
        gap: 6,
      },
      primaryBtn: {
        backgroundColor: theme.colors.accent,
        borderRadius: 6,
        paddingHorizontal: 12,
        paddingVertical: 7,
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
      },
      secondaryBtnActive: {
        backgroundColor: theme.colors.surface2,
        borderColor: theme.colors.accent,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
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
      },
      dangerText: {
        color: theme.colors.statusDanger,
        fontSize: fontSm,
      },
      noteText: {
        color: theme.colors.foregroundMuted,
        fontSize: fontSm,
      },
      labelText: {
        color: theme.colors.foreground,
        fontSize: fontSm,
        fontWeight: "600" as const,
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
      input: {
        color: theme.colors.foreground,
        fontSize: fontSm,
        backgroundColor: theme.colors.surface0,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 8,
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
      modelChip: {
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface0,
      },
      modelChipActive: {
        borderColor: theme.colors.accent,
        backgroundColor: theme.colors.surface2,
      },
      nestedForm: {
        marginTop: 8,
        marginLeft: layout.compact ? 4 : 10,
        padding: 12,
        gap: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderLeftWidth: 3,
        borderLeftColor: theme.colors.accent,
        backgroundColor: theme.colors.surface1,
      },
      fieldGroup: {
        gap: 4,
      },
    };
  }, [theme, layout.compact]);

  function providerDisplayName(protocol: LlmProtocol): string {
    switch (protocol) {
      case "paseo_provider":
        return t("protoPaseoShort");
      case "openai_compatible":
        return t("protoOpenAiShort");
      case "anthropic":
        return t("protoAnthropicShort");
      case "ollama":
        return t("protoOllamaShort");
    }
  }

  function notifyToast(notice: SettingsNotice, variant: ToastVariant) {
    toast?.show(renderNotice(notice), { variant });
  }

  function failForm(notice: SettingsNotice) {
    setFormError(notice);
  }

  function setSectionResult(
    setter: (value: SectionFeedback | null) => void,
    kind: SectionFeedback["kind"],
    notice: SettingsNotice,
  ) {
    setter({ kind, notice });
    notifyToast(notice, kind === "ok" ? "success" : kind === "warning" ? "warning" : "error");
  }

  function resetHttpModelDetect() {
    httpDetectSeqRef.current += 1;
    setHttpModelsLoading(false);
    setHttpModels([]);
    setHttpDetectFeedback(null);
  }

  function closeProfileForm() {
    resetHttpModelDetect();
    setEditingProfile(null);
    setFormError(null);
  }

  function openNewProfileForm() {
    if (editingProfile?.isNew) {
      closeProfileForm();
      return;
    }
    resetHttpModelDetect();
    setEditingProfile(makeEmptyProfileDraft(paseoProviders[0]?.value));
    setSecretInput("");
    setShowAdvanced(false);
    setFormError(null);
  }

  function openEditProfileForm(profile: LlmProfile) {
    if (editingProfile && !editingProfile.isNew && editingProfile.id === profile.id) {
      closeProfileForm();
      return;
    }
    resetHttpModelDetect();
    setEditingProfile(profileToDraft(profile));
    setSecretInput("");
    setShowAdvanced(false);
    setFormError(null);
  }

  async function persistSettings(
    nextValues: PluginSettings,
  ): Promise<{ ok: true } | { ok: false; error: SettingsNotice }> {
    if (settings.status !== "ready") {
      return { ok: false, error: { kind: "key", key: "saveConflictFallback" } };
    }
    // Paseo's settings RPC validates values against z.json(), which rejects explicit `undefined` keys.
    const jsonSafeValues = stripUndefinedForJson(nextValues);
    const ok = await settings.save(jsonSafeValues, settings.revision);
    if (!ok) {
      return {
        ok: false,
        error: settings.saveError
          ? rawNotice(settings.saveError)
          : { kind: "key", key: "saveConflictFallback" },
      };
    }
    return { ok: true };
  }

  async function handleSelectSyncMode(
    option: (typeof SYNC_MODE_OPTIONS)[number],
  ) {
    if (settings.status !== "ready") return;
    setOptimisticSyncPatch(option.patch);
    const res = await persistSettings({ ...settings.values, ...option.patch });
    if (!res.ok) {
      setOptimisticSyncPatch(null);
      setSyncFeedback({ kind: "error", notice: res.error });
      return;
    }
    setSyncFeedback({ kind: "ok", notice: { kind: "key", key: option.savedKey } });
  }

  async function handleSaveDefaultProfile(nextValue: string) {
    if (settings.status !== "ready") return;
    const nextDefaultId = nextValue.trim();
    if (!nextDefaultId) return;
    setOptimisticDefaultProfileId(nextDefaultId);
    const { defaultProfileId: _removed, ...restValues } = settings.values;
    const nextValues: PluginSettings = { ...restValues, defaultProfileId: nextDefaultId };
    const res = await persistSettings(nextValues);
    if (!res.ok) {
      setOptimisticDefaultProfileId(null);
      setDefaultProfileFeedback({ kind: "error", notice: res.error });
      return;
    }
    const targetProfile = settings.values.llmProfiles.find((p) => p.id === nextDefaultId);
    setDefaultProfileFeedback({
      kind: "ok",
      notice: {
        kind: "defaultProfileUpdated",
        name: targetProfile?.name ?? nextDefaultId,
        model: targetProfile?.model.trim() ?? "",
      },
    });
  }

  async function handleDetectHttpModels() {
    if (!editingProfile || editingProfile.protocol === "paseo_provider") return;
    const baseUrl = editingProfile.baseUrl.trim();
    if (!baseUrl) {
      setHttpDetectFeedback({ kind: "needUrl" });
      return;
    }
    const reqSeq = ++httpDetectSeqRef.current;
    setHttpModelsLoading(true);
    setHttpDetectFeedback(null);
    try {
      const res = await listHttpModels({
        protocol: editingProfile.protocol,
        baseUrl,
        ...(secretInput.trim() ? { apiKey: secretInput.trim() } : {}),
        ...(!editingProfile.isNew ? { profileId: editingProfile.id } : {}),
      });
      if (httpDetectSeqRef.current !== reqSeq) return;
      if (!res.ok) {
        setHttpModels([]);
        setHttpDetectFeedback({ kind: "error", message: res.message });
        return;
      }
      setHttpModels(res.models);
      if (res.models.length === 0) {
        setHttpDetectFeedback({ kind: "empty" });
      }
    } catch (err) {
      if (httpDetectSeqRef.current !== reqSeq) return;
      setHttpModels([]);
      setHttpDetectFeedback({
        kind: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      if (httpDetectSeqRef.current === reqSeq) {
        setHttpModelsLoading(false);
      }
    }
  }

  async function handleSaveProfileDraft() {
    if (settings.status !== "ready" || !editingProfile) return;
    setFormError(null);
    setProfileFeedback(null);
    const name = editingProfile.name.trim();
    const isPaseo = editingProfile.protocol === "paseo_provider";
    const timeoutMs = Number(editingProfile.timeoutMs);
    const maxInputChars = Number(editingProfile.maxInputChars);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
      failForm({ kind: "invalidTimeout" });
      return;
    }
    if (!Number.isInteger(maxInputChars) || maxInputChars < 2000 || maxInputChars > MAX_INPUT_CHARS) {
      failForm({ kind: "invalidMaxIn", max: MAX_INPUT_CHARS });
      return;
    }

    const pendingApiKey = !isPaseo ? secretInput.trim() : "";
    let nextProfile: LlmProfile;
    let baseUrlChangedWithoutNewKey = false;

    if (isPaseo) {
      const paseoProvider = editingProfile.paseoProvider.trim();
      const model = editingProfile.model.trim();
      if (!name || !paseoProvider) {
        failForm({ kind: "key", key: "requiredPaseoFields" });
        return;
      }
      const parsedMaxOut = Number(editingProfile.maxOutputTokens);
      const maxOutputTokens =
        Number.isInteger(parsedMaxOut) && parsedMaxOut >= 128 && parsedMaxOut <= MAX_OUTPUT_TOKENS
          ? parsedMaxOut
          : 16384;
      const paseoThinkingOptionId = editingProfile.paseoThinkingOptionId.trim();
      nextProfile = {
        id: editingProfile.id,
        name,
        protocol: "paseo_provider",
        baseUrl: `paseo://${paseoProvider}`,
        paseoProvider,
        ...(paseoThinkingOptionId ? { paseoThinkingOptionId } : {}),
        apiKeyRef: "",
        model,
        maxOutputTokens,
        timeoutMs,
        maxInputChars,
      };
    } else {
      const baseUrl = editingProfile.baseUrl.trim();
      const model = editingProfile.model.trim();
      if (!name || !baseUrl || !model) {
        failForm({ kind: "key", key: "requiredFields" });
        return;
      }
      try {
        const parsed = new URL(baseUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          failForm({ kind: "key", key: "invalidUrlProtocol" });
          return;
        }
        if (parsed.username || parsed.password) {
          failForm({ kind: "key", key: "noUrlCredentials" });
          return;
        }
      } catch {
        failForm({ kind: "key", key: "invalidUrl" });
        return;
      }

      const tempStr = editingProfile.temperature.trim();
      let temperature: number | undefined;
      if (tempStr !== "") {
        const parsedTemp = Number(tempStr);
        if (!Number.isFinite(parsedTemp) || parsedTemp < 0 || parsedTemp > 2) {
          failForm({ kind: "key", key: "invalidTemp" });
          return;
        }
        temperature = parsedTemp;
      }

      const maxOutputTokens = Number(editingProfile.maxOutputTokens);
      if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 128 || maxOutputTokens > MAX_OUTPUT_TOKENS) {
        failForm({ kind: "invalidMaxOut", max: MAX_OUTPUT_TOKENS });
        return;
      }

      const hasKeyNow = Boolean(pendingApiKey) || editingProfile.hasExistingSecretRef;
      const apiKeyRef = hasKeyNow ? `secret:${editingProfile.id}` : "";
      baseUrlChangedWithoutNewKey =
        !editingProfile.isNew &&
        !pendingApiKey &&
        editingProfile.hasExistingSecretRef &&
        normalizeUrlForCompare(editingProfile.originalBaseUrl) !== normalizeUrlForCompare(baseUrl);

      nextProfile = {
        id: editingProfile.id,
        name,
        protocol: editingProfile.protocol,
        baseUrl,
        apiKeyRef,
        model,
        ...(temperature !== undefined ? { temperature } : {}),
        maxOutputTokens,
        timeoutMs,
        maxInputChars,
      };
    }

    const nextProfiles = editingProfile.isNew
      ? [...settings.values.llmProfiles, nextProfile]
      : settings.values.llmProfiles.map((item) => (item.id === nextProfile.id ? nextProfile : item));

    setSavingAll(true);
    try {
      const res = await persistSettings({
        ...settings.values,
        llmProfiles: nextProfiles,
        ...(settings.values.llmProfiles.length === 0 && editingProfile.isNew
          ? { defaultProfileId: nextProfile.id }
          : {}),
      });
      if (!res.ok) {
        failForm(res.error);
        return;
      }
      setEditingProfile((prev) =>
        prev
          ? {
              ...prev,
              isNew: false,
              hasExistingSecretRef: Boolean(pendingApiKey) || prev.hasExistingSecretRef,
              originalBaseUrl: nextProfile.baseUrl,
            }
          : prev,
      );

      if (pendingApiKey) {
        const maskRes = await fetchMaskStatuses({ profileIds: [nextProfile.id] }).catch(() => null);
        const latestRev = maskRes?.ok ? maskRes.settingsRevision : undefined;
        if (!latestRev) {
          failForm({ kind: "key", key: "profileSavedRevUnavailable" });
          await refreshSecretStatuses();
          return;
        }
        const keyRes = await setSecretKey({
          profileId: nextProfile.id,
          apiKey: pendingApiKey,
          expectedBaseUrl: nextProfile.baseUrl,
          expectedSettingsRevision: latestRev,
        });
        if (!keyRes.ok) {
          failForm({ kind: "profileSavedKeyFailed", error: keyRes.message });
          await refreshSecretStatuses();
          return;
        }
        setSecretStatuses((prev) => ({ ...prev, [nextProfile.id]: keyRes.status }));
        setSecretInput("");
        setProfileFeedback({
          kind: "ok",
          notice: {
            kind: "profileAndKeySaved",
            name: nextProfile.name,
            model: nextProfile.model.trim(),
            masked: keyRes.status.masked ?? null,
          },
        });
      } else if (baseUrlChangedWithoutNewKey) {
        setProfileFeedback({
          kind: "warning",
          notice: {
            kind: "profileSavedUrlChanged",
            name: nextProfile.name,
            model: nextProfile.model.trim(),
          },
        });
      } else {
        setProfileFeedback({
          kind: "ok",
          notice: {
            kind: "profileSaved",
            name: nextProfile.name,
            model: nextProfile.model.trim(),
          },
        });
      }

      closeProfileForm();
      await refreshSecretStatuses();
    } catch (err) {
      failForm(errNotice(err));
    } finally {
      setSavingAll(false);
    }
  }

  async function handleDeleteProfile(profile: LlmProfile) {
    if (settings.status !== "ready") return;
    setProfileFeedback(null);

    const nextProfiles = settings.values.llmProfiles.filter((item) => item.id !== profile.id);
    const { defaultProfileId: existingDefault, ...restValues } = settings.values;
    const nextDefaultId =
      nextProfiles.length === 0
        ? undefined
        : existingDefault && nextProfiles.some((item) => item.id === existingDefault)
          ? existingDefault
          : nextProfiles[0].id;
    const nextValues: PluginSettings = nextDefaultId
      ? { ...restValues, llmProfiles: nextProfiles, defaultProfileId: nextDefaultId }
      : { ...restValues, llmProfiles: nextProfiles };
    const res = await persistSettings(nextValues);
    if (!res.ok) {
      setProfileFeedback({ kind: "error", notice: res.error });
      return;
    }
    setOptimisticDefaultProfileId(null);
    setDefaultProfileFeedback(null);
    setProfileFeedback({
      kind: "ok",
      notice: { kind: "profileDeleted", name: profile.name, model: profile.model.trim() },
    });
    if (editingProfile?.id === profile.id) {
      closeProfileForm();
    }
    await clearSecretKey({ profileId: profile.id }).catch(() => undefined);
    await refreshSecretStatuses();
  }

  async function handleClearSecretKey(profileId: string) {
    setSecretBusyId(profileId);
    setProfileFeedback(null);
    try {
      const res = await clearSecretKey({ profileId });
      if (!res.ok) {
        setSectionResult(setProfileFeedback, "error", rawNotice(res.message));
        return;
      }
      setSecretStatuses((prev) => ({ ...prev, [profileId]: res.status }));
      setEditingProfile((prev) =>
        prev && prev.id === profileId ? { ...prev, hasExistingSecretRef: false } : prev,
      );
      if (settings.status === "ready") {
        const target = settings.values.llmProfiles.find((item) => item.id === profileId);
        if (target && target.apiKeyRef) {
          const nextProfiles = settings.values.llmProfiles.map((item) =>
            item.id === profileId ? { ...item, apiKeyRef: "" } : item,
          );
          const saveRes = await persistSettings({ ...settings.values, llmProfiles: nextProfiles });
          if (!saveRes.ok) {
            setSectionResult(setProfileFeedback, "error", saveRes.error);
            return;
          }
        }
      }
      setSectionResult(setProfileFeedback, "ok", { kind: "key", key: "keyCleared" });
    } catch (err) {
      setSectionResult(setProfileFeedback, "error", errNotice(err));
    } finally {
      setSecretBusyId(null);
    }
  }

  const storedSecretProfileIds = useMemo(() => {
    return Object.entries(secretStatuses)
      .filter(([, status]) =>
        typeof status.hasStoredSecret === "boolean"
          ? status.hasStoredSecret
          : (status.scheme === "secret" && status.configured) ||
            (status.scheme === "none" && Boolean(status.boundBaseUrl)),
      )
      .map(([profileId]) => profileId);
  }, [secretStatuses]);

  async function handleClearAllStoredSecrets() {
    if (storedSecretProfileIds.length === 0) {
      setConfirmClearAllSecrets(false);
      return;
    }
    setClearingAllSecrets(true);
    setDataFeedback(null);
    let clearedCount = 0;
    const errors: Array<{ profileId: string; message: string }> = [];
    for (const profileId of storedSecretProfileIds) {
      try {
        const res = await clearSecretKey({ profileId });
        if (res.ok) {
          clearedCount += 1;
        } else {
          errors.push({ profileId, message: res.message });
        }
      } catch (err) {
        errors.push({ profileId, message: err instanceof Error ? err.message : String(err) });
      }
    }
    setClearingAllSecrets(false);
    setConfirmClearAllSecrets(false);
    await refreshSecretStatuses();
    if (errors.length > 0) {
      setSectionResult(setDataFeedback, "error", {
        kind: "clearedPartial",
        cleared: clearedCount,
        failed: errors.length,
        firstProfileId: errors[0].profileId,
        firstError: errors[0].message,
      });
    } else {
      setSectionResult(setDataFeedback, "ok", { kind: "clearedAll", count: clearedCount });
    }
  }

  async function handleTestProfile(profileId: string) {
    setTestBusyId(profileId);
    setTestFeedback((prev) => {
      const next = { ...prev };
      delete next[profileId];
      return next;
    });
    try {
      const res = await testProfile({ profileId });
      if (res.ok) {
        setTestFeedback((prev) => ({
          ...prev,
          [profileId]: {
            ok: true,
            targetHost: res.targetHost,
            latencyMs: res.latencyMs,
          },
        }));
      } else {
        setTestFeedback((prev) => ({
          ...prev,
          [profileId]: {
            ok: false,
            ...(res.targetHost ? { targetHost: res.targetHost } : {}),
            message: res.message,
          },
        }));
      }
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [profileId]: {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        },
      }));
    } finally {
      setTestBusyId(null);
    }
  }

  function renderNotice(notice: SettingsNotice): string {
    switch (notice.kind) {
      case "raw":
        return translateServerMessage(notice.text, locale);
      case "key":
        return t(notice.key);
      case "defaultProfileUpdated":
        return t("defaultProfileUpdated", {
          name: `${notice.name} (${notice.model || t("defaultModel")})`,
        });
      case "invalidMaxOut":
        return t("invalidMaxOut", { max: notice.max });
      case "invalidTimeout":
        return t("invalidTimeout");
      case "invalidMaxIn":
        return t("invalidMaxIn", { max: notice.max });
      case "profileDeleted":
        return t("profileDeleted", {
          name: `${notice.name} (${notice.model || t("defaultModel")})`,
        });
      case "profileSaved":
        return t("profileSaved", {
          name: `${notice.name} (${notice.model || t("defaultModel")})`,
        });
      case "profileSavedUrlChanged":
        return t("profileSavedUrlChanged", {
          name: `${notice.name} (${notice.model || t("defaultModel")})`,
        });
      case "profileAndKeySaved":
        return `${t("profileAndKeySavedPrefix")}${notice.name} (${notice.model || t("defaultModel")})${t("profileAndKeySavedSuffix", { masked: notice.masked ?? t("maskedFallback") })}`;
      case "profileSavedKeyFailed":
        return `${t("profileSavedKeyFailedPrefix")}${translateServerMessage(notice.error, locale)}`;
      case "clearedAll":
        return t("clearedAll", { count: notice.count });
      case "clearedPartial":
        return `${t("clearedPartialCleared")}${notice.cleared}${t("clearedPartialFailed")}${notice.failed}${t("clearedPartialColon")}${notice.firstProfileId}: ${translateServerMessage(notice.firstError, locale)}`;
    }
  }

  function renderSectionBlock(title: string, children: ReactNode) {
    return (
      <View style={styles.sectionBlock}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {children}
      </View>
    );
  }

  function renderFeedbackBanner(feedback: SectionFeedback | null) {
    if (!feedback) return null;
    const toneColor =
      feedback.kind === "ok"
        ? theme.colors.statusSuccess
        : feedback.kind === "warning"
          ? theme.colors.statusWarning
          : theme.colors.statusDanger;
    const iconName =
      feedback.kind === "ok"
        ? "CheckCircle2"
        : feedback.kind === "warning"
          ? "AlertTriangle"
          : "AlertCircle";
    const textStyle =
      feedback.kind === "ok"
        ? styles.okText
        : feedback.kind === "warning"
          ? styles.warnText
          : styles.errorText;
    return (
      <View
        style={[
          styles.feedbackBanner,
          {
            borderColor: toneColor,
            borderLeftColor: toneColor,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          },
        ]}
      >
        <Icon name={iconName} size={14} color={toneColor} />
        <Text style={[textStyle, { flex: 1, fontWeight: "600" }]}>
          {renderNotice(feedback.notice)}
        </Text>
      </View>
    );
  }

  function renderModelPickerChips(
    models: readonly { id: string; label?: string }[],
    currentModel: string,
    includeDefaultOption: boolean,
  ) {
    const query = currentModel.trim().toLowerCase();
    const shouldFilter = models.length > 12 && query.length > 0 && !models.some((m) => m.id.toLowerCase() === query);
    const filtered = shouldFilter
      ? models.filter(
          (m) => m.id.toLowerCase().includes(query) || (m.label?.toLowerCase().includes(query) ?? false),
        )
      : models;
    const displayList = filtered.slice(0, 60);

    return (
      <View style={{ gap: 6, marginTop: 4 }}>
        <Text style={styles.noteText}>
          {shouldFilter || filtered.length > displayList.length
            ? t("detectedModelsFilteredHint", { shown: displayList.length, total: models.length })
            : t("detectedModelsHint", { count: models.length })}
        </Text>
        <ScrollView
          nestedScrollEnabled
          style={{ maxHeight: 150 }}
          contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingVertical: 2 }}
        >
          {includeDefaultOption ? (
            <Pressable
              accessibilityRole="button"
              style={[styles.modelChip, currentModel.trim() === "" ? styles.modelChipActive : null]}
              onPress={() =>
                setEditingProfile((prev) =>
                  prev
                    ? {
                        ...prev,
                        model: "",
                        paseoThinkingOptionId:
                          prev.model.trim() === "" ? prev.paseoThinkingOptionId : "",
                      }
                    : prev,
                )
              }
            >
              <Text
                style={{
                  fontSize: styles.fontSm,
                  color: currentModel.trim() === "" ? theme.colors.accent : theme.colors.foreground,
                  fontWeight: currentModel.trim() === "" ? "600" : "400",
                }}
              >
                {t("useProviderDefaultModel")}
              </Text>
            </Pressable>
          ) : null}
          {displayList.map((m) => {
            const active = currentModel.trim() === m.id;
            return (
              <Pressable
                key={m.id}
                accessibilityRole="button"
                style={[styles.modelChip, active ? styles.modelChipActive : null]}
                onPress={() =>
                  setEditingProfile((prev) =>
                    prev
                      ? {
                          ...prev,
                          model: m.id,
                          paseoThinkingOptionId:
                            prev.model.trim() === m.id ? prev.paseoThinkingOptionId : "",
                        }
                      : prev,
                  )
                }
              >
                <Text
                  style={{
                    fontSize: styles.fontSm,
                    color: active ? theme.colors.accent : theme.colors.foreground,
                    fontWeight: active ? "600" : "400",
                  }}
                >
                  {m.label ? `${m.label} (${m.id})` : m.id}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  function renderProfileForm(draft: ProfileDraft) {
    const isPaseo = draft.protocol === "paseo_provider";
    const existingStatus = !draft.isNew ? secretStatuses[draft.id] : undefined;
    const urlChanged =
      !isPaseo &&
      !draft.isNew &&
      draft.hasExistingSecretRef &&
      normalizeUrlForCompare(draft.originalBaseUrl) !== normalizeUrlForCompare(draft.baseUrl);
    const timeoutSec = Math.round((Number(draft.timeoutMs) || 20000) / 1000);

    return (
      <View style={styles.nestedForm}>
        <View style={[styles.row, { justifyContent: "space-between" }]}>
          <Text style={[styles.labelText, { fontSize: styles.fontBase }]}>
            {draft.isNew ? t("newProfileHeading") : t("editProfileHeading")}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={closeProfileForm}
            style={{ padding: 2 }}
          >
            <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.labelText}>{t("profileNameLabel")}</Text>
          <TextInput
            value={draft.name}
            placeholder={t("profileNamePlaceholder")}
            placeholderTextColor={theme.colors.foregroundMuted}
            onChangeText={(text) =>
              setEditingProfile((prev) => (prev ? { ...prev, name: text } : prev))
            }
            style={styles.input}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.labelText}>{t("providerLabel")}</Text>
          <Text style={styles.noteText}>{t("providerHint")}</Text>
          <View style={[styles.row, { marginTop: 4 }]}>
            {PROVIDER_ORDER.map((proto) => {
              const active = draft.protocol === proto;
              return (
                <Pressable
                  key={proto}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.chip, active ? styles.chipActive : null]}
                  onPress={() => {
                    if (draft.protocol === proto) return;
                    resetHttpModelDetect();
                    setSecretInput("");
                    setEditingProfile((prev) => {
                      if (!prev || prev.protocol === proto) return prev;
                      if (proto === "paseo_provider") {
                        const nextTimeout = prev.timeoutMs === "20000" ? "60000" : prev.timeoutMs;
                        const nextProvider =
                          prev.paseoProvider.trim() || paseoProviders[0]?.value || "";
                        return {
                          ...prev,
                          protocol: proto,
                          paseoProvider: nextProvider,
                          paseoThinkingOptionId: "",
                          baseUrl: nextProvider ? `paseo://${nextProvider}` : "",
                          temperature: "",
                          timeoutMs: nextTimeout,
                        };
                      }
                      const nextBaseUrl = prev.baseUrl.startsWith("paseo://") ? "" : prev.baseUrl;
                      const nextTimeout =
                        prev.protocol === "paseo_provider" && prev.timeoutMs === "60000"
                          ? "20000"
                          : prev.timeoutMs;
                      return {
                        ...prev,
                        protocol: proto,
                        paseoThinkingOptionId: "",
                        baseUrl: nextBaseUrl,
                        timeoutMs: nextTimeout,
                      };
                    });
                  }}
                >
                  <Text style={active ? styles.chipTextActive : styles.chipText}>
                    {providerDisplayName(proto)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {isPaseo ? (
          <>
            <Text style={styles.noteText}>{t("paseoHint")}</Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.labelText}>{t("paseoServiceLabel")}</Text>
              {paseoProvidersLoading ? (
                <Text style={styles.noteText}>{t("paseoLoadingProviders")}</Text>
              ) : paseoProviders.length > 0 ? (
                <View style={[styles.row, { marginTop: 2 }]}>
                  {paseoProviders.map((prov) => {
                    const active = draft.paseoProvider.trim() === prov.value;
                    return (
                      <Pressable
                        key={prov.value}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={[styles.modelChip, active ? styles.modelChipActive : null]}
                        onPress={() =>
                          setEditingProfile((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  paseoProvider: prov.value,
                                  baseUrl: `paseo://${prov.value}`,
                                  model: prev.paseoProvider.trim() === prov.value ? prev.model : "",
                                  paseoThinkingOptionId:
                                    prev.paseoProvider.trim() === prov.value
                                      ? prev.paseoThinkingOptionId
                                      : "",
                                }
                              : prev,
                          )
                        }
                      >
                        <Text
                          style={{
                            fontSize: styles.fontSm,
                            color: active ? theme.colors.accent : theme.colors.foreground,
                            fontWeight: active ? "600" : "400",
                          }}
                        >
                          {prov.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : (
                <Text style={styles.noteText}>{t("paseoNoProvidersDetected")}</Text>
              )}
              <TextInput
                value={draft.paseoProvider}
                placeholder={t("paseoServicePlaceholder")}
                placeholderTextColor={theme.colors.foregroundMuted}
                onChangeText={(text) =>
                  setEditingProfile((prev) =>
                    prev
                      ? {
                          ...prev,
                          paseoProvider: text,
                          baseUrl: text.trim() ? `paseo://${text.trim()}` : "",
                          paseoThinkingOptionId:
                            prev.paseoProvider.trim() === text.trim()
                              ? prev.paseoThinkingOptionId
                              : "",
                        }
                      : prev,
                  )
                }
                style={styles.input}
              />
            </View>

            <View style={styles.fieldGroup}>
              <View style={[styles.row, { justifyContent: "space-between" }]}>
                <Text style={styles.labelText}>{t("paseoModelLabel")}</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={paseoModelsLoading || !draft.paseoProvider.trim()}
                  style={[
                    styles.secondaryBtn,
                    {
                      paddingVertical: 3,
                      paddingHorizontal: 8,
                      opacity: paseoModelsLoading || !draft.paseoProvider.trim() ? 0.5 : 1,
                    },
                  ]}
                  onPress={() => setPaseoModelsRefreshNonce((n) => n + 1)}
                >
                  <Text style={styles.secondaryBtnText}>
                    {paseoModelsLoading ? t("detectingModels") : t("refreshModels")}
                  </Text>
                </Pressable>
              </View>
              <TextInput
                value={draft.model}
                placeholder={t("paseoModelPlaceholder")}
                placeholderTextColor={theme.colors.foregroundMuted}
                onChangeText={(text) =>
                  setEditingProfile((prev) =>
                    prev
                      ? {
                          ...prev,
                          model: text,
                          paseoThinkingOptionId:
                            prev.model.trim() === text.trim() ? prev.paseoThinkingOptionId : "",
                        }
                      : prev,
                  )
                }
                style={styles.input}
              />
              {paseoModels.length > 0
                ? renderModelPickerChips(paseoModels, draft.model, true)
                : null}
            </View>

            {(() => {
              const matchedModel = draft.model.trim()
                ? paseoModels.find((m) => m.id === draft.model.trim())
                : paseoModels.find((m) => m.isDefault);
              const thinkingOpts = matchedModel?.thinkingOptions ?? [];
              if (thinkingOpts.length === 0 && !draft.paseoThinkingOptionId.trim()) {
                return null;
              }
              return (
                <View style={styles.fieldGroup}>
                  <Text style={styles.labelText}>{t("paseoThinkingLabel")}</Text>
                  <View style={[styles.row, { marginTop: 2 }]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: draft.paseoThinkingOptionId.trim() === "" }}
                      style={[
                        styles.modelChip,
                        draft.paseoThinkingOptionId.trim() === "" ? styles.modelChipActive : null,
                      ]}
                      onPress={() =>
                        setEditingProfile((prev) =>
                          prev ? { ...prev, paseoThinkingOptionId: "" } : prev,
                        )
                      }
                    >
                      <Text
                        style={{
                          fontSize: styles.fontSm,
                          color:
                            draft.paseoThinkingOptionId.trim() === ""
                              ? theme.colors.accent
                              : theme.colors.foreground,
                          fontWeight: draft.paseoThinkingOptionId.trim() === "" ? "600" : "400",
                        }}
                      >
                        {t("paseoThinkingAuto")}
                      </Text>
                    </Pressable>
                    {thinkingOpts.map((opt) => {
                      const active = draft.paseoThinkingOptionId.trim() === opt.id;
                      return (
                        <Pressable
                          key={opt.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          style={[styles.modelChip, active ? styles.modelChipActive : null]}
                          onPress={() =>
                            setEditingProfile((prev) =>
                              prev ? { ...prev, paseoThinkingOptionId: opt.id } : prev,
                            )
                          }
                        >
                          <Text
                            style={{
                              fontSize: styles.fontSm,
                              color: active ? theme.colors.accent : theme.colors.foreground,
                              fontWeight: active ? "600" : "400",
                            }}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={styles.noteText}>{t("paseoThinkingHint")}</Text>
                </View>
              );
            })()}
          </>
        ) : (
          <>
            <View style={styles.fieldGroup}>
              <Text style={styles.labelText}>{t("baseUrlLabel")}</Text>
              <TextInput
                value={draft.baseUrl}
                placeholder={baseUrlPlaceholderFor(draft.protocol)}
                placeholderTextColor={theme.colors.foregroundMuted}
                onChangeText={(text) => {
                  resetHttpModelDetect();
                  setSecretInput("");
                  setEditingProfile((prev) => (prev ? { ...prev, baseUrl: text } : prev));
                }}
                style={styles.input}
              />
              <Text style={styles.noteText}>{t("baseUrlHint")}</Text>
              {urlChanged ? <Text style={styles.errorText}>{t("urlChangedError")}</Text> : null}
            </View>

            <View style={styles.fieldGroup}>
              <View style={[styles.row, { justifyContent: "space-between" }]}>
                <Text style={styles.labelText}>{t("apiKeyLabel")}</Text>
                {!draft.isNew && existingStatus?.hasStoredSecret ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={secretBusyId === draft.id}
                    style={[styles.dangerBtn, { paddingVertical: 3, paddingHorizontal: 8 }]}
                    onPress={() => void handleClearSecretKey(draft.id)}
                  >
                    <Text style={styles.dangerText}>
                      {secretBusyId === draft.id ? t("clearing") : t("clearStoredKey")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <TextInput
                value={secretInput}
                placeholder={
                  !draft.isNew && existingStatus?.hasStoredSecret
                    ? t("apiKeyPlaceholderEdit")
                    : t("apiKeyPlaceholderNew")
                }
                placeholderTextColor={theme.colors.foregroundMuted}
                secureTextEntry
                onChangeText={setSecretInput}
                style={styles.input}
              />
              <Text style={styles.noteText}>
                {!draft.isNew && existingStatus?.hasStoredSecret
                  ? t("apiKeySavedHint", { masked: existingStatus.masked ?? t("maskedFallback") })
                  : t("apiKeyUnsavedHint")}
              </Text>
            </View>

            <View style={styles.fieldGroup}>
              <View style={[styles.row, { justifyContent: "space-between" }]}>
                <Text style={styles.labelText}>{t("modelLabel")}</Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={httpModelsLoading || !draft.baseUrl.trim()}
                  style={[
                    styles.secondaryBtn,
                    {
                      paddingVertical: 3,
                      paddingHorizontal: 8,
                      opacity: httpModelsLoading || !draft.baseUrl.trim() ? 0.5 : 1,
                    },
                  ]}
                  onPress={() => void handleDetectHttpModels()}
                >
                  <Text style={styles.secondaryBtnText}>
                    {httpModelsLoading ? t("detectingModels") : t("detectModels")}
                  </Text>
                </Pressable>
              </View>
              <TextInput
                value={draft.model}
                placeholder={t("modelPlaceholder")}
                placeholderTextColor={theme.colors.foregroundMuted}
                onChangeText={(text) =>
                  setEditingProfile((prev) =>
                    prev
                      ? {
                          ...prev,
                          model: text,
                          paseoThinkingOptionId:
                            prev.model.trim() === text.trim() ? prev.paseoThinkingOptionId : "",
                        }
                      : prev,
                  )
                }
                style={styles.input}
              />
              {httpDetectFeedback ? (
                <Text
                  style={
                    httpDetectFeedback.kind === "empty" ? styles.noteText : styles.warnText
                  }
                >
                  {httpDetectFeedback.kind === "empty"
                    ? t("detectEmptyHint")
                    : httpDetectFeedback.kind === "needUrl"
                      ? t("detectNeedUrlError")
                      : translateServerMessage(httpDetectFeedback.message, locale)}
                </Text>
              ) : null}
              {httpModels.length > 0
                ? renderModelPickerChips(httpModels, draft.model, false)
                : null}
            </View>
          </>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showAdvanced }}
          onPress={() => setShowAdvanced((prev) => !prev)}
          style={[styles.row, { paddingVertical: 2 }]}
        >
          <Icon
            name={showAdvanced ? "ChevronDown" : "ChevronRight"}
            size={14}
            color={theme.colors.accent}
          />
          <Text style={{ color: theme.colors.accent, fontSize: styles.fontSm }}>
            {showAdvanced
              ? t("advancedToggleHide")
              : t("advancedToggleShow", {
                  maxOut: draft.maxOutputTokens || "16384",
                  timeoutSec,
                  maxIn: draft.maxInputChars || "16000",
                })}
          </Text>
        </Pressable>

        {showAdvanced ? (
          <View style={{ gap: 8, paddingTop: 2 }}>
            {!isPaseo ? (
              <>
                <View style={styles.fieldGroup}>
                  <Text style={styles.labelText}>{t("maxOutLabel")}</Text>
                  <TextInput
                    value={draft.maxOutputTokens}
                    placeholder="16384"
                    placeholderTextColor={theme.colors.foregroundMuted}
                    onChangeText={(text) =>
                      setEditingProfile((prev) => (prev ? { ...prev, maxOutputTokens: text } : prev))
                    }
                    style={styles.input}
                  />
                  <Text style={styles.noteText}>{t("maxOutHint", { max: MAX_OUTPUT_TOKENS })}</Text>
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.labelText}>{t("tempLabel")}</Text>
                  <TextInput
                    value={draft.temperature}
                    placeholder={t("tempPlaceholder")}
                    placeholderTextColor={theme.colors.foregroundMuted}
                    onChangeText={(text) =>
                      setEditingProfile((prev) => (prev ? { ...prev, temperature: text } : prev))
                    }
                    style={styles.input}
                  />
                  <Text style={styles.noteText}>{t("tempHint")}</Text>
                </View>
              </>
            ) : null}

            <View style={styles.fieldGroup}>
              <Text style={styles.labelText}>{t("timeoutLabel")}</Text>
              <TextInput
                value={draft.timeoutMs}
                placeholder={isPaseo ? "60000" : "20000"}
                placeholderTextColor={theme.colors.foregroundMuted}
                onChangeText={(text) =>
                  setEditingProfile((prev) => (prev ? { ...prev, timeoutMs: text } : prev))
                }
                style={styles.input}
              />
              <Text style={styles.noteText}>{t("timeoutHint")}</Text>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.labelText}>{t("maxInLabel")}</Text>
              <TextInput
                value={draft.maxInputChars}
                placeholder="16000"
                placeholderTextColor={theme.colors.foregroundMuted}
                onChangeText={(text) =>
                  setEditingProfile((prev) => (prev ? { ...prev, maxInputChars: text } : prev))
                }
                style={styles.input}
              />
              <Text style={styles.noteText}>{t("maxInHint", { max: MAX_INPUT_CHARS })}</Text>
            </View>
          </View>
        ) : null}

        {formError ? (
          <View style={styles.formErrorBanner}>
            <Text style={styles.errorText}>{renderNotice(formError)}</Text>
          </View>
        ) : null}

        <View style={[styles.row, { justifyContent: "flex-end", paddingTop: 4 }]}>
          <Pressable
            accessibilityRole="button"
            disabled={savingAll || settings.saving}
            style={styles.secondaryBtn}
            onPress={closeProfileForm}
          >
            <Text style={styles.secondaryBtnText}>{t("cancel")}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={savingAll || settings.saving}
            style={[styles.primaryBtn, { opacity: savingAll || settings.saving ? 0.5 : 1 }]}
            onPress={() => void handleSaveProfileDraft()}
          >
            <Text style={styles.primaryBtnText}>
              {savingAll || settings.saving ? t("saving") : t("saveProfile")}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const effectiveDefaultProfile =
    profiles.length > 0
      ? (profiles.find((p) => p.id === defaultProfileId) ?? profiles[0])
      : undefined;
  const effectiveDefaultProfileId = effectiveDefaultProfile?.id ?? "";
  const shortRevision = effectiveReady ? formatShortRevision(effectiveReady.revision) : "";
  const statusActionLabel = effectiveReady ? t("statusHealthyTitle") : t("sectionStatus");
  const statusSummaryHint = effectiveReady
    ? profiles.length === 0
      ? t("statusHealthyEmpty")
      : `${t("statusHealthyCount", { count: profiles.length })}${t("statusHealthyDefaultPrefix")}${effectiveDefaultProfile!.name}${t("statusHealthyDefaultSuffix")}`
    : settings.status === "loading"
      ? t("statusLoading")
      : settings.status === "invalid"
        ? t("statusInvalid")
        : t("statusError");
  const statusActionError = settings.saveError
    ? `${translateServerMessage(settings.saveError, locale)}${shortRevision ? ` (${t("statusRevPrefix")}${shortRevision})` : ""}`
    : null;

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {renderSectionBlock(
        t("sectionStatus"),
        <SettingsCard>
          <SettingsAction
            label={statusActionLabel}
            hint={statusSummaryHint}
            error={statusActionError}
            actionLabel={t("reloadAction")}
            disabled={settings.saving}
            onPress={() => {
              setSyncFeedback(null);
              setDefaultProfileFeedback(null);
              setProfileFeedback(null);
              setDataFeedback(null);
              setFormError(null);
              setOptimisticSyncPatch(null);
              setOptimisticDefaultProfileId(null);
              void settings.reload();
            }}
          />
          {settings.status === "error" || settings.status === "invalid" ? (
            <SettingsRow
              label={t("errorDetailsBlocked")}
              error={translateServerMessage(settings.error, locale)}
            />
          ) : null}
        </SettingsCard>,
      )}

      {renderSectionBlock(
        t("sectionSync"),
        <SettingsCard>
          {effectiveReady ? (() => {
            const syncValues = optimisticSyncPatch
              ? { ...effectiveReady.values, ...optimisticSyncPatch }
              : effectiveReady.values;
            const currentMode = resolveAiSyncMode(syncValues);
            const isLegacyMixedSync = syncValues.autoSyncOnTurn && !syncValues.oneClickSync;
            const activeOption =
              SYNC_MODE_OPTIONS.find((item) => item.mode === currentMode) ?? SYNC_MODE_OPTIONS[0];
            return (
              <View style={{ padding: 12, gap: 8 }}>
                <View
                  style={{
                    flexDirection: "row",
                    padding: 3,
                    gap: 3,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  {SYNC_MODE_OPTIONS.map((option) => {
                    const selected = currentMode === option.mode;
                    return (
                      <Pressable
                        key={option.mode}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected, selected }}
                        disabled={settings.saving}
                        onPress={() => {
                          if (!selected || (isLegacyMixedSync && option.mode === "auto")) {
                            void handleSelectSyncMode(option);
                          }
                        }}
                        style={{
                          flex: 1,
                          paddingVertical: 7,
                          paddingHorizontal: 8,
                          borderRadius: 6,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: selected ? theme.colors.accent : "transparent",
                          opacity: settings.saving ? 0.6 : 1,
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          style={{
                            color: selected
                              ? theme.colors.accentForeground
                              : theme.colors.foregroundMuted,
                            fontSize: styles.fontSm,
                            fontWeight: selected ? "600" : "500",
                          }}
                        >
                          {t(option.titleKey)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={{ gap: 4 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: styles.fontSm, lineHeight: styles.fontSm + 5 }}>
                    {isLegacyMixedSync ? t("syncModeLegacyMixedHint") : t(activeOption.hintKey)}
                  </Text>
                  <Text style={styles.noteText}>{t("syncModeNewWithAiNote")}</Text>
                </View>
                {renderFeedbackBanner(syncFeedback)}
              </View>
            );
          })() : (
            <SettingsRow label={t("reading")} />
          )}
        </SettingsCard>,
      )}

      {renderSectionBlock(
        t("sectionProfiles"),
        <SettingsCard>
          {effectiveReady && profiles.length > 0 ? (
            <>
              <SettingsSelect<string>
                label={t("defaultProfileLabel")}
                hint={t("defaultProfileHint")}
                value={effectiveDefaultProfileId}
                options={profiles.map((p) => ({
                  label: `${p.name} (${p.model.trim() || t("defaultModel")})`,
                  value: p.id,
                }))}
                disabled={settings.saving}
                onValueChange={(value) => void handleSaveDefaultProfile(value)}
              />
              {defaultProfileFeedback ? (
                <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
                  {renderFeedbackBanner(defaultProfileFeedback)}
                </View>
              ) : null}
            </>
          ) : null}

          {effectiveReady ? (
            <View style={{ padding: 12, gap: 10 }}>
              {profiles.length === 0 ? (
                <Text style={styles.noteText}>{t("noProfilesHint")}</Text>
              ) : (
                profiles.map((profile) => {
                  const status = secretStatuses[profile.id];
                  const feedback = testFeedback[profile.id];
                  const isEditingThis = Boolean(
                    editingProfile && !editingProfile.isNew && editingProfile.id === profile.id,
                  );
                  return (
                    <View
                      key={profile.id}
                      style={{
                        borderWidth: 1,
                        borderColor: isEditingThis ? theme.colors.accent : theme.colors.border,
                        borderRadius: 8,
                        padding: 10,
                        gap: 6,
                        backgroundColor: theme.colors.surface0,
                      }}
                    >
                      <View style={[styles.row, { justifyContent: "space-between" }]}>
                        <Text
                          style={{
                            color: theme.colors.foreground,
                            fontSize: styles.fontBase,
                            fontWeight: "600",
                          }}
                        >
                          {profile.name}
                          {effectiveDefaultProfileId === profile.id ? t("defaultBadge") : ""}
                        </Text>
                        <Text style={styles.noteText}>
                          {providerDisplayName(profile.protocol)} ·{" "}
                          {profile.model.trim() || t("defaultModel")}
                          {profile.protocol === "paseo_provider" && profile.paseoThinkingOptionId?.trim()
                            ? ` · ${profile.paseoThinkingOptionId.trim()}`
                            : ""}
                        </Text>
                      </View>

                      <Text style={styles.noteText}>
                        {profile.protocol === "paseo_provider"
                          ? `paseo://${profile.paseoProvider ?? ""}`
                          : profile.baseUrl}
                      </Text>
                      {profile.protocol === "paseo_provider" ? (
                        <Text style={styles.noteText}>{t("paseoNoKeyNeeded")}</Text>
                      ) : (
                        <Text style={styles.noteText}>
                          {t("keyPrefix")}
                          {status?.configured
                            ? t("keyConfigured", { masked: status.masked ?? t("maskedFallback") })
                            : profile.apiKeyRef
                              ? t("keyNotConfigured")
                              : t("keyRefNone")}
                        </Text>
                      )}

                      {profile.protocol !== "paseo_provider" && status?.error ? (
                        <Text style={styles.warnText}>{translateServerMessage(status.error, locale)}</Text>
                      ) : null}
                      {feedback ? (
                        <Text style={feedback.ok ? styles.okText : styles.errorText}>
                          {feedback.ok
                            ? `${t("testConnectedPrefix")}${feedback.targetHost} · ${feedback.latencyMs} ms`
                            : `${feedback.targetHost ? `${feedback.targetHost} · ` : ""}${translateServerMessage(feedback.message, locale)}`}
                        </Text>
                      ) : null}

                      <View style={styles.row}>
                        <Pressable
                          accessibilityRole="button"
                          disabled={testBusyId === profile.id}
                          style={styles.secondaryBtn}
                          onPress={() => void handleTestProfile(profile.id)}
                        >
                          <Text style={styles.secondaryBtnText}>
                            {testBusyId === profile.id ? t("testing") : t("testConnection")}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          style={isEditingThis ? styles.secondaryBtnActive : styles.secondaryBtn}
                          onPress={() => openEditProfileForm(profile)}
                        >
                          <Text
                            style={[
                              styles.secondaryBtnText,
                              isEditingThis ? { color: theme.colors.accent, fontWeight: "600" } : null,
                            ]}
                          >
                            {isEditingThis ? t("collapseEdit") : t("edit")}
                          </Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={settings.saving}
                          style={styles.dangerBtn}
                          onPress={() => void handleDeleteProfile(profile)}
                        >
                          <Text style={styles.dangerText}>{t("delete")}</Text>
                        </Pressable>
                      </View>

                      {status?.hasStoredSecret && !isEditingThis ? (
                        <View style={styles.row}>
                          <Pressable
                            accessibilityRole="button"
                            disabled={secretBusyId === profile.id}
                            style={styles.dangerBtn}
                            onPress={() => void handleClearSecretKey(profile.id)}
                          >
                            <Text style={styles.dangerText}>
                              {secretBusyId === profile.id ? t("clearing") : t("clearStoredKey")}
                            </Text>
                          </Pressable>
                        </View>
                      ) : null}

                      {isEditingThis && editingProfile ? renderProfileForm(editingProfile) : null}
                    </View>
                  );
                })
              )}

              <View style={{ gap: 2 }}>
                <Pressable
                  accessibilityRole="button"
                  style={[
                    editingProfile?.isNew ? styles.secondaryBtnActive : styles.primaryBtn,
                    { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6 },
                  ]}
                  onPress={openNewProfileForm}
                >
                  <Icon
                    name={editingProfile?.isNew ? "ChevronUp" : "Plus"}
                    size={14}
                    color={
                      editingProfile?.isNew ? theme.colors.accent : theme.colors.accentForeground
                    }
                  />
                  <Text
                    style={
                      editingProfile?.isNew
                        ? { color: theme.colors.accent, fontSize: styles.fontSm, fontWeight: "600" }
                        : styles.primaryBtnText
                    }
                  >
                    {editingProfile?.isNew ? t("collapseAddProfile") : t("addProfile")}
                  </Text>
                </Pressable>
                {editingProfile?.isNew ? renderProfileForm(editingProfile) : null}
              </View>

              {renderFeedbackBanner(profileFeedback)}
            </View>
          ) : null}
        </SettingsCard>,
      )}

      {renderSectionBlock(
        t("sectionData"),
        <SettingsCard>
          <SettingsRow
            label={t("keychainBackendLabel")}
            hint={
              secretBackend === "dpapi"
                ? t("backendDpapi")
                : secretBackend === "file_0600"
                  ? t("backendFile")
                  : t("reading")
            }
          />
          <SettingsRow
            label={t("dataDirLabel")}
            hint={watch.event?.health.dataDir || "<PASEO_HOME>/plugin-data/todoflow"}
          />
          <SettingsRow
            label={t("totalTasksLabel")}
            hint={t("totalTasksHint", { count: watch.event?.todos.length ?? 0 })}
          />
          <SettingsRow
            label={t("storedKeysLabel")}
            hint={t("storedKeysHint", { count: storedSecretProfileIds.length })}
          />
          <SettingsRow
            label={t("healthStatusLabel")}
            hint={watch.event?.health.status ?? watch.status}
            error={
              watch.event?.health.status && watch.event.health.status !== "ok" && watch.event.health.message
                ? translateServerMessage(watch.event.health.message, locale)
                : null
            }
          />
          {watch.event?.health.backupPath ? (
            <SettingsRow label={t("backupFileLabel")} hint={watch.event.health.backupPath} />
          ) : null}
          <SettingsRow
            label={t("backupRetentionLabel")}
            hint={t("backupRetentionHint")}
          />
          <View style={{ padding: 12, gap: 8 }}>
            {!confirmClearAllSecrets ? (
              <Pressable
                accessibilityRole="button"
                disabled={clearingAllSecrets || storedSecretProfileIds.length === 0}
                style={[
                  styles.dangerBtn,
                  {
                    alignSelf: "flex-start",
                    opacity: clearingAllSecrets || storedSecretProfileIds.length === 0 ? 0.5 : 1,
                  },
                ]}
                onPress={() => setConfirmClearAllSecrets(true)}
              >
                <Text style={styles.dangerText}>
                  {t("clearAllKeysBtn", { count: storedSecretProfileIds.length })}
                </Text>
              </Pressable>
            ) : (
              <View style={styles.row}>
                <Text style={styles.warnText}>
                  {t("confirmClearAllKeys", { count: storedSecretProfileIds.length })}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={clearingAllSecrets}
                  style={styles.secondaryBtn}
                  onPress={() => setConfirmClearAllSecrets(false)}
                >
                  <Text style={styles.secondaryBtnText}>{t("cancel")}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={clearingAllSecrets}
                  style={[
                    styles.dangerBtn,
                    {
                      backgroundColor: theme.colors.statusDanger,
                      opacity: clearingAllSecrets ? 0.5 : 1,
                    },
                  ]}
                  onPress={() => void handleClearAllStoredSecrets()}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: styles.fontSm, fontWeight: "600" }}>
                    {clearingAllSecrets ? t("clearing") : t("confirmClear")}
                  </Text>
                </Pressable>
              </View>
            )}
            {renderFeedbackBanner(dataFeedback)}
            <Text style={styles.noteText}>
              {t("uninstallGuide", {
                dir: watch.event?.health.dataDir || "<PASEO_HOME>/plugin-data/todoflow",
              })}
            </Text>
          </View>
        </SettingsCard>,
      )}
    </ScrollView>
  );
}
