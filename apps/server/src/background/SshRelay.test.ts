// oxlint-disable effecttsgo/node-builtin-import -- tests compare resolved identity paths with the host path module.
import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_SSH_RELAY_SETTINGS, type SshRelaySettings } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as NodePath from "node:path";

import * as SshRelay from "./SshRelay.ts";

const settingsWith = (overrides: Partial<SshRelaySettings> = {}): SshRelaySettings => ({
  ...DEFAULT_SSH_RELAY_SETTINGS,
  ...overrides,
});

const defaultTarget = (): SshRelay.SshRelayTarget => ({
  host: "47.98.193.34",
  port: 22,
  user: "root",
  identityFile: "/home/u/.ssh/t3_relay_ed25519",
  remoteBindHost: "127.0.0.1",
  remotePort: 13773,
  localPort: 3773,
});

describe("SSH relay command and paths", () => {
  it("uses the bundled Windows OpenSSH client only when it exists", () => {
    const checked: Array<string> = [];
    expect(
      SshRelay.resolveSshRelayCommand("darwin", {}, () => {
        throw new Error("unexpected filesystem probe");
      }),
    ).toBe("ssh");
    expect(SshRelay.resolveSshRelayCommand("linux", {})).toBe("ssh");
    expect(
      SshRelay.resolveSshRelayCommand("win32", { SystemRoot: "C:\\Windows" }, (path) => {
        checked.push(path);
        return true;
      }),
    ).toBe("C:\\Windows\\System32\\OpenSSH\\ssh.exe");
    expect(checked).toEqual(["C:\\Windows\\System32\\OpenSSH\\ssh.exe"]);
    expect(SshRelay.resolveSshRelayCommand("win32", { windir: "D:\\Win" }, () => false)).toBe(
      "ssh.exe",
    );
    expect(
      SshRelay.resolveSshRelayCommand(
        "win32",
        {},
        (path) => path === "C:\\Windows\\System32\\OpenSSH\\ssh.exe",
      ),
    ).toBe("C:\\Windows\\System32\\OpenSSH\\ssh.exe");
  });

  it("expands home-relative identity files and leaves other paths alone", () => {
    expect(SshRelay.resolveSshRelayIdentityFile("", "/home/u")).toBeNull();
    expect(SshRelay.resolveSshRelayIdentityFile("   ", "/home/u")).toBeNull();
    expect(SshRelay.resolveSshRelayIdentityFile("~", "/home/u")).toBe("/home/u");
    expect(SshRelay.resolveSshRelayIdentityFile("~/", "/home/u")).toBe("/home/u");
    expect(SshRelay.resolveSshRelayIdentityFile("~/.ssh/t3_relay_ed25519", "/home/u")).toBe(
      NodePath.join("/home/u", ".ssh/t3_relay_ed25519"),
    );
    expect(SshRelay.resolveSshRelayIdentityFile("~\\keys\\relay", "/home/u")).toBe(
      NodePath.join("/home/u", "keys\\relay"),
    );
    expect(SshRelay.resolveSshRelayIdentityFile(" /keys/id ", "/home/u")).toBe("/keys/id");
    expect(SshRelay.resolveSshRelayIdentityFile("~other", "/home/u")).toBe("~other");
  });
});

