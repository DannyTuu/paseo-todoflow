import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import type { PluginSettingsState } from "@getpaseo/plugin/server";
import type { AiErrorCode } from "../shared/contracts";
import type {
  AiNewModelOutput,
  AiSyncModelOutput,
  ContextLevel,
  LlmProfile,
  PluginSettings,
  ProjectTodo,
} from "../shared/schema";
import { createMinimalGitEnv, isPathStrictlyInside, isSamePath, type ProjectIdentity } from "./paths";
import { inspectTargetUrl, type SecretsStore } from "./secrets";
import type { TodoStore } from "./store";
import { readTimelineHead, validateCapturedRangeOrEpoch } from "./timeline";

export const PREVIEW_TTL_MS = 5 * 60 * 1000;
export const DRAFT_TTL_MS = 15 * 60 * 1000;
const BASE_PROMPT_OVERHEAD_CHARS = 600;
const MIN_L1_BUDGET_CHARS = 500;
const MAX_L2_BUDGET_CAP_CHARS = 4000;

export const MAX_L2_FILE_BYTES = 256 * 1024;
export const BINARY_SNIFF_BYTES = 8 * 1024;
export const MAX_README_CHARS = 2000;
export const MAX_TREE_DEPTH = 3;
export const MAX_TREE_ENTRIES = 120;
export const MAX_TREE_CHARS = 1800;
export const MAX_GIT_STATUS_ENTRIES = 40;
export const MAX_GIT_STATUS_CHARS = 800;
export const MAX_GIT_LOG_CHARS = 600;
export const MAX_OTHER_TODOS_COUNT = 8;
export const MAX_OTHER_TODOS_CHARS = 1200;
const L2_GIT_TIMEOUT_MS = 4000;
const L2_GIT_MAX_BUFFER_BYTES = 1024 * 1024;

export const L2_IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "__pycache__",
  ".venv",
  ".next",
]);

const SENSITIVE_EXACT_NAMES = new Set([".env", ".npmrc", ".pypirc", ".netrc", "secrets.json"]);
const SENSITIVE_EXTENSIONS = [".pem", ".key", ".p12", ".pfx", ".jks"];
const SENSITIVE_PREFIXES = [".env.", "id_rsa", "id_ed25519"];
const STATUS_LABELS_ZH: Record<ProjectTodo["status"], string> = {
  todo: "待开始",
  in_progress: "进行中",
  blocked: "阻塞",
  done: "已完成",
};

export interface PreviewSnapshot {
  readonly previewId: string;
  readonly expiresAtMs: number;
  readonly expiresAt: string;
  readonly mode: "new" | "sync";
  readonly projectKey: string;
  readonly workspaceRoot: string;
  readonly workspaceIdentity: Readonly<ProjectIdentity>;
  readonly todoId?: string;
  readonly baseRevision?: number;
  readonly anchorAgentId: string;
  readonly expectedSyncedEpoch?: string;
  readonly expectedSyncedSeq?: number;
  readonly profileId: string;
  readonly profileName: string;
  readonly profileSnapshot: Readonly<{
    id: string;
    protocol: LlmProfile["protocol"];
    model: string;
    apiKeyRef: string;
    baseUrl: string;
    temperature?: number;
    maxOutputTokens: number;
    timeoutMs: number;
    maxInputChars: number;
  }>;
  readonly settingsRevision: string;
  readonly protocol: LlmProfile["protocol"];
  readonly resolvedTargetUrl: string;
  readonly resolvedTargetHost: string;
  readonly isLoopbackOrPrivateHost: boolean;
  readonly model: string;
  readonly contextLevel: ContextLevel;
  readonly l2Modules?: readonly string[];
  readonly includedPersistedTodoIds: readonly string[];
  readonly secretToken: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly capturedEpoch: string;
  readonly capturedFromSeq?: number;
  readonly capturedUpToSeq?: number;
  readonly turnCount: number;
  readonly remainingTurnCount: number;
  readonly hasMorePages: boolean;
  readonly truncatedOlderHistory: boolean;
  readonly oversizedFirstTurn: boolean;
  readonly oversizedTurnEndSeq?: number;
  readonly fullyConsumed: boolean;
  readonly totalChars: number;
}

export type PendingDraft =
  | {
      readonly draftId: string;
      readonly expiresAtMs: number;
      readonly expiresAt: string;
      readonly mode: "new";
      readonly projectKey: string;
      readonly workspaceIdentity: Readonly<ProjectIdentity>;
      readonly anchorAgentId: string;
      readonly capturedEpoch: string;
      readonly capturedFromSeq?: number;
      readonly capturedUpToSeq?: number;
      readonly oversizedFirstTurn: boolean;
      readonly oversizedTurnEndSeq?: number;
      readonly fullyConsumed: boolean;
      readonly modelOutput: AiNewModelOutput;
    }
  | {
      readonly draftId: string;
      readonly expiresAtMs: number;
      readonly expiresAt: string;
      readonly mode: "sync";
      readonly projectKey: string;
      readonly workspaceIdentity: Readonly<ProjectIdentity>;
      readonly todoId: string;
      readonly baseRevision: number;
      readonly anchorAgentId: string;
      readonly expectedSyncedEpoch?: string;
      readonly expectedSyncedSeq?: number;
      readonly capturedEpoch: string;
      readonly capturedFromSeq?: number;
      readonly capturedUpToSeq?: number;
      readonly oversizedFirstTurn: boolean;
      readonly oversizedTurnEndSeq?: number;
      readonly fullyConsumed: boolean;
      readonly modelOutput: AiSyncModelOutput;
    };

export type RouteProfileResult =
  | {
      ok: true;
      profile: LlmProfile;
      settingsRevision: string;
      resolvedTargetUrl: string;
      resolvedTargetHost: string;
      isLoopbackOrPrivateHost: boolean;
    }
  | {
      ok: false;
      code: Extract<
        AiErrorCode,
        "settings_invalid" | "unconfirmed_project" | "profile_missing" | "profile_blocked" | "invalid_url"
      >;
      message: string;
    };

