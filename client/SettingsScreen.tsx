import { useRpc, useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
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
  type MarkdownTarget,
  type PluginSettings,
  type ProjectConfig,
} from "../shared/schema";
import { pluginSettingsDefinition } from "../shared/settings";
import { useTodosWatch } from "./watch-store";

interface KnownProject {
  projectKey: string;
  label: string;
}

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
  const settings = useSettings(pluginSettingsDefinition);
  const watch = useTodosWatch();

  const fetchMaskStatuses = useRpc(secretsMaskStatusRpc);
  const setSecretKey = useRpc(secretsSetKeyRpc);
  const clearSecretKey = useRpc(secretsClearKeyRpc);
  const testProfile = useRpc(llmTestProfileRpc);

  const knownProjects = useMemo<KnownProject[]>(() => {
    const map = new Map<string, string>();
    for (const todo of watch.event?.todos ?? []) {
      map.set(todo.projectKey, todo.projectName || todo.projectKey);
    }
    for (const exp of Object.values(watch.event?.projectExports ?? {})) {
      if (!map.has(exp.projectKey)) {
        map.set(exp.projectKey, exp.projectKey);
      }
    }
    if (settings.status === "ready") {
      for (const projectKey of Object.keys(settings.values.projectConfigs)) {
        if (!map.has(projectKey)) {
          map.set(projectKey, projectKey);
        }
      }
    }
    return [...map.entries()].map(([projectKey, label]) => ({ projectKey, label }));
  }, [watch.event, settings]);

  const [selectedProjectKey, setSelectedProjectKey] = useState<string>("");
  const [draftTarget, setDraftTarget] = useState<MarkdownTarget>("main_repo");
  const [draftPath, setDraftPath] = useState<string>("todolist.md");
  const [draftAutoSync, setDraftAutoSync] = useState<boolean>(false);
  const [draftPreferredProfileId, setDraftPreferredProfileId] = useState<string>("");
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

  useEffect(() => {
    if (!selectedProjectKey && knownProjects.length > 0) {
      setSelectedProjectKey(knownProjects[0].projectKey);
    }
  }, [knownProjects, selectedProjectKey]);

  const activeRevision = settings.status === "ready" ? settings.revision : "";
  const profiles = settings.status === "ready" ? settings.values.llmProfiles : [];
  const defaultProfileId = settings.status === "ready" ? settings.values.defaultProfileId ?? "" : "";
  const projectConfigs = settings.status === "ready" ? settings.values.projectConfigs : {};
  const activeConfig: ProjectConfig | undefined =
    settings.status === "ready" && selectedProjectKey
      ? projectConfigs[selectedProjectKey]
      : undefined;

  useEffect(() => {
    setDraftTarget(activeConfig?.markdownTarget ?? "main_repo");
    setDraftPath(activeConfig?.markdownPath ?? "todolist.md");
    setDraftAutoSync(activeConfig?.autoSyncMarkdown ?? false);
    setDraftPreferredProfileId(activeConfig?.preferredProfileId ?? "");
  }, [
    selectedProjectKey,
    activeRevision,
    activeConfig?.markdownTarget,
    activeConfig?.markdownPath,
    activeConfig?.autoSyncMarkdown,
    activeConfig?.preferredProfileId,
  ]);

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
      chip: {
        paddingHorizontal: 10,
        paddingVertical: 6,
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
        fontSize: theme.fontSize?.sm ?? 12,
      },
      chipTextActive: {
        color: theme.colors.accentForeground,
        fontSize: theme.fontSize?.sm ?? 12,
        fontWeight: "600" as const,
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
        settings.saveError ||
          "保存失败或配置已被其他端更新，已保留未保存提示，请先重新加载最新配置（现有 AI 预览已作废）。",
      );
      return false;
    }
    setSavedMessage(okText);
    return true;
  }

  async function handleSaveProjectConfig() {
    if (settings.status !== "ready" || !selectedProjectKey) return;
    const trimmedPath = draftPath.trim();
    if (!trimmedPath) {
      setUnsavedConflict("导出相对路径不能为空。");
      return;
    }

    const nextConfig: ProjectConfig = {
      projectKey: selectedProjectKey,
      markdownTarget: draftTarget,
      markdownPath: trimmedPath,
      autoSyncMarkdown: draftAutoSync,
      ...(draftPreferredProfileId ? { preferredProfileId: draftPreferredProfileId } : {}),
    };

    await saveWithConflictHandling(
      {
        ...settings.values,
        projectConfigs: {
          ...settings.values.projectConfigs,
          [selectedProjectKey]: nextConfig,
        },
      },
      "项目导出与模型路由策略已保存。",
    );
  }

  async function handleSaveDefaultProfile(nextDefaultId: string) {
    if (settings.status !== "ready") return;
    const nextValues = {
      ...settings.values,
      ...(nextDefaultId ? { defaultProfileId: nextDefaultId } : { defaultProfileId: undefined }),
    };
    await saveWithConflictHandling(nextValues, "全局默认模型方案已更新。");
  }

  async function handleSaveProfileDraft() {
    if (settings.status !== "ready" || !editingProfile) return;
    const name = editingProfile.name.trim();
    const baseUrl = editingProfile.baseUrl.trim();
    const model = editingProfile.model.trim();
    if (!name || !baseUrl || !model) {
      setUnsavedConflict("方案名称、baseUrl 与模型名均为必填项。");
      return;
    }
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        setUnsavedConflict("baseUrl 仅支持 http:// 或 https://。");
        return;
      }
      if (parsed.username || parsed.password) {
        setUnsavedConflict("baseUrl 严禁内嵌用户名或密码。");
        return;
      }
    } catch {
      setUnsavedConflict("baseUrl 不是合法 URL。");
      return;
    }

    let apiKeyRef = "";
    if (editingProfile.keyMode === "env") {
      const varName = editingProfile.envVarName.trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) {
        setUnsavedConflict("环境变量名仅允许字母、数字与下划线，且不能以数字开头。");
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
        setUnsavedConflict("temperature 必须是 0 到 2 之间的数字，或留空。");
        return;
      }
      temperature = parsedTemp;
    }

    const maxOutputTokens = Number(editingProfile.maxOutputTokens);
    const timeoutMs = Number(editingProfile.timeoutMs);
    const maxInputChars = Number(editingProfile.maxInputChars);
    if (!Number.isInteger(maxOutputTokens) || maxOutputTokens < 128 || maxOutputTokens > MAX_OUTPUT_TOKENS) {
      setUnsavedConflict(`maxOutputTokens 必须是 128~${MAX_OUTPUT_TOKENS} 的整数。`);
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000) {
      setUnsavedConflict("timeoutMs 必须是 1000~120000 的整数。");
      return;
    }
    if (!Number.isInteger(maxInputChars) || maxInputChars < 2000 || maxInputChars > MAX_INPUT_CHARS) {
      setUnsavedConflict(`maxInputChars 必须是 2000~${MAX_INPUT_CHARS} 的整数。`);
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
        ? "模型方案已保存；因 baseUrl 已变更，旧 UI 密钥已锁定，请清除或重新录入密钥。"
        : "模型方案已保存。",
    );
    if (ok) {
      setEditingProfile(null);
      await refreshSecretStatuses();
    }
  }

  async function handleDeleteProfile(profile: LlmProfile) {
    if (settings.status !== "ready") return;
    const referencing = Object.values(settings.values.projectConfigs).filter(
      (cfg) => cfg.preferredProfileId === profile.id,
    );
    if (referencing.length > 0) {
      const names = referencing.map((cfg) => cfg.projectKey).join("、");
      setUnsavedConflict(`禁止删除：该方案正被项目绑定（${names}）。请先在对应项目中解除绑定。`);
      return;
    }

    const nextProfiles = settings.values.llmProfiles.filter((item) => item.id !== profile.id);
    const nextDefault =
      settings.values.defaultProfileId === profile.id ? undefined : settings.values.defaultProfileId;
    const ok = await saveWithConflictHandling(
      {
        ...settings.values,
        llmProfiles: nextProfiles,
        defaultProfileId: nextDefault,
      },
      `已删除模型方案「${profile.name}」。`,
    );
    if (ok) {
      await clearSecretKey({ profileId: profile.id }).catch(() => undefined);
      await refreshSecretStatuses();
    }
  }

  async function handleStoreSecretKey(draft: ProfileDraft) {
    if (settings.status !== "ready") {
      setUnsavedConflict("配置未就绪，请先重新加载配置后再录入密钥。");
      return;
    }
    // P0 #1: Bind secret strictly to the form's opened baseUrl & revision, NEVER to reloaded/mutated settings.
    const latestProfile = profiles.find((p) => p.id === draft.id);
    if (
      !latestProfile ||
      draft.openedSettingsRevision !== settings.revision ||
      normalizeUrlForCompare(draft.originalBaseUrl) !== normalizeUrlForCompare(latestProfile.baseUrl)
    ) {
      setUnsavedConflict(
        "配置已在打开编辑表单后发生变更（目标地址或版本已更新），已阻止旧表单绑定密钥；请关闭表单并重新打开确认最新地址。",
      );
      return;
    }
    const trimmed = secretInput.trim();
    if (!trimmed) {
      setUnsavedConflict("请输入要保存的 API Key。");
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
        setUnsavedConflict(res.message);
        return;
      }
      setSecretInput("");
      setSecretInputKey((k) => k + 1);
      setSecretStatuses((prev) => ({ ...prev, [draft.id]: res.status }));

      // Ensure apiKeyRef points to secret:<profileId> when saving via UI.
      const expectedRef = `secret:${draft.id}`;
      if (settings.status === "ready" && latestProfile.apiKeyRef !== expectedRef) {
        const nextProfiles = settings.values.llmProfiles.map((item) =>
          item.id === draft.id ? { ...item, apiKeyRef: expectedRef } : item,
        );
        await saveWithConflictHandling(
          { ...settings.values, llmProfiles: nextProfiles },
          `API Key 已安全保存并绑定至当前地址（${res.status.masked ?? "已脱敏"}）。`,
        );
      } else {
        setSavedMessage(`API Key 已安全保存并绑定至当前地址（${res.status.masked ?? "已脱敏"}）。`);
      }
    } catch (err) {
      setUnsavedConflict(err instanceof Error ? err.message : String(err));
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
        setUnsavedConflict(res.message);
        return;
      }
      setSecretStatuses((prev) => ({ ...prev, [profileId]: res.status }));
      setSavedMessage("已清除密钥库中保存的 API Key。");
    } catch (err) {
      setUnsavedConflict(err instanceof Error ? err.message : String(err));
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
          errors.push(`${profileId}：${res.message}`);
        }
      } catch (err) {
        errors.push(`${profileId}：${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setClearingAllSecrets(false);
    setConfirmClearAllSecrets(false);
    await refreshSecretStatuses();
    if (errors.length > 0) {
      setUnsavedConflict(`已清除 ${clearedCount} 项，失败 ${errors.length} 项：${errors[0]}`);
    } else {
      setSavedMessage(`已清除全部 ${clearedCount} 项已存 UI 密钥。`);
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
            text: `连接成功 · ${res.targetHost} · ${res.latencyMs} ms`,
          },
        }));
      } else {
        setTestFeedback((prev) => ({
          ...prev,
          [profileId]: {
            ok: false,
            text: `${res.targetHost ? `${res.targetHost} · ` : ""}${res.message}`,
          },
        }));
      }
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [profileId]: {
          ok: false,
          text: err instanceof Error ? err.message : String(err),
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

  const boundMissingProfile =
    Boolean(activeConfig?.preferredProfileId) &&
    !profiles.some((p) => p.id === activeConfig?.preferredProfileId);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <SettingsSection title="配置状态">
        <SettingsCard>
          <SettingsRow
            label="Settings 状态"
            hint={settings.status}
            error={settings.saveError}
          />
          {settings.status === "loading" ? <SettingsRow label="正在读取配置..." /> : null}
          {settings.status === "error" || settings.status === "invalid" ? (
            <SettingsRow label="异常详情（AI 外发已硬阻断）" error={settings.error} />
          ) : null}
          {settings.status === "ready" ? (
            <SettingsRow label="当前版本" hint={settings.revision} />
          ) : null}
          <SettingsAction
            label="重新加载配置"
            hint="从 daemon 读取最新设置（发生保存冲突时请先重新加载）"
            actionLabel="重新加载"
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

      <SettingsSection title="模型配置方案 (LLM Profiles)">
        <SettingsCard>
          {settings.status === "ready" ? (
            <SettingsSwitch
              label="一键 AI 同步"
              hint="点击 AI 同步后，直接向项目或默认模型发送上下文，并应用进度、步骤、标题和状态更新。关闭后先预览再逐项确认。AI 新建始终保留审核。"
              value={settings.values.oneClickSync}
              disabled={settings.saving}
              onValueChange={(oneClickSync) => {
                if (settings.status !== "ready") return;
                void saveWithConflictHandling(
                  { ...settings.values, oneClickSync },
                  oneClickSync ? "已开启一键 AI 同步。" : "AI 同步已恢复手动确认。",
                );
              }}
            />
          ) : null}
          <SettingsRow
            label="密钥库机制"
            hint={
              secretBackend === "dpapi"
                ? "Windows DPAPI（CurrentUser，stdin/stdout 管道隔离）"
                : secretBackend === "file_0600"
                  ? "Unix 独立凭据文件 secrets.json（0o600 / 父目录 0o700，非加密）"
                  : "读取中..."
            }
          />

          {settings.status === "ready" && profiles.length > 0 ? (
            <SettingsSelect<string>
              label="全局默认方案 (defaultProfileId)"
              hint="仅在项目未单独绑定 preferredProfileId 时生效；项目绑定缺失时禁止回退默认。"
              value={defaultProfileId}
              options={[
                { label: "（未设置全局默认）", value: "" },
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
                <Text style={styles.noteText}>
                  尚未添加任何模型方案。纯手动待办功能不受影响；添加后即可使用安全 AI 闭环（L1/L2）。
                </Text>
              ) : (
                profiles.map((profile) => {
                  const status = secretStatuses[profile.id];
                  const referencedCount = Object.values(projectConfigs).filter(
                    (cfg) => cfg.preferredProfileId === profile.id,
                  ).length;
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
                          {defaultProfileId === profile.id ? "（默认）" : ""}
                        </Text>
                        <Text style={styles.noteText}>
                          {profile.protocol} · {profile.model}
                        </Text>
                      </View>

                      <Text style={styles.noteText}>{profile.baseUrl}</Text>
                      <Text style={styles.noteText}>
                        密钥：{profile.apiKeyRef || "无"} ·{" "}
                        {status?.configured
                          ? `已配置 (${status.masked ?? "已脱敏"})`
                          : "未配置或未就绪"}
                        {referencedCount > 0 ? ` · 被 ${referencedCount} 个项目绑定` : ""}
                      </Text>

                      {status?.error ? <Text style={styles.warnText}>{status.error}</Text> : null}
                      {feedback ? (
                        <Text style={feedback.ok ? styles.okText : styles.errorText}>
                          {feedback.text}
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
                            {testBusyId === profile.id ? "测试中..." : "测试连接"}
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
                          <Text style={styles.secondaryBtnText}>编辑 / 密钥</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          disabled={settings.saving}
                          style={styles.dangerBtn}
                          onPress={() => void handleDeleteProfile(profile)}
                        >
                          <Text style={styles.dangerText}>删除</Text>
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
                              {secretBusyId === profile.id ? "清除中..." : "清除密钥库 Key"}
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
                <Text style={styles.primaryBtnText}>+ 新增模型方案</Text>
              </Pressable>
            </View>
          ) : null}
        </SettingsCard>

        {editingProfile && settings.status === "ready" ? (
          <SettingsCard>
            <SettingsRow
              label={editingProfile.isNew ? "新建模型方案" : `编辑方案：${editingProfile.id}`}
              hint="先保存方案，再录入 UI 密钥（密钥会自动绑定到当前 baseUrl）"
            />
            <SettingsInput
              key={`name-${editingProfile.id}-${profileFormRevision}`}
              label="方案名称"
              initialValue={editingProfile.name}
              placeholder="例如：本地 Ollama / DeepSeek"
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, name: text } : prev))
              }
            />
            <SettingsSelect<LlmProtocol>
              label="协议 (protocol)"
              value={editingProfile.protocol}
              options={[
                { label: "OpenAI 兼容 (/chat/completions)", value: "openai_compatible" },
                { label: "Anthropic (/v1/messages)", value: "anthropic" },
                { label: "Ollama (/api/chat)", value: "ollama" },
              ]}
              onValueChange={(value) =>
                setEditingProfile((prev) => (prev ? { ...prev, protocol: value } : prev))
              }
            />
            <SettingsInput
              key={`url-${editingProfile.id}-${profileFormRevision}`}
              label="baseUrl"
              hint="不要重复添加 /chat/completions；修改 baseUrl 会锁定旧 UI 密钥"
              initialValue={editingProfile.baseUrl}
              placeholder="https://api.openai.com/v1"
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, baseUrl: text } : prev))
              }
            />
            {editingUrlChanged ? (
              <SettingsRow
                label="地址变更提醒"
                error="修改 baseUrl 保存后，旧的 UI 密钥将被拒绝复用，需清除或重新录入密钥。"
              />
            ) : null}
            <SettingsInput
              key={`model-${editingProfile.id}-${profileFormRevision}`}
              label="模型名 (model)"
              initialValue={editingProfile.model}
              placeholder="例如：qwen2.5:14b / deepseek-chat"
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, model: text } : prev))
              }
            />
            <SettingsSelect<KeyMode>
              label="密钥来源"
              value={editingProfile.keyMode}
              options={[
                { label: "无密钥（本地服务）", value: "none" },
                { label: "环境变量 (${ENV_VAR})", value: "env" },
                { label: "安全密钥库 (UI 录入)", value: "secret" },
              ]}
              onValueChange={(value) =>
                setEditingProfile((prev) => (prev ? { ...prev, keyMode: value } : prev))
              }
            />
            {editingProfile.keyMode === "env" ? (
              <SettingsInput
                key={`env-${editingProfile.id}-${profileFormRevision}`}
                label="环境变量名"
                hint="仅填变量名（如 OPENAI_API_KEY），插件会按 ${ENV_VAR} 引用，不落盘明文"
                initialValue={editingProfile.envVarName}
                placeholder="OPENAI_API_KEY"
                onChangeText={(text) =>
                  setEditingProfile((prev) => (prev ? { ...prev, envVarName: text } : prev))
                }
              />
            ) : null}
            <SettingsInput
              key={`temp-${editingProfile.id}-${profileFormRevision}`}
              label="temperature（可选）"
              hint="留空则不传该参数（兼容推理模型）"
              initialValue={editingProfile.temperature}
              placeholder="留空"
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, temperature: text } : prev))
              }
            />
            <SettingsInput
              key={`maxOut-${editingProfile.id}-${profileFormRevision}`}
              label="maxOutputTokens"
              hint={`128~${MAX_OUTPUT_TOKENS} token，请按模型实际支持的输出上限填写`}
              initialValue={editingProfile.maxOutputTokens}
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, maxOutputTokens: text } : prev))
              }
            />
            <SettingsInput
              key={`timeout-${editingProfile.id}-${profileFormRevision}`}
              label="timeoutMs"
              hint="1000~120000 毫秒"
              initialValue={editingProfile.timeoutMs}
              onChangeText={(text) =>
                setEditingProfile((prev) => (prev ? { ...prev, timeoutMs: text } : prev))
              }
            />
            <SettingsInput
              key={`maxIn-${editingProfile.id}-${profileFormRevision}`}
              label="maxInputChars"
              hint={`2000~${MAX_INPUT_CHARS} 字符，包含提示词和上下文`}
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
                <Text style={styles.secondaryBtnText}>取消</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={settings.saving}
                style={styles.primaryBtn}
                onPress={() => void handleSaveProfileDraft()}
              >
                <Text style={styles.primaryBtnText}>
                  {settings.saving ? "保存中..." : "保存方案"}
                </Text>
              </Pressable>
            </View>

            {!editingProfile.isNew &&
            profiles.some((p) => p.id === editingProfile.id) &&
            editingProfile.keyMode === "secret" ? (
              <>
                <SettingsInput
                  key={`sec-${editingProfile.id}-${secretInputKey}`}
                  label="录入 / 更新 API Key"
                  hint="明文不会写入 Settings、todos.json 或日志；仅发送到本方案保存的 baseUrl"
                  initialValue=""
                  placeholder="输入新的 API Key"
                  secureTextEntry
                  onChangeText={setSecretInput}
                />
                {editingFormStale ? (
                  <SettingsRow
                    label="表单已过期（配置已变更）"
                    error="该模型方案或配置版本已被其他端修改或重新加载，已禁止使用旧表单绑定密钥；请取消并重新点击「编辑 / 密钥」确认最新地址。"
                  />
                ) : editingUrlChanged ? (
                  <SettingsRow
                    label="需先保存新地址"
                    error="请先点击「保存方案」提交新 baseUrl，再录入绑定新地址的密钥。"
                  />
                ) : (
                  <SettingsAction
                    label="保存到安全密钥库"
                    hint={
                      secretStatuses[editingProfile.id]?.masked
                        ? `当前脱敏状态：${secretStatuses[editingProfile.id].masked}`
                        : "当前尚未录入密钥"
                    }
                    actionLabel={secretBusyId === editingProfile.id ? "保存中..." : "保存密钥"}
                    disabled={secretBusyId === editingProfile.id || editingFormStale}
                    onPress={() => void handleStoreSecretKey(editingProfile)}
                  />
                )}
              </>
            ) : null}
          </SettingsCard>
        ) : null}
      </SettingsSection>

      <SettingsSection title="项目级模型路由与 Markdown 导出策略">
        <SettingsCard>
          {knownProjects.length === 0 ? (
            <SettingsRow
              label="暂无已识别项目"
              hint="打开任意工作区的 TodoFlow 面板或创建任务后，此处会显示可配置的项目。"
            />
          ) : (
            <View style={{ padding: 12, gap: 8 }}>
              <Text style={styles.noteText}>选择项目：</Text>
              <View style={styles.row}>
                {knownProjects.map((project) => {
                  const active = selectedProjectKey === project.projectKey;
                  return (
                    <Pressable
                      key={project.projectKey}
                      accessibilityRole="button"
                      style={[styles.chip, active ? styles.chipActive : null]}
                      onPress={() => setSelectedProjectKey(project.projectKey)}
                    >
                      <Text style={active ? styles.chipTextActive : styles.chipText}>
                        {project.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {settings.status === "ready" && selectedProjectKey ? (
            <>
              <SettingsRow label="Project Key" hint={selectedProjectKey} />
              {boundMissingProfile ? (
                <SettingsRow
                  label="绑定方案已缺失"
                  error={`项目绑定的 "${activeConfig?.preferredProfileId}" 不存在，AI 外发已硬阻断（请重新绑定或切回全局默认）。`}
                />
              ) : null}
              <SettingsSelect<string>
                label="项目专属模型方案 (preferredProfileId)"
                hint="为敏感项目绑定专属本地模型；若绑定方案丢失，系统硬阻断且绝不回退云端默认。"
                value={draftPreferredProfileId}
                options={[
                  { label: "跟随全局默认", value: "" },
                  ...profiles.map((p) => ({
                    label: `${p.name} (${p.model})`,
                    value: p.id,
                  })),
                  ...(boundMissingProfile && activeConfig?.preferredProfileId
                    ? [
                        {
                          label: `[已缺失] ${activeConfig.preferredProfileId}`,
                          value: activeConfig.preferredProfileId,
                        },
                      ]
                    : []),
                ]}
                disabled={settings.saving}
                onValueChange={setDraftPreferredProfileId}
              />
              <SettingsSelect<MarkdownTarget>
                label="导出基准目录 (markdownTarget)"
                hint="main_repo 导出至主工作树（bare 仓禁用）；workspace_cwd 导出至当前工作树。"
                value={draftTarget}
                options={[
                  { label: "主仓工作树 (main_repo)", value: "main_repo" },
                  { label: "当前工作树 (workspace_cwd)", value: "workspace_cwd" },
                ]}
                disabled={settings.saving}
                onValueChange={setDraftTarget}
              />
              <SettingsInput
                key={`${selectedProjectKey}-${settings.revision}`}
                label="导出相对路径 (markdownPath)"
                hint="例如 todolist.md 或 docs/todolist.md（禁止绝对路径、.. 与符号链接）"
                initialValue={draftPath}
                placeholder="todolist.md"
                disabled={settings.saving}
                onChangeText={setDraftPath}
              />
              <SettingsSwitch
                label="防抖自动导出 (autoSyncMarkdown)"
                hint="开启后，仅在已沉淀任务正文变更或集合增删时防抖导出（入队即锁定目标目录；红点与导出状态变更绝不触发）。"
                value={draftAutoSync}
                disabled={settings.saving}
                onValueChange={setDraftAutoSync}
              />
              <SettingsAction
                label="保存项目策略"
                hint="保存当前项目的模型路由绑定与 Markdown 导出设置"
                actionLabel={settings.saving ? "保存中..." : "保存"}
                disabled={settings.saving}
                onPress={() => void handleSaveProjectConfig()}
              />
            </>
          ) : null}
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="本地数据目录、密钥与备份说明">
        <SettingsCard>
          <SettingsRow
            label="存储目录"
            hint={watch.event?.health.dataDir || "<PASEO_HOME>/plugin-data/todoflow"}
          />
          <SettingsRow
            label="本地任务总数"
            hint={`${watch.event?.todos.length ?? 0} 条（已完成 ${(watch.event?.todos ?? []).filter((t) => t.status === "done").length} 条，临时 ${(watch.event?.todos ?? []).filter((t) => t.lifecycle === "ephemeral").length} 条）`}
          />
          <SettingsRow
            label="已存 UI 密钥数"
            hint={`${storedSecretProfileIds.length} 项（环境变量 \${ENV_VAR} 引用不落盘，不计入此处）`}
          />
          <SettingsRow
            label="存储健康状态"
            hint={watch.event?.health.status ?? watch.status}
            error={
              watch.event?.health.status && watch.event.health.status !== "ok"
                ? watch.event.health.message ?? null
                : null
            }
          />
          {watch.event?.health.backupPath ? (
            <SettingsRow label="损坏备份文件" hint={watch.event.health.backupPath} />
          ) : null}
          <SettingsRow
            label="备份与保留提示"
            hint="任务真相源保存在 todos.json；密钥独立保存在 secrets.json。若检测到损坏会按内容 SHA-256 去重备份为 todos.json.corrupt.<hash12>.bak 并进入只读态。"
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
                  清除全部已存 UI 密钥（{storedSecretProfileIds.length}）
                </Text>
              </Pressable>
            ) : (
              <View style={styles.row}>
                <Text style={styles.warnText}>
                  确认清除 secrets.json 中全部 {storedSecretProfileIds.length} 项已存密钥？
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={clearingAllSecrets}
                  style={styles.secondaryBtn}
                  onPress={() => setConfirmClearAllSecrets(false)}
                >
                  <Text style={styles.secondaryBtnText}>取消</Text>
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
                    {clearingAllSecrets ? "清除中..." : "确认清除"}
                  </Text>
                </Pressable>
              </View>
            )}
            <Text style={styles.noteText}>
              卸载清理指引：移除插件后，{watch.event?.health.dataDir || "<PASEO_HOME>/plugin-data/todoflow"} 目录及其中的 todos.json、secrets.json 与 .bak 备份可能保留；如需彻底清空本地插件数据，请手动删除该目录（不会影响各项目目录内已导出的 todolist.md）。
            </Text>
          </View>
        </SettingsCard>
      </SettingsSection>

      {settings.saveError ? <Text style={styles.errorText}>{settings.saveError}</Text> : null}
    </ScrollView>
  );
}
