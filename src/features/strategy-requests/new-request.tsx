"use client";

import { useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, Plus, Trash2 } from "lucide-react";
import { Dialog } from "../../components/dialog";
import { Button } from "../../components/ui/button";
import { InlineNotice } from "../../components/ui/feedback";
import { readGuestCollection } from "../collection/store";
import { newStrategyCommandId, type previewResponseSchema } from "./api";
import type { useStrategyRequests } from "./client";
import { createOperation } from "./commands";
import { StrategyError, strategyMessage, uncertainMessage } from "./client";
import { defaultDuration, durationChoices, endsOn, shortDate } from "./format";
import { ChoiceGroup, Field } from "./inputs";
import { strategyNewRequestKey } from "./keys";
import { limits, requestDurationDays } from "./limits";
import {
  Card,
  DisclosureSwitch,
  FieldLabel,
  GuestsSwitch,
  HeldNotice,
  LinkField,
  SheetBody,
  SheetFooter,
} from "./pieces";
import type { RequestedCharacters } from "./schema";
import { SnapshotInspector, useRequestsCatalog } from "./snapshot-view";
import {
  CharactersChoice,
  TeamChoice,
  useMyTeams,
  type TeamPick,
} from "./team-choice";
import { parseYouTubeReference, type VideoReference } from "./video";
import { recordUsage } from "../usage/record";

type Reviewed = z.infer<typeof previewResponseSchema>;
type Duration = (typeof requestDurationDays)[number];
type Api = ReturnType<typeof useStrategyRequests>;
type Source = "cloud" | "guest-published";
type Stage = "form" | "inspect" | "review" | "done";

/** One line per constraint, blank lines dropped. */
const splitConstraints = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * What the requester typed, kept while the page stays open: Esc or a click
 * outside the sheet must not throw away a long description. Cleared once the
 * request is published, and with everything else private to the account when
 * another one takes its place (`clearStrategyAccount`).
 */
type KeptForm = {
  title: string;
  description: string;
  constraints: string;
  videos: VideoReference[];
  disclosure: { stellar: boolean; rarity: boolean; points: boolean };
  expiresInDays: Duration;
  team: TeamPick;
  characters: RequestedCharacters;
  acceptGuests: boolean;
};

