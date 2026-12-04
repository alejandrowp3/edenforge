import { NextResponse, type NextRequest } from "next/server";
import { authConfig } from "./server/auth";

const completeAuth = authConfig?.auth.middleware({ loginUrl: "/?auth=error" });

export function proxy(request: NextRequest) {
  if (
    !authConfig ||
    !completeAuth ||
    request.nextUrl.origin !== authConfig.origin
  ) {
    return new NextResponse(null, { status: 404 });
  }
  return completeAuth(request);
}

export const config = { matcher: "/auth/complete" };
