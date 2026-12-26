import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { TodoAnchor } from "../shared/schema";

type PaseoApi = PluginHandlerContext["paseo"];
type PaseoAgentTimelineHandle = ReturnType<PaseoApi["agents"]["ref"]>["timeline"];

export type FetchAgentTimelinePayload = Awaited<ReturnType<PaseoAgentTimelineHandle["refetch"]>>;
export type TimelineEntryPayload = FetchAgentTimelinePayload["entries"][number];

export interface TimelineRetirement {
  seq: number;
  retireFromSeq: number;
}

export interface TimelineHeadSnapshot {
  epoch: string;
  tailSeq?: number;
  firstSeq?: number;
  latestReadableSeq?: number;
  windowMinSeq?: number;
  windowMaxSeq?: number;
  windowNextSeq?: number;
  retirements: TimelineRetirement[];
  // A provider_switch starts a new provider session without retiring earlier timeline entries.
  activeSegmentStartSeq?: number;
  hasOlder: boolean;
  gap: boolean;
  reset: boolean;
  staleCursor: boolean;
  hasReadableEntries: boolean;
  isEmpty: boolean;
}

export interface AnchorTimelineEvaluation {
  hasUnsyncedActivity: boolean;
  needsResync: boolean;
  reason?: string;
}

export interface CapturedRange {
  epoch: string;
  fromSeq: number;
  upToSeq: number;
}

export interface RangeValidationResult {
  valid: boolean;
  reason?: string;
}

export interface CollectedTurn {
  turnId?: string;
  seqStart: number;
  seqEnd: number;
  text: string;
  charCount: number;
  entryCount: number;
}

export interface CollectIncrementalTurnsOptions {
  mode: "initial" | "incremental";
  charBudget: number;
  maxTurns?: number;
  currentSegmentOnly?: boolean;
  pageSize?: number;
  maxPages?: number;
  syncedEpoch?: string;
  syncedSeq?: number;
  /** Optional incremental upper boundary: do not include or advance past entries after this completed turn. */
  stopAfterTurnId?: string;
}

export type CollectIncrementalTurnsResult =
  | {
      status: "needs_resync";
      reason: string;
      head?: TimelineHeadSnapshot;
    }
  | {
      status: "ok";
      mode: "initial" | "incremental";
      capturedEpoch: string;
      capturedFromSeq?: number;
      capturedUpToSeq?: number;
      turns: CollectedTurn[];
      totalChars: number;
      remainingTurnCount: number;
      hasMorePages: boolean;
      truncatedOlderHistory: boolean;
      oversizedFirstTurn: boolean;
      oversizedTurnEndSeq?: number;
      fullyConsumed: boolean;
    };

const DEFAULT_PAGE_SIZE = 50;
// shortcut: caps pagination at 40 pages (up to ~2000 entries per sync); raise if users routinely sync huge backlogs in one batch.
const DEFAULT_MAX_PAGES = 40;

interface ReadableMessage {
  role: "User" | "Assistant";
  text: string;
  turnId?: string;
  seqStart: number;
  seqEnd: number;
}

function getEntrySeqBounds(entry: TimelineEntryPayload): { seqStart: number; seqEnd: number } {
  let seqStart = entry.seqStart;
  let seqEnd = entry.seqEnd;
  for (const range of entry.sourceSeqRanges) {
    if (range.startSeq < seqStart) seqStart = range.startSeq;
    if (range.endSeq > seqEnd) seqEnd = range.endSeq;
  }
  return { seqStart, seqEnd };
}

function extractReadableMessage(entry: TimelineEntryPayload): ReadableMessage | null {
  const { item } = entry;
  if (item.type !== "user_message" && item.type !== "assistant_message") {
    return null;
  }
  const text = item.text.trim();
  if (!text) return null;
  const { seqStart, seqEnd } = getEntrySeqBounds(entry);
  return {
    role: item.type === "user_message" ? "User" : "Assistant",
    text,
    ...(entry.turnId ? { turnId: entry.turnId } : {}),
    seqStart,
    seqEnd,
  };
}

