import type {
  ModelSelection,
  ProviderOptionChoice,
  ProviderOptionDescriptor,
} from "@t3tools/contracts";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
  isClaudeUltrathinkPrompt,
} from "@t3tools/shared/model";
import { REASONING_EFFORT_OPTION_IDS } from "./state/threadExecution.ts";
import { mSource, msg } from "gt-i18n";
import type { M } from "gt-i18n";

/** The model's reasoning control: a known effort id, or a select its agent marked as reasoning. */
export function isReasoningControl(descriptor: ProviderOptionDescriptor): boolean {
  return (
    (descriptor.type === "select" && descriptor.role === "reasoning") ||
    REASONING_EFFORT_OPTION_IDS.includes(descriptor.id)
  );
}

export function isReasoningSelect(
  descriptor: ProviderOptionDescriptor,
): descriptor is Extract<ProviderOptionDescriptor, { type: "select" }> {
  return descriptor.type === "select" && isReasoningControl(descriptor);
}

function normalizeReasoningText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, " ");
}

export function localizeReasoningControlLabel(
  descriptor: Pick<ProviderOptionDescriptor, "id" | "label">,
  resolve: M = mSource,
): string {
  switch (normalizeReasoningText(descriptor.label)) {
    case "reasoning effort":
    case "reasoning":
      return resolve(msg({ context: "reasoning option header" })`Reasoning Effort`);
    case "deep thinking":
      return resolve(msg({ context: "reasoning option header" })`Deep Thinking`);
    case "thinking":
      return resolve(msg({ context: "reasoning option header" })`Thinking`);
    case "effort":
      return resolve(msg({ context: "reasoning option header" })`Effort`);
    default:
      return descriptor.label;
  }
}

export function localizeReasoningOptionLabel(
  id: string | null | undefined,
  label: string | null | undefined,
  resolve: M = mSource,
): string | undefined {
  const keys = [id, label]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .map(normalizeReasoningText);
  for (const key of keys) {
    switch (key) {
      case "none":
        return resolve(msg({ context: "reasoning effort level" })`None`);
      case "off":
        return resolve(msg({ context: "reasoning effort level" })`Off`);
      case "minimal":
      case "min":
        return resolve(msg({ context: "reasoning effort level" })`Minimal`);
      case "low":
        return resolve(msg({ context: "reasoning effort level" })`Low`);
      case "medium":
      case "mid":
        return resolve(msg({ context: "reasoning effort level" })`Medium`);
      case "high":
        return resolve(msg({ context: "reasoning effort level" })`High`);
      case "xhigh":
      case "x high":
      case "extra high":
      case "very high":
        return resolve(msg({ context: "reasoning effort level" })`Extra High`);
      case "max":
      case "maximum":
        return resolve(msg({ context: "reasoning effort level" })`Max`);
      case "enabled":
      case "on":
      case "on default":
      case "on (default)":
        return resolve(msg({ context: "reasoning effort level" })`On (default)`);
      case "default":
        return resolve(msg({ context: "reasoning effort level" })`Default`);
    }
  }
  return label ?? undefined;
}

function localizeReasoningDescription(
  description: string | undefined,
  resolve: M = mSource,
): string | undefined {
  if (!description) return description;
  switch (normalizeReasoningText(description)) {
    case "choose reasoning effort level for this session":
      return resolve(
        msg({
          context: "reasoning option description",
        })`Choose reasoning effort level for this session`,
      );
    case "use the model default effort":
      return resolve(
        msg({ context: "reasoning option description" })`Use the model default effort`,
      );
    case "briefest reasoning":
      return resolve(msg({ context: "reasoning option description" })`Briefest reasoning`);
    case "light reasoning":
      return resolve(msg({ context: "reasoning option description" })`Light reasoning`);
    case "balanced reasoning":
      return resolve(msg({ context: "reasoning option description" })`Balanced reasoning`);
    case "deep reasoning":
      return resolve(msg({ context: "reasoning option description" })`Deep reasoning`);
    case "very deep reasoning":
      return resolve(msg({ context: "reasoning option description" })`Very deep reasoning`);
    case "maximum reasoning effort":
      return resolve(msg({ context: "reasoning option description" })`Maximum reasoning effort`);
    default:
      return description;
  }
}

export function localizeReasoningOption(
  descriptor: ProviderOptionDescriptor,
  option: ProviderOptionChoice,
  resolve: M = mSource,
): { readonly label: string; readonly description: string | undefined } {
  if (!isReasoningControl(descriptor)) {
    return { label: option.label, description: option.description };
  }
  return {
    label: localizeReasoningOptionLabel(option.id, option.label, resolve) ?? option.label,
    description: localizeReasoningDescription(option.description, resolve),
  };
}

export function replaceDescriptorCurrentValue(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  descriptorId: string,
  currentValue: string | boolean | undefined,
): ReadonlyArray<ProviderOptionDescriptor> {
  return descriptors.map((descriptor) =>
    descriptor.id !== descriptorId
      ? descriptor
      : descriptor.type === "boolean"
        ? {
            ...descriptor,
            ...(typeof currentValue === "boolean" ? { currentValue } : {}),
          }
        : {
            ...descriptor,
            ...(typeof currentValue === "string" ? { currentValue } : {}),
          },
  );
}

export function getDescriptorStringValue(
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }> | null,
  selection?: ModelSelection | null,
  reportedSelection?: ModelSelection | null,
): string | null {
  if (!descriptor) {
    return null;
  }
  const value = getProviderOptionCurrentValue(descriptor, selection, reportedSelection);
  return typeof value === "string" ? value : null;
}

// Prompt-injected levels such as Ultrathink still work when typed, but pickers do not offer them.
export function selectableProviderOptionChoices(
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
) {
  return descriptor.options.filter(
    (option) => !descriptor.promptInjectedValues?.includes(option.id),
  );
}

