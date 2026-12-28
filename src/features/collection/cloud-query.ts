"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { z } from "zod";
import { useAccountSession } from "../account/account";
import {
  accountHeader,
  applyOperation,
  cloudCollectionKey,
  exactPatch,
  snapshotSchema,
  type CloudOperation,
  type CloudSnapshot,
  type mutationSchema,
} from "./cloud-model.ts";
import { planEdit, type ProgressEdit } from "./edits.ts";
import {
  pointsFor,
  progressFor,
  restoreChange,
  type Change,
  type Collection,
} from "./model.ts";

type Cache = { confirmed: CloudSnapshot; collection: Collection };
type Pending = { operation: CloudOperation; finish: (saved: boolean) => void };
type ChangeRequest = z.infer<typeof mutationSchema>;

class CloudError extends Error {
  constructor(
    readonly status: number,
    readonly snapshot?: CloudSnapshot,
  ) {
    super("Cloud collection request failed.");
  }
}

async function fetchCollection(
  account: string,
  signal: AbortSignal,
  change?: z.infer<typeof mutationSchema>,
) {
  const response = await fetch("/api/collection", {
    signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    cache: "no-store",
    headers: {
      [accountHeader]: account,
      ...(change ? { "Content-Type": "application/json" } : {}),
    },
    ...(change ? { method: "POST", body: JSON.stringify(change) } : {}),
  });
  if (response.status === 409)
    throw new CloudError(409, snapshotSchema.parse(await response.json()));
  if (!response.ok) throw new CloudError(response.status);
  return snapshotSchema.parse(await response.json());
}

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function sessionError(error: unknown) {
  return (
    error instanceof CloudError &&
    (error.status === 401 || error.status === 403)
  );
}

function readOptions(account: string | null) {
  return {
    queryKey: cloudCollectionKey(account),
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Cache> => {
      if (account === null) throw new Error("Cloud account is unavailable.");
      const confirmed = await fetchCollection(account, signal);
      return { confirmed, collection: confirmed.collection };
    },
    retry: false as const,
  };
}

/**
 * What Teams reads: the same query, asked for once when there is no snapshot yet. A snapshot already there is enough,
 * because Collection owns refreshing it and reconciling any in-flight or uncertain writes. A failed read waits for the
 * player to ask again.
 */
export function useConfirmedCloudOwnership(account: string | null) {
  const { expire } = useAccountSession();
  const query = useQuery({
    ...readOptions(account),
    enabled: account !== null,
    staleTime: "static",
    retryOnMount: false,
    select: (cache) => cache.confirmed.collection,
  });
  const expired = sessionError(query.error);
  useEffect(() => {
    if (account !== null && expired) expire();
  }, [account, expire, expired]);

  return {
    collection: expired ? undefined : query.data,
    // A retry starts over as pending. It still counts as failed until it answers, so what says so stays on screen.
    failed: query.isError || (query.isPending && query.errorUpdateCount > 0),
    fetchStatus: query.fetchStatus,
    retry: async () => {
      if (account !== null && !expired && !query.data)
        await query.refetch({ cancelRefetch: false });
    },
  };
}

