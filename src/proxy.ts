import { NextResponse, type NextRequest } from "next/server";
import { authConfig } from "./server/auth";

const completeAuth = authConfig?.auth.middleware({ loginUrl: "/?auth=error" });

export async function proxy(request: NextRequest) {
  if (
    !authConfig ||
    !completeAuth ||
    request.nextUrl.origin !== authConfig.origin
  ) {
    return new NextResponse(null, { status: 404 });
  }
  const response = await completeAuth(request);
  const location = response.headers.get("Location");
  if (location) {
    const target = new URL(location, authConfig.origin);
    response.headers.set(
      "Location",
      new URL(
        target.origin === authConfig.origin &&
          target.pathname === "/auth/complete"
          ? "/auth/complete"
          : "/?auth=error",
        authConfig.origin,
      ).href,
    );
  }
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = { matcher: "/auth/complete" };
