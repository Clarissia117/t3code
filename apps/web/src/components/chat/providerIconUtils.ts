import type { ProviderDriverKind } from "@t3tools/contracts";
import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";

export type ModelEsque = {
  slug: string;
  name: string;
  shortName?: string | undefined;
  subProvider?: string | undefined;
  aliases?: ReadonlyArray<string> | undefined;
  isDefault?: boolean | undefined;
  badge?: "new" | undefined;
  isLegacy?: boolean | undefined;
  isUnavailable?: boolean | undefined;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripLeadingQualifier(value: string, qualifier: string | null | undefined): string {
  const trimmedQualifier = qualifier?.trim();
  if (!trimmedQualifier) {
    return value;
  }

  const pattern = new RegExp(`^${escapeRegExp(trimmedQualifier)}(?:\\s*[.:/-]\\s*|\\s+)`, "iu");
  return value.replace(pattern, "").trim() || value;
}

export type ModelMultiplier =
  | { readonly kind: "number"; readonly value: string; readonly label: string }
  | { readonly kind: "free" };

function parseModelNameMultiplier(rawName: string): {
  readonly name: string;
  readonly multiplier: ModelMultiplier | null;
} {
  const match = /(?:\s*[（(]\s*(?:×\s*([0-9]+(?:\.[0-9]+)?)|(免费))\s*[）)])\s*$/u.exec(rawName);
  if (!match) {
    return { name: rawName, multiplier: null };
  }
  const name = rawName.slice(0, match.index).trim();
  if (!name) {
    return { name: rawName, multiplier: null };
  }
  if (match[1] !== undefined) {
    const value = match[1];
    return { name, multiplier: { kind: "number", value, label: `×${value}` } };
  }
  return { name, multiplier: { kind: "free" } };
}

export function getDisplayModelInfo(
  model: ModelEsque,
  options?: { preferShortName?: boolean },
): { readonly name: string; readonly multiplier: ModelMultiplier | null } {
  const name = options?.preferShortName && model.shortName ? model.shortName : model.name;
  return parseModelNameMultiplier(stripLeadingQualifier(name, model.subProvider));
}

export function getDisplayModelName(
  model: ModelEsque,
  options?: { preferShortName?: boolean },
): string {
  return getDisplayModelInfo(model, options).name;
}

export function getTriggerDisplayModelName(
  model: ModelEsque,
  driverKind: ProviderDriverKind | null | undefined,
): string {
  const shortName = resolveModelShortName(model, driverKind);
  return getDisplayModelName({ ...model, shortName }, { preferShortName: true });
}
