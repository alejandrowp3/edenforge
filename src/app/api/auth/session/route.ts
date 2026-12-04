import { accountHeaders, verifiedAccount } from "../../../../server/auth";

export async function GET() {
  try {
    const account = await verifiedAccount();
    return Response.json(
      { account: account && { name: account.name, email: account.email } },
      { headers: accountHeaders },
    );
  } catch {
    return Response.json(
      { error: "Account service unavailable." },
      { status: 503, headers: accountHeaders },
    );
  }
}
