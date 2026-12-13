import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

function getSafeNextPath(request: NextRequest, candidate: string | null, fallback: string) {
  if (!candidate) return fallback;
  try {
    const destination = new URL(candidate, request.url);
    if (destination.origin !== request.nextUrl.origin) return fallback;
    return `${destination.pathname}${destination.search}${destination.hash}`;
  } catch {
    return fallback;
  }
}

function invalidLinkRedirect(request: NextRequest, destination: string) {
  const invalidUrl = new URL(destination, request.url);
  invalidUrl.searchParams.set("error", "reset-link-invalid");
  return NextResponse.redirect(invalidUrl);
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type");
  const requestedNext = request.nextUrl.searchParams.get("next");
  const isRecovery = type === "recovery";
  const nextPath = getSafeNextPath(
    request,
    requestedNext,
    isRecovery ? "/update-password" : "/login",
  );

  const supabase = await createClient();

  if (tokenHash && (type === "recovery" || type === "email_change")) {
    const verificationType = type;
    const { data, error } = await supabase.auth.verifyOtp({
      type: verificationType,
      token_hash: tokenHash,
    });

    if (error) return invalidLinkRedirect(request, nextPath);
    if (
      verificationType === "email_change" &&
      !await syncConfirmedProfileEmail(supabase, data.user)
    ) {
      return emailSyncFailureRedirect(request, nextPath);
    }
  } else if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) return invalidLinkRedirect(request, nextPath);
    if (
      requestedNext === "/global-accounts" &&
      data.user?.email_confirmed_at &&
      !await syncConfirmedProfileEmail(supabase, data.user)
    ) {
      return emailSyncFailureRedirect(request, nextPath);
    }

    const isRecovery =
      "redirectType" in data && data.redirectType === "recovery";
    const destination = getSafeNextPath(
      request,
      requestedNext,
      isRecovery ? "/update-password" : "/login",
    );
    return NextResponse.redirect(new URL(destination, request.url));
  } else {
    return invalidLinkRedirect(request, nextPath);
  }

  return NextResponse.redirect(new URL(nextPath, request.url));
}

async function syncConfirmedProfileEmail(
  supabase: Awaited<ReturnType<typeof createClient>>,
  user: { id: string; email?: string; email_confirmed_at?: string | null } | null,
) {
  if (!user?.id || !user.email || !user.email_confirmed_at) return false;
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("email")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError || !profile) return false;
  if (profile.email === user.email) return true;
  const { data: updated, error: updateError } = await supabase
    .from("profiles")
    .update({ email: user.email })
    .eq("id", user.id)
    .select("id")
    .maybeSingle();
  return !updateError && Boolean(updated);
}

function emailSyncFailureRedirect(request: NextRequest, destination: string) {
  const url = new URL(destination, request.url);
  url.searchParams.set("error", "profile-email-sync-failed");
  return NextResponse.redirect(url);
}
