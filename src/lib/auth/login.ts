import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkspaceAccess } from "@/lib/auth/workspace";

export type LoginDependencies = {
  createClient: () => Promise<SupabaseClient>;
  getWorkspaceAccess: (supabase: SupabaseClient) => Promise<WorkspaceAccess>;
  getWorkspacePath: (
    access: Extract<WorkspaceAccess, { status: "authorized" }>,
  ) => string;
};

function loginRedirect(request: Request, error: string) {
  const url = new URL("/login", request.url);
  url.searchParams.set("error", error);
  return NextResponse.redirect(url, { status: 303 });
}

export async function handleLoginPost(
  request: Request,
  deps: LoginDependencies,
) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return loginRedirect(request, "missing-credentials");
  }

  const rawEmail = formData.get("email");
  const rawPassword = formData.get("password");
  const email = typeof rawEmail === "string" ? rawEmail.trim() : "";
  const password = typeof rawPassword === "string" ? rawPassword : "";

  if (!email || !password) {
    return loginRedirect(request, "missing-credentials");
  }

  const supabase = await deps.createClient();
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (signInError) {
    return loginRedirect(
      request,
      signInError.code === "invalid_credentials"
        ? "invalid-credentials"
        : "auth-unavailable",
    );
  }

  const access = await deps.getWorkspaceAccess(supabase);

  if (access.status !== "authorized") {
    await supabase.auth.signOut();

    const error =
      access.status === "profile_inactive"
        ? "inactive"
        : access.status === "profile_missing" ||
            access.status === "no_membership"
          ? "no-access"
          : "auth-unavailable";

    return loginRedirect(request, error);
  }

  const destination = deps.getWorkspacePath(access);
  const url = new URL(destination, request.url);

  return NextResponse.redirect(url, { status: 303 });
}
