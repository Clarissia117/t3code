import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";
import { useRef } from "react";

import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import {
  SettingResetButton,
  SettingsRow,
  SettingsSection,
  useSettingsControlLock,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { cn } from "~/lib/utils";

const DEFAULTS = DEFAULT_UNIFIED_SETTINGS.sshRelay;
const RELAY_FIELDS = [
  "enabled",
  "host",
  "port",
  "user",
  "identityFile",
  "remoteBindHost",
  "remotePort",
] as const;
type RelayField = (typeof RELAY_FIELDS)[number];
const CONNECTION_FIELDS = [
  "host",
  "port",
  "user",
  "identityFile",
  "remoteBindHost",
  "remotePort",
] as const;

const trim = (value: string) => value.trim();
const required = (value: string) => {
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
};
const parsePort = (value: string): string | null => {
  const trimmed = value.trim();
  if (!/^\d+$/u.test(trimmed)) return null;
  const port = Number(trimmed);
  return port >= 1 && port <= 65535 ? String(port) : null;
};

function RelayInput({
  label,
  value,
  mixed,
  scopeKey,
  placeholder,
  disabled,
  mono = false,
  inputMode,
  parse,
  onCommit,
}: {
  label: string;
  value: string;
  mixed: boolean;
  scopeKey: string;
  placeholder: string;
  disabled: boolean;
  mono?: boolean;
  inputMode?: "numeric" | "text" | "url";
  parse: (value: string) => string | null;
  onCommit: (value: string) => void;
}) {
  const edited = useRef(false);
  const displayValue = mixed ? "" : value;

  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <Input
        key={`${scopeKey}:${mixed}:${value}`}
        aria-label={label}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        inputMode={inputMode}
        disabled={disabled}
        font={mono ? "mono" : "default"}
        placeholder={placeholder}
        defaultValue={displayValue}
        onFocus={() => {
          edited.current = false;
        }}
        onChange={() => {
          edited.current = true;
        }}
        onBlur={(event) => {
          const wasEdited = edited.current;
          edited.current = false;
          const next = parse(event.target.value);
          if (next === null) {
            event.target.value = displayValue;
            return;
          }
          if (wasEdited && (mixed || next !== value)) {
            onCommit(next);
            return;
          }
          event.target.value = next;
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </label>
  );
}

export function SshRelaySettings() {
  const setting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const relay = settings.sshRelay;
  const updateSettings = useUpdateScopedSettings();
  const { targets } = useSettingsScope();
  const lock = useSettingsControlLock({
    serverScoped: true,
    settingKeys: ["sshRelay"],
  });
  const scopeKey = targets.map((target) => target.environmentId).join(",");

  const mixedFields = new Set<RelayField>();
  if (targets.length > 1) {
    for (const field of RELAY_FIELDS) {
      const values = targets.map((target) => target.settings.sshRelay[field]);
      if (values.some((value) => value !== values[0])) mixedFields.add(field);
    }
  }
  const enabledMixed = mixedFields.has("enabled");
  const connectionMixed = CONNECTION_FIELDS.some((field) => mixedFields.has(field));
  const enabledDirty = enabledMixed || relay.enabled !== DEFAULTS.enabled;
  const connectionDirty =
    connectionMixed || CONNECTION_FIELDS.some((field) => relay[field] !== DEFAULTS[field]);
  const disabled = !lock.writable;
  const mixedPlaceholder = gt`Mixed`;

  const fieldMixed = (field: (typeof CONNECTION_FIELDS)[number]) => mixedFields.has(field);

  return (
    <SettingsSection id="ssh-relay-section" title={gt`SSH relay`}>
      <SettingsRow
        serverScoped
        settingKeys={["sshRelay"]}
        settingField="enabled"
        mixed={enabledMixed}
        {...setting("ssh-relay")}
        description={gt`Keep this computer reachable from a remote server through an SSH reverse tunnel. The tunnel reconnects automatically when the connection drops.`}
        resetAction={
          !disabled && enabledDirty ? (
            <SettingResetButton
              ariaLabel={gt`Reset SSH relay to default`}
              onClick={() => updateSettings({ sshRelay: { enabled: DEFAULTS.enabled } })}
            />
          ) : null
        }
        control={
          <Switch
            checked={enabledMixed ? false : relay.enabled}
            mixed={enabledMixed}
            disabled={disabled}
            onCheckedChange={(checked) =>
              updateSettings({ sshRelay: { enabled: Boolean(checked) } })
            }
            aria-label={gt`SSH relay`}
          />
        }
      />
      <SettingsRow
        serverScoped
        settingKeys={["sshRelay"]}
        settingField={[...CONNECTION_FIELDS]}
        mixed={connectionMixed}
        {...setting("ssh-relay-connection")}
        description={gt`The tunnel connects to this SSH server and publishes this computer's local port on the remote bind address.`}
        resetAction={
          !disabled && connectionDirty ? (
            <SettingResetButton
              ariaLabel={gt`Reset SSH relay connection to default`}
              onClick={() =>
                updateSettings({
                  sshRelay: {
                    host: DEFAULTS.host,
                    port: DEFAULTS.port,
                    user: DEFAULTS.user,
                    identityFile: DEFAULTS.identityFile,
                    remoteBindHost: DEFAULTS.remoteBindHost,
                    remotePort: DEFAULTS.remotePort,
                  },
                })
              }
            />
          ) : null
        }
      >
        <div
          className={cn(
            "grid max-w-2xl gap-3 pb-3.5 pt-3 sm:grid-cols-2",
            disabled && "opacity-50",
          )}
        >
          <RelayInput
            label={gt`SSH host`}
            value={relay.host}
            mixed={fieldMixed("host")}
            scopeKey={scopeKey}
            placeholder={fieldMixed("host") ? mixedPlaceholder : DEFAULTS.host}
            disabled={disabled}
            mono
            parse={required}
            onCommit={(host) => updateSettings({ sshRelay: { host } })}
          />
          <RelayInput
            label={gt`SSH port`}
            value={String(relay.port)}
            mixed={fieldMixed("port")}
            scopeKey={scopeKey}
            placeholder={fieldMixed("port") ? mixedPlaceholder : String(DEFAULTS.port)}
            disabled={disabled}
            mono
            inputMode="numeric"
            parse={parsePort}
            onCommit={(port) => updateSettings({ sshRelay: { port: Number(port) } })}
          />
          <RelayInput
            label={gt`SSH user`}
            value={relay.user}
            mixed={fieldMixed("user")}
            scopeKey={scopeKey}
            placeholder={fieldMixed("user") ? mixedPlaceholder : DEFAULTS.user}
            disabled={disabled}
            mono
            parse={trim}
            onCommit={(user) => updateSettings({ sshRelay: { user } })}
          />
          <RelayInput
            label={gt`Identity file`}
            value={relay.identityFile}
            mixed={fieldMixed("identityFile")}
            scopeKey={scopeKey}
            placeholder={fieldMixed("identityFile") ? mixedPlaceholder : DEFAULTS.identityFile}
            disabled={disabled}
            mono
            parse={trim}
            onCommit={(identityFile) => updateSettings({ sshRelay: { identityFile } })}
          />
          <RelayInput
            label={gt`Remote bind address`}
            value={relay.remoteBindHost}
            mixed={fieldMixed("remoteBindHost")}
            scopeKey={scopeKey}
            placeholder={fieldMixed("remoteBindHost") ? mixedPlaceholder : DEFAULTS.remoteBindHost}
            disabled={disabled}
            mono
            parse={required}
            onCommit={(remoteBindHost) => updateSettings({ sshRelay: { remoteBindHost } })}
          />
          <RelayInput
            label={gt`Remote port`}
            value={String(relay.remotePort)}
            mixed={fieldMixed("remotePort")}
            scopeKey={scopeKey}
            placeholder={fieldMixed("remotePort") ? mixedPlaceholder : String(DEFAULTS.remotePort)}
            disabled={disabled}
            mono
            inputMode="numeric"
            parse={parsePort}
            onCommit={(remotePort) =>
              updateSettings({ sshRelay: { remotePort: Number(remotePort) } })
            }
          />
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}
