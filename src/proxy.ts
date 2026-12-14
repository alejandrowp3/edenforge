import { NextResponse, type NextRequest } from "next/server";
import { loadAdminOverview } from "./server/admin/overview";
import { authConfig } from "./server/auth";

const completeAuth = authConfig?.auth.middleware({ loginUrl: "/?auth=error" });

/**
 * A notFound() thrown by a dynamic page is not rendered on the server: it arrives as an empty error document, unlike
 * the 404 of an unknown address. So a visitor without authority is turned away here, before rendering, to an address
 * that does not exist. This only shapes the refusal: the page makes its own check before it shows anything.
 */
async function administration(request: NextRequest) {
  if (await loadAdminOverview(request.headers)) return NextResponse.next();
  const unknown = request.nextUrl.clone();
  unknown.pathname = "/not-here";
  unknown.search = "";
  const response = NextResponse.rewrite(unknown);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/admin") return administration(request);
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

export const config = { matcher: ["/auth/complete", "/admin"] };
