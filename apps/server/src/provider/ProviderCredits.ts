// oxlint-disable-next-line effecttsgo/node-builtin-import -- Windows DPAPI decryption runs through PowerShell; Effect exposes no DPAPI API.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Qoder's Electron OS-crypt store is AES-256-GCM, which Effect does not expose.
import * as NodeCrypto from "node:crypto";

import type {
  CreditsAccount,
  CreditsProviderId,
  CreditsSnapshot,
  CreditsUnavailableReason,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

const REQUEST_TIMEOUT = Duration.seconds(20);
const READ_RETRY_DELAY = Duration.millis(250);
const READ_ATTEMPTS = 3;

const QODER_CN_API = "https://openapi.qoder.com.cn";
const QODER_QUOTA_PATH = "/api/v2/quota/usage";
const QODER_TOKEN_MAX_LENGTH = 32_768;

const WORKBUDDY_BILLING_CN = "https://www.codebuddy.cn";
const WORKBUDDY_BILLING_GLOBAL = "https://www.workbuddy.ai";
const WORKBUDDY_METER_PATH = "/v2/billing/meter/get-user-resource";
const WORKBUDDY_GLOBAL_METER_PATH = "/billing/meter/get-user-resource";

export class ProviderCredits extends Context.Service<
  ProviderCredits,
  {
    readonly snapshot: Effect.Effect<CreditsSnapshot>;
  }
>()("t3/provider/ProviderCredits") {}

type UnavailableReason = CreditsUnavailableReason;

interface UnavailableOutcome {
  readonly ok: false;
  readonly reason: UnavailableReason;
}

type CredentialOutcome<Value> = { readonly ok: true; readonly value: Value } | UnavailableOutcome;

interface WorkBuddyCredential {
  readonly token: string;
  readonly domain: string;
  readonly realm: string;
  readonly uid: string;
  readonly enterpriseId: string;
}

type JsonFetchOutcome =
  | { readonly kind: "ok"; readonly payload: unknown }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "http"; readonly status: number }
  | { readonly kind: "timeout" }
  | { readonly kind: "network" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function unavailableAccount(
  id: CreditsProviderId,
  reason: UnavailableReason,
  detail?: string,
): CreditsAccount {
  return {
    id,
    status: "unavailable",
    reason,
    ...(detail === undefined ? {} : { detail }),
  };
}

function availableAccount(
  id: CreditsProviderId,
  input: {
    readonly remaining: number;
    readonly total: number;
    readonly used: number;
    readonly unit?: string | undefined;
    readonly expiresAt?: string | undefined;
  },
): CreditsAccount {
  return {
    id,
    status: "available",
    remaining: Math.max(0, input.remaining),
    total: Math.max(0, input.total),
    used: Math.max(0, input.used),
    unit: textValue(input.unit) ?? "credits",
    ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
  };
}

function workBuddyIsGlobal(credential: Pick<WorkBuddyCredential, "domain" | "realm">): boolean {
  if (credential.realm.toLowerCase() === "global") return true;
  const domain = credential.domain.toLowerCase();
  return domain === "workbuddy.ai" || domain.endsWith(".workbuddy.ai");
}

function parseWorkBuddyCredential(raw: string): WorkBuddyCredential | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const auth = isRecord(parsed.auth) ? parsed.auth : parsed;
  const account = isRecord(parsed.account) ? parsed.account : parsed;
  const token = textValue(auth.accessToken);
  if (token === undefined || token.length > QODER_TOKEN_MAX_LENGTH || !/^\S+$/.test(token)) {
    return null;
  }
  return {
    token,
    domain: textValue(auth.domain) ?? "",
    realm: textValue(auth.realm) ?? "",
    uid: textValue(account.uid) ?? "",
    enterpriseId: textValue(account.enterpriseId) ?? "",
  };
}

interface PackageUsage {
  readonly remain: number;
  readonly used: number;
  readonly size: number;
}

function packageRemainUsed(pkg: Record<string, unknown>): PackageUsage {
  const cycleSize = numberValue(pkg.CycleCapacitySize) ?? 0;
  if (cycleSize > 0) {
    const cycleUsed = numberValue(pkg.CycleCapacityUsed) ?? 0;
    const cycleRemain = numberValue(pkg.CycleCapacityRemain) ?? 0;
    let remain = Math.min(Math.max(cycleRemain, 0), cycleSize);
    let used = cycleSize - remain;
    if (cycleUsed > used) {
      used = cycleUsed;
      if (cycleSize >= used) remain = cycleSize - used;
    }
    return { remain, used, size: cycleSize };
  }
  const remain = numberValue(pkg.CapacityRemain) ?? 0;
  let used = numberValue(pkg.CapacityUsed) ?? 0;
  const size = numberValue(pkg.CapacitySize) ?? 0;
  if (used === 0 && size > remain) used = size - remain;
  return { remain, used, size };
}

