import { accountHeaders, verifiedAccount } from "../../../../server/auth";

export async function GET() {
  try {
    const account = await verifiedAccount();
    return Response.json(
      { account, cloud: Boolean(process.env.EDENFORGE_DATABASE_URL) },
      { headers: accountHeaders },
    );
  } catch {
    return Response.json(
      { error: "Account service unavailable." },
      { status: 503, headers: accountHeaders },
    );
  }
}