export function resolveLlmProfileForProject(options: {
  settings: PluginSettingsState<any> | null;
  identity: ProjectIdentity;
  projectKey: string;
  explicitProfileId?: string;
}): RouteProfileResult {
  const { settings, identity, projectKey, explicitProfileId } = options;

  if (!settings || settings.status !== "ready") {
    const detail = settings?.status === "invalid" ? `（${settings.error}）` : "";
    return {
      ok: false,
      code: "settings_invalid",
      message: `插件配置处于无效或未就绪状态${detail}，已硬阻断 AI 外发；请先修复并保存配置。`,
    };
  }

  if (identity.status === "unconfirmed") {
    return {
      ok: false,
      code: "unconfirmed_project",
      message: "项目身份未确认，已硬阻断 AI 外发（禁止回退到全局云端默认模型）。",
    };
  }

  const values = settings.values as PluginSettings;
  const profiles = values.llmProfiles ?? [];
  const projectConfig = values.projectConfigs?.[projectKey];

  // T11 / §2.6: If a project is explicitly bound to a missing profile, hard-block ALL outbound AI
  // (including temporary profile overrides) until the user fixes or removes the broken binding.
  let boundProfile: LlmProfile | undefined;
  if (projectConfig?.preferredProfileId) {
    boundProfile = profiles.find((p) => p.id === projectConfig.preferredProfileId);
    if (!boundProfile) {
      return {
        ok: false,
        code: "profile_blocked",
        message: `当前项目绑定的模型方案 "${projectConfig.preferredProfileId}" 已缺失或被删除，已硬阻断 AI 外发（请先在设置页修正或解除绑定，禁止临时切换绕过）。`,
      };
    }
  }

  let selectedProfile: LlmProfile | undefined;
  const overrideId = explicitProfileId?.trim();

  if (overrideId) {
    selectedProfile = profiles.find((p) => p.id === overrideId);
    if (!selectedProfile) {
      return {
        ok: false,
        code: "profile_missing",
        message: `所选模型方案 "${overrideId}" 不存在，已阻断 AI 外发。`,
      };
    }
  } else if (boundProfile) {
    selectedProfile = boundProfile;
  } else if (values.defaultProfileId) {
    selectedProfile = profiles.find((p) => p.id === values.defaultProfileId);
    if (!selectedProfile) {
      return {
        ok: false,
        code: "profile_missing",
        message: `全局默认模型方案 "${values.defaultProfileId}" 不存在，请先在设置页修正默认方案。`,
      };
    }
  } else {
    return {
      ok: false,
      code: "profile_missing",
      message: "尚未配置模型方案，请先前往设置页添加 LLM Profile 并设为默认或绑定到本项目。",
    };
  }

  const urlCheck = inspectTargetUrl(selectedProfile.baseUrl);
  if (!urlCheck.ok) {
    return {
      ok: false,
      code: "invalid_url",
      message: urlCheck.message,
    };
  }

  return {
    ok: true,
    profile: selectedProfile,
    settingsRevision: settings.revision,
    resolvedTargetUrl: urlCheck.info.normalizedBaseUrl,
    resolvedTargetHost: urlCheck.info.host,
    isLoopbackOrPrivateHost: urlCheck.info.isLoopbackOrPrivateHost,
  };
}

export function computeL1CharBudget(
  maxInputChars: number,
  currentTodo?: Pick<ProjectTodo, "title" | "progressNote" | "nextSteps">,
): number {
  let cardChars = 0;
  if (currentTodo) {
    cardChars += currentTodo.title.length + currentTodo.progressNote.length;
    for (const step of currentTodo.nextSteps) {
      cardChars += step.id.length + step.text.length + 24;
    }
  }
  const overhead = BASE_PROMPT_OVERHEAD_CHARS + cardChars;
  return Math.max(200, maxInputChars - overhead);
}

export function computeContextBudgets(
  maxInputChars: number,
  contextLevel: ContextLevel,
  currentTodo?: Pick<ProjectTodo, "title" | "progressNote" | "nextSteps">,
  fixedPromptCharsOverride?: number,
): { l1CharBudget: number; l2CharBudget: number; availableChars: number; overBudget: boolean } {
  const fixedOverhead =
    fixedPromptCharsOverride !== undefined
      ? fixedPromptCharsOverride + 160
      : (() => {
          let cardChars = 0;
          if (currentTodo) {
            cardChars += currentTodo.title.length + currentTodo.progressNote.length;
            for (const step of currentTodo.nextSteps) {
              cardChars += step.id.length + step.text.length + 24;
            }
          }
          return BASE_PROMPT_OVERHEAD_CHARS + cardChars;
        })();

  const available = maxInputChars - fixedOverhead;
  if (available < 200) {
    return {
      l1CharBudget: 0,
      l2CharBudget: 0,
      availableChars: Math.max(0, available),
      overBudget: true,
    };
  }
  if (contextLevel === "L1") {
    return { l1CharBudget: available, l2CharBudget: 0, availableChars: available, overBudget: false };
  }
  // Reserve L2 budget inside maxInputChars while guaranteeing conversation budget stays usable.
  const maxL2ForAvailable = Math.max(0, available - MIN_L1_BUDGET_CHARS);
  const desiredL2 = Math.min(Math.floor(available * 0.35), MAX_L2_BUDGET_CAP_CHARS);
  const l2CharBudget = Math.min(desiredL2, maxL2ForAvailable);
  return {
    l1CharBudget: Math.max(200, available - l2CharBudget),
    l2CharBudget,
    availableChars: available,
    overBudget: false,
  };
}

export function shouldIgnoreDirName(dirName: string): boolean {
  return L2_IGNORED_DIRS.has(dirName.trim().toLowerCase());
}

export function isSensitiveRelativePath(relativePath: string): boolean {
  const cleaned = relativePath.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
  if (!cleaned) return false;
  const segments = cleaned.split("/");
  for (const rawSeg of segments) {
    const seg = rawSeg.trim().toLowerCase();
    if (!seg) continue;
    if (SENSITIVE_EXACT_NAMES.has(seg)) return true;
    if (SENSITIVE_PREFIXES.some((prefix) => seg.startsWith(prefix))) return true;
    if (SENSITIVE_EXTENSIONS.some((ext) => seg.endsWith(ext))) return true;
    if (seg.includes("secret") || seg.includes("credential")) return true;
  }
  return false;
}