function sliceSafe(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  let end = maxChars;
  // Avoid splitting a UTF-16 surrogate pair.
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

export function snapshotFromTimelinePayload(payload: FetchAgentTimelinePayload): TimelineHeadSnapshot {
  const retirements: TimelineRetirement[] = (payload.retirements ?? []).map((r) => ({
    seq: r.seq,
    retireFromSeq: r.retireFromSeq,
  }));

  let minEntrySeq: number | undefined;
  let maxEntrySeq: number | undefined;
  let latestReadableSeq: number | undefined;

  for (const entry of payload.entries) {
    const bounds = getEntrySeqBounds(entry);
    if (minEntrySeq === undefined || bounds.seqStart < minEntrySeq) {
      minEntrySeq = bounds.seqStart;
    }
    if (maxEntrySeq === undefined || bounds.seqEnd > maxEntrySeq) {
      maxEntrySeq = bounds.seqEnd;
    }
    if (extractReadableMessage(entry) !== null) {
      if (latestReadableSeq === undefined || bounds.seqEnd > latestReadableSeq) {
        latestReadableSeq = bounds.seqEnd;
      }
    }
  }

  let tailSeq: number | undefined;
  if (maxEntrySeq !== undefined && payload.endCursor !== null) {
    tailSeq = Math.max(maxEntrySeq, payload.endCursor.seq);
  } else if (maxEntrySeq !== undefined) {
    tailSeq = maxEntrySeq;
  } else if (payload.endCursor !== null) {
    tailSeq = payload.endCursor.seq;
  }

  const firstSeq =
    minEntrySeq !== undefined
      ? minEntrySeq
      : payload.startCursor !== null
        ? payload.startCursor.seq
        : undefined;

  const isEmpty =
    payload.entries.length === 0 &&
    !payload.hasOlder &&
    !payload.hasNewer &&
    payload.endCursor === null &&
    payload.startCursor === null;

  const hasReadableEntries = latestReadableSeq !== undefined || payload.hasOlder;

  return {
    epoch: payload.epoch,
    ...(tailSeq !== undefined ? { tailSeq } : {}),
    ...(firstSeq !== undefined ? { firstSeq } : {}),
    ...(latestReadableSeq !== undefined ? { latestReadableSeq } : {}),
    windowMinSeq: payload.window.minSeq,
    windowMaxSeq: payload.window.maxSeq,
    windowNextSeq: payload.window.nextSeq,
    retirements,
    ...(payload.activeSegmentStartSeq !== undefined
      ? { activeSegmentStartSeq: payload.activeSegmentStartSeq }
      : {}),
    hasOlder: payload.hasOlder,
    gap: payload.gap,
    reset: payload.reset,
    staleCursor: payload.staleCursor,
    hasReadableEntries,
    isEmpty,
  };
}

export async function readTimelineHead(
  paseo: PaseoApi,
  agentId: string,
): Promise<TimelineHeadSnapshot> {
  const payload = await paseo.agents.ref(agentId).timeline.refetch({
    direction: "tail",
    limit: 1,
    wholeTurns: true,
  });
  return snapshotFromTimelinePayload(payload);
}

export function evaluateAnchorTimelineState(
  anchor: Pick<TodoAnchor, "syncedEpoch" | "syncedSeq">,
  snapshot: TimelineHeadSnapshot,
): AnchorTimelineEvaluation {
  if (anchor.syncedEpoch === undefined) {
    if (!snapshot.isEmpty && snapshot.hasReadableEntries) {
      return {
        hasUnsyncedActivity: true,
        needsResync: false,
        reason: "baseline_uninitialized",
      };
    }
    return {
      hasUnsyncedActivity: false,
      needsResync: false,
    };
  }

  // Never compare seq values across different epochs.
  if (snapshot.epoch !== anchor.syncedEpoch) {
    return {
      hasUnsyncedActivity: false,
      needsResync: true,
      reason: "epoch_replaced",
    };
  }

  if (anchor.syncedSeq === undefined) {
    if (snapshot.gap) {
      return { hasUnsyncedActivity: false, needsResync: true, reason: "timeline_gap" };
    }
    if (snapshot.reset || snapshot.staleCursor) {
      return { hasUnsyncedActivity: false, needsResync: true, reason: "cursor_reset" };
    }
    if (!snapshot.isEmpty && snapshot.hasReadableEntries) {
      return {
        hasUnsyncedActivity: true,
        needsResync: false,
        reason: "new_entries",
      };
    }
    return {
      hasUnsyncedActivity: false,
      needsResync: false,
    };
  }

  // Check retirement.seq > syncedSeq so acknowledging a baseline at/after a historical rewind doesn't re-trigger needsResync.
  for (const retirement of snapshot.retirements) {
    if (retirement.retireFromSeq <= anchor.syncedSeq && retirement.seq > anchor.syncedSeq) {
      return {
        hasUnsyncedActivity: false,
        needsResync: true,
        reason: "history_rewound",
      };
    }
  }

  if (snapshot.tailSeq !== undefined && snapshot.tailSeq < anchor.syncedSeq) {
    return {
      hasUnsyncedActivity: false,
      needsResync: true,
      reason: "tail_truncated",
    };
  }

  if (snapshot.tailSeq === undefined && snapshot.isEmpty) {
    return {
      hasUnsyncedActivity: false,
      needsResync: true,
      reason: "timeline_cleared",
    };
  }

  if (snapshot.gap) {
    return {
      hasUnsyncedActivity: false,
      needsResync: true,
      reason: "timeline_gap",
    };
  }

  if (snapshot.reset || snapshot.staleCursor) {
    return {
      hasUnsyncedActivity: false,
      needsResync: true,
      reason: "cursor_reset",
    };
  }

  if (snapshot.tailSeq !== undefined && snapshot.tailSeq > anchor.syncedSeq) {
    const tailCoversGap =
      !snapshot.hasOlder ||
      (snapshot.firstSeq !== undefined && snapshot.firstSeq <= anchor.syncedSeq + 1);
    const hasNewReadableInTail =
      snapshot.latestReadableSeq !== undefined && snapshot.latestReadableSeq > anchor.syncedSeq;
    if (tailCoversGap && !hasNewReadableInTail) {
      return {
        hasUnsyncedActivity: false,
        needsResync: false,
      };
    }
    return {
      hasUnsyncedActivity: true,
      needsResync: false,
      reason: "new_entries",
    };
  }

  return {
    hasUnsyncedActivity: false,
    needsResync: false,
  };
}

export function validateCapturedRange(
  range: CapturedRange,
  snapshot: TimelineHeadSnapshot,
): RangeValidationResult {
  if (range.fromSeq < 0 || range.fromSeq > range.upToSeq) {
    return {
      valid: false,
      reason: `Invalid captured range [${range.fromSeq}, ${range.upToSeq}].`,
    };
  }

  if (snapshot.epoch !== range.epoch) {
    return {
      valid: false,
      reason: `Timeline epoch changed from "${range.epoch}" to "${snapshot.epoch}".`,
    };
  }

  if (snapshot.gap) {
    return {
      valid: false,
      reason: "Timeline contains a continuity gap; please re-capture from latest history.",
    };
  }

  if (snapshot.reset || snapshot.staleCursor) {
    return {
      valid: false,
      reason: "Timeline cursor was reset or invalidated; please re-capture.",
    };
  }

  for (const retirement of snapshot.retirements) {
    if (retirement.retireFromSeq <= range.upToSeq && retirement.seq > range.fromSeq) {
      return {
        valid: false,
        reason: `Captured range [${range.fromSeq}, ${range.upToSeq}] overlaps retired interval [${retirement.retireFromSeq}, ${retirement.seq}).`,
      };
    }
  }

  if (snapshot.tailSeq === undefined || snapshot.tailSeq < range.upToSeq) {
    return {
      valid: false,
      reason: `Timeline tail (${snapshot.tailSeq ?? "empty"}) is behind captured upToSeq ${range.upToSeq}.`,
    };
  }

  // Ordinary entries appended after range.upToSeq do not invalidate the captured range.
  return { valid: true };
}

export function validateCapturedRangeOrEpoch(
  captured: {
    capturedEpoch: string;
    capturedFromSeq?: number;
    capturedUpToSeq?: number;
  },
  head: TimelineHeadSnapshot,
): RangeValidationResult {
  if (captured.capturedFromSeq !== undefined && captured.capturedUpToSeq !== undefined) {
    return validateCapturedRange(
      {
        epoch: captured.capturedEpoch,
        fromSeq: captured.capturedFromSeq,
        upToSeq: captured.capturedUpToSeq,
      },
      head,
    );
  }
  if (head.epoch !== captured.capturedEpoch) {
    return {
      valid: false,
      reason: `Timeline epoch changed from "${captured.capturedEpoch}" to "${head.epoch}".`,
    };
  }
  if (head.gap || head.reset || head.staleCursor) {
    return {
      valid: false,
      reason: head.gap ? "timeline_gap" : "cursor_reset",
    };
  }
  return { valid: true };
}

function isTrailingTurnPotentiallyOpen(
  entries: readonly TimelineEntryPayload[],
  turn: CollectedTurn | undefined,
  hasMoreNewer: boolean,
): boolean {
  if (!hasMoreNewer || !turn || entries.length === 0) return false;
  const sorted = deduplicateAndSortEntries(entries);
  const lastEntry = sorted[sorted.length - 1];
  if (turn.turnId) {
    return Boolean(lastEntry?.turnId && lastEntry.turnId === turn.turnId);
  }
  // Without turnId, groupEntriesIntoTurns attaches subsequent non-turnId assistant messages
  // to the trailing non-turnId turn until a new User message or explicit turnId starts the next turn.
  return !lastEntry?.turnId;
}

function deduplicateAndSortEntries(entries: readonly TimelineEntryPayload[]): TimelineEntryPayload[] {
  const seen = new Set<string>();
  const unique: TimelineEntryPayload[] = [];
  for (const entry of entries) {
    const bounds = getEntrySeqBounds(entry);
    const key = `${bounds.seqStart}:${bounds.seqEnd}:${entry.turnId ?? ""}:${entry.item.type}:${entry.timestamp}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(entry);
  }
  unique.sort((a, b) => {
    const ba = getEntrySeqBounds(a);
    const bb = getEntrySeqBounds(b);
    if (ba.seqStart !== bb.seqStart) return ba.seqStart - bb.seqStart;
    return ba.seqEnd - bb.seqEnd;
  });
  return unique;
}

export function groupEntriesIntoTurns(entries: readonly TimelineEntryPayload[]): CollectedTurn[] {
  const sorted = deduplicateAndSortEntries(entries);
  // Track full turn seq spans including trailing non-readable entries sharing the same turnId so advancing syncedSeq leaves no noisy tail behind.
  const turnSpanById = new Map<string, { seqStart: number; seqEnd: number }>();
  for (const entry of sorted) {
    if (!entry.turnId) continue;
    const bounds = getEntrySeqBounds(entry);
    const prev = turnSpanById.get(entry.turnId);
    if (!prev) {
      turnSpanById.set(entry.turnId, { ...bounds });
    } else {
      if (bounds.seqStart < prev.seqStart) prev.seqStart = bounds.seqStart;
      if (bounds.seqEnd > prev.seqEnd) prev.seqEnd = bounds.seqEnd;
    }
  }

  interface TurnDraft {
    turnId?: string;
    seqStart: number;
    seqEnd: number;
    messages: string[];
    entryCount: number;
  }

  const drafts: TurnDraft[] = [];
  const draftByTurnId = new Map<string, TurnDraft>();

  for (const entry of sorted) {
    const readable = extractReadableMessage(entry);
    if (!readable) continue;
    const formatted = `${readable.role}: ${readable.text}`;

    if (readable.turnId) {
      let draft = draftByTurnId.get(readable.turnId);
      if (!draft) {
        const span = turnSpanById.get(readable.turnId);
        draft = {
          turnId: readable.turnId,
          seqStart: span ? span.seqStart : readable.seqStart,
          seqEnd: span ? span.seqEnd : readable.seqEnd,
          messages: [],
          entryCount: 0,
        };
        draftByTurnId.set(readable.turnId, draft);
        drafts.push(draft);
      } else {
        if (readable.seqStart < draft.seqStart) draft.seqStart = readable.seqStart;
        if (readable.seqEnd > draft.seqEnd) draft.seqEnd = readable.seqEnd;
      }
      draft.messages.push(formatted);
      draft.entryCount += 1;
      continue;
    }

    const last = drafts[drafts.length - 1];
    if (readable.role === "Assistant" && last && !last.turnId) {
      last.messages.push(formatted);
      if (readable.seqEnd > last.seqEnd) last.seqEnd = readable.seqEnd;
      last.entryCount += 1;
    } else {
      drafts.push({
        seqStart: readable.seqStart,
        seqEnd: readable.seqEnd,
        messages: [formatted],
        entryCount: 1,
      });
    }
  }

  return drafts
    .map((draft) => {
      const text = draft.messages.join("\n\n");
      return {
        ...(draft.turnId ? { turnId: draft.turnId } : {}),
        seqStart: draft.seqStart,
        seqEnd: draft.seqEnd,
        text,
        charCount: text.length,
        entryCount: draft.entryCount,
      };
    })
    .sort((a, b) => {
      if (a.seqStart !== b.seqStart) return a.seqStart - b.seqStart;
      return a.seqEnd - b.seqEnd;
    });
}

function validatePageAgainstBaseline(
  page: FetchAgentTimelinePayload,
  syncedEpoch: string,
  syncedSeq: number | undefined,
): string | null {
  if (page.epoch !== syncedEpoch) {
    return "epoch_changed_during_pagination";
  }
  const snap = snapshotFromTimelinePayload(page);
  if (snap.gap) return "timeline_gap";
  if (snap.reset || snap.staleCursor) return "cursor_reset";
  if (syncedSeq !== undefined) {
    for (const retirement of snap.retirements) {
      if (retirement.retireFromSeq <= syncedSeq && retirement.seq > syncedSeq) {
        return "history_rewound";
      }
    }
  }
  return null;
}

export async function collectIncrementalTurns(
  paseo: PaseoApi,
  agentId: string,
  options: CollectIncrementalTurnsOptions,
): Promise<CollectIncrementalTurnsResult> {
  const charBudget = Math.max(1, Math.floor(options.charBudget));
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? DEFAULT_PAGE_SIZE));
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? DEFAULT_MAX_PAGES));
  const timeline = paseo.agents.ref(agentId).timeline;

  if (options.mode === "initial") {
    const collectedEntries: TimelineEntryPayload[] = [];
    const firstPage = await timeline.refetch({
      direction: "tail",
      limit: pageSize,
      wholeTurns: true,
    });
    const firstPageSnap = snapshotFromTimelinePayload(firstPage);
    const capturedEpoch = firstPage.epoch;
    if (firstPage.gap || firstPage.reset || firstPage.staleCursor) {
      return {
        status: "needs_resync",
        reason: firstPage.gap ? "timeline_gap" : "cursor_reset",
        head: snapshotFromTimelinePayload(firstPage),
      };
    }

    // Sequence zero denotes the original provider. A positive boundary is the switch event itself.
    const switchSeq = options.currentSegmentOnly ? firstPage.activeSegmentStartSeq ?? 0 : 0;
    collectedEntries.push(...firstPage.entries);
    let hasOlder = firstPage.hasOlder;
    let cursor = firstPage.startCursor;
    let pagesFetched = 1;

    while (hasOlder && cursor !== null && pagesFetched < maxPages) {
      if (switchSeq > 0 && cursor.seq <= switchSeq + 1) break;
      const currentTurns = groupEntriesIntoTurns(collectedEntries);
      const currentChars = currentTurns.reduce((sum, t, idx) => sum + t.charCount + (idx > 0 ? 2 : 0), 0);
      if (options.maxTurns !== undefined && currentTurns.length >= options.maxTurns) {
        break;
      }
      if (currentChars >= charBudget && currentTurns.length > 0) {
        break;
      }

      const prevCursorSeq = cursor.seq;
      const page = await timeline.refetch({
        direction: "before",
        cursor,
        limit: pageSize,
        wholeTurns: true,
      });
      pagesFetched += 1;

      if (page.epoch !== capturedEpoch) {
        return {
          status: "needs_resync",
          reason: "epoch_changed_during_pagination",
          head: snapshotFromTimelinePayload(page),
        };
      }
      if (page.gap || page.reset || page.staleCursor) {
        return {
          status: "needs_resync",
          reason: page.gap ? "timeline_gap" : "cursor_reset",
          head: snapshotFromTimelinePayload(page),
        };
      }

      collectedEntries.push(...page.entries);
      hasOlder = page.hasOlder;
      cursor = page.startCursor;
      if (page.entries.length === 0 || (cursor !== null && cursor.seq >= prevCursorSeq)) {
        break;
      }
    }

    const allTurns = groupEntriesIntoTurns(
      switchSeq > 0
        ? collectedEntries.filter((entry) => getEntrySeqBounds(entry).seqStart > switchSeq)
        : collectedEntries,
    );
    if (allTurns.length === 0) {
      return {
        status: "ok",
        mode: "initial",
        capturedEpoch,
        turns: [],
        totalChars: 0,
        remainingTurnCount: 0,
        hasMorePages: false,
        truncatedOlderHistory: hasOlder,
        oversizedFirstTurn: false,
        fullyConsumed: !hasOlder,
      };
    }

    let truncatedOlderHistory = hasOlder || switchSeq > 0;
    let candidateTurns = allTurns;
    if (options.maxTurns !== undefined && options.maxTurns > 0 && candidateTurns.length > options.maxTurns) {
      candidateTurns = candidateTurns.slice(candidateTurns.length - options.maxTurns);
      truncatedOlderHistory = true;
    }

    const selectedReversed: CollectedTurn[] = [];
    let totalChars = 0;
    for (let i = candidateTurns.length - 1; i >= 0; i -= 1) {
      const turn = candidateTurns[i];
      const sepCost = selectedReversed.length > 0 ? 2 : 0;
      if (totalChars + sepCost + turn.charCount > charBudget) {
        truncatedOlderHistory = true;
        break;
      }
      selectedReversed.push(turn);
      totalChars += sepCost + turn.charCount;
    }

    if (selectedReversed.length === 0) {
      const latest = candidateTurns[candidateTurns.length - 1];
      const truncatedText = sliceSafe(latest.text, charBudget);
      const truncatedTurn: CollectedTurn = {
        ...latest,
        text: truncatedText,
        charCount: truncatedText.length,
      };
      return {
        status: "ok",
        mode: "initial",
        capturedEpoch,
        capturedFromSeq: truncatedTurn.seqStart,
        capturedUpToSeq: truncatedTurn.seqEnd,
        turns: [truncatedTurn],
        totalChars: truncatedTurn.charCount,
        remainingTurnCount: 0,
        hasMorePages: false,
        truncatedOlderHistory: candidateTurns.length > 1 || truncatedOlderHistory,
        oversizedFirstTurn: true,
        oversizedTurnEndSeq: truncatedTurn.seqEnd,
        fullyConsumed: false,
      };
    }

    const selected = selectedReversed.reverse();
    const latestSelectedSeqEnd = selected[selected.length - 1].seqEnd;
    const capturedUpToSeq =
      firstPageSnap.tailSeq !== undefined
        ? Math.max(latestSelectedSeqEnd, firstPageSnap.tailSeq)
        : latestSelectedSeqEnd;
    return {
      status: "ok",
      mode: "initial",
      capturedEpoch,
      capturedFromSeq: selected[0].seqStart,
      capturedUpToSeq,
      turns: selected,
      totalChars,
      remainingTurnCount: 0,
      hasMorePages: false,
      truncatedOlderHistory,
      oversizedFirstTurn: false,
      fullyConsumed: true,
    };
  }

  // Incremental mode
  const syncedEpoch = options.syncedEpoch;
  if (!syncedEpoch) {
    return { status: "needs_resync", reason: "missing_baseline_epoch" };
  }
  const syncedSeq = options.syncedSeq;
  const head = await readTimelineHead(paseo, agentId);
  const evaluation = evaluateAnchorTimelineState({ syncedEpoch, syncedSeq }, head);
  if (evaluation.needsResync) {
    return {
      status: "needs_resync",
      reason: evaluation.reason ?? "history_invalidated",
      head,
    };
  }

  if (head.isEmpty || (syncedSeq !== undefined && head.tailSeq !== undefined && head.tailSeq <= syncedSeq)) {
    return {
      status: "ok",
      mode: "incremental",
      capturedEpoch: syncedEpoch,
      turns: [],
      totalChars: 0,
      remainingTurnCount: 0,
      hasMorePages: false,
      truncatedOlderHistory: false,
      oversizedFirstTurn: false,
      fullyConsumed: true,
    };
  }

  const collectedEntries: TimelineEntryPayload[] = [];
  let morePagesUnread = false;
  let maxObservedSeq: number | undefined;
  const recordObservedTail = (page: FetchAgentTimelinePayload) => {
    const snap = snapshotFromTimelinePayload(page);
    if (snap.tailSeq !== undefined && (maxObservedSeq === undefined || snap.tailSeq > maxObservedSeq)) {
      maxObservedSeq = snap.tailSeq;
    }
  };

  if (syncedSeq === undefined) {
    // Baseline epoch was created while session was empty; pull back from tail to avoid skipping seq 0.
    const firstPage = await timeline.refetch({
      direction: "tail",
      limit: pageSize,
      wholeTurns: true,
    });
    const pageError = validatePageAgainstBaseline(firstPage, syncedEpoch, undefined);
    if (pageError) {
      return { status: "needs_resync", reason: pageError, head: snapshotFromTimelinePayload(firstPage) };
    }
    recordObservedTail(firstPage);
    collectedEntries.push(...firstPage.entries);
    let hasOlder = firstPage.hasOlder;
    let cursor = firstPage.startCursor;
    let pagesFetched = 1;
    while (hasOlder && cursor !== null && pagesFetched < maxPages) {
      const prevCursorSeq = cursor.seq;
      const page = await timeline.refetch({
        direction: "before",
        cursor,
        limit: pageSize,
        wholeTurns: true,
      });
      pagesFetched += 1;
      const err = validatePageAgainstBaseline(page, syncedEpoch, undefined);
      if (err) {
        return { status: "needs_resync", reason: err, head: snapshotFromTimelinePayload(page) };
      }
      recordObservedTail(page);
      collectedEntries.push(...page.entries);
      hasOlder = page.hasOlder;
      cursor = page.startCursor;
      if (page.entries.length === 0 || (cursor !== null && cursor.seq >= prevCursorSeq)) {
        break;
      }
    }
    if (hasOlder) morePagesUnread = true;
  } else {
    let cursor: { epoch: string; seq: number } = { epoch: syncedEpoch, seq: syncedSeq };
    let hasNewer = true;
    let pagesFetched = 0;

    while (hasNewer && pagesFetched < maxPages) {
      const prevCursorSeq = cursor.seq;
      const page = await timeline.refetch({
        direction: "after",
        cursor,
        limit: pageSize,
        wholeTurns: true,
      });
      pagesFetched += 1;

      const err = validatePageAgainstBaseline(page, syncedEpoch, syncedSeq);
      if (err) {
        return { status: "needs_resync", reason: err, head: snapshotFromTimelinePayload(page) };
      }

      recordObservedTail(page);
      collectedEntries.push(...page.entries);
      hasNewer = page.hasNewer;

      if (!hasNewer) {
        break;
      }

      const nextCursor = page.endCursor;
      if (nextCursor === null || nextCursor.seq <= prevCursorSeq || page.entries.length === 0) {
        return {
          status: "needs_resync",
          reason: "pagination_stalled",
          head: snapshotFromTimelinePayload(page),
        };
      }
      cursor = nextCursor;

      // Stop pulling once we already hold strictly more than charBudget AND the leading turn is closed.
      // Because @getpaseo/client 0.21.4 wholeTurns only guarantees whole turns for tail/before (not after),
      // keep fetching if the sole collected turn is still open at the page boundary so oversizedTurnEndSeq is exact.
      const eligibleSoFar = collectedEntries.filter(
        (entry) => getEntrySeqBounds(entry).seqEnd > syncedSeq,
      );
      const currentTurns = groupEntriesIntoTurns(eligibleSoFar);
      const currentChars = currentTurns.reduce((sum, t, idx) => sum + t.charCount + (idx > 0 ? 2 : 0), 0);
      const soleTurnStillOpen =
        currentTurns.length === 1 &&
        isTrailingTurnPotentiallyOpen(eligibleSoFar, currentTurns[0], hasNewer);
      if (currentChars > charBudget && currentTurns.length > 0 && !soleTurnStillOpen) {
        morePagesUnread = true;
        break;
      }
    }

    if (hasNewer) {
      morePagesUnread = true;
    }
  }

  let eligibleEntries =
    syncedSeq === undefined
      ? collectedEntries
      : collectedEntries.filter((entry) => getEntrySeqBounds(entry).seqEnd > syncedSeq);

  let effectiveMaxObservedSeq = maxObservedSeq;
  const rawMorePagesUnread = morePagesUnread;
  let hasEntriesAfterCutoff = false;
  let cutoffSeq: number | undefined;
  if (options.stopAfterTurnId) {
    for (const entry of eligibleEntries) {
      if (entry.turnId === options.stopAfterTurnId) {
        const end = getEntrySeqBounds(entry).seqEnd;
        if (cutoffSeq === undefined || end > cutoffSeq) {
          cutoffSeq = end;
        }
      }
    }
    if (cutoffSeq === undefined) {
      // Boundary turn cannot be located in the fetched window; do not advance cursor or clear red dot.
      return {
        status: "ok",
        mode: "incremental",
        capturedEpoch: syncedEpoch,
        turns: [],
        totalChars: 0,
        remainingTurnCount: 0,
        hasMorePages: true,
        truncatedOlderHistory: false,
        oversizedFirstTurn: false,
        fullyConsumed: false,
      };
    }
    hasEntriesAfterCutoff =
      eligibleEntries.some((entry) => getEntrySeqBounds(entry).seqEnd > cutoffSeq!) ||
      (maxObservedSeq !== undefined && maxObservedSeq > cutoffSeq);
    eligibleEntries = eligibleEntries.filter((entry) => getEntrySeqBounds(entry).seqEnd <= cutoffSeq!);
    effectiveMaxObservedSeq =
      maxObservedSeq !== undefined ? Math.min(maxObservedSeq, cutoffSeq) : cutoffSeq;
    if (hasEntriesAfterCutoff) {
      morePagesUnread = true;
    }
  }

  const allTurns = groupEntriesIntoTurns(eligibleEntries);
  if (allTurns.length === 0) {
    const noiseOnlyUpToSeq =
      !morePagesUnread &&
      effectiveMaxObservedSeq !== undefined &&
      (syncedSeq === undefined || effectiveMaxObservedSeq > syncedSeq)
        ? effectiveMaxObservedSeq
        : undefined;
    return {
      status: "ok",
      mode: "incremental",
      capturedEpoch: syncedEpoch,
      ...(noiseOnlyUpToSeq !== undefined ? { capturedUpToSeq: noiseOnlyUpToSeq } : {}),
      turns: [],
      totalChars: 0,
      remainingTurnCount: 0,
      hasMorePages: morePagesUnread,
      truncatedOlderHistory: false,
      oversizedFirstTurn: false,
      fullyConsumed: !morePagesUnread,
    };
  }

  // In `after` mode with unread newer pages, the trailing turn may still be split across pages.
  // When truncated at a confirmed completed stopAfterTurnId, that boundary turn is already closed.
  const trailingTurnUnclosed =
    cutoffSeq === undefined &&
    syncedSeq !== undefined &&
    isTrailingTurnPotentiallyOpen(eligibleEntries, allTurns[allTurns.length - 1], rawMorePagesUnread);

  // P1-02 / T07: If the very first queued turn alone exceeds charBudget (or spans beyond maxPages without closing),
  // return it truncated with an explicit skip exit ONLY when its true end seq is confirmed.
  const firstTurn = allTurns[0];
  if (firstTurn.charCount > charBudget || (allTurns.length === 1 && trailingTurnUnclosed)) {
    const truncatedText = sliceSafe(firstTurn.text, charBudget);
    const truncatedFirst: CollectedTurn = {
      ...firstTurn,
      text: truncatedText,
      charCount: truncatedText.length,
    };
    const firstTurnEndConfirmed = !(allTurns.length === 1 && trailingTurnUnclosed);
    return {
      status: "ok",
      mode: "incremental",
      capturedEpoch: syncedEpoch,
      capturedFromSeq: truncatedFirst.seqStart,
      capturedUpToSeq: truncatedFirst.seqEnd,
      turns: [truncatedFirst],
      totalChars: truncatedFirst.charCount,
      remainingTurnCount: allTurns.length - 1,
      hasMorePages: morePagesUnread,
      truncatedOlderHistory: false,
      oversizedFirstTurn: true,
      ...(firstTurnEndConfirmed ? { oversizedTurnEndSeq: truncatedFirst.seqEnd } : {}),
      fullyConsumed: false,
    };
  }

  const selectableTurns =
    trailingTurnUnclosed && allTurns.length > 1 ? allTurns.slice(0, -1) : allTurns;

  const selected: CollectedTurn[] = [];
  let totalChars = 0;
  for (const turn of selectableTurns) {
    const sepCost = selected.length > 0 ? 2 : 0;
    if (totalChars + sepCost + turn.charCount > charBudget) {
      break;
    }
    selected.push(turn);
    totalChars += sepCost + turn.charCount;
  }

  const remainingTurnCount = allTurns.length - selected.length;
  const fullyConsumed = remainingTurnCount === 0 && !morePagesUnread && !hasEntriesAfterCutoff;
  const latestSelectedSeqEnd = selected[selected.length - 1].seqEnd;
  const unclampedUpToSeq =
    fullyConsumed && effectiveMaxObservedSeq !== undefined
      ? Math.max(latestSelectedSeqEnd, effectiveMaxObservedSeq)
      : latestSelectedSeqEnd;
  const capturedUpToSeq =
    cutoffSeq !== undefined ? Math.min(unclampedUpToSeq, cutoffSeq) : unclampedUpToSeq;
  return {
    status: "ok",
    mode: "incremental",
    capturedEpoch: syncedEpoch,
    capturedFromSeq: selected[0].seqStart,
    capturedUpToSeq,
    turns: selected,
    totalChars,
    remainingTurnCount,
    hasMorePages: morePagesUnread,
    truncatedOlderHistory: false,
    oversizedFirstTurn: false,
    fullyConsumed,
  };
}
