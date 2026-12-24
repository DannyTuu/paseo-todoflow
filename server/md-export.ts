import crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { MarkdownExportResult } from "../shared/contracts";
import type { ProjectExportState, ProjectTodo } from "../shared/schema";
import {
  isPathStrictlyInside,
  normalizePathForPlatform,
  resolvePaseoDataDir,
  validateExistingAncestorsAndTarget,
  validateExportTargetPath,
  type ProjectIdentity,
} from "./paths";

export const CONTROL_START_LINE = "<!-- PASEO-PROJECT-TODOS:START v1 -->";
export const CONTROL_END_LINE = "<!-- PASEO-PROJECT-TODOS:END -->";
const DEFAULT_HEADER =
  "# Project To-Do List\n\n> 说明：受控区块之外的手写笔记不会被插件覆盖；受控区块内部由 `paseo-project-todos` 单向维护。\n";

const STATUS_LABELS: Record<ProjectTodo["status"], string> = {
  todo: "待开始",
  in_progress: "进行中",
  blocked: "阻塞",
  done: "已完成",
};

const CONTROL_MARKER_TOKEN_RE = /PASEO-PROJECT-TODOS:(START|END)/gi;
const START_LINE_RE = /^<!--\s*PASEO-PROJECT-TODOS:START(?:\s+(v\d+))?\s*-->$/;
const END_LINE_RE = /^<!--\s*PASEO-PROJECT-TODOS:END\s*-->$/;
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });

// Per-target-path serialization lock to prevent overlapping writes to the same markdown file.
const fileLocks = new Map<string, Promise<void>>();