function runGitForContext(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-c", "core.fsmonitor=false", "--no-optional-locks", ...args],
      {
        cwd,
        timeout: L2_GIT_TIMEOUT_MS,
        maxBuffer: L2_GIT_MAX_BUFFER_BYTES,
        windowsHide: true,
        encoding: "utf8",
        env: createMinimalGitEnv(),
      },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function truncateText(text: string, maxChars: number, suffix = "…（已截断）"): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  const keep = Math.max(0, maxChars - suffix.length);
  return `${text.slice(0, keep)}${suffix}`;
}

function normalizeRelPathKey(rawPath: string): string {
  return rawPath.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "").toLowerCase();
}

export function parseGitStatusZWithBlocked(
  raw: string,
  options?: { maxEntries?: number; maxChars?: number },
): { lines: string[]; blockedPaths: Set<string> } {
  const maxEntries = options?.maxEntries ?? MAX_GIT_STATUS_ENTRIES;
  const maxChars = options?.maxChars ?? MAX_GIT_STATUS_CHARS;
  const tokens = raw.split("\0");
  const lines: string[] = [];
  const blockedPaths = new Set<string>();
  let usedChars = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) continue;
    if (token.length < 4 || token[2] !== " ") continue;

    const statusCode = token.slice(0, 2);
    const x = statusCode[0];
    const y = statusCode[1];
    const firstPath = token.slice(3);
    const isRenameOrCopy = x === "R" || x === "C" || y === "R" || y === "C";

    if (isRenameOrCopy) {
      const secondPath = tokens[i + 1];
      if (i + 1 < tokens.length) {
        i += 1;
      }
      if (!firstPath || !secondPath) continue;
      // Drop the entire entry if either source or destination matches the sensitive blacklist.
      if (isSensitiveRelativePath(firstPath) || isSensitiveRelativePath(secondPath)) {
        blockedPaths.add(normalizeRelPathKey(firstPath));
        blockedPaths.add(normalizeRelPathKey(secondPath));
        continue;
      }
      const line = `${statusCode} ${secondPath} -> ${firstPath}`;
      if (lines.length < maxEntries && usedChars + line.length + 1 <= maxChars) {
        lines.push(line);
        usedChars += line.length + 1;
      }
    } else {
      if (!firstPath || isSensitiveRelativePath(firstPath)) {
        continue;
      }
      const line = `${statusCode} ${firstPath}`;
      if (lines.length < maxEntries && usedChars + line.length + 1 <= maxChars) {
        lines.push(line);
        usedChars += line.length + 1;
      }
    }
  }

  return { lines, blockedPaths };
}

export function parseGitStatusZ(
  raw: string,
  options?: { maxEntries?: number; maxChars?: number },
): string[] {
  return parseGitStatusZWithBlocked(raw, options).lines;
}

export function summarizeTreePaths(
  paths: readonly string[],
  options?: {
    maxDepth?: number;
    maxEntries?: number;
    maxChars?: number;
    blockedPaths?: ReadonlySet<string>;
  },
): { lines: string[]; totalUnique: number; truncated: boolean } {
  const maxDepth = options?.maxDepth ?? MAX_TREE_DEPTH;
  const maxEntries = options?.maxEntries ?? MAX_TREE_ENTRIES;
  const maxChars = options?.maxChars ?? MAX_TREE_CHARS;
  const blockedPaths = options?.blockedPaths;
  const summarized = new Set<string>();

  for (const rawPath of paths) {
    const unified = rawPath.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/+$/, "");
    if (!unified) continue;
    const segments = unified.split("/").filter(Boolean);
    if (segments.length === 0) continue;
    if (segments.some((seg) => seg.toLowerCase() === ".git")) continue;
    if (isSensitiveRelativePath(unified)) continue;
    if (blockedPaths?.has(normalizeRelPathKey(unified))) continue;

    if (segments.length > maxDepth) {
      summarized.add(`${segments.slice(0, maxDepth).join("/")}/`);
    } else {
      summarized.add(segments.join("/"));
    }
  }

  const sorted = [...summarized].sort((a, b) => a.localeCompare(b));
  const lines: string[] = [];
  let usedChars = 0;
  let truncated = false;

  for (const item of sorted) {
    if (lines.length >= maxEntries || usedChars + item.length + 1 > maxChars) {
      truncated = true;
      break;
    }
    lines.push(item);
    usedChars += item.length + 1;
  }

  return { lines, totalUnique: sorted.length, truncated };
}

export type SafeFileReadResult =
  | {
      ok: true;
      content: string;
      truncated: boolean;
      byteLength: number;
    }
  | {
      ok: false;
      reason:
        | "invalid_path"
        | "not_found"
        | "symlink_rejected"
        | "not_regular_file"
        | "file_too_large"
        | "binary_file"
        | "io_error";
      message: string;
    };

