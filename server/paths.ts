import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const PLUGIN_ID = "todoflow";
const GIT_TIMEOUT_MS = 5000;
const GIT_MAX_BUFFER_BYTES = 2 * 1024 * 1024;

export interface ProjectIdentity {
  status: "resolved" | "non-git" | "unconfirmed";
  isGitRepo: boolean;
  isBareRepo: boolean;
  projectKey: string;
  projectName: string;
  workspaceRoot: string;
  mainWorktreeRoot: string | null;
  gitCommonDir: string | null;
  gitDir: string | null;
  note?: string;
}

export function resolvePaseoDataDir(): string {
  const envHome = process.env.PASEO_HOME?.trim();
  const baseHome = envHome || os.homedir()?.trim();
  if (!baseHome) {
    throw new Error("Unable to resolve PASEO_HOME or user home directory for plugin storage.");
  }
  const paseoHome = path.resolve(baseHome);
  return path.join(paseoHome, "plugin-data", PLUGIN_ID);
}

export function normalizePathForPlatform(inputPath: string): string {
  const resolved = path.resolve(inputPath);
  let normalized = resolved.replace(/\\/g, "/");
  if (/^[a-z]:/.test(normalized)) {
    normalized = normalized[0].toUpperCase() + normalized.slice(1);
  }
  if (/^[A-Za-z]:\/+$/.test(normalized)) {
    return `${normalized[0].toUpperCase()}:/`;
  }
  if (/^\/+$/.test(normalized)) {
    return "/";
  }
  return normalized.replace(/\/+$/, "");
}

function comparablePath(normalized: string): string {
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function isSamePath(left: string, right: string): boolean {
  return (
    comparablePath(normalizePathForPlatform(left)) ===
    comparablePath(normalizePathForPlatform(right))
  );
}

export function isPathInsideOrEqual(candidate: string, parent: string): boolean {
  const c = comparablePath(normalizePathForPlatform(candidate));
  const p = comparablePath(normalizePathForPlatform(parent));
  if (c === p) return true;
  const prefix = p.endsWith("/") ? p : `${p}/`;
  return c.startsWith(prefix);
}

export function isPathStrictlyInside(candidate: string, parent: string): boolean {
  const c = comparablePath(normalizePathForPlatform(candidate));
  const p = comparablePath(normalizePathForPlatform(parent));
  if (c === p) return false;
  const prefix = p.endsWith("/") ? p : `${p}/`;
  return c.startsWith(prefix);
}

async function realpathNormalized(targetPath: string): Promise<{ native: string; normalized: string }> {
  const resolved = await (typeof fs.realpath === "function"
    ? fs.realpath(targetPath)
    : Promise.resolve(path.resolve(targetPath)));
  return {
    native: resolved,
    normalized: normalizePathForPlatform(resolved),
  };
}

const MINIMAL_GIT_ENV_KEYS = new Set([
  "PATH",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "COMMONPROGRAMFILES",
  "LANG",
  "LC_CTYPE",
  "TERM",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "GIT_CONFIG_NOSYSTEM",
]);

export function createMinimalGitEnv(sourceEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue;
    if (MINIMAL_GIT_ENV_KEYS.has(key.toUpperCase())) {
      env[key] = value;
    }
  }
  // Project identity checks match Git's English diagnostics for non-repos and bare repos.
  env.LC_ALL = "C";
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_OPTIONAL_LOCKS = "0";
  return env;
}

interface ExecGitError extends Error {
  code?: number | string;
  killed?: boolean;
  signal?: string | null;
  stderr?: string;
}

