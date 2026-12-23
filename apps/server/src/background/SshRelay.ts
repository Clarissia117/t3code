// oxlint-disable effecttsgo/node-builtin-import -- pure synchronous helpers resolve bundled paths without an Effect context.
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { SshRelaySettings } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { windowsSystem32Path } from "@t3tools/shared/windowsSystem";

import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";
import * as Settings from "../serverSettings.ts";

const INITIAL_RETRY_DELAY_MS = 5_000;
const MAX_RETRY_DELAY_MS = 30_000;
// A tunnel that stayed up this long resets the reconnect backoff.
const HEALTHY_UPTIME_MS = 30_000;
const STDERR_TAIL_CHARS = 2_000;

export interface SshRelayTarget {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly identityFile: string | null;
  readonly remoteBindHost: string;
  readonly remotePort: number;
  readonly localPort: number;
}

export type SshRelayDecision =
  | { readonly _tag: "Off" }
  | { readonly _tag: "Invalid"; readonly reason: string }
  | { readonly _tag: "Run"; readonly target: SshRelayTarget };

export function resolveSshRelayCommand(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  exists: (path: string) => boolean = NodeFS.existsSync,
): string {
  if (platform !== "win32") return "ssh";
  const bundledOpenSsh = windowsSystem32Path(env, String.raw`OpenSSH\ssh.exe`);
  return exists(bundledOpenSsh) ? bundledOpenSsh : "ssh.exe";
}

export function resolveSshRelayIdentityFile(
  identityFile: string,
  homeDirectory: string,
): string | null {
  const trimmed = identityFile.trim();
  if (trimmed.length === 0) return null;
  if (trimmed === "~") return homeDirectory;
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    const rest = trimmed.slice(2);
    return rest.length === 0 ? homeDirectory : NodePath.join(homeDirectory, rest);
  }
  return trimmed;
}

export function sshRelayConfigProblem(
  settings: SshRelaySettings,
  localPort: number,
): string | null {
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) {
    return `local port ${localPort} is out of range`;
  }
  if (!Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535) {
    return `ssh port ${settings.port} is out of range`;
  }
  if (
    !Number.isInteger(settings.remotePort) ||
    settings.remotePort < 1 ||
    settings.remotePort > 65535
  ) {
    return `remote port ${settings.remotePort} is out of range`;
  }
  const host = settings.host.trim();
  if (host.length === 0) return "ssh host is required";
  if (/[\s@]/u.test(host) || host.startsWith("-")) return "ssh host is invalid";
  const user = settings.user.trim();
  if (user.length > 0 && (/[\s@:]/u.test(user) || user.startsWith("-"))) {
    return "ssh user is invalid";
  }
  const bindHost = settings.remoteBindHost.trim();
  if (bindHost.length === 0 || /\s/u.test(bindHost) || bindHost.startsWith("-")) {
    return "remote bind address is invalid";
  }
  return null;
}

function formatBindHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

export function planSshRelay(input: {
  readonly settings: SshRelaySettings;
  readonly localPort: number;
  readonly homeDirectory: string;
}): SshRelayDecision {
  const { settings } = input;
  if (!settings.enabled) return { _tag: "Off" };
  const problem = sshRelayConfigProblem(settings, input.localPort);
  if (problem !== null) return { _tag: "Invalid", reason: problem };
  return {
    _tag: "Run",
    target: {
      host: settings.host.trim(),
      port: settings.port,
      user: settings.user.trim(),
      identityFile: resolveSshRelayIdentityFile(settings.identityFile, input.homeDirectory),
      remoteBindHost: settings.remoteBindHost.trim(),
      remotePort: settings.remotePort,
      localPort: input.localPort,
    },
  };
}

export function buildSshRelayArgs(target: SshRelayTarget): Array<string> {
  const destination = target.user.length > 0 ? `${target.user}@${target.host}` : target.host;
  return [
    "-o",
    "BatchMode=yes",
    "-o",
    "IdentitiesOnly=yes",
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    "ConnectTimeout=10",
    "-o",
    "ServerAliveInterval=30",
    "-o",
    "ServerAliveCountMax=3",
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "ControlMaster=no",
    "-o",
    "ControlPath=none",
    "-o",
    "ControlPersist=no",
    ...(target.identityFile === null ? [] : ["-i", target.identityFile]),
    "-N",
    "-T",
    "-R",
    `${formatBindHost(target.remoteBindHost)}:${target.remotePort}:127.0.0.1:${target.localPort}`,
    "-p",
    String(target.port),
    "--",
    destination,
  ];
}

function sshRelayDecisionKey(decision: SshRelayDecision): string {
  switch (decision._tag) {
    case "Off":
      return "off";
    case "Invalid":
      return `invalid:${decision.reason}`;
    case "Run": {
      const target = decision.target;
      return JSON.stringify([
        target.host,
        target.port,
        target.user,
        target.identityFile,
        target.remoteBindHost,
        target.remotePort,
        target.localPort,
      ]);
    }
  }
}

function relayTargetLogFields(target: SshRelayTarget) {
  return {
    host: target.host,
    port: target.port,
    user: target.user,
    remoteBindHost: target.remoteBindHost,
    remotePort: target.remotePort,
    localPort: target.localPort,
  };
}

export interface SshRelayRetryState {
  readonly failures: number;
  readonly retryInMs: number;
}