function withFileLock<T>(targetPath: string, task: () => Promise<T>): Promise<T> {
  const key = process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
  const previous = fileLocks.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  fileLocks.set(key, tail);
  return run.finally(() => {
    if (fileLocks.get(key) === tail) {
      fileLocks.delete(key);
    }
  });
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function neutralizeControlMarkers(text: string): string {
  return text.replace(CONTROL_MARKER_TOKEN_RE, "PASEO-PROJECT-TODOS\u200B:$1");
}

function flattenSingleLine(text: string): string {
  return neutralizeControlMarkers(text)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim();
}

function sanitizeInlineMarkdown(text: string): string {
  return flattenSingleLine(text).replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function sanitizeTitle(title: string): string {
  // Neutralize trailing ATX heading closing hash sequence so headings render cleanly.
  return sanitizeInlineMarkdown(title).replace(/\s+#+\s*$/, (match) => ` \\${match.trim()}`);
}

function sanitizeTag(tag: string): string {
  return sanitizeInlineMarkdown(tag).replace(/`/g, "'");
}

function formatDateMinute(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return sanitizeInlineMarkdown(iso).slice(0, 16);
  }
  return d.toISOString().slice(0, 16).replace("T", " ");
}

function formatDateDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return sanitizeInlineMarkdown(iso).slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

interface FenceState {
  char: "`" | "~";
  length: number;
}

function matchOpeningFence(line: string): FenceState | null {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  const marker = match[1];
  const info = match[2];
  const char = marker[0] as "`" | "~";
  // CommonMark: backtick fence info strings cannot contain backticks.
  if (char === "`" && info.includes("`")) return null;
  return { char, length: marker.length };
}

function isClosingFence(line: string, open: FenceState): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (!match) return false;
  const marker = match[1];
  return marker[0] === open.char && marker.length >= open.length;
}

function ensureClosedFences(markdown: string): string {
  const normalized = markdown.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  let open: FenceState | null = null;
  for (const line of lines) {
    if (!open) {
      open = matchOpeningFence(line);
    } else if (isClosingFence(line, open)) {
      open = null;
    }
  }
  if (!open) return normalized;
  const closing = open.char.repeat(open.length);
  return `${normalized}\n${closing}`;
}

function formatChecklistItem(done: boolean, text: string): string {
  const checkbox = done ? "[x]" : "[ ]";
  // Flatten checklist steps to a single line so multiline fences or '- [ ]' lines cannot break subsequent marker scans.
  const flattened = sanitizeInlineMarkdown(neutralizeControlMarkers(text)).replace(
    /<!--/g,
    "&lt;!--",
  );
  return `- ${checkbox} ${flattened}`;
}

function sortPersistedTodos(todos: readonly ProjectTodo[]): ProjectTodo[] {
  return [...todos]
    .filter((todo) => todo.lifecycle === "persisted")
    .sort((a, b) => {
      if (a.createdAt !== b.createdAt) return a.createdAt.localeCompare(b.createdAt);
      return a.id.localeCompare(b.id);
    });
}

function renderTodoSection(todo: ProjectTodo): string {
  const statusLabel = STATUS_LABELS[todo.status];
  const lines: string[] = [];
  lines.push(`## [${statusLabel}] ${sanitizeTitle(todo.title)}`);
  lines.push("");

  const metaParts = [`**状态**：${statusLabel} (\`${todo.status}\`)`];
  if (todo.tags.length > 0) {
    const renderedTags = todo.tags.map((tag) => `\`${sanitizeTag(tag)}\``).join(", ");
    metaParts.push(`**标签**：${renderedTags}`);
  }
  metaParts.push(`**更新**：${formatDateMinute(todo.updatedAt)}`);
  lines.push(`- ${metaParts.join(" · ")}`);

  if (todo.anchors.length > 0) {
    const renderedAnchors = todo.anchors.map((anchor) => {
      const label = sanitizeInlineMarkdown(anchor.chatTitle || anchor.agentId);
      return `${label}（${formatDateDay(anchor.linkedAt)}）`;
    });
    lines.push(`- **关联对话**：${renderedAnchors.join("、")}`);
  }

  const trimmedNote = todo.progressNote.trim();
  if (trimmedNote.length > 0) {
    lines.push("");
    lines.push("### 当前进度");
    lines.push(ensureClosedFences(neutralizeControlMarkers(trimmedNote)));
  }

  if (todo.nextSteps.length > 0) {
    lines.push("");
    lines.push("### 后续计划");
    for (const step of todo.nextSteps) {
      lines.push(formatChecklistItem(step.done, step.text));
    }
  }

  return lines.join("\n");
}

export function renderControlledBlock(todos: readonly ProjectTodo[]): string {
  const persisted = sortPersistedTodos(todos);
  if (persisted.length === 0) {
    return `${CONTROL_START_LINE}\n${CONTROL_END_LINE}`;
  }
  const sections = persisted.map((todo) => renderTodoSection(todo));
  return `${CONTROL_START_LINE}\n${sections.join("\n\n---\n\n")}\n\n---\n${CONTROL_END_LINE}`;
}

export function computeDesiredSetHash(todosForProject: readonly ProjectTodo[]): string {
  return sha256Hex(renderControlledBlock(todosForProject));
}

interface ParsedMarker {
  kind: "start" | "end";
  version?: string;
  lineIndex: number;
  startOffset: number;
  endOffset: number;
}

export type DocumentAnalysis =
  | { status: "no_markers"; eol: "\n" | "\r\n" }
  | { status: "unclosed_fence"; eol: "\n" | "\r\n" }
  | { status: "valid_markers"; eol: "\n" | "\r\n"; start: ParsedMarker; end: ParsedMarker }
  | { status: "invalid_markers"; eol: "\n" | "\r\n"; reason: string };

function detectDominantEol(text: string): "\n" | "\r\n" {
  let crlfCount = 0;
  let lfCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") {
      if (i > 0 && text[i - 1] === "\r") {
        crlfCount += 1;
      } else {
        lfCount += 1;
      }
    }
  }
  return crlfCount > lfCount ? "\r\n" : "\n";
}

export function analyzeExistingDocument(text: string): DocumentAnalysis {
  const eol = detectDominantEol(text);
  const markers: ParsedMarker[] = [];
  let openFence: FenceState | null = null;
  let pos = 0;
  let lineIndex = 0;

  while (pos <= text.length) {
    const lfIdx = text.indexOf("\n", pos);
    const hasLf = lfIdx !== -1;
    const rawEnd = hasLf ? lfIdx : text.length;
    const contentEnd = rawEnd > pos && text[rawEnd - 1] === "\r" ? rawEnd - 1 : rawEnd;
    const line = text.slice(pos, contentEnd);

    if (!openFence) {
      const opening = matchOpeningFence(line);
      if (opening) {
        openFence = opening;
      } else {
        const trimmed = line.trim();
        const startMatch = START_LINE_RE.exec(trimmed);
        if (startMatch) {
          markers.push({
            kind: "start",
            version: startMatch[1] ?? "legacy",
            lineIndex,
            startOffset: pos,
            endOffset: contentEnd,
          });
        } else if (END_LINE_RE.test(trimmed)) {
          markers.push({
            kind: "end",
            lineIndex,
            startOffset: pos,
            endOffset: contentEnd,
          });
        }
      }
    } else if (isClosingFence(line, openFence)) {
      openFence = null;
    }

    if (!hasLf) break;
    pos = lfIdx + 1;
    lineIndex += 1;
  }

  if (markers.length === 0) {
    if (openFence !== null) {
      return { status: "unclosed_fence", eol };
    }
    return { status: "no_markers", eol };
  }

  if (
    markers.length !== 2 ||
    markers[0].kind !== "start" ||
    markers[1].kind !== "end" ||
    markers[0].lineIndex >= markers[1].lineIndex
  ) {
    return {
      status: "invalid_markers",
      eol,
      reason: "Found malformed, duplicate, nested, unpaired, or reversed PASEO-PROJECT-TODOS markers.",
    };
  }

  if (markers[0].version !== "v1") {
    return {
      status: "invalid_markers",
      eol,
      reason: `Unsupported marker version "${markers[0].version}"; expected "v1".`,
    };
  }

  return {
    status: "valid_markers",
    eol,
    start: markers[0],
    end: markers[1],
  };
}

function encodeWithBomAndEol(content: string, hasBom: boolean): Buffer {
  const body = Buffer.from(content, "utf8");
  if (!hasBom) return body;
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]);
}