function runGit(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      ["-c", "core.fsmonitor=false", "--no-optional-locks", ...args],
      {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER_BYTES,
        windowsHide: true,
        encoding: "utf8",
        env: createMinimalGitEnv(),
      },
      (error, stdout, stderr) => {
        if (error) {
          const enriched = error as ExecGitError;
          enriched.stderr = stderr;
          reject(enriched);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function isNotAGitRepoError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const gitErr = error as ExecGitError;
  if (gitErr.killed) return false;
  const stderr = typeof gitErr.stderr === "string" ? gitErr.stderr : gitErr.message ?? "";
  return gitErr.code === 128 && /not a git repository/i.test(stderr);
}

function isBareTopLevelError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const gitErr = error as ExecGitError;
  const stderr = typeof gitErr.stderr === "string" ? gitErr.stderr : gitErr.message ?? "";
  return /must be run in a work tree/i.test(stderr);
}

function formatGitError(error: unknown): string {
  if (!error || typeof error !== "object") return String(error);
  const gitErr = error as ExecGitError;
  if (gitErr.killed || gitErr.code === "ETIMEDOUT") {
    return "Git command timed out while resolving project identity.";
  }
  const stderr = typeof gitErr.stderr === "string" ? gitErr.stderr.trim() : "";
  return stderr || gitErr.message || String(error);
}

function deriveProjectName(preferredPath: string, stripDotGitSuffix = false): string {
  const base = path.posix.basename(preferredPath) || preferredPath;
  if (stripDotGitSuffix && base.length > 4 && base.toLowerCase().endsWith(".git")) {
    return base.slice(0, -4);
  }
  return base;
}

function parseFirstWorktreeStanza(porcelain: string): {
  worktreePath: string | null;
  isBare: boolean;
} | null {
  const stanzas = porcelain
    .split(/\r?\n\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);
  if (stanzas.length === 0) return null;

  const lines = stanzas[0].split(/\r?\n/);
  let worktreePath: string | null = null;
  let isBare = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "bare") {
      isBare = true;
    } else if (line.startsWith("worktree ")) {
      worktreePath = line.slice("worktree ".length).trim();
    }
  }
  return { worktreePath, isBare };
}

