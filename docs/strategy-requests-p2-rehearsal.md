# P2 foundation rehearsal

Run the fixture on a disposable Neon branch descended from Development. Supply that branch's paired owner and runtime URLs through the existing `EDENFORGE_TEST_*_DATABASE_URL` variables, both pointed at `edenforge_test`. Set `EDENFORGE_P2_DISPOSABLE_COMPUTE` to the disposable branch's compute ID. Set `EDENFORGE_P2_BRIDGE_CHECKOUT` to P2a and `EDENFORGE_P2_R20_CHECKOUT` to the clean shipped checkout at `ca650d3e09894c48b988461e16265db8b8ac6038`. Install each checkout's locked dependencies before running.

```powershell
node --conditions=react-server --test tests/strategy-requests-p2.integration.ts
```

The fixture creates synthetic databases, takes fenced template copies of its test sources, and checks the restored contents. It deletes the synthetic original during the activation-provenance rehearsal. It generates temporary backup and keyring material in memory and writes the signed custody record to a temporary directory. The fixture drops its named databases and removes the temporary directory. Delete the disposable Neon branch after the run.

The foundation owns the requester command receipts, receipt pruning, and the recovery-generation check that runs before receipt lookup. Within the current generation, a duplicate create can return its retained result or `request-exists` after pruning. An unchanged command from a pre-restore generation is rejected as `stale-generation` before either outcome.

Contributor enrollment is internal to the proposal submission primitive. Submission locks the request, checks the request and contributor limits, and commits enrollment, quota and the proposal together. Duplicate proposal IDs and stale generations are rejected without a second debit. P4 still owns contributor command receipts and their original-result replay semantics, editing, withdrawal commands, and client-facing validation and status integration. The withdrawal fixtures exercise tombstone recovery only.

Ordinary requester reads exclude hidden or blocked proposals. The bounded requester-only moderation read lets the owner inspect those rows and use the existing restore command. Restoration clears a proposal's hide flag. A separate account block continues to suppress the proposal until unblock. The contributor status lookup returns the same `not-shown` value for either cause. The public request resolver contains no proposal or moderation metadata.

The expiry trigger and explicit command checks enforce the window on the runtime and on direct owner writes, including status-only reopen. Its exemption requires the migration owner login, the restore markers and a capability-4 target in actual `restore-blocked` state. This preserves expired rows during authenticated recovery. The integrated test exercises all of these paths.
