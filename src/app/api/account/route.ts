import { accountHeaders, verifiedAccount } from "../../../server/auth";

export async function GET() {
  try {
    const account = await verifiedAccount();
    if (!account)
      return Response.json(
        { error: "Unauthorized" },
        { status: 401, headers: accountHeaders },
      );
    return Response.json({ account }, { headers: accountHeaders });
  } catch {
    return Response.json(
      { error: "Account service unavailable." },
      { status: 503, headers: accountHeaders },
    );
  }
}
