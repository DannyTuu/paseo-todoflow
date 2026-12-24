import { useSyncExternalStore } from "react";
import type { TodosWatchEvent } from "../shared/contracts";
import type { TodoStatus } from "../shared/schema";

export type WatchConnectionStatus = "connecting" | "live" | "error";

export interface WatchSnapshot {
  status: WatchConnectionStatus;
  error: string | null;
  event: TodosWatchEvent | null;
}

let currentSnapshot: WatchSnapshot = {
  status: "connecting",
  error: null,
  event: null,
};

const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

export const watchStore = {
  getSnapshot(): WatchSnapshot {
    return currentSnapshot;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setEvent(event: TodosWatchEvent) {
    currentSnapshot = {
      status: "live",
      error: null,
      event,
    };
    emitChange();
  },
  setStatus(status: WatchConnectionStatus, error: string | null = null) {
    if (currentSnapshot.status === status && currentSnapshot.error === error) {
      return;
    }
    currentSnapshot = {
      ...currentSnapshot,
      status,
      error,
    };
    emitChange();
  },
  reset() {
    currentSnapshot = {
      status: "connecting",
      error: null,
      event: null,
    };
    emitChange();
  },
};

export function useTodosWatch(): WatchSnapshot {
  return useSyncExternalStore(watchStore.subscribe, watchStore.getSnapshot);
}

export const STATUS_OPTIONS: readonly { value: TodoStatus; label: string }[] = [
  { value: "todo", label: "待开始" },
  { value: "in_progress", label: "进行中" },
  { value: "blocked", label: "阻塞" },
  { value: "done", label: "已完成" },
];

export const STATUS_LABELS: Record<TodoStatus, string> = {
  todo: "待开始",
  in_progress: "进行中",
  blocked: "阻塞",
  done: "已完成",
};

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 16);
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

export function makeStepId(): string {
  return `step-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
