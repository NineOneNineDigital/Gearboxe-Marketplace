import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { listingEditorSignInPath } from "../lib/auth-return";

const isProtectedRoute = createRouteMatcher(["/myAccount(.*)", "/staff/events(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (req.nextUrl.pathname === "/myAccount/new-listing" && !(await auth()).userId) {
    return NextResponse.redirect(new URL(listingEditorSignInPath(req.nextUrl.searchParams.get("edit")), req.url));
  }
  if (isProtectedRoute(req)) await auth.protect();
});

export const config = {
  matcher: ["/((?!.*\\..*|_next).*)", "/", "/(api|trpc)(.*)"],
};
