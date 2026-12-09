import {
  command,
  createInput,
  describeEnvironment,
  dropDatabase,
  newRequest,
  provision,
  resolveDigest,
  submit,
  uuid7,
} from "./lib.ts";
import { envelopeTier, snapshotTier } from "./payloads.ts";

const p = await provision("smoke", 4);
try {
  const owner = "s1b-smoke-owner";
  const f = newRequest(owner);
  const c = await command(
    p.pooled,
    p.generation,
    owner,
    "create",
    f.id,
    null,
    createInput(f, snapshotTier("typical")),
  );
  console.log("create", c.ok, c.code, c.ms.toFixed(0), c.serverMs?.toFixed(2));
  const r = await resolveDigest(p.pooled, f.digest);
  console.log("resolve", r.ok, r.code, r.ms.toFixed(0), r.serverMs?.toFixed(2));
  const s = await submit(
    p.pooled,
    p.generation,
    "s1b-smoke-c1",
    f.id,
    f.token,
    1,
    uuid7(),
    envelopeTier("typical") as object,
  );
  console.log(
    "submit",
    s.ok,
    s.code,
    s.ms.toFixed(0),
    s.serverMs?.toFixed(2),
    s.result,
  );
  const d = await command(p.direct, p.generation, owner, "edit", f.id, 1, {
    title: "x",
    description: "y",
  });
  console.log(
    "edit direct",
    d.ok,
    d.code,
    d.ms.toFixed(0),
    d.serverMs?.toFixed(2),
  );
  console.log(JSON.stringify((await describeEnvironment(p.admin)).postgres));
} finally {
  await p.close();
  await dropDatabase(p.name);
}
