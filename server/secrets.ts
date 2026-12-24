import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { z } from "zod";
import type { AiErrorCode, SecretMaskStatus } from "../shared/contracts";
import type { LlmProfile } from "../shared/schema";

const SECRETS_FILENAME = "secrets.json";
const DPAPI_TIMEOUT_MS = 15_000;
const DPAPI_MAX_BUFFER_BYTES = 1024 * 1024;
const ENV_REF_RE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/;
const SECRET_REF_PREFIX = "secret:";
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Constant PowerShell scripts: secrets are transferred strictly via Base64 stdin/stdout, never argv.
const DPAPI_ENCRYPT_SCRIPT =
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $raw=[Console]::In.ReadToEnd().Trim(); $b=[Convert]::FromBase64String($raw); $e=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($e))";

const DPAPI_DECRYPT_SCRIPT =
  "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $raw=[Console]::In.ReadToEnd().Trim(); $b=[Convert]::FromBase64String($raw); $d=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($d))";

const secretEntrySchema = z.object({
  scheme: z.enum(["dpapi", "file_0600"]),
  value: z.string().min(1),
  boundBaseUrl: z.string().min(1),
  masked: z.string().min(1),
  updatedAt: z.string().min(1),
});

const secretsFileSchema = z.object({
  version: z.literal(1),
  entries: z.record(z.string(), secretEntrySchema).default({}),
});

type SecretEntry = z.infer<typeof secretEntrySchema>;
type SecretsFile = z.infer<typeof secretsFileSchema>;

export interface TargetUrlInfo {
  normalizedBaseUrl: string;
  origin: string;
  host: string;
  hostname: string;
  protocol: "http:" | "https:";
  isLoopbackOrPrivateHost: boolean;
}

export interface DpapiBridge {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertextBase64: string): Promise<string>;
}

export interface SecretsStoreOptions {
  dataDir: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  now?: () => string;
  dpapiBridge?: DpapiBridge;
}

export type ResolveSecretResult =
  | {
      ok: true;
      apiKey?: string;
      scheme: "env" | "secret" | "none";
      secretToken: string;
      boundBaseUrl: string;
    }
  | {
      ok: false;
      code: Extract<AiErrorCode, "secret_missing" | "secret_mismatch" | "secret_error" | "invalid_url" | "validation">;
      message: string;
    };

function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

function isValidProfileId(profileId: string): boolean {
  const trimmed = profileId.trim();
  return trimmed.length > 0 && trimmed === profileId && !FORBIDDEN_KEYS.has(trimmed);
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

function expandIpv6ToGroups(rawIp: string): number[] | null {
  const withoutZone = rawIp.split("%")[0].toLowerCase();
  const doubleColonParts = withoutZone.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegment = (segment: string): number[] | null => {
    if (!segment) return [];
    const tokens = segment.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const octets = tok.split(".").map((n) => Number(n));
        if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
          return null;
        }
        out.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSegment(doubleColonParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSegment(doubleColonParts[0]);
  const right = parseSegment(doubleColonParts[1]);
  if (!left || !right || left.length + right.length >= 8) return null;
  const zeros = new Array<number>(8 - left.length - right.length).fill(0);
  return [...left, ...zeros, ...right];
}

function isLoopbackOrPrivateIpv6(ip: string): boolean {
  const groups = expandIpv6ToGroups(ip);
  if (!groups) return false;
  const firstSevenZero =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0 &&
    groups[6] === 0;
  if (firstSevenZero && (groups[7] === 0 || groups[7] === 1)) {
    return true;
  }
  const isIpv4Mapped =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0xffff;
  if (isIpv4Mapped) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isPrivateIpv4(`${a}.${b}.${c}.${d}`);
  }
  if ((groups[0] & 0xfe00) === 0xfc00) {
    return true;
  }
  if ((groups[0] & 0xffc0) === 0xfe80) {
    return true;
  }
  return false;
}

export function isLoopbackOrPrivateHostname(rawHostname: string): boolean {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return true;
  }
  const ipKind = net.isIP(host.split("%")[0]);
  if (ipKind === 4) {
    return isPrivateIpv4(host);
  }
  if (ipKind === 6) {
    return isLoopbackOrPrivateIpv6(host);
  }
  return false;
}