export async function validateSafeReadableFile(
  rootDir: string,
  relativePath: string,
  options?: { maxBytes?: number; maxChars?: number },
): Promise<SafeFileReadResult> {
  const maxBytes = options?.maxBytes ?? MAX_L2_FILE_BYTES;
  const maxChars = options?.maxChars ?? MAX_README_CHARS;

  const trimmedRel = relativePath.trim();
  if (!trimmedRel || /[\x00-\x1f:]/.test(trimmedRel) || path.isAbsolute(trimmedRel)) {
    return { ok: false, reason: "invalid_path", message: "拒绝读取非法的相对文件路径。" };
  }
  const segments = trimmedRel.replace(/\\/g, "/").split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return { ok: false, reason: "invalid_path", message: "拒绝读取包含穿越段的文件路径。" };
  }
  if (isSensitiveRelativePath(segments.join("/"))) {
    return { ok: false, reason: "invalid_path", message: "敏感黑名单路径禁止读取。" };
  }

  let realRoot: string;
  try {
    realRoot = await fs.realpath(rootDir);
  } catch (error) {
    return {
      ok: false,
      reason: "io_error",
      message: `无法解析工作区根目录：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  let current = realRoot;
  let finalStat;
  for (let i = 0; i < segments.length; i += 1) {
    current = path.join(current, segments[i]);
    const isFinal = i === segments.length - 1;
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") {
        return { ok: false, reason: "not_found", message: "目标文件不存在。" };
      }
      return {
        ok: false,
        reason: "io_error",
        message: `无法检查文件状态：${error instanceof Error ? error.message : String(error)}`,
      };
    }

    if (stat.isSymbolicLink()) {
      return {
        ok: false,
        reason: "symlink_rejected",
        message: "拒绝读取符号链接或目录 junction。",
      };
    }
    if (isFinal) {
      if (!stat.isFile()) {
        return {
          ok: false,
          reason: "not_regular_file",
          message: "拒绝读取非普通文件。",
        };
      }
      finalStat = stat;
    } else if (!stat.isDirectory()) {
      return {
        ok: false,
        reason: "not_regular_file",
        message: "路径上存在非目录组件。",
      };
    }
  }

  if (!finalStat) {
    return { ok: false, reason: "not_found", message: "目标文件不存在。" };
  }

  let realTarget: string;
  try {
    realTarget = await fs.realpath(current);
  } catch (error) {
    return {
      ok: false,
      reason: "io_error",
      message: `无法解析真实路径：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  if (!isPathStrictlyInside(realTarget, realRoot)) {
    return {
      ok: false,
      reason: "symlink_rejected",
      message: "文件真实路径越出工作区根目录，已拒绝读取。",
    };
  }

  if (finalStat.size > maxBytes) {
    return {
      ok: false,
      reason: "file_too_large",
      message: `文件超过 ${maxBytes} 字节上限，已跳过。`,
    };
  }

  const openFlags = fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0);
  let handle;
  try {
    handle = await fs.open(realTarget, openFlags);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ELOOP") {
      return { ok: false, reason: "symlink_rejected", message: "拒绝打开符号链接文件。" };
    }
    return {
      ok: false,
      reason: "io_error",
      message: `打开文件失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile()) {
      return { ok: false, reason: "not_regular_file", message: "目标不是普通文件。" };
    }
    if (openedStat.size > maxBytes) {
      return {
        ok: false,
        reason: "file_too_large",
        message: `文件超过 ${maxBytes} 字节上限，已跳过。`,
      };
    }

    const buffer = Buffer.alloc(maxBytes + 1);
    let totalRead = 0;
    while (totalRead < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        totalRead,
        buffer.length - totalRead,
        totalRead,
      );
      if (bytesRead === 0) break;
      totalRead += bytesRead;
    }
    if (totalRead > maxBytes) {
      return {
        ok: false,
        reason: "file_too_large",
        message: `文件在读取期间超过 ${maxBytes} 字节上限，已跳过。`,
      };
    }

    const data = buffer.subarray(0, totalRead);
    const sniff = data.subarray(0, Math.min(data.length, BINARY_SNIFF_BYTES));
    if (sniff.includes(0)) {
      return {
        ok: false,
        reason: "binary_file",
        message: "检测到二进制空字节，已跳过。",
      };
    }

    const decoded = data.toString("utf8");
    const truncated = decoded.length > maxChars;
    return {
      ok: true,
      content: truncated ? truncateText(decoded, maxChars) : decoded,
      truncated,
      byteLength: data.length,
    };
  } finally {
    await handle.close();
  }
}

export async function readSafeReadmeSnippet(
  workspaceRoot: string,
  maxChars = MAX_README_CHARS,
  blockedPaths?: ReadonlySet<string>,
): Promise<{ found: boolean; filename?: string; content?: string; rejectedReason?: string }> {
  let entries: string[];
  try {
    entries = await fs.readdir(workspaceRoot);
  } catch {
    return { found: false };
  }

  const matches = entries.filter((name) => name.toLowerCase() === "readme.md");
  if (matches.length === 0) {
    return { found: false };
  }
  const chosen = matches.find((name) => name === "README.md") ?? matches[0];
  if (blockedPaths?.has(normalizeRelPathKey(chosen))) {
    return { found: true, filename: chosen, rejectedReason: "sensitive_blocked" };
  }
  const readResult = await validateSafeReadableFile(workspaceRoot, chosen, {
    maxBytes: MAX_L2_FILE_BYTES,
    maxChars,
  });
  if (!readResult.ok) {
    return { found: true, filename: chosen, rejectedReason: readResult.reason };
  }
  return { found: true, filename: chosen, content: readResult.content };
}

export async function scanNonGitDirectoryTree(
  workspaceRoot: string,
  options?: { maxDepth?: number; maxEntries?: number; maxChars?: number },
): Promise<{ lines: string[]; truncated: boolean }> {
  const maxDepth = options?.maxDepth ?? MAX_TREE_DEPTH;
  const maxEntries = options?.maxEntries ?? MAX_TREE_ENTRIES;
  const maxChars = options?.maxChars ?? MAX_TREE_CHARS;

  let realRoot: string;
  try {
    realRoot = await fs.realpath(workspaceRoot);
  } catch {
    return { lines: [], truncated: false };
  }

  const collected: string[] = [];
  let truncated = false;

  async function walk(absDir: string, relPrefix: string, depth: number): Promise<void> {
    if (truncated || depth > maxDepth) return;
    let names: string[];
    try {
      names = await fs.readdir(absDir);
    } catch {
      return;
    }
    names.sort((a, b) => a.localeCompare(b));

    for (const name of names) {
      if (collected.length >= maxEntries) {
        truncated = true;
        return;
      }
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      const absPath = path.join(absDir, name);
      let stat;
      try {
        stat = await fs.lstat(absPath);
      } catch {
        continue;
      }
      // Never follow symlinks or directory junctions during non-Git浅扫.
      if (stat.isSymbolicLink()) continue;

      if (stat.isDirectory()) {
        if (shouldIgnoreDirName(name) || isSensitiveRelativePath(relPath)) continue;
        try {
          const realChild = await fs.realpath(absPath);
          if (!isPathStrictlyInside(realChild, realRoot)) continue;
        } catch {
          continue;
        }
        collected.push(`${relPath}/`);
        if (depth < maxDepth) {
          await walk(absPath, relPath, depth + 1);
        }
      } else if (stat.isFile()) {
        if (isSensitiveRelativePath(relPath)) continue;
        collected.push(relPath);
      }
    }
  }

  await walk(realRoot, "", 1);

  const lines: string[] = [];
  let usedChars = 0;
  for (const item of collected) {
    if (lines.length >= maxEntries || usedChars + item.length + 1 > maxChars) {
      truncated = true;
      break;
    }
    lines.push(item);
    usedChars += item.length + 1;
  }

  return { lines, truncated };
}

export function buildOtherPersistedTodosSummary(
  todosForProject: readonly ProjectTodo[],
  options: { currentTodoId?: string; maxCount?: number; maxChars?: number },
): { lines: string[]; includedIds: string[] } {
  const maxCount = options.maxCount ?? MAX_OTHER_TODOS_COUNT;
  const maxChars = options.maxChars ?? MAX_OTHER_TODOS_CHARS;

  const candidates = todosForProject
    .filter((todo) => todo.lifecycle === "persisted" && todo.id !== options.currentTodoId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, maxCount);

  const lines: string[] = [];
  const includedIds: string[] = [];
  let usedChars = 0;

  for (const todo of candidates) {
    const openSteps = todo.nextSteps.filter((step) => !step.done).length;
    const totalSteps = todo.nextSteps.length;
    const noteSnippet = todo.progressNote.replace(/\s+/g, " ").trim().slice(0, 140);
    const title = todo.title.replace(/\s+/g, " ").trim();
    const parts = [
      `- [${STATUS_LABELS_ZH[todo.status]}] ${title}`,
      `未完成计划: ${openSteps}/${totalSteps}`,
    ];
    if (noteSnippet) {
      parts.push(`摘要: ${noteSnippet}`);
    }
    const line = parts.join(" | ");
    if (lines.length > 0 && usedChars + line.length + 1 > maxChars) {
      break;
    }
    if (lines.length === 0 && line.length > maxChars) {
      const clipped = truncateText(line, maxChars);
      if (!clipped) break;
      lines.push(clipped);
      includedIds.push(todo.id);
      break;
    }
    lines.push(line);
    includedIds.push(todo.id);
    usedChars += line.length + 1;
  }

  return { lines, includedIds };
}

export interface L2ProjectContextResult {
  text: string;
  modules: string[];
  includedPersistedTodoIds: string[];
}

export async function collectL2ProjectContext(options: {
  identity: ProjectIdentity;
  store: TodoStore;
  projectKey: string;
  currentTodoId?: string;
  maxChars: number;
}): Promise<L2ProjectContextResult> {
  if (options.maxChars <= 0) {
    return { text: "", modules: [], includedPersistedTodoIds: [] };
  }

  const sections: string[] = [];
  const modules: string[] = [];
  let includedPersistedTodoIds: string[] = [];
  let remainingBudget = options.maxChars;

  const pushSection = (header: string, body: string, moduleLabel: string) => {
    if (!body.trim() || remainingBudget <= header.length + 4) return;
    const blockBody = truncateText(body.trim(), remainingBudget - header.length - 4);
    if (!blockBody.trim()) return;
    const block = `${header}\n${blockBody}`;
    sections.push(block);
    modules.push(moduleLabel);
    remainingBudget -= block.length + 2;
  };

  const isBareDirItself =
    options.identity.isBareRepo &&
    (!options.identity.gitCommonDir ||
      isSamePath(options.identity.workspaceRoot, options.identity.gitCommonDir));
  const canRunGit = options.identity.isGitRepo && !isBareDirItself;

  // Read git status -z before ls-files -z so renames/copies touching sensitive paths are hidden from both sections.
  let preloadedStatusLines: string[] = [];
  let blockedRenamedPaths = new Set<string>();
  if (canRunGit && remainingBudget > 60) {
    try {
      const rawStatus = await runGitForContext(options.identity.workspaceRoot, [
        "status",
        "--short",
        "-z",
      ]);
      const parsed = parseGitStatusZWithBlocked(rawStatus, {
        maxEntries: MAX_GIT_STATUS_ENTRIES,
        maxChars: Math.min(MAX_GIT_STATUS_CHARS, remainingBudget - 40),
      });
      preloadedStatusLines = parsed.lines;
      blockedRenamedPaths = parsed.blockedPaths;
    } catch {
      // Non-fatal.
    }
  }

  // 1. Directory tree
  if (remainingBudget > 80) {
    const treeBudget = Math.min(MAX_TREE_CHARS, Math.max(200, Math.floor(remainingBudget * 0.4)));
    if (canRunGit) {
      try {
        const rawLs = await runGitForContext(options.identity.workspaceRoot, [
          "ls-files",
          "-z",
          "--cached",
          "--others",
          "--exclude-standard",
        ]);
        const paths = rawLs.split("\0").filter(Boolean);
        const tree = summarizeTreePaths(paths, {
          maxDepth: MAX_TREE_DEPTH,
          maxEntries: MAX_TREE_ENTRIES,
          maxChars: treeBudget,
          blockedPaths: blockedRenamedPaths,
        });
        if (tree.lines.length > 0) {
          const suffix = tree.truncated
            ? `\n...（共 ${tree.totalUnique} 项，已截断）`
            : "";
          pushSection(
            "### 项目目录树（前 3 层，已过滤敏感路径）",
            `${tree.lines.join("\n")}${suffix}`,
            `目录树 (${tree.lines.length} 项)`,
          );
        }
      } catch {
        // Skip directory tree gracefully if Git query fails/times out.
      }
    } else if (options.identity.workspaceRoot && !isBareDirItself) {
      const scanned = await scanNonGitDirectoryTree(options.identity.workspaceRoot, {
        maxDepth: MAX_TREE_DEPTH,
        maxEntries: MAX_TREE_ENTRIES,
        maxChars: treeBudget,
      });
      if (scanned.lines.length > 0) {
        const suffix = scanned.truncated ? "\n...（已达上限截断）" : "";
        pushSection(
          "### 项目目录树（浅层扫描，已跳过忽略目录/软链/敏感路径）",
          `${scanned.lines.join("\n")}${suffix}`,
          `目录树 (${scanned.lines.length} 项)`,
        );
      }
    }
  }

  // 2. Git status (NUL-separated, double-checked against sensitive blacklist)
  if (preloadedStatusLines.length > 0 && remainingBudget > 60) {
    pushSection(
      "### Git 变更状态",
      preloadedStatusLines.join("\n"),
      `Git 状态 (${preloadedStatusLines.length} 项)`,
    );
  }

  // 3. Recent commits
  if (canRunGit && remainingBudget > 60) {
    try {
      const rawLog = await runGitForContext(options.identity.workspaceRoot, [
        "log",
        "--oneline",
        "-n",
        "5",
      ]);
      const trimmedLog = rawLog.trim();
      if (trimmedLog) {
        const logLines = trimmedLog.split(/\r?\n/).filter(Boolean);
        pushSection(
          "### 近期提交",
          truncateText(trimmedLog, Math.min(MAX_GIT_LOG_CHARS, remainingBudget - 30)),
          `近期提交 (${logLines.length} 条)`,
        );
      }
    } catch {
      // Empty repos without HEAD commit are normal; skip quietly.
    }
  }

  // 4. Other persisted todos ONLY (strictly never read todolist.md or ephemeral todos)
  if (remainingBudget > 60) {
    const projectTodos = options.store.getTodosForProject(options.projectKey);
    const otherSummary = buildOtherPersistedTodosSummary(projectTodos, {
      currentTodoId: options.currentTodoId,
      maxCount: MAX_OTHER_TODOS_COUNT,
      maxChars: Math.min(MAX_OTHER_TODOS_CHARS, remainingBudget - 40),
    });
    if (otherSummary.lines.length > 0) {
      includedPersistedTodoIds = otherSummary.includedIds;
      pushSection(
        "### 项目其他已沉淀任务摘要（仅来自 todos.json 的 persisted 项）",
        otherSummary.lines.join("\n"),
        `其他已沉淀任务 (${otherSummary.includedIds.length} 条)`,
      );
    }
  }

  // 5. Safe README.md head snippet (symlink/junction/large/binary/sensitive-rename rejected)
  if (options.identity.workspaceRoot && !isBareDirItself && remainingBudget > 80) {
    const readme = await readSafeReadmeSnippet(
      options.identity.workspaceRoot,
      Math.min(MAX_README_CHARS, remainingBudget - 40),
      blockedRenamedPaths,
    );
    if (readme.content) {
      pushSection(
        `### ${readme.filename ?? "README.md"} 头部片段`,
        readme.content,
        "README 片段",
      );
    }
  }

  return {
    text: sections.join("\n\n"),
    modules,
    includedPersistedTodoIds,
  };
}

