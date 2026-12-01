import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, sessionToken } from "@/lib/auth";

/** Keeps every page behind the shared password. Without one set, only local development is open. */
export async function proxy(request: NextRequest) {
  const password = process.env.APP_PASSWORD;
  const onLogin = request.nextUrl.pathname === "/login";
  if (!password) {
    if (process.env.NODE_ENV !== "production" || onLogin) return NextResponse.next();
    return NextResponse.redirect(new URL("/login", request.url));
  }
  const signedIn = request.cookies.get(SESSION_COOKIE)?.value === (await sessionToken(password));
  if (signedIn === onLogin) return NextResponse.redirect(new URL(signedIn ? "/" : "/login", request.url));
  return NextResponse.next();
}

export const config = {
  // The cron endpoint checks its own secret; static assets need no session.
  matcher: ["/((?!_next/|api/cron/|manifest.webmanifest|sw.js|icon|apple-icon|favicon.ico).*)"],
};