export function inspectTargetUrl(rawUrl: string):
  | { ok: true; info: TargetUrlInfo }
  | { ok: false; message: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, message: "模型地址 baseUrl 不能为空。" };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: "模型地址 baseUrl 不是有效的 URL。" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, message: "模型地址仅支持 http:// 或 https:// 协议。" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: "模型地址严禁内嵌用户名或密码，请使用密钥库或环境变量。" };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, message: "模型地址 baseUrl 不得包含查询参数 (?) 或片段 (#)。" };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  const normalizedBaseUrl = `${parsed.origin}${normalizedPath}`;
  return {
    ok: true,
    info: {
      normalizedBaseUrl,
      origin: parsed.origin,
      host: parsed.host,
      hostname: parsed.hostname,
      protocol: parsed.protocol,
      isLoopbackOrPrivateHost: isLoopbackOrPrivateHostname(parsed.hostname),
    },
  };
}

export function maskSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length < 6) return "****";
  if (trimmed.length < 12) return `****${trimmed.slice(-2)}`;
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

function runPowerShellDpapi(script: string, stdinAscii: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        windowsHide: true,
        timeout: DPAPI_TIMEOUT_MS,
        maxBuffer: DPAPI_MAX_BUFFER_BYTES,
        encoding: "utf8",
      },
      (error, stdout) => {
        if (error) {
          // Never surface raw stderr or stdin payload to callers or logs.
          const timedOut = Boolean((error as { killed?: boolean }).killed);
          reject(
            new Error(
              timedOut
                ? "Windows DPAPI 操作超时，未读取或写入明文。"
                : "Windows DPAPI 加解密失败，请确认当前系统账户与加密上下文一致。",
            ),
          );
          return;
        }
        const trimmed = stdout.trim();
        if (!trimmed) {
          reject(new Error("Windows DPAPI 返回空结果。"));
          return;
        }
        resolve(trimmed);
      },
    );
    if (!child.stdin) {
      child.kill();
      reject(new Error("无法打开 Windows DPAPI 子进程 stdin 管道。"));
      return;
    }
    child.stdin.on("error", () => {
      // Handled via execFile completion callback without leaking stdin bytes.
    });
    child.stdin.end(stdinAscii, "ascii");
  });
}

export const windowsDpapiBridge: DpapiBridge = {
  async encrypt(plaintext: string): Promise<string> {
    const inputBase64 = Buffer.from(plaintext, "utf8").toString("base64");
    return runPowerShellDpapi(DPAPI_ENCRYPT_SCRIPT, inputBase64);
  },
  async decrypt(ciphertextBase64: string): Promise<string> {
    const cleaned = ciphertextBase64.trim();
    if (!cleaned || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
      throw new Error("Windows DPAPI 密文格式无效。");
    }
    const outputBase64 = await runPowerShellDpapi(DPAPI_DECRYPT_SCRIPT, cleaned);
    if (!/^[A-Za-z0-9+/=]+$/.test(outputBase64)) {
      throw new Error("Windows DPAPI 解密输出格式异常。");
    }
    return Buffer.from(outputBase64, "base64").toString("utf8");
  },
};

function emptySecretsFile(): SecretsFile {
  return { version: 1, entries: {} };
}

export class SecretsStore {
  readonly dataDir: string;
  readonly secretsPath: string;
  readonly platform: NodeJS.Platform;
  readonly backend: "dpapi" | "file_0600";
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => string;
  private readonly dpapiBridge: DpapiBridge;

  private opChain: Promise<void> = Promise.resolve();
  private mutationVersion = 0;
  private readonly memoryCache = new Map<
    string,
    { plaintext: string; boundBaseUrl: string; secretToken: string; updatedAt: string }
  >();

  getMutationVersion(): number {
    return this.mutationVersion;
  }

