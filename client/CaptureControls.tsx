import {
  useAgent,
  useRpc,
  useWorkspace,
  useWorkspaceLayout,
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
} from "@getpaseo/plugin/client";
import {
  ComposerPill,
  Icon,
  ScrollView,
  TextInput,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { TODOFLOW_ICON } from "../shared/brand-icon";
import {
  projectResolveRpc,
  todosCreateRpc,
  todosLinkAgentRpc,
} from "../shared/contracts";
import { ensureTodoPanelInExplorer } from "./explorer-auto-open";
import { useTodosWatch } from "./watch-store";

export function TodosPillPopover({
  theme,
  host,
  workspaceId,
  agentId,
  close,
}: PluginComposerPillPopoverProps) {
  const workspaceDir = useWorkspace(workspaceId, (ws) => ws.directory);
  const agentTitle = useAgent(agentId, (agent) => agent.title);
  const watch = useTodosWatch();

  const resolveProject = useRpc(projectResolveRpc);
  const createTodo = useRpc(todosCreateRpc);
  const linkAgent = useRpc(todosLinkAgentRpc);

  const [projectKey, setProjectKey] = useState<string | null>(null);
  const [projectName, setProjectName] = useState<string>("");
  const [mode, setMode] = useState<"create" | "link">("create");
  const [selectedTodoId, setSelectedTodoId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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
        setErrorMsg(err instanceof Error ? err.message : String(err));
      });
    return () => {
      active = false;
    };
  }, [resolveProject, workspaceId, workspaceDir]);

  const linkableTodos = useMemo(() => {
    if (!projectKey || !watch.event) return [];
    return watch.event.todos.filter((todo) => todo.projectKey === projectKey);
  }, [projectKey, watch.event]);

  const selectedTodo = useMemo(
    () => (selectedTodoId ? linkableTodos.find((t) => t.id === selectedTodoId) ?? null : null),
    [linkableTodos, selectedTodoId],
  );

  useEffect(() => {
    if (selectedTodoId && !linkableTodos.some((t) => t.id === selectedTodoId)) {
      setSelectedTodoId(null);
    }
  }, [selectedTodoId, linkableTodos]);

  const selectedAlreadyLinked = Boolean(
    selectedTodo && selectedTodo.anchors.some((a) => a.agentId === agentId),
  );

  const readOnly = Boolean(watch.event && watch.event.health.status !== "ok");
  const fontBase = theme.fontSize?.base ?? 14;
  const fontSm = theme.fontSize?.sm ?? 12;

  async function handleCreate() {
    if (!projectKey) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg("请输入任务标题。");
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
        setErrorMsg(res.message);
        return;
      }
      close();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleLink(todoId: string, expectedRevision: number) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await linkAgent({
        todoId,
        expectedRevision,
        agentId,
        workspaceId,
        serverId: host.id,
        chatTitle: agentTitle ?? undefined,
        appendNote: note.trim() || undefined,
      });
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      close();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, minHeight: 0, padding: 12, gap: 10, backgroundColor: theme.colors.surface0 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: fontBase, fontWeight: "600" }}>
          快速记录任务
        </Text>
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fontSm, flexShrink: 1 }}>
          {projectName || "解析中..."}
        </Text>
      </View>

      <View style={{ flexDirection: "row", gap: 6 }}>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setMode("create");
            setSelectedTodoId(null);
            setErrorMsg(null);
          }}
          style={{
            flex: 1,
            paddingVertical: 6,
            borderRadius: 6,
            borderWidth: 1,
            alignItems: "center",
            borderColor: mode === "create" ? theme.colors.accent : theme.colors.border,
            backgroundColor: mode === "create" ? theme.colors.accent : theme.colors.surface1,
          }}
        >
          <Text
            style={{
              fontSize: fontSm,
              fontWeight: "600",
              color: mode === "create" ? theme.colors.accentForeground : theme.colors.foreground,
            }}
          >
            新建任务
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setMode("link");
            setSelectedTodoId(null);
            setErrorMsg(null);
          }}
          style={{
            flex: 1,
            paddingVertical: 6,
            borderRadius: 6,
            borderWidth: 1,
            alignItems: "center",
            borderColor: mode === "link" ? theme.colors.accent : theme.colors.border,
            backgroundColor: mode === "link" ? theme.colors.accent : theme.colors.surface1,
          }}
        >
          <Text
            style={{
              fontSize: fontSm,
              fontWeight: "600",
              color: mode === "link" ? theme.colors.accentForeground : theme.colors.foreground,
            }}
          >
            挂载已有 ({linkableTodos.length})
          </Text>
        </Pressable>
      </View>

      {readOnly ? (
        <Text style={{ color: theme.colors.statusWarning, fontSize: fontSm }}>
          存储处于只读保护态，暂不可写入。
        </Text>
      ) : null}
      {errorMsg ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: fontSm }}>{errorMsg}</Text>
      ) : null}

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 8 }}>
        {mode === "create" ? (
          <>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="任务标题"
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
              placeholder="可选：当前进度或快速说明"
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
                {busy ? "创建中..." : "创建并关联当前对话"}
              </Text>
            </Pressable>
          </>
        ) : (
          <>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder="可选：顺便追加的进度说明"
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
                paddingVertical: 6,
                minHeight: 54,
                textAlignVertical: "top",
              }}
            />
            {linkableTodos.length === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSm }}>
                本项目暂无任务卡片。
              </Text>
            ) : (
              <>
                {linkableTodos.map((todo) => {
                  const alreadyLinked = todo.anchors.some((a) => a.agentId === agentId);
                  const selected = selectedTodoId === todo.id;
                  return (
                    <Pressable
                      key={todo.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      disabled={busy || readOnly}
                      onPress={() => setSelectedTodoId(todo.id)}
                      style={{
                        padding: 10,
                        borderRadius: 6,
                        borderWidth: selected ? 2 : 1,
                        borderColor: selected ? theme.colors.accent : theme.colors.border,
                        backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 8,
                      }}
                    >
                      <Icon
                        name={selected ? "CheckSquare" : "Square"}
                        size={15}
                        color={selected ? theme.colors.accent : theme.colors.foregroundMuted}
                      />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text
                          numberOfLines={1}
                          style={{ color: theme.colors.foreground, fontSize: fontSm, fontWeight: "600" }}
                        >
                          {todo.title}
                        </Text>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: Math.max(10, fontSm - 1) }}>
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
                  disabled={busy || readOnly || !selectedTodo}
                  onPress={() => {
                    if (!selectedTodo) return;
                    void handleLink(selectedTodo.id, selectedTodo.revision);
                  }}
                  style={{
                    backgroundColor: theme.colors.accent,
                    borderRadius: 6,
                    paddingVertical: 8,
                    alignItems: "center",
                    opacity: busy || readOnly || !selectedTodo ? 0.5 : 1,
                    marginTop: 4,
                  }}
                >
                  <Text style={{ color: theme.colors.accentForeground, fontSize: fontSm, fontWeight: "600" }}>
                    {busy
                      ? "挂载中..."
                      : selectedAlreadyLinked
                        ? "确认追加说明到选中任务"
                        : "确认挂载到选中任务"}
                  </Text>
                </Pressable>
              </>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

export function TodosComposerPill({ workspaceId, openPopover }: PluginComposerPillItemProps) {
  const workspaceLayout = useWorkspaceLayout(workspaceId);

  useEffect(() => {
    ensureTodoPanelInExplorer(workspaceLayout, workspaceId);
  }, [workspaceLayout, workspaceId]);

  return (
    <ComposerPill
      icon={TODOFLOW_ICON}
      label="TodoFlow"
      title="快速创建或关联 TodoFlow 任务"
      onPress={() => openPopover(TodosPillPopover)}
    />
  );
}
