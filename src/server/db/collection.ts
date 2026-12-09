import "server-only";
import { sql } from "drizzle-orm";
import {
  storedStateSchema,
  type Collection,
} from "../../features/collection/model.ts";
import { bridgeRuntime } from "./capability.ts";
import { openDatabase } from "./connection.ts";
import {
  accountDigest,
  accountLock,
  AccountDeletedError,
  teamFenceLock,
} from "./account-lifecycle.ts";
import {
  characterForms,
  characterIdentities,
  collectionForms,
  identityProgress,
} from "./schema.ts";

type Database = ReturnType<typeof openDatabase>["db"];
export type CollectionTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];
type SessionReader = () => Promise<{ user: { id: string } } | null>;

/** The caller supplies the server auth SDK's session reader. No client ID is accepted. */
export async function withCollectionSession<T>(
  readSession: SessionReader,
  operation: (tx: CollectionTransaction, userId: string) => Promise<T>,
  connection?: Database,
  onQuery?: () => void,
  onConnect?: () => void,
) {
  const userId = (await readSession())?.user.id;
  if (typeof userId !== "string" || !userId.trim() || userId.length > 255) {
    throw new Error("Authentication required.");
  }

  const run = (db: Database) =>
    db.transaction(async (tx) => {
      await tx.execute(bridgeRuntime);
      await tx.execute(
        sql`with fence as materialized (select pg_advisory_xact_lock_shared(${teamFenceLock}))
          select set_config('edenforge.user_id', ${userId}, true),
          pg_advisory_xact_lock_shared(${accountLock(userId)}) from fence`,
      );
      const [status] = (
        await tx.execute(sql`select exists(
        select 1 from edenforge.deleted_accounts where account_digest = ${accountDigest(userId)}
      ) as deleted`)
      ).rows;
      if (status.deleted) throw new AccountDeletedError();
      return operation(tx, userId);
    });
  if (connection) return run(connection);

  const requestConnection = openDatabase(
    "EDENFORGE_DATABASE_URL",
    1,
    onQuery,
    onConnect,
  );
  try {
    return await run(requestConnection.db);
  } finally {
    await requestConnection.close();
  }
}

/** Apply progress without clearing omitted fields. Identical retries do not advance revisions. */
export async function writeProgress(
  tx: CollectionTransaction,
  userId: string,
  patch: Collection,
  exact = false,
) {
  const { collection } = storedStateSchema.parse({ collection: patch });
  const forms = Object.keys(collection.forms).sort();
  const identities = Object.keys(collection.points).sort();

  if (forms.length) {
    const stellar = exact
      ? sql`excluded.stellar`
      : sql`coalesce(excluded.stellar, ${collectionForms.stellar})`;
    const rarity = exact
      ? sql`excluded.rarity`
      : sql`coalesce(excluded.rarity, ${collectionForms.rarity})`;
    await tx
      .insert(collectionForms)
      .values(
        forms.map((formId) => ({
          userId,
          formId,
          catalogFormId: sql`(select ${characterForms.id} from ${characterForms} where ${characterForms.id} = ${formId})`,
          owned: collection.forms[formId].owned,
          stellar: collection.forms[formId].stellar ?? null,
          rarity: collection.forms[formId].rarity ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: [collectionForms.userId, collectionForms.formId],
        set: {
          catalogFormId: sql`excluded.catalog_form_id`,
          owned: sql`excluded.owned`,
          stellar,
          rarity,
          revision: sql`${collectionForms.revision} + 1`,
          updatedAt: sql`now()`,
        },
        setWhere: sql`(${collectionForms.catalogFormId}, ${collectionForms.owned}, ${collectionForms.stellar}, ${collectionForms.rarity}) IS DISTINCT FROM (excluded.catalog_form_id, excluded.owned, ${stellar}, ${rarity})`,
      });
  }

  if (identities.length) {
    await tx
      .insert(identityProgress)
      .values(
        identities.map((identityId) => ({
          userId,
          identityId,
          catalogIdentityId: sql`(select ${characterIdentities.id} from ${characterIdentities} where ${characterIdentities.id} = ${identityId})`,
          points: collection.points[identityId],
        })),
      )
      .onConflictDoUpdate({
        target: [identityProgress.userId, identityProgress.identityId],
        set: {
          catalogIdentityId: sql`excluded.catalog_identity_id`,
          points: sql`excluded.points`,
          revision: sql`${identityProgress.revision} + 1`,
          updatedAt: sql`now()`,
        },
        setWhere: sql`(${identityProgress.catalogIdentityId}, ${identityProgress.points}) IS DISTINCT FROM (excluded.catalog_identity_id, excluded.points)`,
      });
  }
}
