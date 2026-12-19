import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";

export const creditsEnvironmentIdAtom = Atom.make((get): EnvironmentId | null => {
  const primary = get(primaryEnvironmentIdAtom);
  if (primary !== null) return primary;
  return get(environmentSummaries.connectedEnvironmentIdsAtom)[0] ?? null;
}).pipe(Atom.withLabel("web-credits-environment-id"));
