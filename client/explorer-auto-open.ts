import type { PluginWorkspaceLayout } from "@getpaseo/plugin/client";

const ensuredWorkspaces = new Set<string>();

function isWorkspaceUnavailableError(err: unknown): boolean {
  return (
    err !== null &&
    typeof err === "object" &&
    "name" in err &&
    (err as { name?: unknown }).name === "PluginWorkspaceUnavailableError"
  );
}

/**
 * Ensures the TodoFlow panel is mounted once in a workspace's right Explorer pane
 * without stealing focus. Re-opening is skipped if the user later closes the tab.
 */
export function ensureTodoPanelInExplorer(
  layout: Pick<PluginWorkspaceLayout, "get" | "open">,
  workspaceId: string,
): boolean {
  if (!workspaceId || ensuredWorkspaces.has(workspaceId)) {
    return false;
  }

  try {
    const state = layout.get();
    const alreadyOpen = state.tabs.some(
      (tab) => tab.panelId === "todoflow/todos" || tab.panelId === "todos",
    );
    if (alreadyOpen) {
      ensuredWorkspaces.add(workspaceId);
      return false;
    }

    layout.open(
      { panelId: "todos" },
      { placement: { type: "explorer" }, intent: "background" },
    );
    ensuredWorkspaces.add(workspaceId);
    return true;
  } catch (err) {
    if (isWorkspaceUnavailableError(err)) {
      return false;
    }
    console.warn("[todoflow] ensureTodoPanelInExplorer failed", {
      workspaceId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

export function resetEnsuredWorkspaces(): void {
  ensuredWorkspaces.clear();
}