export function validateSyncOutputCompleteStepIds(
  output: AiSyncModelOutput,
  currentTodo: Pick<ProjectTodo, "nextSteps">,
): { ok: true } | { ok: false; code: "invalid_model_output"; message: string } {
  const validIds = new Set(currentTodo.nextSteps.map((step) => step.id));
  const seen = new Set<string>();
  for (const stepId of output.completeStepIds) {
    if (!validIds.has(stepId)) {
      return {
        ok: false,
        code: "invalid_model_output",
        message: `模型返回的 completeStepIds 包含不存在的步骤 ID "${stepId}"，已拒绝生成草稿。`,
      };
    }
    if (seen.has(stepId)) {
      return {
        ok: false,
        code: "invalid_model_output",
        message: `模型返回的 completeStepIds 存在重复步骤 ID "${stepId}"，已拒绝生成草稿。`,
      };
    }
    seen.add(stepId);
  }
  return { ok: true };
}

export class ContextRegistry {
  private readonly nowMs: () => number;
  private readonly previews = new Map<string, PreviewSnapshot>();
  private readonly inFlightPreviews = new Set<string>();
  private readonly drafts = new Map<string, PendingDraft>();
  private readonly claimedDrafts = new Set<string>();

  constructor(options?: { nowMs?: () => number }) {
    this.nowMs = options?.nowMs ?? (() => Date.now());
  }

