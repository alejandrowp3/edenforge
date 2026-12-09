# P2 foundation rehearsal

Run the fixture on a disposable Neon branch descended from Development. Supply that branch's paired owner and runtime URLs through the existing `EDENFORGE_TEST_*_DATABASE_URL` variables, both pointed at `edenforge_test`. Set `EDENFORGE_P2_DISPOSABLE_COMPUTE` to the disposable branch's compute ID. Set `EDENFORGE_P2_BRIDGE_CHECKOUT` to P2a and `EDENFORGE_P2_R20_CHECKOUT` to the clean shipped checkout at `ca650d3e09894c48b988461e16265db8b8ac6038`. Install each checkout's locked dependencies before running.

```powershell
node --conditions=react-server --test tests/strategy-requests-p2.integration.ts
```

The fixture creates synthetic databases, takes fenced template copies of its test sources, and checks the restored contents. It deletes the synthetic original during the activation-provenance rehearsal. It generates temporary backup and keyring material in memory and writes the signed custody record to a temporary directory. The fixture drops its named databases and removes the temporary directory. Delete the disposable Neon branch after the run.

The foundation exposes database primitives for lifecycle commands, contributor enrollment and submission, and digest lookup. It leaves preview confirmation and endpoint wiring to later increments. Use the shared recovery generation in every mutating command. A restored generation rejects previously admitted commands before receipt lookup, including after receipt pruning and after new changes on the restored database.
