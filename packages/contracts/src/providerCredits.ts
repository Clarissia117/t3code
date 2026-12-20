import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const CreditsProviderId = Schema.Literals(["qoderCn", "workBuddy", "doubao"]);
export type CreditsProviderId = typeof CreditsProviderId.Type;

export const CreditsUnavailableReason = Schema.Literals([
  "notSignedIn",
  "unsupportedPlatform",
  "credentialError",
  "unauthorized",
  "requestFailed",
]);
export type CreditsUnavailableReason = typeof CreditsUnavailableReason.Type;

export const CreditsAccountAvailable = Schema.Struct({
  id: CreditsProviderId,
  status: Schema.Literal("available"),
  remaining: Schema.Number,
  total: Schema.Number,
  used: Schema.Number,
  unit: TrimmedNonEmptyString,
  expiresAt: Schema.optional(IsoDateTime),
});
export type CreditsAccountAvailable = typeof CreditsAccountAvailable.Type;

export const CreditsAccountUnavailable = Schema.Struct({
  id: CreditsProviderId,
  status: Schema.Literal("unavailable"),
  reason: CreditsUnavailableReason,
  detail: Schema.optional(TrimmedNonEmptyString),
});
export type CreditsAccountUnavailable = typeof CreditsAccountUnavailable.Type;

export const CreditsAccount = Schema.Union([CreditsAccountAvailable, CreditsAccountUnavailable]);
export type CreditsAccount = typeof CreditsAccount.Type;

export const CreditsSnapshot = Schema.Struct({
  checkedAt: IsoDateTime,
  accounts: Schema.Array(CreditsAccount),
});
export type CreditsSnapshot = typeof CreditsSnapshot.Type;