function parseWorkBuddyUsage(payload: unknown): CreditsAccount {
  if (!isRecord(payload)) {
    return unavailableAccount("workBuddy", "requestFailed", "invalid response");
  }
  const code = numberValue(payload.code);
  if (code !== undefined && code !== 0) {
    return unavailableAccount("workBuddy", "requestFailed", `Code ${code}`);
  }
  const dataRoot = isRecord(payload.data) ? payload.data : payload;
  const response = isRecord(dataRoot.Response) ? dataRoot.Response : dataRoot;
  const data = isRecord(response.Data)
    ? response.Data
    : isRecord(response.data)
      ? response.data
      : response;
  const accounts = Array.isArray(data.Accounts) ? data.Accounts.filter(isRecord) : null;
  const totalDosage = numberValue(data.TotalDosage);
  if (accounts === null && totalDosage === undefined) {
    return unavailableAccount("workBuddy", "requestFailed", "invalid response");
  }
  let remaining = 0;
  let used = 0;
  let size = 0;
  for (const pkg of accounts ?? []) {
    const packageUsage = packageRemainUsed(pkg);
    remaining += packageUsage.remain;
    used += packageUsage.used;
    size += packageUsage.size;
  }
  if (size > 0) {
    used = Math.max(used, size - remaining);
  }
  if (totalDosage !== undefined && totalDosage > size) {
    size = totalDosage;
    used = Math.max(used, size - remaining);
  }
  return availableAccount("workBuddy", { remaining, total: size, used, unit: "credits" });
}

function isoTimestamp(value: unknown): string | undefined {
  let milliseconds: number | undefined;
  if (typeof value === "number") {
    milliseconds = value;
  } else if (typeof value === "string") {
    milliseconds = Date.parse(value);
  }
  if (milliseconds === undefined || !Number.isFinite(milliseconds) || milliseconds <= 0) {
    return undefined;
  }
  if (milliseconds < 100_000_000_000) milliseconds *= 1000;
  return Option.match(DateTime.make(milliseconds), {
    onNone: () => undefined,
    onSome: (dateTime) => DateTime.formatIso(dateTime),
  });
}

function parseQoderUsage(payload: unknown): CreditsAccount {
  const root = isRecord(payload) && isRecord(payload.data) ? payload.data : payload;
  if (!isRecord(root)) {
    return unavailableAccount("qoderCn", "requestFailed", "invalid response");
  }
  let remaining = 0;
  let total = 0;
  let used = 0;
  let seen = false;
  let unit: string | undefined;
  const addPool = (pool: unknown, totalKeys: ReadonlyArray<string>) => {
    if (!isRecord(pool) || pool.available === false) return;
    const poolRemaining = numberValue(pool.remaining);
    if (poolRemaining === undefined) return;
    unit ??= textValue(pool.unit);
    let poolTotal: number | undefined;
    for (const key of totalKeys) {
      poolTotal = numberValue(pool[key]);
      if (poolTotal !== undefined) break;
    }
    poolTotal ??= (numberValue(pool.used) ?? 0) + poolRemaining;
    const poolUsed = numberValue(pool.used) ?? Math.max(0, poolTotal - poolRemaining);
    remaining += poolRemaining;
    total += poolTotal;
    used += poolUsed;
    seen = true;
  };
  addPool(root.userQuota, ["total", "cap", "size"]);
  addPool(root.addOnQuota, ["total", "cap", "size"]);
  if (Array.isArray(root.dedicatedResourcePackages)) {
    for (const pool of root.dedicatedResourcePackages) {
      addPool(pool, ["total", "cap", "size"]);
    }
  }
  addPool(root.orgResourcePackage, ["cap", "total", "size"]);
  if (!seen) {
    return unavailableAccount("qoderCn", "requestFailed", "invalid response");
  }
  const topLevelExpiry = isRecord(payload) ? payload.expiresAt : undefined;
  return availableAccount("qoderCn", {
    remaining,
    total,
    used: Math.max(used, total - remaining),
    unit,
    expiresAt: isoTimestamp(root.expiresAt ?? topLevelExpiry),
  });
}

function formatLocalDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function unprotectDpapi(base64: string) {
  const script =
    "$ErrorActionPreference = 'Stop'; " +
    "Add-Type -AssemblyName System.Security; " +
    `$bytes = [Convert]::FromBase64String('${base64}'); ` +
    "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser); " +
    "[Convert]::ToBase64String($plain)";
  return Effect.tryPromise({
    try: () =>
      new Promise<Uint8Array>((resolve, reject) => {
        NodeChildProcess.execFile(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", script],
          { timeout: 10_000, windowsHide: true, maxBuffer: 64 * 1024 },
          (error, stdout) => {
            if (error) {
              reject(error);
              return;
            }
            const encoded = stdout.trim();
            if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
              reject(new Error("invalid DPAPI output"));
              return;
            }
            resolve(new Uint8Array(Buffer.from(encoded, "base64")));
          },
        );
      }),
    catch: () => "dpapi" as const,
  });
}

const decodeJsonUnknown = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

function parseJsonText(text: string): Effect.Effect<unknown, "read-failed"> {
  return Effect.fromOption(decodeJsonUnknown(text), () => "read-failed" as const);
}

function decryptQoderSession(key: Uint8Array, raw: Uint8Array) {
  return Effect.try({
    try: () => {
      const nonce = raw.subarray(3, 15);
      const sealed = raw.subarray(15);
      const decipher = NodeCrypto.createDecipheriv("aes-256-gcm", Buffer.from(key), nonce);
      decipher.setAuthTag(sealed.subarray(sealed.length - 16));
      return Buffer.concat([
        decipher.update(sealed.subarray(0, sealed.length - 16)),
        decipher.final(),
      ]).toString("utf8");
    },
    catch: () => "read-failed" as const,
  });
}