export function sshRelayRetryState(
  previousFailures: number,
  healthyUptime: boolean,
): SshRelayRetryState {
  const failures = healthyUptime ? 0 : previousFailures + 1;
  const attempt = healthyUptime ? 1 : failures;
  const exponent = Math.min(Math.max(0, attempt - 1), 10);
  const retryInMs = Math.min(INITIAL_RETRY_DELAY_MS * 2 ** exponent, MAX_RETRY_DELAY_MS);
  return { failures, retryInMs };
}

const runSshRelayOnce = Effect.fn("SshRelay.runOnce")(function* (input: {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly target: SshRelayTarget;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const startedAt = yield* Clock.currentTimeMillis;
  const stderrTail = yield* Ref.make("");
  const child = yield* spawner.spawn(
    ChildProcess.make(input.command, input.args, {
      detached: false,
      shell: false,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
      forceKillAfter: "2 seconds",
    }),
  );
  yield* Effect.addFinalizer(() => child.kill().pipe(Effect.ignore));
  const stderrDrain = yield* child.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((chunk) =>
      Ref.update(stderrTail, (tail) => (tail + chunk).slice(-STDERR_TAIL_CHARS)),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );
  const pid = Number(child.pid);
  yield* Effect.logInfo("ssh-relay started", {
    pid,
    ...relayTargetLogFields(input.target),
  });
  const exitCode = Number(yield* child.exitCode);
  yield* Fiber.join(stderrDrain);
  const uptimeMs = Math.max(0, (yield* Clock.currentTimeMillis) - startedAt);
  const stderr = (yield* Ref.get(stderrTail)).trim();
  return { _tag: "Exited" as const, pid, exitCode, uptimeMs, stderr };
}, Effect.scoped);

export const runSshRelayTunnel = Effect.fn("SshRelay.tunnel")(function* (input: {
  readonly command: string;
  readonly target: SshRelayTarget;
}) {
  const args = buildSshRelayArgs(input.target);
  const failures = yield* Ref.make(0);
  return yield* Effect.forever(
    Effect.gen(function* () {
      const attempt = yield* runSshRelayOnce({
        command: input.command,
        args,
        target: input.target,
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning("ssh-relay could not start ssh", {
            command: input.command,
            ...relayTargetLogFields(input.target),
            message: error instanceof Error ? error.message : String(error),
          }).pipe(Effect.as({ _tag: "SpawnFailed" as const })),
        ),
      );
      const retry = sshRelayRetryState(
        yield* Ref.get(failures),
        attempt._tag === "Exited" && attempt.uptimeMs >= HEALTHY_UPTIME_MS,
      );
      yield* Ref.set(failures, retry.failures);
      if (attempt._tag === "Exited") {
        yield* Effect.logWarning("ssh-relay disconnected; reconnecting", {
          command: input.command,
          ...relayTargetLogFields(input.target),
          pid: attempt.pid,
          exitCode: attempt.exitCode,
          uptimeMs: attempt.uptimeMs,
          stderr: attempt.stderr,
          retryInMs: retry.retryInMs,
        });
      } else {
        yield* Effect.logWarning("ssh-relay reconnecting", {
          ...relayTargetLogFields(input.target),
          failures: retry.failures,
          retryInMs: retry.retryInMs,
        });
      }
      yield* Effect.sleep(Duration.millis(retry.retryInMs));
    }),
  );
});

export interface SshRelayRuntimeInput {
  readonly settings: Stream.Stream<SshRelaySettings>;
  readonly localPort: number;
  readonly homeDirectory: string;
  readonly command: string;
}

export const runSshRelay = (
  input: SshRelayRuntimeInput,
): Effect.Effect<void, never, ChildProcessSpawner.ChildProcessSpawner> =>
  input.settings.pipe(
    Stream.map((settings) =>
      planSshRelay({
        settings,
        localPort: input.localPort,
        homeDirectory: input.homeDirectory,
      }),
    ),
    Stream.changesWith((left, right) => sshRelayDecisionKey(left) === sshRelayDecisionKey(right)),
    Stream.switchMap((decision) => {
      switch (decision._tag) {
        case "Off":
          return Stream.empty;
        case "Invalid":
          return Stream.fromEffect(
            Effect.logWarning("ssh-relay is off because its settings are invalid", {
              reason: decision.reason,
            }),
          );
        case "Run":
          return Stream.fromEffect(
            runSshRelayTunnel({ command: input.command, target: decision.target }),
          );
      }
    }),
    Stream.runDrain,
  );

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    // Only the desktop app owns the user's machine-to-machine relay; dev and web servers stay off.
    if (config.mode !== "desktop") return;
    const settings = yield* Settings.ServerSettingsService;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const platform = yield* HostProcess.Platform;
    const env = yield* HostProcess.Environment;
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const command = resolveSshRelayCommand(platform, env);
    const relaySettings = Stream.unwrap(
      Effect.gen(function* () {
        const changes = yield* settings.subscribeChanges;
        const current = yield* settings.getSettings.pipe(
          Effect.map((value) => value.sshRelay),
          Effect.catch((cause) =>
            Effect.logWarning("ssh-relay could not read settings", { cause }).pipe(
              Effect.as(undefined),
            ),
          ),
        );
        const updates = Stream.map(changes, (value) => value.sshRelay);
        return current === undefined ? updates : Stream.concat(Stream.succeed(current), updates);
      }),
    );

    yield* forkParked(
      runSshRelay({
        settings: relaySettings,
        localPort: config.port,
        homeDirectory,
        command,
      }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.catchCause((cause) => Effect.logWarning("ssh-relay stopped", { cause })),
      ),
    );
  }),
);
