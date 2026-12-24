import {
  defineTranslations,
  useRpc,
  useSettings,
  useTranslation,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import {
  ScrollView,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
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
import { translateServerMessage } from "./i18n";
import { useTodosWatch } from "./watch-store";

const settingsMessages = defineTranslations({
  resources: {
    en: {
      saveConflictFallback: "Save failed or settings were updated elsewhere. Reload the latest settings first (existing AI previews are invalidated).",
      defaultProfileUpdated: "Global default model profile updated.",
      requiredFields: "Profile name, baseUrl, and model are required.",
      invalidUrlProtocol: "baseUrl only supports http:// or https://.",
      noUrlCredentials: "baseUrl must not embed a username or password.",
      invalidUrl: "baseUrl is not a valid URL.",
      invalidEnvVar: "Environment variable names may only contain letters, digits, and underscores, and cannot start with a digit.",
      invalidTemp: "temperature must be a number between 0 and 2, or blank.",
      invalidMaxOut: "maxOutputTokens must be an integer between 128 and {{max}}.",
      invalidTimeout: "timeoutMs must be an integer between 1000 and 120000.",
      invalidMaxIn: "maxInputChars must be an integer between 2000 and {{max}}.",
      profileSavedUrlChanged: "Model profile saved. Because baseUrl changed, the previous UI key is locked; clear or re-enter it.",
      profileSaved: "Model profile saved.",
      profileDeleted: "Deleted model profile \"{{name}}\".",
      settingsNotReadyForKey: "Settings are not ready. Reload settings before entering a key.",
      staleFormKeyBlocked: "Settings changed after opening this form (target URL or version updated). Close and reopen the form to confirm the latest URL.",
      apiKeyRequired: "Enter an API Key to save.",
      maskedFallback: "masked",
      keySaved: "API Key saved securely and bound to the current URL ({{masked}}).",
      keyCleared: "Cleared API Key from keychain.",
      clearedPartial: "Cleared {{cleared}}, failed {{failed}}: {{error}}",
      clearedAll: "Cleared all {{count}} stored UI keys.",
      testSucceeded: "Connected · {{host}} · {{ms}} ms",
      sectionStatus: "Settings status",
      labelSettingsStatus: "Settings status",
      loadingSettings: "Loading settings…",
      errorDetailsBlocked: "Error details (outbound AI requests blocked)",
      currentRevision: "Current revision",
      reloadLabel: "Reload settings",
      reloadHint: "Fetch latest settings from the daemon (reload first after a save conflict)",
      reloadAction: "Reload",
      sectionProfiles: "Model profiles (LLM Profiles)",
      autoSyncLabel: "Auto AI sync on turn complete",
      autoSyncHint: "Enabled by default. After each turn finishes, calls your configured model (L1 for cloud / L2 for local) to update linked tasks and advance cursors. On failure or oversized first turn, reminders are kept without overwriting data.",
      autoSyncOn: "Turn-complete auto AI sync enabled.",
      autoSyncOff: "Turn-complete auto AI sync disabled.",
      oneClickLabel: "One-click AI sync",
      oneClickHint: "Selecting AI sync sends context straight to the default model and applies progress, step, and title updates. Turn off to preview and confirm each item first. New with AI always asks for review.",
      oneClickOn: "One-click AI sync enabled.",
      oneClickOff: "AI sync restored to manual review.",
      keychainBackendLabel: "Keychain backend",
      backendDpapi: "Windows DPAPI (CurrentUser, stdin/stdout pipe isolated)",
      backendFile: "Unix credential file secrets.json (0o600 / dir 0o700, unencrypted)",
      reading: "Loading…",
      defaultProfileLabel: "Global default profile (defaultProfileId)",
      defaultProfileHint: "Model profile used by default for New with AI and AI sync.",
      defaultProfileNone: "(No global default)",
      noProfilesHint: "No model profiles added yet. Manual task tracking still works; add a profile to enable safe AI sync (L1/L2).",
      defaultBadge: " (default)",
      keyLine: "Key: {{ref}} · {{status}}",
      keyRefNone: "None",
      keyConfigured: "Configured ({{masked}})",
      keyNotConfigured: "Not configured or not ready",
      testing: "Testing…",
      testConnection: "Test connection",
      editOrKey: "Edit / Key",
      delete: "Delete",
      clearing: "Clearing…",
      clearStoredKey: "Clear stored key",
      addProfile: "+ Add model profile",
      newProfileLabel: "New model profile",
      editProfileLabel: "Edit profile: {{id}}",
      editProfileHint: "Save the profile first, then enter a UI key (bound automatically to the current baseUrl).",
      profileNameLabel: "Profile name",
      profileNamePlaceholder: "e.g. Local Ollama / DeepSeek",
      protocolLabel: "Protocol (protocol)",
      protoOpenAi: "OpenAI-compatible (/chat/completions)",
      protoAnthropic: "Anthropic (/v1/messages)",
      protoOllama: "Ollama (/api/chat)",
      baseUrlHint: "Do not append /chat/completions. Changing baseUrl locks the previous UI key.",
      urlChangedLabel: "URL changed",
      urlChangedError: "After saving a new baseUrl, the old UI key cannot be reused and must be cleared or re-entered.",
      modelLabel: "Model (model)",
      modelPlaceholder: "e.g. qwen2.5:14b / deepseek-chat",
      keySourceLabel: "Key source",
      keySourceNone: "None (local service)",
      keySourceEnv: "Environment variable (${ENV_VAR})",
      keySourceSecret: "Secure keychain (UI input)",
      envVarLabel: "Environment variable name",
      envVarHint: "Enter only the variable name (e.g. OPENAI_API_KEY). Stored as ${ENV_VAR}, never plaintext.",
      tempLabel: "temperature (optional)",
      tempHint: "Leave blank to omit (compatible with reasoning models)",
      tempPlaceholder: "Blank",
      maxOutHint: "128–{{max}} tokens. Match your model's supported output limit.",
      timeoutHint: "1000–120000 ms",
      maxInHint: "2000–{{max}} chars, including prompt and context.",
      cancel: "Cancel",
      saving: "Saving…",
      saveProfile: "Save profile",
      inputApiKeyLabel: "Enter / update API Key",
      inputApiKeyHint: "Plaintext is never written to Settings, todos.json, or logs; sent only to this profile's saved baseUrl.",
      inputApiKeyPlaceholder: "Enter new API Key",
      formStaleLabel: "Form expired (settings changed)",
      formStaleError: "This profile or settings revision changed elsewhere. Binding a key from this stale form is blocked; cancel and reopen \"Edit / Key\" to confirm the latest URL.",
      saveUrlFirstLabel: "Save new URL first",
      saveUrlFirstError: "Select \"Save profile\" to commit the new baseUrl before entering a key bound to it.",
      saveToKeychainLabel: "Save to secure keychain",
      maskedStateHint: "Current masked state: {{masked}}",
      noKeyStoredHint: "No key stored yet",
      saveKeyAction: "Save key",
      sectionData: "Local data directory, keys, and backups",
      dataDirLabel: "Storage directory",
      totalTasksLabel: "Local task count",
      totalTasksHint: "{{count}}",
      storedKeysLabel: "Stored UI keys",
      storedKeysHint: "{{count}} (environment variable ${ENV_VAR} references are not stored and excluded)",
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
      defaultProfileUpdated: "全局默认模型方案已更新。",
      requiredFields: "方案名称、baseUrl 与模型名均为必填项。",
      invalidUrlProtocol: "baseUrl 仅支持 http:// 或 https://。",
      noUrlCredentials: "baseUrl 严禁内嵌用户名或密码。",
      invalidUrl: "baseUrl 不是合法 URL。",
      invalidEnvVar: "环境变量名仅允许字母、数字与下划线，且不能以数字开头。",
      invalidTemp: "temperature 必须是 0 到 2 之间的数字，或留空。",
      invalidMaxOut: "maxOutputTokens 必须是 128~{{max}} 的整数。",
      invalidTimeout: "timeoutMs 必须是 1000~120000 的整数。",
      invalidMaxIn: "maxInputChars 必须是 2000~{{max}} 的整数。",
      profileSavedUrlChanged: "模型方案已保存；因 baseUrl 已变更，旧 UI 密钥已锁定，请清除或重新录入密钥。",
      profileSaved: "模型方案已保存。",
      profileDeleted: "已删除模型方案「{{name}}」。",
      settingsNotReadyForKey: "配置未就绪，请先重新加载配置后再录入密钥。",
      staleFormKeyBlocked: "配置已在打开编辑表单后发生变更（目标地址或版本已更新），已阻止旧表单绑定密钥；请关闭表单并重新打开确认最新地址。",
      apiKeyRequired: "请输入要保存的 API Key。",
      maskedFallback: "已脱敏",
      keySaved: "API Key 已安全保存并绑定至当前地址（{{masked}}）。",
      keyCleared: "已清除密钥库中保存的 API Key。",
      clearedPartial: "已清除 {{cleared}} 项，失败 {{failed}} 项：{{error}}",
      clearedAll: "已清除全部 {{count}} 项已存 UI 密钥。",
      testSucceeded: "连接成功 · {{host}} · {{ms}} ms",
      sectionStatus: "配置状态",
      labelSettingsStatus: "Settings 状态",
      loadingSettings: "正在读取配置...",
      errorDetailsBlocked: "异常详情（AI 外发已硬阻断）",
      currentRevision: "当前版本",
      reloadLabel: "重新加载配置",
      reloadHint: "从 daemon 读取最新设置（发生保存冲突时请先重新加载）",
      reloadAction: "重新加载",
      sectionProfiles: "模型配置方案 (LLM Profiles)",
      autoSyncLabel: "对话完成自动 AI 同步",
      autoSyncHint: "默认开启。每轮对话完成后，自动调用已配置的模型（云端 L1 / 本地 L2）更新关联任务并推进游标。失败或超长首轮时保留提醒，不覆盖数据。",
      autoSyncOn: "已开启对话完成自动 AI 同步。",
      autoSyncOff: "已关闭对话完成自动 AI 同步。",
      oneClickLabel: "一键 AI 同步",
      oneClickHint: "点击 AI 同步后，直接向默认模型发送上下文，并应用进度、步骤和标题更新。关闭后先预览再逐项确认。AI 新建始终保留审核。",
      oneClickOn: "已开启一键 AI 同步。",
      oneClickOff: "AI 同步已恢复手动确认。",
      keychainBackendLabel: "密钥库机制",
      backendDpapi: "Windows DPAPI（CurrentUser，stdin/stdout 管道隔离）",
      backendFile: "Unix 独立凭据文件 secrets.json（0o600 / 父目录 0o700，非加密）",
      reading: "读取中...",
      defaultProfileLabel: "全局默认方案 (defaultProfileId)",
      defaultProfileHint: "AI 新建与同步默认使用的模型方案。",
      defaultProfileNone: "（未设置全局默认）",
      noProfilesHint: "尚未添加任何模型方案。纯手动待办功能不受影响；添加后即可使用安全 AI 闭环（L1/L2）。",
      defaultBadge: "（默认）",
      keyLine: "密钥：{{ref}} · {{status}}",
      keyRefNone: "无",
      keyConfigured: "已配置 ({{masked}})",
      keyNotConfigured: "未配置或未就绪",
      testing: "测试中...",
      testConnection: "测试连接",
      editOrKey: "编辑 / 密钥",
      delete: "删除",
      clearing: "清除中...",
      clearStoredKey: "清除密钥库 Key",
      addProfile: "+ 新增模型方案",
      newProfileLabel: "新建模型方案",
      editProfileLabel: "编辑方案：{{id}}",
      editProfileHint: "先保存方案，再录入 UI 密钥（密钥会自动绑定到当前 baseUrl）",
      profileNameLabel: "方案名称",
      profileNamePlaceholder: "例如：本地 Ollama / DeepSeek",
      protocolLabel: "协议 (protocol)",
      protoOpenAi: "OpenAI 兼容 (/chat/completions)",
      protoAnthropic: "Anthropic (/v1/messages)",
      protoOllama: "Ollama (/api/chat)",
      baseUrlHint: "不要重复添加 /chat/completions；修改 baseUrl 会锁定旧 UI 密钥",
      urlChangedLabel: "地址变更提醒",
      urlChangedError: "修改 baseUrl 保存后，旧的 UI 密钥将被拒绝复用，需清除或重新录入密钥。",
      modelLabel: "模型名 (model)",
      modelPlaceholder: "例如：qwen2.5:14b / deepseek-chat",
      keySourceLabel: "密钥来源",
      keySourceNone: "无密钥（本地服务）",
      keySourceEnv: "环境变量 (${ENV_VAR})",
      keySourceSecret: "安全密钥库 (UI 录入)",
      envVarLabel: "环境变量名",
      envVarHint: "仅填变量名（如 OPENAI_API_KEY），插件会按 ${ENV_VAR} 引用，不落盘明文",
      tempLabel: "temperature（可选）",
      tempHint: "留空则不传该参数（兼容推理模型）",
      tempPlaceholder: "留空",
      maxOutHint: "128~{{max}} token，请按模型实际支持的输出上限填写",
      timeoutHint: "1000~120000 毫秒",
      maxInHint: "2000~{{max}} 字符，包含提示词和上下文",
      cancel: "取消",
      saving: "保存中...",
      saveProfile: "保存方案",
      inputApiKeyLabel: "录入 / 更新 API Key",
      inputApiKeyHint: "明文不会写入 Settings、todos.json 或日志；仅发送到本方案保存的 baseUrl",
      inputApiKeyPlaceholder: "输入新的 API Key",
      formStaleLabel: "表单已过期（配置已变更）",
      formStaleError: "该模型方案或配置版本已被其他端修改或重新加载，已禁止使用旧表单绑定密钥；请取消并重新点击「编辑 / 密钥」确认最新地址。",
      saveUrlFirstLabel: "需先保存新地址",
      saveUrlFirstError: "请先点击「保存方案」提交新 baseUrl，再录入绑定新地址的密钥。",
      saveToKeychainLabel: "保存到安全密钥库",
      maskedStateHint: "当前脱敏状态：{{masked}}",
      noKeyStoredHint: "当前尚未录入密钥",
      saveKeyAction: "保存密钥",
      sectionData: "本地数据目录、密钥与备份说明",
      dataDirLabel: "存储目录",
      totalTasksLabel: "本地任务总数",
      totalTasksHint: "{{count}} 条",
      storedKeysLabel: "已存 UI 密钥数",
      storedKeysHint: "{{count}} 项（环境变量 ${ENV_VAR} 引用不落盘，不计入此处）",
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

type KeyMode = "none" | "env" | "secret";

interface ProfileDraft {
  isNew: boolean;
  id: string;
  name: string;
  protocol: LlmProtocol;
  baseUrl: string;
  model: string;
  keyMode: KeyMode;
  envVarName: string;
  temperature: string;
  maxOutputTokens: string;
  timeoutMs: string;
  maxInputChars: string;
  originalBaseUrl: string;
  openedSettingsRevision: string;
}

function makeProfileId(): string {
  return `llm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function profileToDraft(profile: LlmProfile, openedSettingsRevision: string): ProfileDraft {
  const ref = profile.apiKeyRef.trim();
  let keyMode: KeyMode = "none";
  let envVarName = "";
  if (ref.startsWith("${") && ref.endsWith("}")) {
    keyMode = "env";
    envVarName = ref.slice(2, -1);
  } else if (ref.startsWith("secret:")) {
    keyMode = "secret";
  }
  return {
    isNew: false,
    id: profile.id,
    name: profile.name,
    protocol: profile.protocol,
    baseUrl: profile.baseUrl,
    model: profile.model,
    keyMode,
    envVarName,
    temperature: profile.temperature !== undefined ? String(profile.temperature) : "",
    maxOutputTokens: String(profile.maxOutputTokens),
    timeoutMs: String(profile.timeoutMs),
    maxInputChars: String(profile.maxInputChars),
    originalBaseUrl: profile.baseUrl,
    openedSettingsRevision,
  };
}

function makeEmptyProfileDraft(openedSettingsRevision: string): ProfileDraft {
  return {
    isNew: true,
    id: makeProfileId(),
    name: "",
    protocol: "openai_compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "",
    keyMode: "none",
    envVarName: "",
    temperature: "",
    maxOutputTokens: "1500",
    timeoutMs: "20000",
    maxInputChars: "16000",
    originalBaseUrl: "",
    openedSettingsRevision,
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

export function SettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const { t, locale } = useTranslation(settingsMessages);
  const settings = useSettings(pluginSettingsDefinition);
  const watch = useTodosWatch();

  const fetchMaskStatuses = useRpc(secretsMaskStatusRpc);
  const setSecretKey = useRpc(secretsSetKeyRpc);
  const clearSecretKey = useRpc(secretsClearKeyRpc);
  const testProfile = useRpc(llmTestProfileRpc);

  const [confirmClearAllSecrets, setConfirmClearAllSecrets] = useState(false);
  const [clearingAllSecrets, setClearingAllSecrets] = useState(false);

  const [unsavedConflict, setUnsavedConflict] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const [editingProfile, setEditingProfile] = useState<ProfileDraft | null>(null);
  const [profileFormRevision, setProfileFormRevision] = useState(0);
  const [secretInput, setSecretInput] = useState("");
  const [secretInputKey, setSecretInputKey] = useState(0);
  const [secretStatuses, setSecretStatuses] = useState<Record<string, SecretMaskStatus>>({});
  const [secretBackend, setSecretBackend] = useState<"dpapi" | "file_0600" | null>(null);
  const [secretBusyId, setSecretBusyId] = useState<string | null>(null);
  const [testBusyId, setTestBusyId] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Record<string, { ok: boolean; text: string }>>({});

  const activeRevision = settings.status === "ready" ? settings.revision : "";
  const profiles = settings.status === "ready" ? settings.values.llmProfiles : [];
  const defaultProfileId = settings.status === "ready" ? settings.values.defaultProfileId ?? "" : "";

  const refreshSecretStatuses = useCallback(async () => {
    if (settings.status !== "ready") return;
    try {
      const res = await fetchMaskStatuses({});
      if (res.ok) {
        setSecretStatuses(res.statuses);
        setSecretBackend(res.backend);
      }
    } catch {
      // Keep UI usable even if mask-status check fails transiently.
    }
  }, [fetchMaskStatuses, settings.status]);

  useEffect(() => {
    if (settings.status === "ready") {
      void refreshSecretStatuses();
    }
  }, [settings.status, activeRevision, refreshSecretStatuses]);

  const styles = useMemo(
    () => ({
      root: {
        flex: 1,
        backgroundColor: theme.colors.surface0,
      },
      content: {
        padding: layout.compact ? 12 : 20,
        gap: 14,
        paddingBottom: 32,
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
        fontSize: theme.fontSize?.sm ?? 12,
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
      secondaryBtnText: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.sm ?? 12,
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
        fontSize: theme.fontSize?.sm ?? 12,
      },
      noteText: {
        color: theme.colors.foregroundMuted,
        fontSize: theme.fontSize?.sm ?? 12,
      },
      warnText: {
        color: theme.colors.statusWarning,
        fontSize: theme.fontSize?.sm ?? 12,
      },
      errorText: {
        color: theme.colors.statusDanger,
        fontSize: theme.fontSize?.sm ?? 12,
      },
      okText: {
        color: theme.colors.statusSuccess,
        fontSize: theme.fontSize?.sm ?? 12,
      },
    }),
    [theme, layout.compact],
  );

  async function saveWithConflictHandling(
    nextValues: PluginSettings,
    okText: string,
  ): Promise<boolean> {
    if (settings.status !== "ready") return false;
    setUnsavedConflict(null);
    setSavedMessage(null);
    const ok = await settings.save(nextValues, settings.revision);
    if (!ok) {
      setUnsavedConflict(
        settings.saveError
          ? translateServerMessage(settings.saveError, locale)
          : t("saveConflictFallback"),
      );
      return false;
    }
    setSavedMessage(okText);
    return true;
  }

  async function handleSaveDefaultProfile(nextDefaultId: string) {
    if (settings.status !== "ready") return;
    const nextValues = {
      ...settings.values,
      ...(nextDefaultId ? { defaultProfileId: nextDefaultId } : { defaultProfileId: undefined }),
    };
    await saveWithConflictHandling(nextValues, t("defaultProfileUpdated"));
  }

  async function handleSaveProfileDraft() {
    if (settings.status !== "ready" || !editingProfile) return;
    const name = editingProfile.name.trim();
    const baseUrl = editingProfile.baseUrl.trim();
    const model = editingProfile.model.trim();
    if (!name || !baseUrl || !model) {
      setUnsavedConflict(t("requiredFields"));
      return;
    }
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        setUnsavedConflict(t("invalidUrlProtocol"));
        return;
      }
      if (parsed.username || parsed.password) {
        setUnsavedConflict(t("noUrlCredentials"));
        return;
      }
    } catch {
      setUnsavedConflict(t("invalidUrl"));
      return;
    }

    let apiKeyRef = "";
    if (editingProfile.keyMode === "env") {
      const varName = editingProfile.envVarName.trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) {
        setUnsavedConflict(t("invalidEnvVar"));
        return;
      }
      apiKeyRef = `\${${varName}}`;
    } else if (editingProfile.keyMode === "secret") {
      apiKeyRef = `secret:${editingProfile.id}`;
    }

    const tempStr = editingProfile.temperature.trim();
    let temperature: number | undefined;
    if (tempStr !== "") {
      const parsedTemp = Number(tempStr);
      if (!Number.isFinite(parsedTemp) || parsedTemp < 0 || parsedTemp > 2) {
        setUnsavedConflict(t("invalidTemp"));
        return;
      }
      temperature = parsedTemp;
    }

    const maxOutputTokens = Number(editingProfile.maxOutputTokens);
    const timeoutMs = Number(editingProfile.timeoutMs);
    const maxInputChars = Number(editingProfile.maxInputChars);
    if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 128 || maxOutputTokens > MAX_OUTPUT_TOKENS) {
      setUnsavedConflict(t("invalidMaxOut", { max: MAX_OUTPUT_TOKENS }));
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
      setUnsavedConflict(t("invalidTimeout"));
      return;
    }
    if (!Number.isInteger(maxInputChars) || maxInputChars < 2000 || maxInputChars > MAX_INPUT_CHARS) {
      setUnsavedConflict(t("invalidMaxIn", { max: MAX_INPUT_CHARS }));
      return;
    }

    const baseUrlChanged =
      !editingProfile.isNew &&
      normalizeUrlForCompare(editingProfile.originalBaseUrl) !== normalizeUrlForCompare(baseUrl);

    const nextProfile: LlmProfile = {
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

    const nextProfiles = editingProfile.isNew
      ? [...settings.values.llmProfiles, nextProfile]
      : settings.values.llmProfiles.map((item) => (item.id === nextProfile.id ? nextProfile : item));

    const ok = await saveWithConflictHandling(
      {
        ...settings.values,
        llmProfiles: nextProfiles,
        ...(!settings.values.defaultProfileId && editingProfile.isNew
          ? { defaultProfileId: nextProfile.id }
          : {}),
      },
      baseUrlChanged
        ? t("profileSavedUrlChanged")
        : t("profileSaved"),
    );
    if (ok) {
      setEditingProfile(null);
      await refreshSecretStatuses();
    }
  }

  async function handleDeleteProfile(profile: LlmProfile) {
    if (settings.status !== "ready") return;

    const nextProfiles = settings.values.llmProfiles.filter((item) => item.id !== profile.id);
    const nextDefault =
      settings.values.defaultProfileId === profile.id ? undefined : settings.values.defaultProfileId;
    const ok = await saveWithConflictHandling(
      {
        ...settings.values,
        llmProfiles: nextProfiles,
        defaultProfileId: nextDefault,
      },
      t("profileDeleted", { name: profile.name }),
    );
    if (ok) {
      await clearSecretKey({ profileId: profile.id }).catch(() => undefined);
      await refreshSecretStatuses();
    }
  }

  async function handleStoreSecretKey(draft: ProfileDraft) {
    if (settings.status !== "ready") {
      setUnsavedConflict(t("settingsNotReadyForKey"));
      return;
    }
    // P0 #1: Bind secret strictly to the form's opened baseUrl & revision, NEVER to reloaded/mutated settings.
    const latestProfile = profiles.find((p) => p.id === draft.id);
    if (
      !latestProfile ||
      draft.openedSettingsRevision !== settings.revision ||
      normalizeUrlForCompare(draft.originalBaseUrl) !== normalizeUrlForCompare(latestProfile.baseUrl)
    ) {
      setUnsavedConflict(t("staleFormKeyBlocked"));
      return;
    }
    const trimmed = secretInput.trim();
    if (!trimmed) {
      setUnsavedConflict(t("apiKeyRequired"));
      return;
    }
    setSecretBusyId(draft.id);
    setUnsavedConflict(null);
    setSavedMessage(null);
    try {
      const res = await setSecretKey({
        profileId: draft.id,
        apiKey: trimmed,
        expectedBaseUrl: draft.originalBaseUrl,
        expectedSettingsRevision: draft.openedSettingsRevision,
      });
      if (!res.ok) {
        setUnsavedConflict(translateServerMessage(res.message, locale));
        return;
      }
      setSecretInput("");
      setSecretInputKey((k) => k + 1);
      setSecretStatuses((prev) => ({ ...prev, [draft.id]: res.status }));

      // Ensure apiKeyRef points to secret:<profileId> when saving via UI.
      const expectedRef = `secret:${draft.id}`;
      const maskedLabel = res.status.masked ?? t("maskedFallback");
      if (settings.status === "ready" && latestProfile.apiKeyRef !== expectedRef) {
        const nextProfiles = settings.values.llmProfiles.map((item) =>
          item.id === draft.id ? { ...item, apiKeyRef: expectedRef } : item,
        );
        await saveWithConflictHandling(
          { ...settings.values, llmProfiles: nextProfiles },
          t("keySaved", { masked: maskedLabel }),
        );
      } else {
        setSavedMessage(t("keySaved", { masked: maskedLabel }));
      }
    } catch (err) {
      setUnsavedConflict(translateServerMessage(err instanceof Error ? err.message : String(err), locale));
    } finally {
      setSecretBusyId(null);
    }
  }

  async function handleClearSecretKey(profileId: string) {
    setSecretBusyId(profileId);
    setUnsavedConflict(null);
    setSavedMessage(null);
    try {
      const res = await clearSecretKey({ profileId });
      if (!res.ok) {
        setUnsavedConflict(translateServerMessage(res.message, locale));
        return;
      }
      setSecretStatuses((prev) => ({ ...prev, [profileId]: res.status }));
      setSavedMessage(t("keyCleared"));
    } catch (err) {
      setUnsavedConflict(translateServerMessage(err instanceof Error ? err.message : String(err), locale));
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
    setUnsavedConflict(null);
    setSavedMessage(null);
    let clearedCount = 0;
    const errors: string[] = [];
    for (const profileId of storedSecretProfileIds) {
      try {
        const res = await clearSecretKey({ profileId });
        if (res.ok) {
          clearedCount += 1;
        } else {
          errors.push(`${profileId}: ${translateServerMessage(res.message, locale)}`);
        }
      } catch (err) {
        errors.push(`${profileId}: ${translateServerMessage(err instanceof Error ? err.message : String(err), locale)}`);
      }
    }
    setClearingAllSecrets(false);
    setConfirmClearAllSecrets(false);
    await refreshSecretStatuses();
    if (errors.length > 0) {
      setUnsavedConflict(
        t("clearedPartial", { cleared: clearedCount, failed: errors.length, error: errors[0] }),
      );
    } else {
      setSavedMessage(t("clearedAll", { count: clearedCount }));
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
            text: t("testSucceeded", { host: res.targetHost, ms: res.latencyMs }),
          },
        }));
      } else {
        setTestFeedback((prev) => ({
          ...prev,
          [profileId]: {
            ok: false,
            text: `${res.targetHost ? `${res.targetHost} · ` : ""}${translateServerMessage(res.message, locale)}`,
          },
        }));
      }
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [profileId]: {
          ok: false,
          text: translateServerMessage(err instanceof Error ? err.message : String(err), locale),
        },
      }));
    } finally {
      setTestBusyId(null);
    }
  }

  const editingUrlChanged =
    editingProfile &&
    !editingProfile.isNew &&
    normalizeUrlForCompare(editingProfile.originalBaseUrl) !==
      normalizeUrlForCompare(editingProfile.baseUrl);

  const editingFormStale = Boolean(
    editingProfile &&
      !editingProfile.isNew &&
      settings.status === "ready" &&
      (editingProfile.openedSettingsRevision !== settings.revision ||
        (() => {
          const latest = profiles.find((p) => p.id === editingProfile.id);
          return (
            !latest ||
            normalizeUrlForCompare(latest.baseUrl) !==
              normalizeUrlForCompare(editingProfile.originalBaseUrl)
          );
        })()),
  );

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <SettingsSection title={t("sectionStatus")}>
        <SettingsCard>
          <SettingsRow
            label={t("labelSettingsStatus")}
            hint={settings.status}
            error={settings.saveError ? translateServerMessage(settings.saveError, locale) : null}
          />
          {settings.status === "loading" ? <SettingsRow label={t("loadingSettings")} /> : null}
          {settings.status === "error" || settings.status === "invalid" ? (
            <SettingsRow
              label={t("errorDetailsBlocked")}
              error={translateServerMessage(settings.error, locale)}
            />
          ) : null}
          {settings.status === "ready" ? (
            <SettingsRow label={t("currentRevision")} hint={settings.revision} />
          ) : null}
          <SettingsAction
            label={t("reloadLabel")}
            hint={t("reloadHint")}
            actionLabel={t("reloadAction")}
            disabled={settings.saving}
            onPress={() => {
              setUnsavedConflict(null);
              void settings.reload();
            }}
          />
        </SettingsCard>
      </SettingsSection>

      {unsavedConflict ? <Text style={styles.warnText}>{unsavedConflict}</Text> : null}
      {savedMessage ? <Text style={styles.okText}>{savedMessage}</Text> : null}

      <SettingsSection title={t("sectionProfiles")}>
        <SettingsCard>
          {settings.status === "ready" ? (
            <>
              <SettingsSwitch
                label={t("autoSyncLabel")}
                hint={t("autoSyncHint")}
                value={settings.values.autoSyncOnTurn}
                disabled={settings.saving}
                onValueChange={(autoSyncOnTurn) => {
                  if (settings.status !== "ready") return;
                  void saveWithConflictHandling(
                    { ...settings.values, autoSyncOnTurn },
                    autoSyncOnTurn ? t("autoSyncOn") : t("autoSyncOff"),
                  );
                }}
              />
              <SettingsSwitch
                label={t("oneClickLabel")}
                hint={t("oneClickHint")}
                value={settings.values.oneClickSync}
                disabled={settings.saving}
                onValueChange={(oneClickSync) => {
                  if (settings.status !== "ready") return;
                  void saveWithConflictHandling(
                    { ...settings.values, oneClickSync },
                    oneClickSync ? t("oneClickOn") : t("oneClickOff"),
                  );
                }}
              />
            </>
          ) : null}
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

          {settings.status === "ready" && profiles.length > 0 ? (
            <SettingsSelect<string>
              label={t("defaultProfileLabel")}
              hint={t("defaultProfileHint")}
              value={defaultProfileId}
              options={[
                { label: t("defaultProfileNone"), value: "" },
                ...profiles.map((p) => ({
                  label: `${p.name} (${p.model})`,
                  value: p.id,
                })),
              ]}
              disabled={settings.saving}
              onValueChange={(value) => void handleSaveDefaultProfile(value)}
            />
          ) : null}

          {settings.status === "ready" ? (
            <View style={{ padding: 12, gap: 10 }}>
              {profiles.length === 0 ? (
                <Text style={styles.noteText}>{t("noProfilesHint")}</Text>
              ) : (
                profiles.map((profile) => {
                  const status = secretStatuses[profile.id];
                  const feedback = testFeedback[profile.id];
                  return (
                    <View
                      key={profile.id}
                      style={{
                        borderWidth: 1,
                        borderColor: theme.colors.border,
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
                            fontSize: theme.fontSize?.base ?? 14,
                            fontWeight: "600",
                          }}
                        >
                          {profile.name}
                          {defaultProfileId === profile.id ? t("defaultBadge") : ""}
                        </Text>
                        <Text style={styles.noteText}>
                          {profile.protocol} · {profile.model}
                        </Text>
                      </View>

                      <Text style={styles.noteText}>{profile.baseUrl}</Text>
                      <Text style={styles.noteText}>
                        {t("keyLine", {
                          ref: profile.apiKeyRef || t("keyRefNone"),
                          status: status?.configured
                            ? t("keyConfigured", { masked: status.masked ?? t("maskedFallback") })
                            : t("keyNotConfigured"),
                        })}
                      </Text>

                      {status?.error ? (
                        <Text style={styles.warnText}>{translateServerMessage(status.error, locale)}</Text>
                      ) : null}
                      {feedback ? (
                        <Text style={feedback.ok ? styles.okText : styles.errorText}>
                          {translateServerMessage(feedback.text, locale)}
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
                          style={styles.secondaryBtn}
                          onPress={() => {
                            setEditingProfile(profileToDraft(profile, activeRevision));
                            setProfileFormRevision((r) => r + 1);
                            setSecretInput("");
                            setSecretInputKey((k) => k + 1);
                          }}
                        >
                          <Text style={styles.secondaryBtnText}>{t("editOrKey")}</Text>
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

                      {status?.hasStoredSecret ? (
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
                    </View>
                  );
                })
              )}

              <Pressable
                accessibilityRole="button"
                style={[styles.primaryBtn, { alignSelf: "flex-start" }]}
                onPress={() => {
                  setEditingProfile(makeEmptyProfileDraft(activeRevision));
                  setProfileFormRevision((r) => r + 1);
                  setSecretInput("");
                  setSecretInputKey((k) => k + 1);
                }}
              >
                <Text style={styles.primaryBtnText}>{t("addProfile")}</Text>
              </Pressable>
            </View>
          ) : null}
        </SettingsCard>

        {editingProfile && settings.status === "ready" ? (
          <SettingsCard>
            <SettingsRow
              label={
                editingProfile.isNew
                  ? t("newProfileLabel")
                  : t("editProfileLabel", { id: editingProfile.id })
              }
              hint={t("editProfileHint")}
            />
            <SettingsInput
              key={`name-${editingProfile.id}-${profileFormRevision}`}
              label={t("profileNameLabel")}
              initialValue={editingProfile.name}
              placeholder={t("profileNamePlaceholder")}
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, name: text } : prev))
              }
            />
            <SettingsSelect<LlmProtocol>
              label={t("protocolLabel")}
              value={editingProfile.protocol}
              options={[
                { label: t("protoOpenAi"), value: "openai_compatible" },
                { label: t("protoAnthropic"), value: "anthropic" },
                { label: t("protoOllama"), value: "ollama" },
              ]}
              onValueChange={(value) =>
                setEditingProfile((prev) => (prev ? { ...prev, protocol: value } : prev))
              }
            />
            <SettingsInput
              key={`url-${editingProfile.id}-${profileFormRevision}`}
              label="baseUrl"
              hint={t("baseUrlHint")}
              initialValue={editingProfile.baseUrl}
              placeholder="https://api.openai.com/v1"
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, baseUrl: text } : prev))
              }
            />
            {editingUrlChanged ? (
              <SettingsRow label={t("urlChangedLabel")} error={t("urlChangedError")} />
            ) : null}
            <SettingsInput
              key={`model-${editingProfile.id}-${profileFormRevision}`}
              label={t("modelLabel")}
              initialValue={editingProfile.model}
              placeholder={t("modelPlaceholder")}
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, model: text } : prev))
              }
            />
            <SettingsSelect<KeyMode>
              label={t("keySourceLabel")}
              value={editingProfile.keyMode}
              options={[
                { label: t("keySourceNone"), value: "none" },
                { label: t("keySourceEnv"), value: "env" },
                { label: t("keySourceSecret"), value: "secret" },
              ]}
              onValueChange={(value) =>
                setEditingProfile((prev) => (prev ? { ...prev, keyMode: value } : prev))
              }
            />
            {editingProfile.keyMode === "env" ? (
              <SettingsInput
                key={`env-${editingProfile.id}-${profileFormRevision}`}
                label={t("envVarLabel")}
                hint={t("envVarHint")}
                initialValue={editingProfile.envVarName}
                placeholder="OPENAI_API_KEY"
                onChangeText={(text) =>
                  setEditingProfile((prev) => (prev ? { ...prev, envVarName: text } : prev))
                }
              />
            ) : null}
            <SettingsInput
              key={`temp-${editingProfile.id}-${profileFormRevision}`}
              label={t("tempLabel")}
              hint={t("tempHint")}
              initialValue={editingProfile.temperature}
              placeholder={t("tempPlaceholder")}
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, temperature: text } : prev))
              }
            />
            <SettingsInput
              key={`maxOut-${editingProfile.id}-${profileFormRevision}`}
              label="maxOutputTokens"
              hint={t("maxOutHint", { max: MAX_OUTPUT_TOKENS })}
              initialValue={editingProfile.maxOutputTokens}
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, maxOutputTokens: text } : prev))
              }
            />
            <SettingsInput
              key={`timeout-${editingProfile.id}-${profileFormRevision}`}
              label="timeoutMs"
              hint={t("timeoutHint")}
              initialValue={editingProfile.timeoutMs}
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, timeoutMs: text } : prev))
              }
            />
            <SettingsInput
              key={`maxIn-${editingProfile.id}-${profileFormRevision}`}
              label="maxInputChars"
              hint={t("maxInHint", { max: MAX_INPUT_CHARS })}
              initialValue={editingProfile.maxInputChars}
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, maxInputChars: text } : prev))
              }
            />

            <View style={[styles.row, { padding: 12, justifyContent: "flex-end" }]}>
              <Pressable
                accessibilityRole="button"
                style={styles.secondaryBtn}
                onPress={() => setEditingProfile(null)}
              >
                <Text style={styles.secondaryBtnText}>{t("cancel")}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={settings.saving}
                style={styles.primaryBtn}
                onPress={() => void handleSaveProfileDraft()}
              >
                <Text style={styles.primaryBtnText}>
                  {settings.saving ? t("saving") : t("saveProfile")}
                </Text>
              </Pressable>
            </View>

            {!editingProfile.isNew &&
            profiles.some((p) => p.id === editingProfile.id) &&
            editingProfile.keyMode === "secret" ? (
              <>
                <SettingsInput
                  key={`sec-${editingProfile.id}-${secretInputKey}`}
                  label={t("inputApiKeyLabel")}
                  hint={t("inputApiKeyHint")}
                  initialValue=""
                  placeholder={t("inputApiKeyPlaceholder")}
                  secureTextEntry
                  onChangeText={setSecretInput}
                />
                {editingFormStale ? (
                  <SettingsRow label={t("formStaleLabel")} error={t("formStaleError")} />
                ) : editingUrlChanged ? (
                  <SettingsRow label={t("saveUrlFirstLabel")} error={t("saveUrlFirstError")} />
                ) : (
                  <SettingsAction
                    label={t("saveToKeychainLabel")}
                    hint={
                      secretStatuses[editingProfile.id]?.masked
                        ? t("maskedStateHint", { masked: secretStatuses[editingProfile.id].masked ?? "" })
                        : t("noKeyStoredHint")
                    }
                    actionLabel={secretBusyId === editingProfile.id ? t("saving") : t("saveKeyAction")}
                    disabled={secretBusyId === editingProfile.id || editingFormStale}
                    onPress={() => void handleStoreSecretKey(editingProfile)}
                  />
                )}
              </>
            ) : null}
          </SettingsCard>
        ) : null}
      </SettingsSection>

      <SettingsSection title={t("sectionData")}>
        <SettingsCard>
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
                  <Text
                    style={{
                      color: theme.colors.accentForeground,
                      fontSize: theme.fontSize?.sm ?? 12,
                      fontWeight: "600",
                    }}
                  >
                    {clearingAllSecrets ? t("clearing") : t("confirmClear")}
                  </Text>
                </Pressable>
              </View>
            )}
            <Text style={styles.noteText}>
              {t("uninstallGuide", {
                dir: watch.event?.health.dataDir || "<PASEO_HOME>/plugin-data/todoflow",
              })}
            </Text>
          </View>
        </SettingsCard>
      </SettingsSection>

      {settings.saveError ? (
        <Text style={styles.errorText}>{translateServerMessage(settings.saveError, locale)}</Text>
      ) : null}
    </ScrollView>
  );
}