const make = Effect.fn("ProviderCredits.make")(function* () {
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;

  const requestJson = Effect.fn("ProviderCredits.requestJson")(function* (
    request: HttpClientRequest.HttpClientRequest,
  ) {
    const result = yield* Effect.gen(function* () {
      const response = yield* http.execute(request);
      if (response.status === 401 || response.status === 403) {
        return { kind: "unauthorized" as const };
      }
      if (response.status < 200 || response.status >= 300) {
        return { kind: "http" as const, status: response.status };
      }
      return { kind: "ok" as const, payload: yield* response.json };
    }).pipe(Effect.timeoutOption(REQUEST_TIMEOUT), Effect.result);
    if (Result.isFailure(result)) return { kind: "network" as const } satisfies JsonFetchOutcome;
    if (Option.isNone(result.success))
      return { kind: "timeout" as const } satisfies JsonFetchOutcome;
    return result.success.value;
  });

  const workBuddyAuthCandidates = () => {
    const override = textValue(environment.WORKBUDDY_AUTH_FILE);
    if (override !== undefined) return [override];
    const local = textValue(environment.LOCALAPPDATA) ?? path.join(home, "AppData", "Local");
    const xdg = textValue(environment.XDG_DATA_HOME) ?? path.join(home, ".local", "share");
    const authDir = (...segments: ReadonlyArray<string>) =>
      path.join("CodeBuddyExtension", "Data", "Public", "auth", ...segments);
    const newAuthDir = path.join(home, ".workbuddy", "auth");
    return [
      path.join(newAuthDir, "workbuddy-desktop.info"),
      path.join(local, authDir("workbuddy-desktop.info")),
      path.join(newAuthDir, "workbuddy-desktop-ai.info"),
      path.join(local, authDir("workbuddy-desktop-ai.info")),
      path.join(local, authDir("Tencent-Cloud.coding-copilot.info")),
      path.join(home, "Library", "Application Support", authDir("workbuddy-desktop.info")),
      path.join(xdg, authDir("Tencent-Cloud.coding-copilot.info")),
      ...(platform === "linux" ? [path.join(xdg, authDir("workbuddy-desktop.info"))] : []),
      path.join(home, ".config", authDir("workbuddy-desktop.info")),
    ];
  };

  const loadWorkBuddyCredential = Effect.fn("ProviderCredits.loadWorkBuddyCredential")(
    function* () {
      let sawCandidate = false;
      for (const candidate of workBuddyAuthCandidates()) {
        if (!(yield* fs.exists(candidate))) continue;
        sawCandidate = true;
        let raw: string | null = null;
        for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
          const read = yield* fs.readFileString(candidate).pipe(Effect.result);
          if (Result.isSuccess(read)) {
            raw = read.success;
            break;
          }
          if (attempt + 1 < READ_ATTEMPTS) yield* Effect.sleep(READ_RETRY_DELAY);
        }
        if (raw === null) continue;
        const credential = parseWorkBuddyCredential(raw);
        if (credential !== null) {
          return { ok: true, value: credential } satisfies CredentialOutcome<WorkBuddyCredential>;
        }
      }
      return {
        ok: false,
        reason: sawCandidate ? "credentialError" : "notSignedIn",
      } satisfies CredentialOutcome<WorkBuddyCredential>;
    },
  );

  const fetchWorkBuddyAccount = Effect.fn("ProviderCredits.fetchWorkBuddyAccount")(function* () {
    const credential = yield* loadWorkBuddyCredential();
    if (!credential.ok) return unavailableAccount("workBuddy", credential.reason);
    const value = credential.value;
    const isGlobal = workBuddyIsGlobal(value);
    const url = isGlobal
      ? `${WORKBUDDY_BILLING_GLOBAL}${WORKBUDDY_GLOBAL_METER_PATH}`
      : `${WORKBUDDY_BILLING_CN}${WORKBUDDY_METER_PATH}`;
    const nowMs = yield* Clock.currentTimeMillis;
    const now = DateTime.toDateUtc(DateTime.makeUnsafe(nowMs));
    const rangeEnd = DateTime.toDateUtc(DateTime.makeUnsafe(nowMs));
    rangeEnd.setFullYear(rangeEnd.getFullYear() + 101);
    const headers: Record<string, string> = {
      accept: "application/json",
      "content-type": "application/json",
    };
    if (value.uid !== "") headers["X-User-Id"] = value.uid;
    if (value.enterpriseId !== "") {
      headers["X-Enterprise-Id"] = value.enterpriseId;
      headers["X-Tenant-Id"] = value.enterpriseId;
    }
    if (value.domain !== "") headers["X-Domain"] = value.domain;
    const request = HttpClientRequest.post(url).pipe(
      HttpClientRequest.bearerToken(value.token),
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe({
        PageNumber: 1,
        PageSize: 100,
        ProductCode: "p_tcaca",
        Status: [0, 3],
        PackageEndTimeRangeBegin: formatLocalDateTime(now),
        PackageEndTimeRangeEnd: formatLocalDateTime(rangeEnd),
      }),
    );
    const outcome = yield* requestJson(request);
    if (outcome.kind === "unauthorized") return unavailableAccount("workBuddy", "unauthorized");
    if (outcome.kind === "timeout") {
      return unavailableAccount("workBuddy", "requestFailed", "timeout");
    }
    if (outcome.kind === "network")
      return unavailableAccount("workBuddy", "requestFailed", "network");
    if (outcome.kind === "http") {
      return unavailableAccount("workBuddy", "requestFailed", `HTTP ${outcome.status}`);
    }
    return parseWorkBuddyUsage(outcome.payload);
  });

  const listQoderAuthDirs = Effect.gen(function* () {
    const override = textValue(environment.QODER_AUTH_DIR);
    if (override !== undefined) return [override];
    const appdata = textValue(environment.APPDATA) ?? path.join(home, "AppData", "Roaming");
    const names = yield* fs
      .readDirectory(appdata)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    const candidates = names.filter((name) => name.startsWith("com.qodercn.app"));
    const entries = yield* Effect.forEach(candidates, (name) => {
      const directory = path.join(appdata, name);
      return fs.stat(path.join(directory, "auth.v1.dat")).pipe(
        Effect.map((info) => ({
          directory,
          mtime: Option.getOrUndefined(info.mtime)?.getTime() ?? 0,
        })),
        Effect.orElseSucceed(() => null),
      );
    });
    return entries
      .filter(
        (entry): entry is { readonly directory: string; readonly mtime: number } => entry !== null,
      )
      .sort((left, right) => right.mtime - left.mtime)
      .map((entry) => entry.directory);
  });

  const readQoderStoreOnce = Effect.fn("ProviderCredits.readQoderStoreOnce")(function* (
    root: string,
  ) {
    const attempt = yield* Effect.gen(function* () {
      const raw = yield* fs.readFile(path.join(root, "auth.v1.dat"));
      if (raw.length < 3 + 12 + 16) return null;
      if (raw[0] !== 0x76 || raw[1] !== 0x31 || raw[2] !== 0x30) return null;
      const localStateText = yield* fs.readFileString(path.join(root, "Local State"));
      const state = yield* parseJsonText(localStateText);
      if (!isRecord(state) || !isRecord(state.os_crypt)) return null;
      const encryptedKey = textValue(state.os_crypt.encrypted_key);
      if (encryptedKey === undefined) return null;
      const keyBlob = Buffer.from(encryptedKey, "base64");
      if (keyBlob.length <= 5 || keyBlob.subarray(0, 5).toString("utf8") !== "DPAPI") {
        return null;
      }
      const keyPayload = keyBlob.subarray(5).toString("base64");
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(keyPayload)) return null;
      const key = yield* unprotectDpapi(keyPayload);
      if (key.length !== 32) return null;
      const plainText = yield* decryptQoderSession(key, raw);
      const session = yield* parseJsonText(plainText);
      if (!isRecord(session)) return null;
      const token = textValue(session.token);
      if (token === undefined || token.length > QODER_TOKEN_MAX_LENGTH || !/^\S+$/.test(token)) {
        return null;
      }
      return token;
    }).pipe(Effect.result);
    return Result.isSuccess(attempt) ? attempt.success : null;
  });

  const readQoderTokenFromDir = Effect.fn("ProviderCredits.readQoderTokenFromDir")(function* (
    root: string,
  ) {
    for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
      const token = yield* readQoderStoreOnce(root);
      if (token !== null) return token;
      if (attempt + 1 < READ_ATTEMPTS) yield* Effect.sleep(READ_RETRY_DELAY);
    }
    return null;
  });

  const resolveQoderToken = Effect.fn("ProviderCredits.resolveQoderToken")(function* () {
    const envToken = textValue(environment.QODERCN_TOKEN);
    if (
      envToken !== undefined &&
      envToken.length <= QODER_TOKEN_MAX_LENGTH &&
      /^\S+$/.test(envToken)
    ) {
      return { ok: true, value: envToken } satisfies CredentialOutcome<string>;
    }
    if (platform !== "win32") {
      return {
        ok: false,
        reason: "unsupportedPlatform",
      } satisfies CredentialOutcome<string>;
    }
    const directories = yield* listQoderAuthDirs;
    if (directories.length === 0) {
      return { ok: false, reason: "notSignedIn" } satisfies CredentialOutcome<string>;
    }
    for (const directory of directories) {
      const token = yield* readQoderTokenFromDir(directory);
      if (token !== null) return { ok: true, value: token } satisfies CredentialOutcome<string>;
    }
    return { ok: false, reason: "credentialError" } satisfies CredentialOutcome<string>;
  });

  const fetchQoderAccount = Effect.fn("ProviderCredits.fetchQoderAccount")(function* () {
    const credential = yield* resolveQoderToken();
    if (!credential.ok) return unavailableAccount("qoderCn", credential.reason);
    const request = HttpClientRequest.get(`${QODER_CN_API}${QODER_QUOTA_PATH}`).pipe(
      HttpClientRequest.bearerToken(credential.value),
      HttpClientRequest.setHeaders({
        "cosy-clienttype": "10",
        accept: "application/json",
        "accept-language": "zh-CN",
        "user-agent": "Qoder",
      }),
    );
    const outcome = yield* requestJson(request);
    if (outcome.kind === "unauthorized") return unavailableAccount("qoderCn", "unauthorized");
    if (outcome.kind === "timeout")
      return unavailableAccount("qoderCn", "requestFailed", "timeout");
    if (outcome.kind === "network")
      return unavailableAccount("qoderCn", "requestFailed", "network");
    if (outcome.kind === "http") {
      return unavailableAccount("qoderCn", "requestFailed", `HTTP ${outcome.status}`);
    }
    return parseQoderUsage(outcome.payload);
  });

  return ProviderCredits.of({
    snapshot: Effect.gen(function* () {
      const accounts = yield* Effect.all([fetchQoderAccount(), fetchWorkBuddyAccount()], {
        concurrency: 2,
      });
      const checkedAt = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
      return { checkedAt, accounts };
    }).pipe(
      Effect.catchCause(() =>
        Effect.gen(function* () {
          const checkedAt = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
          return {
            checkedAt,
            accounts: [
              unavailableAccount("qoderCn", "requestFailed", "internal error"),
              unavailableAccount("workBuddy", "requestFailed", "internal error"),
            ],
          };
        }),
      ),
    ),
  });
});

export const layer = Layer.effect(ProviderCredits, make());