  private pruneExpired(): void {
    const now = this.nowMs();
    for (const [id, preview] of this.previews) {
      if (now >= preview.expiresAtMs && !this.inFlightPreviews.has(id)) {
        this.previews.delete(id);
      }
    }
    for (const [id, draft] of this.drafts) {
      if (now >= draft.expiresAtMs && !this.claimedDrafts.has(id)) {
        this.drafts.delete(id);
      }
    }
  }

  clear(): void {
    this.previews.clear();
    this.inFlightPreviews.clear();
    this.drafts.clear();
    this.claimedDrafts.clear();
  }

  createPreview(
    input: Omit<PreviewSnapshot, "previewId" | "expiresAtMs" | "expiresAt">,
  ): PreviewSnapshot {
    this.pruneExpired();
    const previewId = `prv-${crypto.randomUUID()}`;
    const expiresAtMs = this.nowMs() + PREVIEW_TTL_MS;
    const snapshot: PreviewSnapshot = Object.freeze({
      ...input,
      workspaceIdentity: Object.freeze({ ...input.workspaceIdentity }),
      ...(input.l2Modules ? { l2Modules: Object.freeze([...input.l2Modules]) } : {}),
      includedPersistedTodoIds: Object.freeze([...input.includedPersistedTodoIds]),
      profileSnapshot: Object.freeze({ ...input.profileSnapshot }),
      previewId,
      expiresAtMs,
      expiresAt: new Date(expiresAtMs).toISOString(),
    });
    this.previews.set(previewId, snapshot);
    return snapshot;
  }

  getPreview(previewId: string): PreviewSnapshot | undefined {
    this.pruneExpired();
    return this.previews.get(previewId);
  }