describe("SSH relay planning", () => {
  it("builds the reverse tunnel arguments with the expected defaults", () => {
    expect(SshRelay.buildSshRelayArgs(defaultTarget())).toEqual([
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
      "-i",
      "/home/u/.ssh/t3_relay_ed25519",
      "-N",
      "-T",
      "-R",
      "127.0.0.1:13773:127.0.0.1:3773",
      "-p",
      "22",
      "--",
      "root@47.98.193.34",
    ]);
  });

  it("omits the identity file for an empty key, allows an empty user, and brackets IPv6 binds", () => {
    const args = SshRelay.buildSshRelayArgs({
      host: "relay.example.test",
      port: 2222,
      user: "",
      identityFile: null,
      remoteBindHost: "::1",
      remotePort: 2200,
      localPort: 3773,
    });
    expect(args).not.toContain("-i");
    expect(args.slice(-6)).toEqual([
      "-R",
      "[::1]:2200:127.0.0.1:3773",
      "-p",
      "2222",
      "--",
      "relay.example.test",
    ]);

    const alreadyBracketed = SshRelay.buildSshRelayArgs({
      ...defaultTarget(),
      remoteBindHost: "[::1]",
    });
    expect(alreadyBracketed).toContain("[::1]:13773:127.0.0.1:3773");
  });

  it("turns the default settings into a runnable target and trims its fields", () => {
    expect(
      SshRelay.planSshRelay({
        settings: DEFAULT_SSH_RELAY_SETTINGS,
        localPort: 3773,
        homeDirectory: "/home/u",
      }),
    ).toEqual({
      _tag: "Run",
      target: {
        ...defaultTarget(),
        identityFile: NodePath.join("/home/u", ".ssh/t3_relay_ed25519"),
      },
    });

    expect(
      SshRelay.planSshRelay({
        settings: settingsWith({
          host: " relay.example.test ",
          user: " relay ",
          remoteBindHost: " 0.0.0.0 ",
          identityFile: "  ",
          remotePort: 2200,
        }),
        localPort: 4000,
        homeDirectory: "/home/u",
      }),
    ).toEqual({
      _tag: "Run",
      target: {
        host: "relay.example.test",
        port: 22,
        user: "relay",
        identityFile: null,
        remoteBindHost: "0.0.0.0",
        remotePort: 2200,
        localPort: 4000,
      },
    });
  });

  it("stays off when disabled even with invalid fields and explains invalid settings", () => {
    expect(
      SshRelay.planSshRelay({
        settings: settingsWith({ enabled: false, host: "bad host", remotePort: 0 }),
        localPort: 3773,
        homeDirectory: "/home/u",
      }),
    ).toEqual({ _tag: "Off" });

    expect(
      SshRelay.planSshRelay({
        settings: settingsWith({ host: "bad host" }),
        localPort: 3773,
        homeDirectory: "/home/u",
      }),
    ).toEqual({ _tag: "Invalid", reason: "ssh host is invalid" });

    expect(
      SshRelay.planSshRelay({
        settings: DEFAULT_SSH_RELAY_SETTINGS,
        localPort: 0,
        homeDirectory: "/home/u",
      }),
    ).toEqual({ _tag: "Invalid", reason: "local port 0 is out of range" });

    expect(
      SshRelay.planSshRelay({
        settings: DEFAULT_SSH_RELAY_SETTINGS,
        localPort: 70000,
        homeDirectory: "/home/u",
      }),
    ).toEqual({ _tag: "Invalid", reason: "local port 70000 is out of range" });
  });

  it("validates ports, host, user, and bind address", () => {
    const problem = (overrides: Partial<SshRelaySettings>, localPort = 3773) =>
      SshRelay.sshRelayConfigProblem(settingsWith(overrides), localPort);

    expect(problem({})).toBeNull();
    expect(problem({ user: "", identityFile: "" })).toBeNull();
    expect(problem({ remoteBindHost: "::1" })).toBeNull();
    expect(problem({ port: 0 })).toBe("ssh port 0 is out of range");
    expect(problem({ port: 65536 })).toBe("ssh port 65536 is out of range");
    expect(problem({ port: 2222.5 })).toBe("ssh port 2222.5 is out of range");
    expect(problem({ remotePort: 0 })).toBe("remote port 0 is out of range");
    expect(problem({ remotePort: 70000 })).toBe("remote port 70000 is out of range");
    expect(problem({ host: "  " })).toBe("ssh host is required");
    expect(problem({ host: "bad host" })).toBe("ssh host is invalid");
    expect(problem({ host: "user@host" })).toBe("ssh host is invalid");
    expect(problem({ host: "-oProxyCommand=x" })).toBe("ssh host is invalid");
    expect(problem({ user: "bad user" })).toBe("ssh user is invalid");
    expect(problem({ user: "user@host" })).toBe("ssh user is invalid");
    expect(problem({ user: "user:host" })).toBe("ssh user is invalid");
    expect(problem({ user: "-o" })).toBe("ssh user is invalid");
    expect(problem({ remoteBindHost: " " })).toBe("remote bind address is invalid");
    expect(problem({ remoteBindHost: "bad host" })).toBe("remote bind address is invalid");
    expect(problem({ remoteBindHost: "-o" })).toBe("remote bind address is invalid");
  });

  it("backs off retries up to the cap and resets after a healthy connection", () => {
    expect(SshRelay.sshRelayRetryState(0, false)).toEqual({ failures: 1, retryInMs: 5000 });
    expect(SshRelay.sshRelayRetryState(1, false)).toEqual({ failures: 2, retryInMs: 10000 });
    expect(SshRelay.sshRelayRetryState(2, false)).toEqual({ failures: 3, retryInMs: 20000 });
    expect(SshRelay.sshRelayRetryState(3, false)).toEqual({ failures: 4, retryInMs: 30000 });
    expect(SshRelay.sshRelayRetryState(4, false)).toEqual({ failures: 5, retryInMs: 30000 });
    expect(SshRelay.sshRelayRetryState(5, true)).toEqual({ failures: 0, retryInMs: 5000 });
  });
});

