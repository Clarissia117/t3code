import { useAtomValue } from "@effect/atom-react";
import type {
  CreditsAccount,
  CreditsAccountUnavailable,
  CreditsProviderId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CoinsIcon, RefreshCwIcon } from "lucide-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { creditsEnvironmentIdAtom } from "~/state/credits";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem } from "../ui/sidebar";

function creditsProviderLabel(id: CreditsProviderId): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Product name shown as-is.
  if (id === "qoderCn") return "Qoder CN";
  if (id === "workBuddy") return "WorkBuddy";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Product name shown as-is.
  return "Doubao";
}

function formatCreditsNumber(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function formatCreditDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

function CreditsUnavailableMessage({ account }: { readonly account: CreditsAccountUnavailable }) {
  return (
    <span className="text-xs text-muted-foreground">
      {account.reason === "notSignedIn" ? <T>Not signed in</T> : null}
      {account.reason === "unsupportedPlatform" ? <T>Not supported on this platform</T> : null}
      {account.reason === "credentialError" ? <T>Could not read credentials</T> : null}
      {account.reason === "unauthorized" ? <T>Sign in again</T> : null}
      {account.reason === "requestFailed" ? <T>Could not reach the credits service</T> : null}
      {account.detail ? <span className="ms-1 opacity-70">({account.detail})</span> : null}
    </span>
  );
}

function CreditsAccountRow({ account }: { readonly account: CreditsAccount }) {
  return (
    <div className="grid gap-1 rounded-md border border-border/60 bg-muted/20 px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-foreground">
          {creditsProviderLabel(account.id)}
        </span>
        {account.status === "available" ? (
          <span className="text-sm font-semibold tabular-nums text-foreground">
            {formatCreditsNumber(account.remaining)}
            <span className="ms-1 text-xs font-normal text-muted-foreground">{account.unit}</span>
          </span>
        ) : null}
      </div>
      {account.status === "available" ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
            <span>
              <T>Used</T> {formatCreditsNumber(account.used)}
            </span>
            <span>
              <T>Total</T> {formatCreditsNumber(account.total)}
            </span>
          </div>
          {account.expiresAt ? (
            <div className="text-xs text-muted-foreground">
              <T>Expires</T>{" "}
              <time dateTime={account.expiresAt}>{formatCreditDate(account.expiresAt)}</time>
            </div>
          ) : null}
        </>
      ) : (
        <CreditsUnavailableMessage account={account} />
      )}
    </div>
  );
}

function CreditsPanel(props: {
  readonly environmentId: string | null;
  readonly data: {
    readonly checkedAt: string;
    readonly accounts: ReadonlyArray<CreditsAccount>;
  } | null;
  readonly error: string | null;
  readonly isPending: boolean;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  return (
    <div className="grid w-full gap-2">
      <div className="flex items-center justify-between gap-2">
        <PopoverTitle>
          <T>Credits</T>
        </PopoverTitle>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Refresh credits`}
          disabled={props.isPending || props.environmentId === null}
          onClick={props.onRefresh}
        >
          <RefreshCwIcon aria-hidden className={cn(props.isPending && "animate-spin")} />
        </Button>
      </div>
      {props.environmentId === null ? (
        <p className="text-xs text-muted-foreground">
          <T>Connect to a server to see credits.</T>
        </p>
      ) : props.error !== null ? (
        <p role="alert" className="text-xs text-destructive">
          {props.error}
        </p>
      ) : props.data === null ? (
        <p className="text-xs text-muted-foreground">
          {props.isPending ? <T>Loading credits…</T> : <T>No credits data yet.</T>}
        </p>
      ) : (
        <div className="grid gap-2">
          {props.data.accounts.map((account) => (
            <CreditsAccountRow key={account.id} account={account} />
          ))}
        </div>
      )}
    </div>
  );
}

export const SidebarCreditsButton = memo(function SidebarCreditsButton() {
  const gt = useGT();
  const environmentId = useAtomValue(creditsEnvironmentIdAtom);
  const queryAtom =
    environmentId === null ? null : serverEnvironment.credits({ environmentId, input: {} });
  const { data, error, isPending, refresh } = useEnvironmentQuery(queryAtom);

  return (
    <SidebarMenuItem className="shrink-0">
      <Popover
        onOpenChange={(open) => {
          if (open && environmentId !== null) refresh();
        }}
      >
        <SharedTooltipTrigger
          render={
            <PopoverTrigger
              render={<SidebarMenuButton size="icon" type="button" aria-label={gt`Credits`} />}
            />
          }
          label={gt`Credits`}
        >
          <CoinsIcon />
        </SharedTooltipTrigger>
        <PopoverPopup side="top" align="end" padding="compact" width="md">
          <CreditsPanel
            environmentId={environmentId}
            data={data}
            error={error}
            isPending={isPending}
            onRefresh={refresh}
          />
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
});