  constructor(options: SecretsStoreOptions) {
    this.dataDir = path.resolve(options.dataDir);
    this.secretsPath = path.join(this.dataDir, SECRETS_FILENAME);
    this.platform = options.platform ?? process.platform;
    this.backend = this.platform === "win32" ? "dpapi" : "file_0600";
    this.env = options.env ?? process.env;
    this.now = options.now ?? (() => new Date().toISOString());
    this.dpapiBridge = options.dpapiBridge ?? windowsDpapiBridge;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(task, task);
    this.opChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async ensureUnixDirPermissions(): Promise<void> {
    await fs.mkdir(this.dataDir, {
      recursive: true,
      ...(this.platform !== "win32" ? { mode: 0o700 } : {}),
    });
    if (this.platform !== "win32") {
      try {
        const stat = await fs.stat(this.dataDir);
        if ((stat.mode & 0o077) !== 0) {
          await fs.chmod(this.dataDir, 0o700);
        }
      } catch (error) {
        throw new Error(
          `无法校验或修正密钥目录权限 (0o700)：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  private async ensureUnixFilePermissions(): Promise<void> {
    if (this.platform === "win32") return;
    const stat = await fs.stat(this.secretsPath);
    if ((stat.mode & 0o077) !== 0) {
      await fs.chmod(this.secretsPath, 0o600);
    }
  }

  private async readSecretsFileUnsafe(): Promise<SecretsFile> {
    let raw: string;
    try {
      await this.ensureUnixFilePermissions();
      raw = await fs.readFile(this.secretsPath, "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") {
        return emptySecretsFile();
      }
      throw new Error(
        `读取 secrets.json 失败 (${code ?? "IO"})：无法访问本地密钥库。`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("secrets.json 格式损坏，已拒绝回退明文，请清理或恢复密钥库。");
    }

    const validated = secretsFileSchema.safeParse(parsed);
    if (!validated.success) {
      throw new Error("secrets.json 结构校验失败，已拒绝回退明文。");
    }
    return validated.data;
  }

  private async writeSecretsFileUnsafe(file: SecretsFile): Promise<void> {
    await this.ensureUnixDirPermissions();
    const content = `${JSON.stringify(file, null, 2)}\n`;
    const tmpPath = path.join(
      this.dataDir,
      `.${SECRETS_FILENAME}.${process.pid}.${crypto.randomBytes(8).toString("hex")}.tmp`,
    );
    let renamed = false;
    try {
      const flags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY;
      const handle = await fs.open(tmpPath, flags, 0o600);
      try {
        await handle.writeFile(content, "utf8");
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.rename(tmpPath, this.secretsPath);
      renamed = true;
      await this.ensureUnixFilePermissions();
    } finally {
      if (!renamed) {
        await fs.unlink(tmpPath).catch(() => undefined);
      }
    }
  }

  async setKey(options: {
    profileId: string;
    apiKey: string;
    baseUrl: string;
  }): Promise<
    | { ok: true; status: SecretMaskStatus }
    | { ok: false; code: "validation" | "invalid_url" | "secret_error"; message: string }
  > {
    if (!isValidProfileId(options.profileId)) {
      return { ok: false, code: "validation", message: "非法的 Profile ID。" };
    }
    const plaintext = options.apiKey.trim();
    if (!plaintext) {
      return { ok: false, code: "validation", message: "API Key 不能为空。" };
    }
    const urlCheck = inspectTargetUrl(options.baseUrl);
    if (!urlCheck.ok) {
      return { ok: false, code: "invalid_url", message: urlCheck.message };
    }
    const boundBaseUrl = urlCheck.info.normalizedBaseUrl;

    return this.enqueue(async () => {
      let storedValue: string;
      let scheme: SecretEntry["scheme"];
      if (this.platform === "win32") {
        try {
          storedValue = await this.dpapiBridge.encrypt(plaintext);
        } catch (error) {
          return {
            ok: false as const,
            code: "secret_error" as const,
            message:
              error instanceof Error
                ? `${error.message} 已拒绝明文落盘。`
                : "Windows DPAPI 加密失败，已拒绝明文落盘。",
          };
        }
        scheme = "dpapi";
      } else {
        storedValue = plaintext;
        scheme = "file_0600";
      }

      const updatedAt = this.now();
      const masked = maskSecret(plaintext);
      try {
        const file = await this.readSecretsFileUnsafe();
        file.entries[options.profileId] = {
          scheme,
          value: storedValue,
          boundBaseUrl,
          masked,
          updatedAt,
        };
        await this.writeSecretsFileUnsafe(file);
      } catch (error) {
        return {
          ok: false as const,
          code: "secret_error" as const,
          message: error instanceof Error ? error.message : "写入 secrets.json 失败。",
        };
      }

      const secretToken = sha256Hex(`secret:${options.profileId}\0${boundBaseUrl}\0${plaintext}`);
      this.memoryCache.set(options.profileId, {
        plaintext,
        boundBaseUrl,
        secretToken,
        updatedAt,
      });
      this.mutationVersion += 1;

      return {
        ok: true as const,
        status: {
          configured: true,
          hasStoredSecret: true,
          masked,
          scheme: "secret",
          boundBaseUrl,
          baseUrlMatches: true,
          updatedAt,
        },
      };
    });
  }

  async clearKey(profileId: string): Promise<
    | { ok: true; status: SecretMaskStatus }
    | { ok: false; code: "validation" | "secret_error"; message: string }
  > {
    if (!isValidProfileId(profileId)) {
      return { ok: false, code: "validation", message: "非法的 Profile ID。" };
    }
    return this.enqueue(async () => {
      this.memoryCache.delete(profileId);
      this.mutationVersion += 1;
      try {
        const file = await this.readSecretsFileUnsafe();
        if (Object.hasOwn(file.entries, profileId)) {
          delete file.entries[profileId];
          await this.writeSecretsFileUnsafe(file);
        }
      } catch (error) {
        return {
          ok: false as const,
          code: "secret_error" as const,
          message: error instanceof Error ? error.message : "清理 secrets.json 失败。",
        };
      }
      return {
        ok: true as const,
        status: {
          configured: false,
          hasStoredSecret: false,
          scheme: "none",
        },
      };
    });
  }

  clearMemoryCache(): void {
    this.memoryCache.clear();
  }

  async resolveKeyForProfile(profile: Pick<LlmProfile, "id" | "baseUrl" | "apiKeyRef">): Promise<ResolveSecretResult> {
    const urlCheck = inspectTargetUrl(profile.baseUrl);
    if (!urlCheck.ok) {
      return { ok: false, code: "invalid_url", message: urlCheck.message };
    }
    const normalizedBaseUrl = urlCheck.info.normalizedBaseUrl;
    const ref = profile.apiKeyRef.trim();

    if (!ref) {
      return {
        ok: true,
        scheme: "none",
        secretToken: `none:${normalizedBaseUrl}`,
        boundBaseUrl: normalizedBaseUrl,
      };
    }

    if (ref.startsWith("${")) {
      const match = ENV_REF_RE.exec(ref);
      if (!match) {
        return {
          ok: false,
          code: "validation",
          message: `无效的环境变量引用格式 "${ref}"，应为 \${ENV_VAR}。`,
        };
      }
      const varName = match[1];
      const value = this.env[varName]?.trim();
      if (!value) {
        return {
          ok: false,
          code: "secret_missing",
          message: `环境变量 ${varName} 不存在或为空，请先设置后再试。`,
        };
      }
      return {
        ok: true,
        apiKey: value,
        scheme: "env",
        secretToken: sha256Hex(`env:${varName}\0${normalizedBaseUrl}\0${value}`),
        boundBaseUrl: normalizedBaseUrl,
      };
    }

    if (ref.startsWith(SECRET_REF_PREFIX)) {
      const refProfileId = ref.slice(SECRET_REF_PREFIX.length);
      if (!isValidProfileId(refProfileId) || refProfileId !== profile.id) {
        return {
          ok: false,
          code: "secret_mismatch",
          message: `Profile "${profile.id}" 仅允许引用自身的密钥 secret:${profile.id}。`,
        };
      }

      const cached = this.memoryCache.get(profile.id);
      if (cached) {
        if (cached.boundBaseUrl !== normalizedBaseUrl) {
          return {
            ok: false,
            code: "secret_mismatch",
            message: `当前模型地址已从 "${cached.boundBaseUrl}" 变更为 "${normalizedBaseUrl}"，出于安全考虑已拒绝复用旧密钥，请重新录入或确认密钥。`,
          };
        }
        return {
          ok: true,
          apiKey: cached.plaintext,
          scheme: "secret",
          secretToken: cached.secretToken,
          boundBaseUrl: cached.boundBaseUrl,
        };
      }

      return this.enqueue(async () => {
        let entry: SecretEntry | undefined;
        try {
          const file = await this.readSecretsFileUnsafe();
          entry = Object.hasOwn(file.entries, profile.id) ? file.entries[profile.id] : undefined;
        } catch (error) {
          return {
            ok: false as const,
            code: "secret_error" as const,
            message: error instanceof Error ? error.message : "读取密钥库失败。",
          };
        }

        if (!entry) {
          return {
            ok: false as const,
            code: "secret_missing" as const,
            message: `密钥库中未找到 Profile "${profile.id}" 的 API Key，请重新录入。`,
          };
        }

        if (entry.boundBaseUrl !== normalizedBaseUrl) {
          return {
            ok: false as const,
            code: "secret_mismatch" as const,
            message: `当前模型地址已从 "${entry.boundBaseUrl}" 变更为 "${normalizedBaseUrl}"，出于安全考虑已拒绝复用旧密钥，请重新录入或确认密钥。`,
          };
        }

        let plaintext: string;
        if (entry.scheme === "dpapi") {
          if (this.platform !== "win32") {
            return {
              ok: false as const,
              code: "secret_error" as const,
              message: "此密钥由 Windows DPAPI 加密，无法在当前操作系统解密，请重新录入。",
            };
          }
          try {
            plaintext = await this.dpapiBridge.decrypt(entry.value);
          } catch (error) {
            return {
              ok: false as const,
              code: "secret_error" as const,
              message:
                error instanceof Error
                  ? `${error.message} 严禁自动回退明文。`
                  : "Windows DPAPI 解密失败，严禁自动回退明文。",
            };
          }
        } else {
          if (this.platform === "win32") {
            return {
              ok: false as const,
              code: "secret_error" as const,
              message: "Windows 下拒绝读取非 DPAPI 保护的明文凭据条目，请重新录入密钥。",
            };
          }
          plaintext = entry.value;
        }

        const secretToken = sha256Hex(`secret:${profile.id}\0${entry.boundBaseUrl}\0${plaintext}`);
        this.memoryCache.set(profile.id, {
          plaintext,
          boundBaseUrl: entry.boundBaseUrl,
          secretToken,
          updatedAt: entry.updatedAt,
        });

        return {
          ok: true as const,
          apiKey: plaintext,
          scheme: "secret" as const,
          secretToken,
          boundBaseUrl: entry.boundBaseUrl,
        };
      });
    }

    return {
      ok: false,
      code: "validation",
      message: "apiKeyRef 格式不受支持：仅允许留空、${ENV_VAR} 或 secret:<profileId>，严禁在设置中直接填写明文密钥。",
    };
  }

  async getMaskStatuses(
    profiles: readonly Pick<LlmProfile, "id" | "baseUrl" | "apiKeyRef">[],
    options?: { includeOrphans?: boolean },
  ): Promise<
    | { ok: true; backend: "dpapi" | "file_0600"; statuses: Record<string, SecretMaskStatus> }
    | { ok: false; code: "secret_error"; message: string }
  > {
    let file: SecretsFile;
    try {
      file = await this.enqueue(() => this.readSecretsFileUnsafe());
    } catch (error) {
      return {
        ok: false,
        code: "secret_error",
        message: error instanceof Error ? error.message : "读取密钥库状态失败。",
      };
    }

    const statuses: Record<string, SecretMaskStatus> = {};
    for (const profile of profiles) {
      const urlCheck = inspectTargetUrl(profile.baseUrl);
      const currentBaseUrl = urlCheck.ok ? urlCheck.info.normalizedBaseUrl : undefined;
      const ref = profile.apiKeyRef.trim();
      const storedEntry = Object.hasOwn(file.entries, profile.id)
        ? file.entries[profile.id]
        : undefined;
      const hasStoredSecret = Boolean(storedEntry);

      if (ref.startsWith("${")) {
        const match = ENV_REF_RE.exec(ref);
        if (!match) {
          statuses[profile.id] = {
            configured: false,
            hasStoredSecret,
            scheme: "env",
            error: `无效的环境变量引用格式 "${ref}"。`,
          };
          continue;
        }
        const varName = match[1];
        const envVal = this.env[varName]?.trim();
        statuses[profile.id] = envVal
          ? {
              configured: true,
              hasStoredSecret,
              masked: maskSecret(envVal),
              scheme: "env",
              envVarName: varName,
              ...(currentBaseUrl ? { boundBaseUrl: currentBaseUrl, baseUrlMatches: true } : {}),
            }
          : {
              configured: false,
              hasStoredSecret,
              scheme: "env",
              envVarName: varName,
              error: `环境变量 ${varName} 未设置或为空。`,
            };
        continue;
      }

      if (ref.startsWith(SECRET_REF_PREFIX)) {
        if (ref.slice(SECRET_REF_PREFIX.length) !== profile.id) {
          statuses[profile.id] = {
            configured: false,
            hasStoredSecret,
            scheme: "secret",
            error: `仅允许引用 secret:${profile.id}。`,
          };
          continue;
        }
        if (!storedEntry) {
          statuses[profile.id] = {
            configured: false,
            hasStoredSecret: false,
            scheme: "secret",
            error: "尚未在密钥库中录入 API Key。",
          };
          continue;
        }
        const baseUrlMatches = currentBaseUrl ? storedEntry.boundBaseUrl === currentBaseUrl : false;
        statuses[profile.id] = {
          configured: true,
          hasStoredSecret: true,
          masked: storedEntry.masked,
          scheme: "secret",
          boundBaseUrl: storedEntry.boundBaseUrl,
          baseUrlMatches,
          updatedAt: storedEntry.updatedAt,
          ...(!baseUrlMatches
            ? { error: "模型地址已变更，旧密钥已锁定，请重新录入或确认密钥。" }
            : {}),
        };
        continue;
      }

      if (ref === "") {
        statuses[profile.id] = storedEntry
          ? {
              configured: false,
              hasStoredSecret: true,
              masked: storedEntry.masked,
              scheme: "none",
              boundBaseUrl: storedEntry.boundBaseUrl,
              baseUrlMatches: currentBaseUrl ? storedEntry.boundBaseUrl === currentBaseUrl : false,
              updatedAt: storedEntry.updatedAt,
            }
          : {
              configured: false,
              hasStoredSecret: false,
              scheme: "none",
            };
        continue;
      }

      statuses[profile.id] = {
        configured: false,
        hasStoredSecret,
        scheme: "none",
        error: "apiKeyRef 格式非法，请勿在设置中直接填入明文密钥。",
      };
    }

    if (options?.includeOrphans) {
      for (const [entryId, entry] of Object.entries(file.entries)) {
        if (Object.hasOwn(statuses, entryId)) continue;
        statuses[entryId] = {
          configured: false,
          hasStoredSecret: true,
          masked: entry.masked,
          scheme: "none",
          boundBaseUrl: entry.boundBaseUrl,
          baseUrlMatches: false,
          updatedAt: entry.updatedAt,
        };
      }
    }

    return {
      ok: true,
      backend: this.backend,
      statuses,
    };
  }
}