export function getPromptControlledTraits(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  prompt: string,
  allowPromptInjectedEffort = true,
) {
  const primarySelectDescriptor =
    descriptors.find((descriptor) => descriptor.type === "select") ?? null;
  const ultrathinkPromptControlled =
    allowPromptInjectedEffort &&
    (primarySelectDescriptor?.promptInjectedValues?.length ?? 0) > 0 &&
    isClaudeUltrathinkPrompt(prompt);
  const ultrathinkInBodyText =
    ultrathinkPromptControlled && isClaudeUltrathinkPrompt(prompt.replace(/^Ultrathink:\s*/i, ""));
  return { primarySelectDescriptor, ultrathinkPromptControlled, ultrathinkInBodyText };
}

export function getTraitSelectChange(
  selected: ReturnType<typeof getPromptControlledTraits> & {
    descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  },
  descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>,
  prompt: string,
  value: string,
) {
  if (!value || descriptor.promptInjectedValues?.includes(value)) return null;
  const isPrimary = descriptor.id === selected.primarySelectDescriptor?.id;
  if (isPrimary && selected.ultrathinkInBodyText) return null;
  return {
    prompt:
      isPrimary && selected.ultrathinkPromptControlled
        ? prompt.replace(/^Ultrathink:\s*/i, "")
        : prompt,
    modelOptions: buildProviderOptionSelectionsFromDescriptors(
      replaceDescriptorCurrentValue(selected.descriptors, descriptor.id, value),
    ),
  };
}

/** Custom model presets store translated labels. Providers can also give a named tier their own id. */
export function serviceTierSpeed(
  option: ProviderOptionChoice | undefined,
): "fast" | "ultrafast" | null {
  if (!option || option.id === "default") return null;
  if (option.id === "ultrafast") return "ultrafast";
  if (option.id === "fast" || option.id === "priority") return "fast";
  return option.label === "Fast" ? "fast" : option.label === "Ultrafast" ? "ultrafast" : null;
}

export function buildTraitsTriggerDisplay(
  input: {
    descriptors: ReadonlyArray<ProviderOptionDescriptor>;
    primarySelectDescriptorId: string | null;
    ultrathinkPromptControlled: boolean;
    modelSelection?: ModelSelection | null;
    reportedModelSelection?: ModelSelection | null | undefined;
  },
  resolve: M = mSource,
): {
  label: string;
  speedIcon: "fast" | "ultrafast" | null;
  ultracode: boolean;
} {
  let speedIcon: "fast" | "ultrafast" | null = null;
  let speedLabel: string | null = null;
  let reasoningLabelIndex = -1;
  let ultracodeLabelIndex = -1;
  const labels: Array<string> = [];
  for (const descriptor of input.descriptors) {
    if (descriptor.id === "fastMode" && descriptor.type === "boolean") {
      speedIcon = descriptor.currentValue === true ? "fast" : null;
      speedLabel = speedIcon ? "Fast" : resolve(msg({ context: "model speed tier" })`Normal`);
      continue;
    }
    if (descriptor.id === "ultracode" && descriptor.type === "boolean") {
      if (descriptor.currentValue === true) {
        ultracodeLabelIndex = labels.length;
        labels.push(descriptor.label);
      }
      continue;
    }
    if (descriptor.id === "serviceTier" && descriptor.type === "select") {
      const currentValue = getProviderOptionCurrentValue(descriptor);
      const choice = descriptor.options.find(({ id }) => id === currentValue);
      const speed = serviceTierSpeed(choice);
      if (speed || (currentValue === "default" && descriptor.options.some(serviceTierSpeed))) {
        speedIcon = speed;
        speedLabel = choice?.label ?? resolve(msg({ context: "model speed tier" })`Normal`);
        continue;
      }
    }
    const controlLabel = isReasoningControl(descriptor)
      ? localizeReasoningControlLabel(descriptor, resolve)
      : descriptor.label;
    const rawLabel =
      input.ultrathinkPromptControlled && descriptor.id === input.primarySelectDescriptorId
        ? "Ultrathink"
        : descriptor.type === "boolean"
          ? descriptor.currentValue === true
            ? resolve(msg`${{ label: controlLabel }} On`)
            : resolve(msg`${{ label: controlLabel }} Off`)
          : (getProviderOptionCurrentLabel(
              descriptor,
              input.modelSelection,
              input.reportedModelSelection,
            ) ?? (descriptor.id === "thinking" ? controlLabel : null));
    const rawReasoningValue =
      descriptor.type === "select"
        ? getProviderOptionCurrentValue(
            descriptor,
            input.modelSelection,
            input.reportedModelSelection,
          )
        : undefined;
    const label =
      typeof rawLabel === "string" && isReasoningControl(descriptor)
        ? (localizeReasoningOptionLabel(
            typeof rawReasoningValue === "string" ? rawReasoningValue : undefined,
            rawLabel,
            resolve,
          ) ?? rawLabel)
        : rawLabel;
    if (typeof label === "string" && label.length > 0) {
      if (reasoningLabelIndex === -1 && isReasoningSelect(descriptor)) {
        reasoningLabelIndex = labels.length;
      }
      labels.push(label);
    }
  }

  const ultracode = ultracodeLabelIndex >= 0;
  if (labels.length === 0 && speedLabel !== null) {
    return { label: speedLabel, speedIcon, ultracode };
  }
  if (speedIcon && speedLabel) {
    if (reasoningLabelIndex >= 0) {
      labels[reasoningLabelIndex] = `${labels[reasoningLabelIndex]} ${speedLabel}`;
    } else {
      labels.push(speedLabel);
    }
  }
  return { label: labels.join(" · "), speedIcon, ultracode };
}
