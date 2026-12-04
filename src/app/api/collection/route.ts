import {
  accountHeader,
  maxMutationBytes,
  mutationSchema,
} from "../../../features/collection/cloud-model";
import {
  accountHeaders,
  authConfig,
  verifiedAccount,
} from "../../../server/auth";
import {
  CollectionLimitError,
  mutateCloudCollection,
  readCloudCollection,
} from "../../../server/db/cloud";
import {
  withCollectionSession,
  type CollectionTransaction,
} from "../../../server/db/collection";
import { AccountDeletedError } from "../../../server/db/account-lifecycle";

function reply(
  body: unknown,
  status = 200,
  timing?: {
    auth: number;
    elapsed: number;
    connect: number;
    statements: number;
  },
) {
  const start = performance.now();
  const response = Response.json(body, { status, headers: accountHeaders });
  if (timing)
    response.headers.set(
      "Server-Timing",
      `session;dur=${timing.auth.toFixed(1)}, collection-db;dur=${timing.elapsed.toFixed(1)}, collection-connect;dur=${timing.connect.toFixed(1)}, collection-sql;desc="${timing.statements}", json;dur=${(performance.now() - start).toFixed(1)}`,
    );
  return response;
}

async function authorize(request: Request) {
  const account = await verifiedAccount();
  if (!account) return reply({ error: "Session expired." }, 401);
  if (request.headers.get(accountHeader) !== account.id)
    return reply({ error: "Account changed." }, 403);
  return account;
}

async function run<T>(
  account: { id: string },
  operation: (tx: CollectionTransaction, id: string) => Promise<T>,
  auth: number,
) {
  const start = performance.now();
  let statements = 0;
  let connect = 0;
  const result = await withCollectionSession(
    async () => ({ user: account }),
    operation,
    undefined,
    () => {
      statements++;
    },
    () => {
      connect = performance.now() - start;
    },
  );
  return {
    result,
    timing: { auth, elapsed: performance.now() - start, connect, statements },
  };
}

export async function GET(request: Request) {
  try {
    const start = performance.now();
    const account = await authorize(request);
    if (account instanceof Response) return account;
    const { result, timing } = await run(
      account,
      readCloudCollection,
      performance.now() - start,
    );
    return reply(result, 200, timing);
  } catch (error) {
    if (error instanceof AccountDeletedError)
      return reply({ error: "Account unavailable." }, 403);
    console.warn("edenforge.collection.read_unavailable");
    return reply({ error: "Cloud collection unavailable." }, 503);
  }
}

export async function POST(request: Request) {
  try {
    if (
      !authConfig ||
      request.headers.get("origin") !== authConfig.origin ||
      new URL(request.url).origin !== authConfig.origin
    ) {
      return reply({ error: "Forbidden." }, 403);
    }
    const start = performance.now();
    const account = await authorize(request);
    if (account instanceof Response) return account;
    const auth = performance.now() - start;
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    ) {
      return reply({ error: "Expected a JSON change." }, 415);
    }
    if (Number(request.headers.get("content-length")) > maxMutationBytes)
      throw new CollectionLimitError();
    const reader = request.body?.getReader();
    if (!reader) return reply({ error: "Missing change." }, 400);
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxMutationBytes) {
        await reader.cancel();
        throw new CollectionLimitError();
      }
      text += decoder.decode(value, { stream: true });
    }
    let payload: unknown;
    try {
      payload = JSON.parse(text + decoder.decode());
    } catch {
      return reply({ error: "Invalid collection change." }, 400);
    }
    const parsed = mutationSchema.safeParse(payload);
    if (!parsed.success)
      return reply({ error: "Invalid collection change." }, 400);
    const { result, timing } = await run(
      account,
      (tx, id) => mutateCloudCollection(tx, id, parsed.data),
      auth,
    );
    return reply(result.snapshot, result.conflict ? 409 : 200, timing);
  } catch (error) {
    if (error instanceof AccountDeletedError)
      return reply({ error: "Account unavailable." }, 403);
    if (error instanceof CollectionLimitError)
      return reply({ error: "This collection exceeds its size limit." }, 413);
    console.warn("edenforge.collection.write_unconfirmed");
    return reply({ error: "Cloud collection unavailable." }, 503);
  }
}
