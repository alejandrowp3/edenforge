import {
  accountHeaders,
  authConfig,
  verifiedAccount,
} from "../../../server/auth";

export async function GET() {
  if (!authConfig) return new Response(null, { status: 404 });
  const user = await verifiedAccount().catch(() => null);
  return new Response(null, {
    status: 303,
    headers: {
      ...accountHeaders,
      Location: `${authConfig.origin}/?auth=${user ? "complete" : "error"}`,
      "Referrer-Policy": "no-referrer",
    },
  });
}