interface SpawnedRelay {
  readonly pid: number;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly options: ChildProcess.CommandOptions | undefined;
  readonly exit: Deferred.Deferred<ChildProcessSpawner.ExitCode>;
  readonly stderr: Queue.Queue<Uint8Array, Cause.Done>;
  exited: boolean;
  killed: boolean;
}

const makeFixture = Effect.fnUntraced(function* (
  options: { readonly failSpawn?: (attempt: number) => boolean } = {},
) {
  const spawned: Array<SpawnedRelay> = [];
  const started = yield* Queue.unbounded<number>();
  const killed = yield* Queue.unbounded<number>();
  let attempts = 0;

  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (!ChildProcess.isStandardCommand(command)) {
        return yield* Effect.die("Expected a standard command");
      }
      const attempt = attempts;
      attempts += 1;
      if (options.failSpawn?.(attempt) === true) {
        return yield* PlatformError.systemError({
          _tag: "NotFound",
          module: "ChildProcess",
          method: "spawn",
          description: "ssh not found",
        });
      }
      const pid = 1000 + spawned.length;
      const exit = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
      const stderr = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      const record: SpawnedRelay = {
        pid,
        command: command.command,
        args: command.args.map(String),
        options: command.options,
        exit,
        stderr,
        exited: false,
        killed: false,
      };
      const handle = ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(pid),
        exitCode: Deferred.await(exit),
        exitStatus: Effect.map(Deferred.await(exit), (code) => ({ _tag: "Exited" as const, code })),
        isRunning: Effect.sync(() => !record.exited),
        kill: () =>
          Effect.gen(function* () {
            if (record.exited) return;
            record.exited = true;
            record.killed = true;
            yield* Queue.offer(killed, pid).pipe(Effect.ignore);
            yield* Queue.end(stderr).pipe(Effect.ignore);
            yield* Deferred.succeed(exit, ChildProcessSpawner.ExitCode(143)).pipe(Effect.ignore);
          }),
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.empty,
        stderr: Stream.fromQueue(stderr),
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
      spawned.push(record);
      yield* Queue.offer(started, pid);
      return handle;
    }),
  );

  const disconnect = (pid: number, code = 255, stderrText?: string) =>
    Effect.gen(function* () {
      const record = spawned.find((candidate) => candidate.pid === pid);
      if (record === undefined) return yield* Effect.die(`Unknown pid ${pid}`);
      if (stderrText !== undefined) {
        yield* Queue.offer(record.stderr, new TextEncoder().encode(stderrText));
      }
      record.exited = true;
      yield* Queue.end(record.stderr).pipe(Effect.ignore);
      yield* Deferred.succeed(record.exit, ChildProcessSpawner.ExitCode(code)).pipe(Effect.ignore);
    });

  return { spawner, spawned, started, killed, disconnect };
});

interface LogEntry {
  readonly level: string;
  readonly message: unknown;
}