  consumePreview(previewId: string): PreviewSnapshot | undefined {
    const existing = this.previews.get(previewId);
    if (!existing) return undefined;
    this.previews.delete(previewId);
    if (this.nowMs() >= existing.expiresAtMs) {
      return undefined;
    }
    return existing;
  }

  claimDraft(draftId: string):
    | { ok: true; draft: PendingDraft }
    | { ok: false; code: "draft_invalid" | "conflict"; message: string } {
    this.pruneExpired();
    if (this.claimedDrafts.has(draftId)) {
      return {
        ok: false,
        code: "conflict",
        message: "该 AI 草稿正在提交中，请勿重复提交。",
      };
    }
    const existing = this.drafts.get(draftId);
    if (!existing) {
      return {
        ok: false,
        code: "draft_invalid",
        message: "草稿不存在或已过期，请重新生成。",
      };
    }
    if (this.nowMs() >= existing.expiresAtMs) {
      this.drafts.delete(draftId);
      return {
        ok: false,
        code: "draft_invalid",
        message: "草稿已过期，请重新生成。",
      };
    }
    this.claimedDrafts.add(draftId);
    return { ok: true, draft: existing };
  }

  releaseDraftClaim(draftId: string): void {
    this.claimedDrafts.delete(draftId);
  }

  createDraft(
    input: Omit<Extract<PendingDraft, { mode: "new" }>, "draftId" | "expiresAtMs" | "expiresAt">,
  ): Extract<PendingDraft, { mode: "new" }>;
  createDraft(
    input: Omit<Extract<PendingDraft, { mode: "sync" }>, "draftId" | "expiresAtMs" | "expiresAt">,
  ): Extract<PendingDraft, { mode: "sync" }>;
  createDraft(
    input:
      | Omit<Extract<PendingDraft, { mode: "new" }>, "draftId" | "expiresAtMs" | "expiresAt">
      | Omit<Extract<PendingDraft, { mode: "sync" }>, "draftId" | "expiresAtMs" | "expiresAt">,
  ): PendingDraft {
    this.pruneExpired();
    const draftId = `drf-${crypto.randomUUID()}`;
    const expiresAtMs = this.nowMs() + DRAFT_TTL_MS;
    const expiresAt = new Date(expiresAtMs).toISOString();
    const draft: PendingDraft = Object.freeze({
      ...input,
      workspaceIdentity: Object.freeze({ ...input.workspaceIdentity }),
      modelOutput: structuredClone(input.modelOutput),
      draftId,
      expiresAtMs,
      expiresAt,
    }) as PendingDraft;
    this.drafts.set(draftId, draft);
    return draft;
  }

  getDraft(draftId: string): PendingDraft | undefined {
    this.pruneExpired();
    return this.drafts.get(draftId);
  }

  deleteDraft(draftId: string): void {
    this.drafts.delete(draftId);
    this.claimedDrafts.delete(draftId);
  }

  private validateSyncStateAgainstPreview(
    preview: PreviewSnapshot,
    settings: PluginSettingsState<any> | null,
    store: TodoStore,
  ):
    | { ok: true; profile: LlmProfile; currentTodo?: ProjectTodo }
    | { ok: false; code: AiErrorCode; message: string } {
    if (this.nowMs() >= preview.expiresAtMs) {
      return {
        ok: false,
        code: "preview_expired",
        message: "预览快照已超过 5 分钟有效期，请重新预览确认。",
      };
    }

    if (!settings || settings.status !== "ready") {
      return {
        ok: false,
        code: "settings_invalid",
        message: "配置状态已失效，拒绝使用旧快照发送，请修复配置并重新预览。",
      };
    }

    if (settings.revision !== preview.settingsRevision) {
      return {
        ok: false,
        code: "settings_changed",
        message: "模型配置已在预览后发生变更，已作废旧快照，请重新预览确认。",
      };
    }

    const values = settings.values as PluginSettings;
    const profiles = values.llmProfiles ?? [];
    const projectConfig = values.projectConfigs?.[preview.projectKey];
    if (
      projectConfig?.preferredProfileId &&
      !profiles.some((item) => item.id === projectConfig.preferredProfileId)
    ) {
      return {
        ok: false,
        code: "profile_blocked",
        message: `项目绑定的模型方案 "${projectConfig.preferredProfileId}" 已缺失，拒绝发送。`,
      };
    }

    const profile = profiles.find((item) => item.id === preview.profileId);
    if (!profile) {
      return {
        ok: false,
        code: "profile_blocked",
        message: `预览绑定的模型方案 "${preview.profileId}" 已被删除，拒绝发送。`,
      };
    }

    const urlCheck = inspectTargetUrl(profile.baseUrl);
    if (
      !urlCheck.ok ||
      urlCheck.info.normalizedBaseUrl !== preview.resolvedTargetUrl ||
      profile.protocol !== preview.protocol ||
      profile.model !== preview.model ||
      profile.apiKeyRef !== preview.profileSnapshot.apiKeyRef
    ) {
      return {
        ok: false,
        code: "profile_changed",
        message: "模型方案的地址、协议、模型名或密钥引用已在预览后变更，请重新预览确认。",
      };
    }

    for (const includedId of preview.includedPersistedTodoIds) {
      const included = store.getTodo(includedId);
      if (
        !included ||
        included.projectKey !== preview.projectKey ||
        included.lifecycle !== "persisted"
      ) {
        return {
          ok: false,
          code: "context_invalidated",
          message: `上下文引用的已沉淀任务 "${includedId}" 已删除、变更项目或已降级为仅插件保存，已拒绝旧快照，请重新预览。`,
        };
      }
    }

    let currentTodo: ProjectTodo | undefined;
    if (preview.mode === "sync") {
      currentTodo = preview.todoId ? store.getTodo(preview.todoId) : undefined;
      if (!currentTodo) {
        return {
          ok: false,
          code: "not_found",
          message: "目标任务已不存在，已拒绝旧快照。",
        };
      }
      if (currentTodo.revision !== preview.baseRevision) {
        return {
          ok: false,
          code: "conflict",
          message: `目标任务已在预览后更新（当前 rev ${currentTodo.revision}，快照基准 rev ${preview.baseRevision}），请重新预览。`,
        };
      }
      const anchor = currentTodo.anchors.find((a) => a.agentId === preview.anchorAgentId);
      if (!anchor) {
        return {
          ok: false,
          code: "conflict",
          message: "目标任务已解除与该对话的关联，请重新预览。",
        };
      }
      if (anchor.needsResync) {
        return {
          ok: false,
          code: "range_invalidated",
          message: "关联对话已进入需重校状态，已作废旧快照，请先确认基线并重新预览。",
        };
      }
      if (
        anchor.syncedEpoch !== preview.expectedSyncedEpoch ||
        anchor.syncedSeq !== preview.expectedSyncedSeq
      ) {
        return {
          ok: false,
          code: "conflict",
          message: "关联对话的同步游标已在预览后变化，请重新预览。",
        };
      }
    }

    return { ok: true, profile, ...(currentTodo ? { currentTodo } : {}) };
  }