export async function resolveProjectIdentity(cwd: string): Promise<ProjectIdentity> {
  const trimmedCwd = cwd.trim();
  if (!trimmedCwd) {
    return {
      status: "unconfirmed",
      isGitRepo: false,
      isBareRepo: false,
      projectKey: "",
      projectName: "",
      workspaceRoot: "",
      mainWorktreeRoot: null,
      gitCommonDir: null,
      gitDir: null,
      note: "Workspace directory is empty.",
    };
  }

  let realCwd: { native: string; normalized: string };
  try {
    const stat = await fs.stat(trimmedCwd);
    if (!stat.isDirectory()) {
      const norm = normalizePathForPlatform(trimmedCwd);
      return {
        status: "unconfirmed",
        isGitRepo: false,
        isBareRepo: false,
        projectKey: norm,
        projectName: deriveProjectName(norm),
        workspaceRoot: norm,
        mainWorktreeRoot: null,
        gitCommonDir: null,
        gitDir: null,
        note: "Workspace path is not a directory.",
      };
    }
    realCwd = await realpathNormalized(trimmedCwd);
  } catch (error) {
    const norm = normalizePathForPlatform(trimmedCwd);
    return {
      status: "unconfirmed",
      isGitRepo: false,
      isBareRepo: false,
      projectKey: norm,
      projectName: deriveProjectName(norm),
      workspaceRoot: norm,
      mainWorktreeRoot: null,
      gitCommonDir: null,
      gitDir: null,
      note: `Unable to access workspace directory: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  let rawCommonDir: string;
  try {
    rawCommonDir = (await runGit(realCwd.native, ["rev-parse", "--path-format=absolute", "--git-common-dir"])).trim();
  } catch (error) {
    if (isNotAGitRepoError(error)) {
      return {
        status: "non-git",
        isGitRepo: false,
        isBareRepo: false,
        projectKey: realCwd.normalized,
        projectName: deriveProjectName(realCwd.normalized),
        workspaceRoot: realCwd.normalized,
        mainWorktreeRoot: realCwd.normalized,
        gitCommonDir: null,
        gitDir: null,
      };
    }
    return {
      status: "unconfirmed",
      isGitRepo: false,
      isBareRepo: false,
      projectKey: realCwd.normalized,
      projectName: deriveProjectName(realCwd.normalized),
      workspaceRoot: realCwd.normalized,
      mainWorktreeRoot: null,
      gitCommonDir: null,
      gitDir: null,
      note: formatGitError(error),
    };
  }

  try {
    const [rawGitDir, rawIsBare, porcelain] = await Promise.all([
      runGit(realCwd.native, ["rev-parse", "--path-format=absolute", "--git-dir"]),
      runGit(realCwd.native, ["rev-parse", "--is-bare-repository"]),
      runGit(realCwd.native, ["worktree", "list", "--porcelain"]),
    ]);

    const commonDir = await realpathNormalized(rawCommonDir);
    const gitDir = await realpathNormalized(rawGitDir.trim());
    const cwdIsBare = rawIsBare.trim().toLowerCase() === "true";

    // Only inspect the very first stanza from `git worktree list --porcelain`.
    // Never promote a subsequent linked worktree to mainWorktreeRoot when the main repo is bare.
    const firstStanza = parseFirstWorktreeStanza(porcelain);
    if (!firstStanza || (!firstStanza.isBare && !firstStanza.worktreePath)) {
      return {
        status: "unconfirmed",
        isGitRepo: true,
        isBareRepo: cwdIsBare,
        projectKey: commonDir.normalized,
        projectName: deriveProjectName(commonDir.normalized, true),
        workspaceRoot: realCwd.normalized,
        mainWorktreeRoot: null,
        gitCommonDir: commonDir.normalized,
        gitDir: gitDir.normalized,
        note: "Unable to parse primary repository entry from git worktree list.",
      };
    }

    const isBareRepo = firstStanza.isBare || cwdIsBare;
    let mainWorktreeRoot: string | null = null;
    if (!firstStanza.isBare) {
      const firstWt = await realpathNormalized(firstStanza.worktreePath as string);
      if (isSamePath(firstWt.normalized, commonDir.normalized)) {
        // Submodules (and separate --git-dir repos) report gitCommonDir in `worktree list --porcelain`
        // while storing the real main working tree path in `core.worktree` relative to commonDir.
        try {
          const coreWorktree = (
            await runGit(realCwd.native, [
              "config",
              "--file",
              path.join(commonDir.native, "config"),
              "--get",
              "core.worktree",
            ])
          ).trim();
          if (coreWorktree) {
            const candidate = path.resolve(commonDir.native, coreWorktree);
            mainWorktreeRoot = (await realpathNormalized(candidate)).normalized;
          }
        } catch {
          // Never point mainWorktreeRoot at a Git management directory if core.worktree is absent.
          mainWorktreeRoot = null;
        }
      } else {
        mainWorktreeRoot = firstWt.normalized;
      }
    }

    let workspaceRoot = realCwd.normalized;
    if (!cwdIsBare) {
      try {
        const rawTopLevel = (await runGit(realCwd.native, ["rev-parse", "--show-toplevel"])).trim();
        if (rawTopLevel) {
          workspaceRoot = (await realpathNormalized(rawTopLevel)).normalized;
        }
      } catch (error) {
        if (!isBareTopLevelError(error)) {
          return {
            status: "unconfirmed",
            isGitRepo: true,
            isBareRepo,
            projectKey: commonDir.normalized,
            projectName: deriveProjectName(mainWorktreeRoot ?? commonDir.normalized, !mainWorktreeRoot),
            workspaceRoot: realCwd.normalized,
            mainWorktreeRoot,
            gitCommonDir: commonDir.normalized,
            gitDir: gitDir.normalized,
            note: formatGitError(error),
          };
        }
      }
    }

    const projectName = mainWorktreeRoot
      ? deriveProjectName(mainWorktreeRoot)
      : deriveProjectName(commonDir.normalized, true);

    return {
      status: "resolved",
      isGitRepo: true,
      isBareRepo,
      projectKey: commonDir.normalized,
      projectName,
      workspaceRoot,
      mainWorktreeRoot,
      gitCommonDir: commonDir.normalized,
      gitDir: gitDir.normalized,
    };
  } catch (error) {
    return {
      status: "unconfirmed",
      isGitRepo: false,
      isBareRepo: false,
      projectKey: realCwd.normalized,
      projectName: deriveProjectName(realCwd.normalized),
      workspaceRoot: realCwd.normalized,
      mainWorktreeRoot: null,
      gitCommonDir: null,
      gitDir: null,
      note: formatGitError(error),
    };
  }
}