function applyEol(lfText: string, eol: "\n" | "\r\n"): string {
  return eol === "\r\n" ? lfText.replace(/\n/g, "\r\n") : lfText;
}

async function ensureSafeParentDirectories(
  nativeBaseDir: string,
  normalizedBaseDir: string,
  relativeSegments: readonly string[],
): Promise<{ ok: true } | { ok: false; code: "invalid_path" | "symlink_rejected"; message: string }> {
  let current = nativeBaseDir;
  for (let i = 0; i < relativeSegments.length - 1; i += 1) {
    current = path.join(current, relativeSegments[i]);
    try {
      await fs.mkdir(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") {
        return {
          ok: false,
          code: "invalid_path",
          message: `Failed to create parent directory: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    }
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) {
      return {
        ok: false,
        code: "symlink_rejected",
        message: "Export path refuses symlinks and directory junctions.",
      };
    }
    if (!stat.isDirectory()) {
      return {
        ok: false,
        code: "invalid_path",
        message: "An ancestor component of the export path is not a directory.",
      };
    }
    const realCurrent = normalizePathForPlatform(await fs.realpath(current));
    if (!isPathStrictlyInside(realCurrent, normalizedBaseDir)) {
      return {
        ok: false,
        code: "symlink_rejected",
        message: "Export path resolves outside the allowed project directory.",
      };
    }
  }
  return { ok: true };
}

async function writeExclusiveFile(
  targetPath: string,
  data: Buffer,
  options?: { createMode?: number; finalMode?: number },
): Promise<void> {
  const flags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY;
  const createMode = options?.createMode ?? 0o644;
  const handle = await fs.open(targetPath, flags, createMode);
  try {
    await handle.writeFile(data);
    if (
      process.platform !== "win32" &&
      options?.finalMode !== undefined &&
      options.finalMode !== createMode
    ) {
      await handle.chmod(options.finalMode);
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export interface ExportProjectMarkdownOptions {
  projectKey: string;
  identity: ProjectIdentity;
  markdownTarget: "main_repo" | "workspace_cwd";
  markdownPath: string;
  todosForProject: readonly ProjectTodo[];
  existingExportState?: ProjectExportState;
  confirmTakeover?: boolean;
  expectedFileSha256?: string;
  dataDir?: string;
  // Optional seam used by tests to deterministically simulate an external save before rename.
  beforeRenameHook?: (targetPath: string, attempt: number) => Promise<void>;
}

export type ExportOutcome =
  | {
      ok: true;
      projectKey: string;
      targetPath: string;
      action: "created" | "appended" | "updated" | "cleared";
      fileSha256: string;
      desiredSetHash: string;
    }
  | {
      ok: false;
      code: Exclude<MarkdownExportResult & { ok: false }, never>["code"];
      projectKey: string;
      targetPath?: string;
      expectedFileSha256?: string;
      desiredSetHash?: string;
      message: string;
    };

export async function exportProjectMarkdown(
  options: ExportProjectMarkdownOptions,
): Promise<ExportOutcome> {
  const { projectKey, identity, markdownTarget, markdownPath, todosForProject } = options;

  if (identity.status === "unconfirmed") {
    return {
      ok: false,
      code: "unconfirmed_project",
      projectKey,
      message: identity.note || "Project identity could not be confirmed; refusing to export.",
    };
  }

  let baseDir: string;
  if (markdownTarget === "main_repo") {
    if (identity.mainWorktreeRoot === null) {
      return {
        ok: false,
        code: "bare_main_repo_disallowed",
        projectKey,
        message:
          "Primary repository is bare (mainWorktreeRoot is null). Exporting to main_repo is disabled; switch markdownTarget to workspace_cwd.",
      };
    }
    baseDir = identity.mainWorktreeRoot;
  } else {
    baseDir = identity.workspaceRoot;
  }

  const dataDir = options.dataDir ?? resolvePaseoDataDir();
  const validated = await validateExportTargetPath({
    baseDir,
    expectedBaseDir: baseDir,
    markdownPath,
    gitCommonDir: identity.gitCommonDir,
    gitDir: identity.gitDir,
    dataDir,
  });

  if (!validated.ok) {
    return {
      ok: false,
      code: validated.code,
      projectKey,
      message: validated.message,
    };
  }

  const persisted = sortPersistedTodos(todosForProject);
  const blockLf = renderControlledBlock(persisted);
  const desiredSetHash = sha256Hex(blockLf);

  return withFileLock(validated.targetPath, async () => {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const recheck = await validateExistingAncestorsAndTarget(
        validated.nativeBaseDir,
        validated.baseDir,
        validated.relativeSegments,
      );
      if (!recheck.ok) {
        return {
          ok: false,
          code: recheck.code,
          projectKey,
          targetPath: validated.targetPath,
          desiredSetHash,
          message: recheck.message,
        };
      }

      let rawExisting: Buffer | null = null;
      let existingFileMode: number | undefined;
      try {
        const existingStat = await fs.lstat(validated.nativeTargetPath);
        if (existingStat.isSymbolicLink()) {
          return {
            ok: false,
            code: "symlink_rejected",
            projectKey,
            targetPath: validated.targetPath,
            desiredSetHash,
            message: "Export path refuses symlinks and directory junctions.",
          };
        }
        if (!existingStat.isFile()) {
          return {
            ok: false,
            code: "invalid_path",
            projectKey,
            targetPath: validated.targetPath,
            desiredSetHash,
            message: "Export target already exists and is not a regular file.",
          };
        }
        existingFileMode = existingStat.mode & 0o777;
        rawExisting = await fs.readFile(validated.nativeTargetPath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code;
        if (code !== "ENOENT") {
          return {
            ok: false,
            code: "io_error",
            projectKey,
            targetPath: validated.targetPath,
            desiredSetHash,
            message: `Failed to read target file: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
      }

      if (rawExisting === null) {
        const dirResult = await ensureSafeParentDirectories(
          validated.nativeBaseDir,
          validated.baseDir,
          validated.relativeSegments,
        );
        if (!dirResult.ok) {
          return {
            ok: false,
            code: dirResult.code,
            projectKey,
            targetPath: validated.targetPath,
            desiredSetHash,
            message: dirResult.message,
          };
        }

        const initialBytes = Buffer.from(`${DEFAULT_HEADER}\n${blockLf}\n`, "utf8");
        try {
          await writeExclusiveFile(validated.nativeTargetPath, initialBytes);
          return {
            ok: true,
            projectKey,
            targetPath: validated.targetPath,
            action: "created",
            fileSha256: sha256Hex(initialBytes),
            desiredSetHash,
          };
        } catch (error) {
          const code = (error as NodeJS.ErrnoException)?.code;
          if (code === "EEXIST" && attempt === 0) {
            continue;
          }
          return {
            ok: false,
            code: code === "EEXIST" ? "concurrent_edit" : "io_error",
            projectKey,
            targetPath: validated.targetPath,
            desiredSetHash,
            message:
              code === "EEXIST"
                ? "Target file was created concurrently during export. Please retry."
                : `Failed to create target file: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
      }

      const initialSha256 = sha256Hex(rawExisting);
      const hasBom =
        rawExisting.length >= 3 &&
        rawExisting[0] === 0xef &&
        rawExisting[1] === 0xbb &&
        rawExisting[2] === 0xbf;
      const bodyBuffer = hasBom ? rawExisting.subarray(3) : rawExisting;

      let decoded: string;
      try {
        decoded = UTF8_DECODER.decode(bodyBuffer);
      } catch {
        return {
          ok: false,
          code: "invalid_encoding",
          projectKey,
          targetPath: validated.targetPath,
          desiredSetHash,
          message: "Target file is not valid UTF-8. Refusing to modify it.",
        };
      }

      const analysis = analyzeExistingDocument(decoded);
      if (analysis.status === "unclosed_fence") {
        return {
          ok: false,
          code: "unclosed_fence",
          projectKey,
          targetPath: validated.targetPath,
          desiredSetHash,
          message:
            "Target file has an unclosed Markdown code fence at the end. Close the fence before exporting so the controlled block stays outside code blocks.",
        };
      }
      if (analysis.status === "invalid_markers") {
        return {
          ok: false,
          code: "invalid_markers",
          projectKey,
          targetPath: validated.targetPath,
          desiredSetHash,
          message: analysis.reason,
        };
      }

      const blockWithEol = applyEol(blockLf, analysis.eol);
      let nextContent: string;
      let action: "appended" | "updated" | "cleared";

      if (analysis.status === "no_markers") {
        action = "appended";
        let separator = "";
        if (decoded.length > 0) {
          if (decoded.endsWith("\r\n\r\n") || decoded.endsWith("\n\n")) {
            separator = "";
          } else if (decoded.endsWith("\r\n") || decoded.endsWith("\n")) {
            separator = analysis.eol;
          } else {
            separator = analysis.eol + analysis.eol;
          }
        }
        nextContent = `${decoded}${separator}${blockWithEol}${analysis.eol}`;
      } else {
        const alreadyOwnedByPlugin = Boolean(options.existingExportState?.lastExportedAt);
        if (!alreadyOwnedByPlugin) {
          const confirmed =
            options.confirmTakeover === true && options.expectedFileSha256 === initialSha256;
          if (!confirmed) {
            return {
              ok: false,
              code: "takeover_required",
              projectKey,
              targetPath: validated.targetPath,
              expectedFileSha256: initialSha256,
              desiredSetHash,
              message:
                "Target file already contains PASEO-PROJECT-TODOS markers not yet recorded by this plugin. Confirm takeover to replace the controlled block.",
            };
          }
        }
        action = persisted.length === 0 ? "cleared" : "updated";
        nextContent =
          decoded.slice(0, analysis.start.startOffset) +
          blockWithEol +
          decoded.slice(analysis.end.endOffset);
      }

      const nextBytes = encodeWithBomAndEol(nextContent, hasBom);
      const dir = path.dirname(validated.nativeTargetPath);
      const baseName = path.basename(validated.nativeTargetPath);
      const tmpPath = path.join(
        dir,
        `.${baseName}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`,
      );

      let renamed = false;
      try {
        // Always create replacement temp files with 0o600 first and preserve the original Unix mode.
        await writeExclusiveFile(tmpPath, nextBytes, {
          createMode: 0o600,
          finalMode: existingFileMode ?? 0o600,
        });
        if (options.beforeRenameHook) {
          await options.beforeRenameHook(validated.nativeTargetPath, attempt);
        }

        const preRenameCheck = await validateExistingAncestorsAndTarget(
          validated.nativeBaseDir,
          validated.baseDir,
          validated.relativeSegments,
        );
        if (!preRenameCheck.ok) {
          return {
            ok: false,
            code: preRenameCheck.code,
            projectKey,
            targetPath: validated.targetPath,
            desiredSetHash,
            message: preRenameCheck.message,
          };
        }

        let latestRaw: Buffer;
        try {
          latestRaw = await fs.readFile(validated.nativeTargetPath);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException)?.code;
          if (code === "ENOENT" && attempt === 0) {
            continue;
          }
          return {
            ok: false,
            code: "concurrent_edit",
            projectKey,
            targetPath: validated.targetPath,
            desiredSetHash,
            message: "Target file disappeared during export. Please retry.",
          };
        }

        if (sha256Hex(latestRaw) !== initialSha256) {
          if (attempt === 0) {
            continue;
          }
          return {
            ok: false,
            code: "concurrent_edit",
            projectKey,
            targetPath: validated.targetPath,
            desiredSetHash,
            message:
              "Target file was modified externally during export (after retry). Aborted without overwriting your changes.",
          };
        }

        await fs.rename(tmpPath, validated.nativeTargetPath);
        renamed = true;
        return {
          ok: true,
          projectKey,
          targetPath: validated.targetPath,
          action,
          fileSha256: sha256Hex(nextBytes),
          desiredSetHash,
        };
      } catch (error) {
        return {
          ok: false,
          code: "io_error",
          projectKey,
          targetPath: validated.targetPath,
          desiredSetHash,
          message: `Failed to write target file: ${error instanceof Error ? error.message : String(error)}`,
        };
      } finally {
        if (!renamed) {
          await fs.unlink(tmpPath).catch(() => undefined);
        }
      }
    }

    return {
      ok: false,
      code: "concurrent_edit",
      projectKey,
      targetPath: validated.targetPath,
      desiredSetHash,
      message: "Target file was modified concurrently during export. Please retry.",
    };
  });
}
