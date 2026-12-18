"use client";

import { useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { primaryClass, PrimaryFrame } from "../../../components/ui/button";
import { Button } from "../../../components/ui/button";
import { catalogQuery, type CatalogReference } from "../../catalog/query";
import type {
  ContributionHandoff,
  RenderBuilder,
} from "../contribution-handoff";
import { Page, PublicRequestPage } from "../public-page";
import { resolveRequest } from "../public-request";
import { ContributionBuilder, type Reload } from "./contribution-builder";

/** Every way out of /r is a full navigation (P6), so My contributions is a plain link. */
export const contributionsHref = "/requests?view=contributions";

/**
 * The public request page with the real contextual builder behind P6's
 * `RenderBuilder` seam. P6 decides when the builder may appear (an explicit,
 * signed-in action, retired on any account or request change); this only
 * renders what it is handed.
 */
export function ContributablePublicRequestPage({
  reference,
  signInAvailable,
}: {
  reference: CatalogReference;
  signInAvailable: boolean;
}) {
  const renderBuilder = useCallback<RenderBuilder>(
    (handoff) => (
      <PublicBuilder
        // One builder per account and request: nothing carries across either.
        key={`${handoff.account}|${handoff.request.id}`}
        handoff={handoff}
        reference={reference}
      />
    ),
    [reference],
  );
  return (
    <PublicRequestPage
      reference={reference}
      signInAvailable={signInAvailable}
      renderBuilder={renderBuilder}
    />
  );
}

function PublicBuilder({
  handoff,
  reference,
}: {
  handoff: ContributionHandoff;
  reference: CatalogReference;
}) {
  const { account, token, request, constraints, exit } = handoff;
  const catalog = useQuery(catalogQuery(reference));
  // The current authorized read is the public resolve of the same link: the same contract the page used.
  const reload: Reload = async (signal) => {
    try {
      const view = await resolveRequest(token, signal);
      if (view.status === "closed")
        return { kind: "ended", message: "The requester closed this request." };
      if (view.status === "expired")
        return { kind: "ended", message: "This request reached its end date." };
      if (view.request.id !== request.id)
        return {
          kind: "ended",
          message: "This request is no longer available.",
        };
      return {
        kind: "open",
        current: {
          snapshot: view.request.snapshot,
          version: view.request.snapshotVersion,
        },
      };
    } catch (error) {
      if (error instanceof Error && error.message === "request-unavailable")
        return {
          kind: "ended",
          message: "This request is no longer available.",
        };
      throw error;
    }
  };
  return (
    <Page state="contributing" action>
      <ContributionBuilder
        account={account}
        challenge={{
          description: request.description,
          constraints: constraints ?? [],
        }}
        target={{
          mode: "new",
          requestId: request.id,
          title: request.title,
          token,
        }}
        initial={{
          snapshot: request.snapshot,
          version: request.snapshotVersion,
        }}
        catalog={catalog.data}
        catalogFailed={catalog.isError}
        retryCatalog={() => void catalog.refetch()}
        reload={reload}
        onExit={exit}
        exitLabel="Back to the request"
        contributionsHref={contributionsHref}
        stickyTop="top-[calc(52px+var(--ef-safe-top))]"
        done={() => (
          <>
            <a href={contributionsHref} className={primaryClass}>
              <PrimaryFrame />
              View my contributions
            </a>
            <Button
              variant="tertiary"
              onClick={exit}
              icon={<ArrowLeft size={16} aria-hidden="true" />}
            >
              Back to the request
            </Button>
          </>
        )}
      />
    </Page>
  );
}
