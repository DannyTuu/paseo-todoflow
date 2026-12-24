import { useSyncExternalStore } from "react";
import type { TodosWatchEvent } from "../shared/contracts";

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
