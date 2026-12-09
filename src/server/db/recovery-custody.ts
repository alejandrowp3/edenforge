import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { open, readFile, rename, unlink } from "node:fs/promises";
import { z } from "zod";
import { canonicalJson } from "../team-sharing/crypto.ts";

const payload = z.strictObject({
  source: z.uuid(),
  activatedAt: z.iso.datetime().nullable(),
});
export type RecoveryCustody = z.infer<typeof payload>;

const mac = (record: RecoveryCustody, key: Buffer) =>
  createHmac("sha256", key)
    .update("edenforge-recovery-custody-v1:")
    .update(canonicalJson(record))
    .digest();

export async function readRecoveryCustody(
  file: string,
  key: Buffer,
): Promise<RecoveryCustody> {
  const envelope = z
    .strictObject({
      record: payload,
      signature: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .parse(JSON.parse(await readFile(file, "utf8")));
  if (
    !timingSafeEqual(
      Buffer.from(envelope.signature, "hex"),
      mac(envelope.record, key),
    )
  )
    throw new Error("Invalid recovery custody signature");
  return envelope.record;
}

async function createRecord(
  file: string,
  record: RecoveryCustody,
  key: Buffer,
) {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(
      JSON.stringify({ record, signature: mac(record, key).toString("hex") }),
    );
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function initializeRecoveryCustody(
  file: string,
  source: string,
  key: Buffer,
) {
  await createRecord(file, payload.parse({ source, activatedAt: null }), key);
}

/** The external authority advances first. A crash between writes requires retry, never a downgrade. */
export async function recordActivation(
  file: string,
  source: string,
  key: Buffer,
) {
  const current = await readRecoveryCustody(file, key);
  if (current.source !== source)
    throw new Error("Recovery custody lineage differs");
  if (current.activatedAt) return current;
  const next = { ...current, activatedAt: new Date().toISOString() };
  const temp = file + "." + randomUUID();
  try {
    await createRecord(temp, next, key);
    await rename(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
  return readRecoveryCustody(file, key);
}
