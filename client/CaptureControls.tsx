import {
  defineTranslations,
  useAgent,
  useRpc,
  useTranslation,
  useWorkspace,
  useWorkspaceLayout,
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import {
  ComposerPill,
  ScrollView,
  TextInput,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { TODOFLOW_ICON } from "../shared/brand-icon";
import {
  projectResolveRpc,
  todosCreateRpc,
} from "../shared/contracts";
import { ensureTodoPanelInExplorer } from "./explorer-auto-open";
import {
  errNotice,
  rawNotice,
  translateServerMessage,
  type RawNotice,
} from "./i18n";
import { useTodosWatch } from "./watch-store";

const captureMessages = defineTranslations({
  resources: {
    en: {
      quickCapture: "Quick capture",
      resolving: "Resolving…",
      readOnly: "Storage is in read-only protection mode. Writing is disabled.",
      titleRequired: "Enter a task title.",
      titlePlaceholder: "Task title",
      notePlaceholderCreate: "Optional: current progress or quick note",
      creating: "Creating…",
      createAndLink: "Create & link this chat",
      pillTitle: "Quickly create a TodoFlow task",
    },
    zh: {
      quickCapture: "快速记录任务",
      resolving: "解析中...",
      readOnly: "存储处于只读保护态，暂不可写入。",
      titleRequired: "请输入任务标题。",
      titlePlaceholder: "任务标题",
      notePlaceholderCreate: "可选：当前进度或快速说明",
      creating: "创建中...",
      createAndLink: "创建并关联当前对话",
      pillTitle: "快速创建 TodoFlow 任务",
    },
  },
});

export function TodosPillPopover({
  theme,
  host,
  workspaceId,
  agentId,
  close,
}: PluginComposerPillPopoverProps) {
  const { t, locale } = useTranslation(captureMessages);
  const workspaceDir = useWorkspace(workspaceId, (ws) => ws.directory);
  const agentTitle = useAgent(agentId, (agent) => agent.title);
  const watch = useTodosWatch();

  const resolveProject = useRpc(projectResolveRpc);
  const createTodo = useRpc(todosCreateRpc);

  const [projectKey, setProjectKey] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string>("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<RawNotice | { readonly kind: "titleRequired" } | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    void resolveProject({
      workspaceId,
      ...(workspaceDir ? { cwd: workspaceDir } : {}),
    })
      .then((res) => {
        if (!active) return;
        setProjectKey(res.projectKey);
        setProjectName(res.projectName);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(errNotice(err));
      });
    return () => {
      active = false;
    };
  }, [resolveProject, workspaceId, workspaceDir]);

  const readOnly = Boolean(watch.event && watch.event.health.status !== "ok");
  const fontBase = theme.fontSize?.base ?? 14;
  const fontSm = theme.fontSize?.sm ?? 12;

  async function handleCreate() {
    if (!projectKey) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg({ kind: "titleRequired" });
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await createTodo({
        projectKey,
        projectName,
        workspaceId,
        title: trimmedTitle,
        progressNote: note.trim(),
        anchor: {
          agentId,
          workspaceId,
          serverId: host.id,
          chatTitle: agentTitle ?? undefined,
        },
      });
      if (!res.ok) {
        setErrorMsg(rawNotice(res.message));
        return;
      }
      close();
    } catch (err) {
      setErrorMsg(errNotice(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        paddingHorizontal: 8,
        paddingTop: 12,
        paddingBottom: 8,
        gap: 10,
        backgroundColor: theme.colors.surface0,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: 4,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: fontBase, fontWeight: "600" }}>
          {t("quickCapture")}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fontSm, flexShrink: 1 }}>
          {projectName || t("resolving")}
        </Text>
      </View>

      {readOnly ? (
        <Text style={{ color: theme.colors.statusWarning, fontSize: fontSm, paddingHorizontal: 4 }}>
          {t("readOnly")}
        </Text>
      ) : null}
      {errorMsg ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: fontSm, paddingHorizontal: 4 }}>
          {errorMsg.kind === "titleRequired"
            ? t("titleRequired")
            : translateServerMessage(errorMsg.text, locale)}
        </Text>
      ) : null}

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: 4, paddingTop: 3, paddingBottom: 4 }}
      >
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder={t("titlePlaceholder")}
          placeholderTextColor={theme.colors.foregroundMuted}
          editable={!readOnly}
          style={{
            color: theme.colors.foreground,
            fontSize: fontSm,
            backgroundColor: theme.colors.surface1,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 6,
            paddingHorizontal: 10,
            paddingVertical: 8,
          }}
        />
        <TextInput
          value={note}
          onChangeText={setNote}
          placeholder={t("notePlaceholderCreate")}
          placeholderTextColor={theme.colors.foregroundMuted}
          multiline
          editable={!readOnly}
          style={{
            color: theme.colors.foreground,
            fontSize: fontSm,
            backgroundColor: theme.colors.surface1,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 6,
            paddingHorizontal: 10,
            paddingVertical: 8,
            minHeight: 72,
            textAlignVertical: "top",
          }}
        />
        <Pressable
          accessibilityRole="button"
          disabled={busy || readOnly || !projectKey}
          onPress={() => void handleCreate()}
          style={{
            backgroundColor: theme.colors.accent,
            borderRadius: 6,
            paddingVertical: 8,
            alignItems: "center",
            opacity: busy || readOnly || !projectKey ? 0.5 : 1,
          }}
        >
          <Text style={{ color: theme.colors.accentForeground, fontSize: fontSm, fontWeight: "600" }}>
            {busy ? t("creating") : t("createAndLink")}
          </Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

export function TodosComposerPill({ workspaceId, openPopover }: PluginComposerPillItemProps) {
  const { t } = useTranslation(captureMessages);
  const workspaceLayout = useWorkspaceLayout(workspaceId);

  useEffect(() => {
    ensureTodoPanelInExplorer(workspaceLayout, workspaceId);
  }, [workspaceLayout, workspaceId]);

  return (
    <ComposerPill
      icon={TODOFLOW_ICON}
      label="TodoFlow"
      title={t("pillTitle")}
      onPress={() => openPopover(TodosPillPopover)}
    />
  );
}
