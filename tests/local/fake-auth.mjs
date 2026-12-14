// TEST ONLY, preloaded into a test's application server (`node --import`). Sends the Managed Auth SDK's requests for
// the placeholder provider to a stand-in owned by the test. Nothing in the application imports this, and it does
// nothing outside a disposable test run.
const target = process.env.EDENFORGE_TEST_AUTH_ORIGIN;
const provider = "auth.local-test.neon.tech";

if (target && process.env.EDENFORGE_TEST_TARGET === "disposable-postgres") {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== provider) {
      if (url.hostname.endsWith(".neon.tech")) throw new Error("Tests never call neon.tech.");
      return real(input, init);
    }
    const local = new URL(url.pathname + url.search, target);
    return real(input instanceof Request ? new Request(local, input) : local, init);
  };
}
