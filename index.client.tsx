import type { PluginClientContext } from "@getpaseo/plugin/client";
import { TodosComposerPill } from "./client/CaptureControls";
import { SettingsScreen } from "./client/SettingsScreen";
import { TodoPanel, todoPanelParamsSchema } from "./client/TodoPanel";
import { watchStore } from "./client/watch-store";
import {
  projectResolveRpc,
  todosLinkAgentRpc,
  todosWatchSubscription,
} from "./shared/contracts";

const PANEL_ID = "todos";

export default function contribute(client: PluginClientContext) {
  let disposed = false;
  let retryAttempt = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let stopWatch: (() => void) | null = null;

  function scheduleReconnect() {
    if (disposed || retryTimer !== null) return;
    const delayMs = Math.min(15_000, 1_000 * 2 ** Math.min(retryAttempt, 4));
    retryAttempt += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!disposed) {
        connectWatch();
      }
    }, delayMs);
  }

  function connectWatch() {
    if (disposed) return;
    stopWatch?.();
    stopWatch = null;
    watchStore.setStatus("connecting", null);

    let handle: ReturnType<PluginClientContext["subscribe"]>;
    try {
      handle = client.subscribe(
        todosWatchSubscription,
        {},
        (event) => {
          if (disposed) return;
          retryAttempt = 0;
          watchStore.setEvent(event);
        },
        {
          onClosed(closed) {
            if (disposed) return;
            watchStore.setStatus(
              "error",
              closed.error ? closed.error.message : "订阅已断开，正在重连...",
            );
            scheduleReconnect();
          },
        },
      );
    } catch (err: unknown) {
      watchStore.setStatus("error", err instanceof Error ? err.message : String(err));
      scheduleReconnect();
      return;
    }

    stopWatch = handle;
    void handle.ready.catch((err: unknown) => {
      if (disposed) return;
      watchStore.setStatus("error", err instanceof Error ? err.message : String(err));
      scheduleReconnect();
    });
  }

  connectWatch();

  const stopPanel = client.addWorkspacePanel({
    id: PANEL_ID,
    title: "TodoFlow",
    icon: "ListTodo",
    locations: ["explorer"],
    params: todoPanelParamsSchema,
    Component: TodoPanel,
  });

  const stopPill = client.addComposerPillItem({
    id: "todos-pill",
    title: "TodoFlow",
    Component: TodosComposerPill,
  });

  const stopSlash = client.addSlashCommand({
    name: "todo",
    context: "agent",
    description: "创建待办或将进度追加到当前对话关联的待办卡片",
    argumentHint: "[进展说明]",
    async onSubmit({ workspace, agent, workspaceLayout, rpc, args }) {
      const trimmedArgs = args.trim();
      const snapshot = watchStore.getSnapshot().event;

      if (!snapshot) {
        workspaceLayout.open(
          {
            panelId: PANEL_ID,
            params: {
              action: "create",
              agentId: agent.id,
              ...(trimmedArgs ? { note: trimmedArgs } : {}),
            },
          },
          { placement: { type: "explorer" } },
        );
        return;
      }

      let projectKey = "";
      try {
        const resolved = await rpc(projectResolveRpc, {
          workspaceId: workspace.id,
          ...(workspace.directory ? { cwd: workspace.directory } : {}),
        });
        projectKey = resolved.projectKey;
      } catch {
        workspaceLayout.open(
          {
            panelId: PANEL_ID,
            params: {
              action: "create",
              agentId: agent.id,
              ...(trimmedArgs ? { note: trimmedArgs } : {}),
            },
          },
          { placement: { type: "explorer" } },
        );
        return;
      }

      const unfinishedLinked = snapshot.todos.filter(
        (todo) =>
          todo.projectKey === projectKey &&
          todo.status !== "done" &&
          todo.anchors.some((anchor) => anchor.agentId === agent.id),
      );

      if (unfinishedLinked.length === 1 && trimmedArgs.length > 0) {
        const target = unfinishedLinked[0];
        try {
          const res = await rpc(todosLinkAgentRpc, {
            todoId: target.id,
            expectedRevision: target.revision,
            agentId: agent.id,
            workspaceId: workspace.id,
            chatTitle: agent.title ?? undefined,
            appendNote: trimmedArgs,
          });
          if (!res.ok) {
            workspaceLayout.open(
              {
                panelId: PANEL_ID,
                params: {
                  action: "mount",
                  agentId: agent.id,
                  note: trimmedArgs,
                },
              },
              { placement: { type: "explorer" } },
            );
          }
          return;
        } catch {
          workspaceLayout.open(
            {
              panelId: PANEL_ID,
              params: {
                action: "mount",
                agentId: agent.id,
                note: trimmedArgs,
              },
            },
            { placement: { type: "explorer" } },
          );
          return;
        }
      }

      if (unfinishedLinked.length > 1) {
        workspaceLayout.open(
          {
            panelId: PANEL_ID,
            params: {
              action: "mount",
              agentId: agent.id,
              ...(trimmedArgs ? { note: trimmedArgs } : {}),
            },
          },
          { placement: { type: "explorer" } },
        );
        return;
      }

      workspaceLayout.open(
        {
          panelId: PANEL_ID,
          params: {
            action: "create",
            agentId: agent.id,
            ...(trimmedArgs ? { note: trimmedArgs } : {}),
          },
        },
        { placement: { type: "explorer" } },
      );
    },
  });

  const stopCommand = client.addCommandCenterItem({
    id: "open-todos",
    title: "打开 TodoFlow",
    icon: "ListTodo",
    context: "workspace",
    keywords: ["todoflow", "todo", "todos", "task", "待办"],
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: PANEL_ID }, { placement: { type: "explorer" } });
    },
  });

  const stopSettings = client.addSettingsScreen({
    id: "settings",
    title: "TodoFlow",
    icon: "ListTodo",
    Component: SettingsScreen,
  });

  return () => {
    disposed = true;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    stopSettings();
    stopCommand();
    stopSlash();
    stopPill();
    stopPanel();
    stopWatch?.();
    stopWatch = null;
    watchStore.reset();
  };
}