  async validatePreviewBeforeSend(options: {
    previewId: string;
    expectedMode: "new" | "sync";
    settings: PluginSettingsState<any> | null;
    getLatestSettings?: () => PluginSettingsState<any> | null;
    getFreshSettings?: () => Promise<PluginSettingsState<any> | null>;
    secrets: SecretsStore;
    store: TodoStore;
    paseo: PaseoApi;
    consume?: boolean;
  }): Promise<
    | {
        ok: true;
        preview: PreviewSnapshot;
        profile: LlmProfile;
        apiKey?: string;
        currentTodo?: ProjectTodo;
      }
    | {
        ok: false;
        code: AiErrorCode;
        message: string;
      }
  > {
    if (this.inFlightPreviews.has(options.previewId)) {
      return {
        ok: false,
        code: "preview_invalid",
        message: "该预览快照正在发送或已被消费，请勿重复提交。",
      };
    }

    const preview = this.previews.get(options.previewId);
    if (!preview) {
      return {
        ok: false,
        code: "preview_invalid",
        message: "预览快照不存在或已失效，请重新生成预览后再发送。",
      };
    }

    if (this.nowMs() >= preview.expiresAtMs) {
      this.previews.delete(options.previewId);
      return {
        ok: false,
        code: "preview_expired",
        message: "预览快照已超过 5 分钟有效期，请重新预览确认。",
      };
    }

    if (preview.mode !== options.expectedMode) {
      return {
        ok: false,
        code: "preview_invalid",
        message: `预览快照模式 (${preview.mode}) 与当前请求 (${options.expectedMode}) 不匹配。`,
      };
    }

    this.inFlightPreviews.add(options.previewId);
    try {
      // Step 1: Refresh settings & secrets BEFORE the final timeline history check so
      // readTimelineHead is the VERY LAST async call prior to synchronous recheck + consume (P0 #4).
      const postSettings = options.getFreshSettings
        ? await options.getFreshSettings()
        : options.getLatestSettings
          ? options.getLatestSettings()
          : options.settings;

      const preCheck = this.validateSyncStateAgainstPreview(
        preview,
        postSettings,
        options.store,
      );
      if (!preCheck.ok) {
        this.previews.delete(options.previewId);
        return preCheck;
      }

      const secretVersionBefore = options.secrets.getMutationVersion();
      const secretResult = await options.secrets.resolveKeyForProfile(preCheck.profile);
      if (!secretResult.ok) {
        this.previews.delete(options.previewId);
        return {
          ok: false,
          code: secretResult.code,
          message: secretResult.message,
        };
      }
      if (
        secretResult.secretToken !== preview.secretToken ||
        options.secrets.getMutationVersion() !== secretVersionBefore
      ) {
        this.previews.delete(options.previewId);
        return {
          ok: false,
          code: "secret_mismatch",
          message: "密钥已在预览后更新或切换，已作废旧快照，请重新预览确认。",
        };
      }

      // Step 2 (LAST async boundary): Verify timeline history continuity right before send.
      let head;
      try {
        head = await readTimelineHead(options.paseo, preview.anchorAgentId);
      } catch (error) {
        return {
          ok: false,
          code: "range_invalidated",
          message: `发送前校验对话历史失败：${error instanceof Error ? error.message : String(error)}`,
        };
      }

      const rangeCheck = validateCapturedRangeOrEpoch(preview, head);
      if (!rangeCheck.valid) {
        this.previews.delete(options.previewId);
        return {
          ok: false,
          code: "range_invalidated",
          message: `预览采集区间已失效（${rangeCheck.reason ?? "history_invalidated"}），请重新预览。`,
        };
      }

      // Step 3 (purely synchronous, zero awaits before atomic consume & outbound fetch):
      // Re-verify secret mutation version, live subscribed settings, L2 persisted todos,
      // target todo revision/anchor/needsResync, and TTL.
      if (options.secrets.getMutationVersion() !== secretVersionBefore) {
        this.previews.delete(options.previewId);
        return {
          ok: false,
          code: "secret_mismatch",
          message: "密钥已在发送校验期间更新或清除，已作废旧快照，请重新预览确认。",
        };
      }

      const finalSettings = options.getLatestSettings ? options.getLatestSettings() : postSettings;
      const finalCheck = this.validateSyncStateAgainstPreview(
        preview,
        finalSettings,
        options.store,
      );
      if (!finalCheck.ok) {
        this.previews.delete(options.previewId);
        return finalCheck;
      }

      if (options.consume !== false) {
        const consumed = this.consumePreview(options.previewId);
        if (!consumed) {
          return {
            ok: false,
            code: "preview_invalid",
            message: "预览快照已失效或已被其他请求消费，请重新预览确认。",
          };
        }
      }

      return {
        ok: true,
        preview,
        profile: finalCheck.profile,
        apiKey: secretResult.apiKey,
        ...(finalCheck.currentTodo ? { currentTodo: finalCheck.currentTodo } : {}),
      };
    } finally {
      this.inFlightPreviews.delete(options.previewId);
    }
  }
}