const withLogs = <A, E, R>(
  body: (collector: {
    readonly logs: Array<LogEntry>;
    readonly events: Queue.Queue<string>;
  }) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const logs: Array<LogEntry> = [];
    const events = yield* Queue.unbounded<string>();
    const logger = Logger.make(({ logLevel, message }) => {
      logs.push({ level: logLevel, message });
      if (Array.isArray(message) && typeof message[0] === "string") {
        Queue.offerUnsafe(events, message[0]);
      }
    });
    return yield* body({ logs, events }).pipe(
      Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
    );
  });

const logFields = (logs: ReadonlyArray<LogEntry>, event: string): Array<Record<string, unknown>> =>
  logs.flatMap(({ message }) =>
    Array.isArray(message) && message[0] === event
      ? [(message[1] ?? {}) as Record<string, unknown>]
      : [],
  );

describe("SSH relay tunnel", () => {
  it.effect("reconnects with backoff after disconnects and resets it after a healthy uptime", () =>
    withLogs(({ logs, events }) =>
      Effect.gen(function* () {
        const fixture = yield* makeFixture();
        const target = defaultTarget();
        const fiber = yield* SshRelay.runSshRelayTunnel({ command: "ssh-test", target }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fixture.spawner),
          Effect.forkScoped,
        );
        expect(yield* Queue.take(fixture.started)).toBe(1000);
        expect(yield* Queue.take(events)).toBe("ssh-relay started");
        expect(fixture.spawned[0]).toMatchObject({
          command: "ssh-test",
          args: SshRelay.buildSshRelayArgs(target),
        });
        expect(fixture.spawned[0]!.options).toMatchObject({
          detached: false,
          shell: false,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "pipe",
        });

        yield* fixture.disconnect(1000, 255, "Connection reset by peer\n");
        expect(yield* Queue.take(events)).toBe("ssh-relay disconnected; reconnecting");
        yield* TestClock.adjust("5 seconds");
        expect(yield* Queue.take(fixture.started)).toBe(1001);
        expect(yield* Queue.take(events)).toBe("ssh-relay started");

        yield* fixture.disconnect(1001, 255);
        expect(yield* Queue.take(events)).toBe("ssh-relay disconnected; reconnecting");
        yield* TestClock.adjust("10 seconds");
        expect(yield* Queue.take(fixture.started)).toBe(1002);
        expect(yield* Queue.take(events)).toBe("ssh-relay started");

        yield* TestClock.adjust("30 seconds");
        yield* fixture.disconnect(1002, 255);
        expect(yield* Queue.take(events)).toBe("ssh-relay disconnected; reconnecting");
        yield* TestClock.adjust("5 seconds");
        expect(yield* Queue.take(fixture.started)).toBe(1003);
        expect(yield* Queue.take(events)).toBe("ssh-relay started");

        const disconnectLogs = logFields(logs, "ssh-relay disconnected; reconnecting");
        expect(disconnectLogs).toHaveLength(3);
        expect(disconnectLogs[0]).toMatchObject({
          pid: 1000,
          exitCode: 255,
          stderr: "Connection reset by peer",
          retryInMs: 5000,
        });
        expect(disconnectLogs[1]).toMatchObject({ pid: 1001, exitCode: 255, retryInMs: 10000 });
        expect(disconnectLogs[2]).toMatchObject({ pid: 1002, exitCode: 255, retryInMs: 5000 });

        yield* Fiber.interrupt(fiber);
        expect(fixture.spawned[3]!.killed).toBe(true);
        expect(yield* Queue.take(fixture.killed)).toBe(1003);
      }),
    ),
  );

  it.effect("keeps retrying with a fresh command when ssh cannot be spawned", () =>
    withLogs(({ logs, events }) =>
      Effect.gen(function* () {
        const fixture = yield* makeFixture({ failSpawn: (attempt) => attempt === 0 });
        const fiber = yield* SshRelay.runSshRelayTunnel({
          command: "ssh-missing",
          target: defaultTarget(),
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fixture.spawner),
          Effect.forkScoped,
        );
        expect(yield* Queue.take(events)).toBe("ssh-relay could not start ssh");
        expect(yield* Queue.take(events)).toBe("ssh-relay reconnecting");
        yield* TestClock.adjust("5 seconds");
        expect(yield* Queue.take(fixture.started)).toBe(1000);
        expect(yield* Queue.take(events)).toBe("ssh-relay started");
        expect(fixture.spawned[0]!.command).toBe("ssh-missing");
        expect(logFields(logs, "ssh-relay could not start ssh")).toHaveLength(1);
        expect(logFields(logs, "ssh-relay reconnecting")[0]).toMatchObject({
          failures: 1,
          retryInMs: 5000,
        });
        yield* Fiber.interrupt(fiber);
        expect(yield* Queue.take(fixture.killed)).toBe(1000);
      }),
    ),
  );
});

