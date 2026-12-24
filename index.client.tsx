import {
  defineTranslations,
  type PluginClientContext,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { TodosComposerPill } from "./client/CaptureControls";
import {
  ensureTodoPanelInExplorer,
  resetEnsuredWorkspaces,
} from "./client/explorer-auto-open";
import { SettingsScreen } from "./client/SettingsScreen";
import {
  TodoPanel,
  todoPanelParamsSchema,
  type TodoPanelParams,
} from "./client/TodoPanel";
import { watchStore } from "./client/watch-store";
import { TODOFLOW_ICON } from "./shared/brand-icon";
import {
  projectResolveRpc,
  todosLinkAgentRpc,
  todosWatchSubscription,
} from "./shared/contracts";

const PANEL_ID = "todos";

const entryMessages = defineTranslations({
  resources: {
    en: {
      slashDescription: "Create a task or append progress to the task linked to this chat",
      slashArgHint: "[progress note]",
      commandTitle: "Open TodoFlow",
    },
    zh: {
      slashDescription: "创建待办或将进度追加到当前对话关联的待办卡片",
      slashArgHint: "[进展说明]",
      commandTitle: "打开 TodoFlow",
    },
  },
});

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
            // Store the Chinese fallback key message so TodoPanel can switch it reactively across zh <-> en.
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

  let stopWorkspaceObserver: (() => void) | null = null;
  let releaseWorkspaceSubscription: (() => Promise<void>) | null = null;

  const ensureWorkspace = (ws: {
    id: string;
    archivingAt?: string | null;
    background?: boolean;
    internal?: boolean;
  }) => {
    if (disposed || ws.archivingAt || ws.background || ws.internal) return;
    ensureTodoPanelInExplorer(client.workspaceLayout(ws.id), ws.id);
  };

  try {
    if (typeof client.paseo?.workspaces?.list === "function") {
      void client.paseo.workspaces
        .list({ subscribe: {} })
        .then((res) => {
          if (disposed) {
            void res.subscription?.release?.().catch(() => undefined);
            return;
          }
          for (const ws of res.entries) {
            ensureWorkspace(ws);
          }
          if (res.subscription) {
            releaseWorkspaceSubscription = () => res.subscription.release();
            stopWorkspaceObserver = res.subscription.subscribe({
              snapshot(snapshot) {
                for (const ws of snapshot.entries) {
                  ensureWorkspace(ws);
                }
              },
              update(message) {
                if (
                  message.type === "workspace_update" &&
                  message.payload.kind === "upsert"
                ) {
                  ensureWorkspace(message.payload.workspace);
                }
              },
            });
          }
        })
        .catch(() => undefined);
    }
  } catch {
    // Non-fatal: composer pill mount will still ensure the Explorer tab for active workspaces.
  }

  function TodoPanelWithSettings(props: PluginWorkspacePanelProps<TodoPanelParams>) {
    return <TodoPanel {...props} onOpenSettings={() => client.openSettings("settings")} />;
  }

  const stopPanel = client.addWorkspacePanel({
    id: PANEL_ID,
    title: "TodoFlow",
    icon: TODOFLOW_ICON,
    locations: ["explorer"],
    params: todoPanelParamsSchema,
    Component: TodoPanelWithSettings,
  });

  const stopPill = client.addComposerPillItem({
    id: "todos-pill",
    title: "TodoFlow",
    Component: TodosComposerPill,
  });

  const stopSlash = client.addSlashCommand({
    name: "todo",
    context: "agent",
    description: entryMessages.message("slashDescription"),
    argumentHint: entryMessages.message("slashArgHint"),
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

      const activeLinked = snapshot.todos.filter(
        (todo) =>
          todo.projectKey === projectKey &&
          todo.anchors.some((anchor) => anchor.agentId === agent.id && !anchor.archivedAt),
      );

      if (activeLinked.length === 1 && trimmedArgs.length > 0) {
        const target = activeLinked[0];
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

      if (activeLinked.length > 1) {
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
    title: entryMessages.message("commandTitle"),
    icon: TODOFLOW_ICON,
    context: "workspace",
    keywords: ["todoflow", "todo", "todos", "task", "待办"],
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: PANEL_ID }, { placement: { type: "explorer" } });
    },
  });

  const stopSettings = client.addSettingsScreen({
    id: "settings",
    title: "TodoFlow",
    icon: TODOFLOW_ICON,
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
    stopWorkspaceObserver?.();
    stopWorkspaceObserver = null;
    void releaseWorkspaceSubscription?.().catch(() => undefined);
    releaseWorkspaceSubscription = null;
    resetEnsuredWorkspaces();
    watchStore.reset();
  };
}