export function NewRequestDialog({
  api,
  account,
  cloudTeams,
  source,
  onClose,
  onOpenRequest,
}: {
  api: Api;
  account: string;
  /** Cloud teams are switched on, so they can be attached. */
  cloudTeams: boolean;
  /** Where the published snapshot comes from. The caller resolves this once. */
  source: Source;
  onClose: () => void;
  onOpenRequest: (requestId: string) => void;
}) {
  const catalog = useRequestsCatalog();
  // Both identities are minted once for this dialog and never regenerated, so a
  // preview, a retry and the confirmation all speak about the same request.
  const [requestId] = useState(() => newStrategyCommandId());
  const [linkNamespace] = useState(() => crypto.randomUUID());

  const client = useQueryClient();
  const [keptForm] = useState(() =>
    client.getQueryData<KeptForm>(strategyNewRequestKey(account)),
  );
  const [stage, setStage] = useState<Stage>("form");
  const [title, setTitle] = useState(keptForm?.title ?? "");
  const [description, setDescription] = useState(keptForm?.description ?? "");
  const [constraints, setConstraints] = useState(keptForm?.constraints ?? "");
  const [videos, setVideos] = useState<VideoReference[]>(
    keptForm?.videos ?? [],
  );
  const [videoInput, setVideoInput] = useState("");
  const [videoError, setVideoError] = useState<string>();
  const [videoOpen, setVideoOpen] = useState(false);
  const videoHeading = useId();
  const videoPanel = useId();
  const videoToggle = useRef<HTMLButtonElement>(null);
  const videoGroup = useRef<HTMLDivElement>(null);
  const [disclosure, setDisclosure] = useState(
    keptForm?.disclosure ?? { stellar: true, rarity: true, points: false },
  );
  const [expiresInDays, setExpiresInDays] = useState<Duration>(
    keptForm?.expiresInDays ?? defaultDuration,
  );
  const teams = useMyTeams(account, cloudTeams);
  const [pick, setTeam] = useState<TeamPick>(keptForm?.team ?? "");
  const team = teams.current(pick);
  const [characters, setCharacters] = useState<RequestedCharacters>(
    keptForm?.characters ?? "owned",
  );
  const [acceptGuests, setAcceptGuests] = useState(
    keptForm?.acceptGuests ?? true,
  );
  const [reviewed, setReviewed] = useState<Reviewed | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [tried, setTried] = useState(false);
  const intent = `create:${requestId}`;
  /** This dialog's own command, still without an answer from the server. */
  const held =
    api.work?.phase === "uncertain" && api.work.intent === intent
      ? api.work
      : undefined;

  const titleError =
    tried && !title.trim()
      ? "Name the challenge so contributors know what to plan for."
      : undefined;
  const descriptionError =
    tried && !description.trim()
      ? "Describe what is going wrong, so a proposal can answer it."
      : undefined;
  const lines = splitConstraints(constraints);
  const constraintsError =
    lines.length > limits.constraints
      ? `Up to ${limits.constraints} constraints, one per line.`
      : lines.some((line) => line.length > limits.constraint)
        ? `Each constraint is at most ${limits.constraint} characters.`
        : undefined;
  const valid = !!title.trim() && !!description.trim() && !constraintsError;

  useEffect(() => {
    const queryKey = strategyNewRequestKey(account);
    if (stage === "done" || !(title || description || constraints))
      return client.removeQueries({ queryKey, exact: true });
    // Nothing reads it while the form is closed, which is when it has to last.
    client.setQueryDefaults(queryKey, { gcTime: Infinity });
    client.setQueryData<KeptForm>(queryKey, {
      title,
      description,
      constraints,
      videos,
      disclosure,
      expiresInDays,
      team: pick,
      characters,
      acceptGuests,
    });
  }, [
    client,
    account,
    stage,
    title,
    description,
    constraints,
    videos,
    disclosure,
    expiresInDays,
    pick,
    characters,
    acceptGuests,
  ]);

  /** Any change to what the snapshot contains retires the reviewed copy. */
  const retireReview = () => {
    setReviewed(null);
    setFailure(undefined);
  };

  const backToForm = () => {
    // Returning to the form always requires a new explicit review.
    retireReview();
    setStage("form");
  };

  /** The fields are above the buttons, often out of sight: go to the first one that needs something. */
  const intro = useRef<HTMLParagraphElement>(null);
  const showFirstError = () =>
    window.requestAnimationFrame(() => {
      const field = intro.current?.parentElement?.querySelector<HTMLElement>(
        '[aria-invalid="true"]',
      );
      field?.scrollIntoView({ block: "center" });
      field?.focus({ preventScroll: true });
    });

  const runPreview = async (next: Stage) => {
    setTried(true);
    if (!valid) return showFirstError();
    const problem = teams.problem(team);
    setFailure(problem);
    if (problem) return;
    setBusy(true);
    try {
      const collection =
        source === "guest-published"
          ? readGuestCollection(window.localStorage)
          : undefined;
      const result = await api.preview({
        kind: "create",
        requestId,
        source,
        disclosure,
        expiresInDays,
        team: teams.read(team),
        characters,
        ...(collection ? { collection } : {}),
      });
      setReviewed(result);
      setStage(next);
    } catch (error) {
      setFailure(
        error instanceof StrategyError
          ? strategyMessage(error.code)
          : "The preview could not be built. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!reviewed) return;
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.run(
      intent,
      reviewed.generation,
      // Exactly what the server signed: its disclosure, its snapshot, its
      // expiry and its MAC, copied across without recomputation.
      createOperation(reviewed, {
        metadata: {
          title: title.trim(),
          description: description.trim(),
          ...(lines.length ? { constraints: lines } : {}),
          ...(videos.length ? { videos } : {}),
          acceptGuests,
        },
        linkNamespace,
      }),
      "Publishing the request",
    );
    if (outcome.status !== "ok") {
      setBusy(false);
      // Another command of this workspace is already on its way; this click
      // simply does not start a second one.
      if (outcome.status === "busy") return;
      // A refused review cannot be confirmed again; the owner reviews afresh. Going back clears the last reason, so
      // this one is set after it.
      if (outcome.status === "rejected" && outcome.review) backToForm();
      setFailure(outcome.message);
      return;
    }
    // Reached by a first attempt and by a replay alike: the request exists, so
    // the workflow finishes where it always finishes, with the link ready.
    try {
      const current = await api.link(requestId);
      setLink(current.url);
    } catch {
      setNotice(
        "The request was published, but its link could not be read just now. Open the request to copy it.",
      );
    }
    recordUsage("request published");
    setBusy(false);
    setStage("done");
  };

  /**
   * Reads the current state instead of assuming the held attempt did nothing.
   * If the request is already there, the workflow finishes where it would have
   * finished — with the link — rather than offering to publish it again.
   */
  const reload = async () => {
    setBusy(true);
    setFailure(undefined);
    const outcome = await api.discard();
    if (outcome.status === "failed") {
      setBusy(false);
      setFailure(outcome.message);
      return;
    }
    if (outcome.status !== "reconciled" || !outcome.committed) {
      setBusy(false);
      return;
    }
    try {
      const current = await api.link(requestId);
      setLink(current.url);
    } catch {
      setNotice(
        "The request was published, but its link could not be read just now. Open the request to copy it.",
      );
    }
    recordUsage("request published");
    setBusy(false);
    setStage("done");
  };

  const addVideo = () => {
    const parsed = parseYouTubeReference(videoInput);
    if (!parsed.ok) {
      setVideoError("That is not a supported YouTube link.");
      return;
    }
    if (videos.some((video) => video.id === parsed.video.id)) {
      setVideoError("That video is already listed.");
      return;
    }
    const next = [...videos, parsed.video];
    setVideos(next);
    setVideoInput("");
    setVideoError(undefined);
    setVideoOpen(false);
    // The field closes behind the added video; focus goes back to where the
    // owner can add another, or to the group once the limit is reached.
    afterVideoChange(next.length);
  };

  const removeVideo = (id: string) => {
    const next = videos.filter((other) => other.id !== id);
    setVideos(next);
    afterVideoChange(next.length);
  };

  const afterVideoChange = (count: number) =>
    window.requestAnimationFrame(() =>
      (count < limits.videos
        ? videoToggle.current
        : videoGroup.current
      )?.focus(),
    );

  const quota = api.overview
    ? `${api.overview.requests.filter((request) => request.status === "open").length} of ${api.overview.openLimit} open requests used`
    : null;

  const heading =
    stage === "done"
      ? "Link ready"
      : stage === "inspect"
        ? "What helpers will see"
        : stage === "review"
          ? "Review and publish"
          : "New request";
  const subtitle =
    stage === "done"
      ? "Anyone with this link can open this request and forward it."
      : stage === "inspect"
        ? "Exactly what link holders and contributors see."
        : stage === "review"
          ? "This is the snapshot that will be published."
          : "Describe the challenge and choose what to share.";

  return (
    <Dialog
      title={heading}
      eyebrow={stage === "done" ? "Published" : undefined}
      placement="sheet"
      closeDisabled={busy}
      onClose={onClose}
    >
      <p
        ref={intro}
        className="flex-none px-[18px] pb-2 font-sans text-[13px] text-text-2"
      >
        {subtitle}
      </p>

      {stage === "form" && (
        <>
          <SheetBody className="gap-4">
            <Field
              label="Challenge"
              value={title}
              onChange={(next) => {
                setTitle(next);
                retireReview();
              }}
              maxLength={limits.title}
              counterInLabel
              placeholder="For example: The Crimson Sentinel, phase two"
              error={titleError}
            />
            <Field
              label="What is going wrong?"
              value={description}
              onChange={(next) => {
                setDescription(next);
                retireReview();
              }}
              rows={3}
              maxLength={limits.description}
              counterInLabel
              placeholder="Where do you lose, and what have you tried?"
              error={descriptionError}
            />
            <Field
              label="Constraints"
              optional
              value={constraints}
              onChange={(next) => {
                setConstraints(next);
                retireReview();
              }}
              rows={2}
              placeholder="One per line, for example: no pulls this month"
              hint={`One per line · up to ${limits.constraints}`}
              error={constraintsError}
            />

            <TeamChoice
              teams={teams}
              value={team}
              onChange={(next) => {
                setTeam(next);
                retireReview();
              }}
            />
            <CharactersChoice
              value={characters}
              onChange={(next) => {
                setCharacters(next);
                retireReview();
              }}
            />

            {/* Optional, so it stays one line until the owner asks for it. */}
            <div
              ref={videoGroup}
              role="group"
              aria-labelledby={videoHeading}
              tabIndex={-1}
              className="flex flex-col gap-1.5 outline-none"
            >
              <span id={videoHeading}>
                <FieldLabel>
                  Videos (optional · up to {limits.videos})
                </FieldLabel>
              </span>
              {videos.map((video, index) => (
                <div
                  key={video.id}
                  className="flex items-center gap-2 rounded-md border border-border-control bg-surface py-1 pl-3 pr-1"
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-text-2">
                    youtu.be/{video.id}
                    {video.start ? ` · from ${video.start}s` : ""}
                  </span>
                  <Button
                    variant="tertiary"
                    aria-label={`Remove video ${index + 1}`}
                    icon={
                      <Trash2 size={16} strokeWidth={1.9} aria-hidden="true" />
                    }
                    onClick={() => removeVideo(video.id)}
                  />
                </div>
              ))}
              {videos.length < limits.videos && (
                <Button
                  ref={videoToggle}
                  variant="tertiary"
                  aria-expanded={videoOpen}
                  aria-controls={videoPanel}
                  className="-ml-3 self-start"
                  icon={<Plus size={16} strokeWidth={2} aria-hidden="true" />}
                  onClick={() => {
                    setVideoOpen(!videoOpen);
                    setVideoError(undefined);
                  }}
                >
                  {videos.length ? "Add another video" : "Add a YouTube video"}
                </Button>
              )}
              {videoOpen && videos.length < limits.videos && (
                <div id={videoPanel}>
                  <Field
                    label="Paste a YouTube link"
                    value={videoInput}
                    onChange={(next) => {
                      setVideoInput(next);
                      setVideoError(undefined);
                    }}
                    inputMode="url"
                    autoFocus
                    placeholder="https://www.youtube.com/watch?v=…"
                    error={videoError}
                    hint="Viewers contact YouTube only when they press Play."
                    trailing={
                      <Button className="shrink-0" onClick={addVideo}>
                        Add video
                      </Button>
                    }
                  />
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <FieldLabel>What you share</FieldLabel>
              <p className="font-sans text-[13px] text-text-3">
                Awakening and Rarity are shared unless you turn them off. Points
                are not shared unless you turn them on.
              </p>
              <DisclosureSwitch
                checked={disclosure.stellar}
                onChange={(next) => {
                  setDisclosure({ ...disclosure, stellar: next });
                  retireReview();
                }}
                label="Stellar Awakening"
                description="Off shows “Awakening unknown”, never “not awakened”."
              />
              <DisclosureSwitch
                checked={disclosure.rarity}
                onChange={(next) => {
                  setDisclosure({ ...disclosure, rarity: next });
                  retireReview();
                }}
                label="Rarity"
                description="Off shows “Rarity unknown”."
              />
              <DisclosureSwitch
                checked={disclosure.points}
                onChange={(next) => {
                  setDisclosure({ ...disclosure, points: next });
                  retireReview();
                }}
                label="Light and Shadow points"
                description="Off by default. Off shows no points at all."
              />
              <Button
                variant="secondary"
                loading={busy && stage === "form"}
                icon={<Eye size={16} strokeWidth={1.9} aria-hidden="true" />}
                onClick={() => void runPreview("inspect")}
              >
                Preview what helpers will see
              </Button>
              <p className="font-sans text-[13px] text-text-3">
                The snapshot is built by EdenForge, not by this screen. Forms
                whose ownership you have not recorded are never shared.
              </p>
            </div>

            <ChoiceGroup
              label="Request ends"
              stacked
              value={expiresInDays}
              options={durationChoices.map((choice) => ({
                ...choice,
                hint: endsOn(choice.value),
              }))}
              onChange={(next) => {
                setExpiresInDays(next);
                retireReview();
              }}
            />
            <GuestsSwitch
              brief
              checked={acceptGuests}
              onChange={setAcceptGuests}
            />
            {quota && (
              <p className="font-sans text-[13px] text-text-2">{quota}</p>
            )}
            <InlineNotice tone="info" live={false}>
              Anyone with the link can open this request and the forms you chose
              to share, and can forward it. Proposals stay visible only to you
              and their authors.
            </InlineNotice>
          </SheetBody>
          <SheetFooter failure={failure}>
            <Button onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => void runPreview("review")}
            >
              Review before publishing
            </Button>
          </SheetFooter>
        </>
      )}

      {stage === "inspect" && reviewed && (
        <>
          <SheetBody>
            <SnapshotInspector
              snapshot={reviewed.snapshot}
              catalog={catalog.data}
              catalogFailed={catalog.failed}
              version={reviewed.snapshotVersion}
            />
          </SheetBody>
          <SheetFooter>
            <Button onClick={backToForm}>Back to the request</Button>
          </SheetFooter>
        </>
      )}

      {stage === "review" && reviewed && (
        <>
          <SheetBody>
            {held && (
              <HeldNotice>
                It may already have been published. Retry the same attempt — the
                server answers with the original result rather than publishing a
                second request — or reload the current state to start again.
              </HeldNotice>
            )}
            <Card>
              <FieldLabel>Challenge</FieldLabel>
              <p className="font-serif text-[15px] font-semibold text-text [overflow-wrap:anywhere]">
                {title.trim()}
              </p>
              <p className="whitespace-pre-wrap font-sans text-[14px] text-text-2 [overflow-wrap:anywhere]">
                {description.trim()}
              </p>
              {lines.length > 0 && (
                <ul className="list-disc pl-5 font-sans text-[14px] text-text-2">
                  {lines.map((line) => (
                    <li key={line} className="[overflow-wrap:anywhere]">
                      {line}
                    </li>
                  ))}
                </ul>
              )}
              <p className="font-sans text-[13px] text-text-3">
                Ends {shortDate(reviewed.expiresAt)} · {videos.length}{" "}
                {videos.length === 1 ? "video" : "videos"}
              </p>
            </Card>
            <SnapshotInspector
              snapshot={reviewed.snapshot}
              catalog={catalog.data}
              catalogFailed={catalog.failed}
              version={reviewed.snapshotVersion}
            />
          </SheetBody>
          <SheetFooter
            failure={held && failure === uncertainMessage ? undefined : failure}
          >
            <Button onClick={backToForm} disabled={busy}>
              Back to the request
            </Button>
            {held && (
              <Button onClick={() => void reload()} disabled={busy || api.busy}>
                Reload the current state
              </Button>
            )}
            <Button
              variant="primary"
              loading={busy}
              disabled={api.busy}
              onClick={() => void confirm()}
            >
              {held ? "Retry the same attempt" : "Confirm and publish"}
            </Button>
          </SheetFooter>
        </>
      )}

      {stage === "done" && (
        <>
          <SheetBody>
            {notice && <InlineNotice tone="warning">{notice}</InlineNotice>}
            {link ? (
              // Copy link is this moment's one primary action; the field
              // reports its own outcome rather than through the warning slot.
              <LinkField url={link} title={title.trim()} prominent />
            ) : (
              <p className="font-sans text-[14px] text-text-2">
                Open the request to copy its link.
              </p>
            )}
            <InlineNotice tone="info" live={false}>
              Paste the link, or the message that says what it is for, in
              Discord, Reddit, Facebook or a chat. Proposals appear under this
              request and only you can read them. Replacing the link later
              retires this one.
            </InlineNotice>
          </SheetBody>
          <SheetFooter>
            <Button onClick={onClose}>Close</Button>
            <Button
              variant={link ? "secondary" : "primary"}
              onClick={() => {
                onOpenRequest(requestId);
                onClose();
              }}
            >
              Open request
            </Button>
          </SheetFooter>
        </>
      )}
    </Dialog>
  );
}