describe("SSH relay settings runtime", () => {
  const startRelay = (fixture: Effect.Success<ReturnType<typeof makeFixture>>) =>
    Effect.gen(function* () {
      const settings = yield* Queue.unbounded<SshRelaySettings>();
      yield* SshRelay.runSshRelay({
        settings: Stream.fromQueue(settings),
        localPort: 3773,
        homeDirectory: "/home/relay",
        command: "/fake/ssh",
      }).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fixture.spawner),
        Effect.forkScoped,
      );
      return settings;
    });

  it.effect(
    "starts once for equivalent settings, restarts on target changes, and stops when disabled",
    () =>
      Effect.gen(function* () {
        const fixture = yield* makeFixture();
        const settings = yield* startRelay(fixture);
        const base = settingsWith({ host: "relay.example.test" });
        const expectedTarget: SshRelay.SshRelayTarget = {
          host: "relay.example.test",
          port: 22,
          user: "root",
          identityFile: NodePath.join("/home/relay", ".ssh/t3_relay_ed25519"),
          remoteBindHost: "127.0.0.1",
          remotePort: 13773,
          localPort: 3773,
        };

        yield* Queue.offer(settings, base);
        expect(yield* Queue.take(fixture.started)).toBe(1000);
        expect(fixture.spawned[0]).toMatchObject({
          command: "/fake/ssh",
          args: SshRelay.buildSshRelayArgs(expectedTarget),
        });

        yield* Queue.offer(settings, {
          ...base,
          host: "  relay.example.test  ",
          user: " root ",
        });
        yield* Queue.offer(settings, { ...base, remotePort: 13774 });
        expect(yield* Queue.take(fixture.started)).toBe(1001);
        expect(yield* Queue.take(fixture.killed)).toBe(1000);
        expect(fixture.spawned[1]!.args).toContain("127.0.0.1:13774:127.0.0.1:3773");

        yield* Queue.offer(settings, { ...base, enabled: false });
        expect(yield* Queue.take(fixture.killed)).toBe(1001);
        expect(fixture.spawned).toHaveLength(2);
      }),
  );

  it.effect("does not spawn for disabled or invalid settings and resumes once valid", () =>
    Effect.gen(function* () {
      const fixture = yield* makeFixture();
      const settings = yield* startRelay(fixture);
      const valid = settingsWith({ host: "relay.example.test", remotePort: 2222 });

      yield* Queue.offer(settings, settingsWith({ enabled: false }));
      yield* Queue.offer(settings, settingsWith({ host: "bad host" }));
      yield* Queue.offer(settings, settingsWith({ port: 0 }));
      yield* Queue.offer(settings, valid);
      expect(yield* Queue.take(fixture.started)).toBe(1000);
      expect(fixture.spawned).toHaveLength(1);
      expect(fixture.spawned[0]!.args).toContain("127.0.0.1:2222:127.0.0.1:3773");

      yield* Queue.offer(settings, { ...valid, remotePort: 70000 });
      expect(yield* Queue.take(fixture.killed)).toBe(1000);
      expect(fixture.spawned).toHaveLength(1);

      yield* Queue.offer(settings, valid);
      expect(yield* Queue.take(fixture.started)).toBe(1001);
      expect(fixture.spawned[1]!.args).toContain("127.0.0.1:2222:127.0.0.1:3773");
    }),
  );
});