export function useCloudCollection(account: string, expire: () => void) {
  const { trackSave, confirmReconciled } = useAccountSession();
  const client = useQueryClient();
  const key = cloudCollectionKey(account);
  const mutationKey = ["private-collection-write", account] as const;
  const queue = useRef<Pending[]>([]);
  const epoch = useRef(0);
  const active = useRef(true);
  const inFlight = useRef<AbortController | null>(null);
  const unresolved = useRef<ChangeRequest | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState<string | null>(null);
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );

  const query = useQuery<Cache>({
    ...readOptions(account),
    refetchOnWindowFocus: () =>
      !queue.current.length && !unresolved.current ? "always" : false,
    refetchOnReconnect: () =>
      !queue.current.length && !unresolved.current ? "always" : false,
  });
  const { mutateAsync } = useMutation({
    mutationKey,
    gcTime: 0,
    networkMode: "always",
    mutationFn: ({
      change,
      signal,
    }: {
      change: z.infer<typeof mutationSchema>;
      signal: AbortSignal;
    }) => fetchCollection(account, signal, change),
    // Only an uncertain transport failure gets the same request ID and expected revision once more.
    retry: (count, error) =>
      count === 0 &&
      (error instanceof TypeError ||
        (error instanceof Error && error.name === "TimeoutError")) &&
      navigator.onLine &&
      active.current,
    retryDelay: 250,
  });

  useEffect(() => {
    active.current = true;
    const pending = queue.current;
    return () => {
      active.current = false;
      inFlight.current?.abort();
      for (const entry of pending.splice(0)) entry.finish(false);
      void client.cancelQueries({
        queryKey: cloudCollectionKey(account),
        exact: true,
      });
      client.removeQueries({
        queryKey: cloudCollectionKey(account),
        exact: true,
      });
      const cache = client.getMutationCache();
      for (const item of cache.findAll({
        mutationKey: ["private-collection-write", account],
        exact: true,
      }))
        cache.remove(item);
    };
  }, [account, client]);

  useEffect(() => {
    if (sessionError(query.error)) expire();
  }, [expire, query.error]);

  function project(confirmed: CloudSnapshot) {
    const collection = queue.current.reduce(
      (latest, entry) => applyOperation(latest, entry.operation),
      confirmed.collection,
    );
    client.setQueryData<Cache>(key, { confirmed, collection });
  }

  async function flush(confirmed: CloudSnapshot) {
    const controller = new AbortController();
    inFlight.current = controller;
    let latest = confirmed;
    let submitted: ChangeRequest | undefined;
    try {
      while (
        active.current &&
        !controller.signal.aborted &&
        queue.current.length
      ) {
        const item = queue.current[0];
        submitted = {
          revision: latest.revision,
          mutationId: crypto.randomUUID(),
          operation: item.operation,
        };
        latest = await mutateAsync({
          change: submitted,
          signal: controller.signal,
        });
        if (!active.current || controller.signal.aborted) return;
        queue.current.shift();
        project(latest);
        item.finish(true);
      }
    } catch (error) {
      if (!active.current || controller.signal.aborted) return;
      epoch.current++;
      const discarded = queue.current.splice(0);
      for (const item of discarded) item.finish(false);
      if (sessionError(error)) {
        client.removeQueries({ queryKey: key, exact: true });
        expire();
        return;
      }
      const conflict = error instanceof CloudError && error.status === 409;
      const unknown =
        !conflict && (!(error instanceof CloudError) || error.status >= 500);
      if (unknown && submitted) {
        unresolved.current = submitted;
        setUncertain(true);
      }
      project(conflict && error.snapshot ? error.snapshot : latest);
      const queued =
        discarded.length > 1 ? " Later queued edits were not sent." : "";
      setIssue(
        (unknown
          ? "The last save may have reached the server. Refresh cloud to reconcile it before editing."
          : conflict
            ? "The collection changed on another device. Review the latest collection and try your edit again."
            : error instanceof CloudError && error.status === 413
              ? "This change would exceed the collection size limit."
              : "The server rejected the change.") + queued,
      );
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      if (active.current && !controller.signal.aborted) setSaving(false);
    }
  }

  function enqueue(operation: CloudOperation, expectedRevision?: number) {
    const previous = client.getQueryData<Cache>(key);
    if (!previous || !navigator.onLine || !active.current || unresolved.current)
      return null;
    const existingQueue = queue.current.length;
    if (
      expectedRevision !== undefined &&
      previous.confirmed.revision !== expectedRevision
    ) {
      setIssue(
        "The collection changed. Review the latest collection before confirming.",
      );
      return null;
    }
    // Whole-collection decisions are tied to the confirmed revision shown in their dialog.
    if (
      (operation.kind !== "patch" && existingQueue) ||
      queue.current.some((item) => item.operation.kind !== "patch")
    )
      return null;
    let finish!: (saved: boolean) => void;
    const completion = new Promise<boolean>((resolve) => {
      finish = resolve;
    });
    queue.current.push({ operation, finish });
    trackSave(account, completion);
    if (operation.kind === "replace") epoch.current++;
    setIssue(null);
    setSaving(true);
    // Stops a refresh on its way, back to what was there before it: without that it would count as a failed one.
    void client.cancelQueries({ queryKey: key, exact: true });
    project(previous.confirmed);
    if (!existingQueue) void flush(previous.confirmed);
    return completion;
  }

  function edit(command: ProgressEdit) {
    const current = client.getQueryData<Cache>(key)?.collection;
    if (!current) return null;
    const patch = planEdit(current, command);
    if (!patch) return null;
    const change: Change = { epoch: epoch.current, forms: {}, points: {} };
    for (const [id, after] of Object.entries(patch.forms ?? {}))
      change.forms[id] = { before: progressFor(current, id), after };
    for (const [id, after] of Object.entries(patch.points ?? {}))
      change.points[id] = { before: pointsFor(current, id), after };
    // Acceptance is synchronous. Confirmation belongs to this exact queue entry.
    const completion = enqueue(exactPatch(change, "after"));
    return completion ? { ...change, completion } : null;
  }

  async function undo(change: Change) {
    const current = client.getQueryData<Cache>(key)?.collection;
    if (!current || change.epoch !== epoch.current)
      return "unavailable" as const;
    if (!restoreChange(current, change)) return "conflict" as const;
    return (await enqueue(exactPatch(change, "before")))
      ? "undone"
      : "unavailable";
  }

  return {
    data: sessionError(query.error) ? undefined : query.data,
    queryError: query.isError,
    issue,
    uncertain,
    online,
    saving,
    edit,
    undo,
    enqueue,
    refresh: async () => {
      if (queue.current.length || inFlight.current) return;
      const change = unresolved.current;
      if (change) {
        const controller = new AbortController();
        inFlight.current = controller;
        setSaving(true);
        try {
          let reconciled: CloudSnapshot;
          try {
            reconciled = await mutateAsync({
              change,
              signal: controller.signal,
            });
          } catch (error) {
            if (!(
              error instanceof CloudError &&
              error.status === 409 &&
              error.snapshot
            ))
              throw error;
            reconciled = error.snapshot;
          }
          if (!active.current || controller.signal.aborted) return;
          project(reconciled);
          unresolved.current = null;
          setUncertain(false);
          setIssue(null);
          confirmReconciled(account);
        } catch (error) {
          if (
            active.current &&
            !controller.signal.aborted &&
            sessionError(error)
          )
            expire();
        } finally {
          if (inFlight.current === controller) inFlight.current = null;
          if (active.current && !controller.signal.aborted) setSaving(false);
        }
        return;
      }
      const result = await query.refetch();
      if (result.isSuccess && !queue.current.length) {
        setIssue(null);
        confirmReconciled(account);
      }
      return result;
    },
  };
}
