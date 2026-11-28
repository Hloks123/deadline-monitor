import { NextResponse } from "next/server";
import { safeBackendFailure } from "@/lib/admin/authorization";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const supabase = await createClient();

  const { data: authData, error: authError } =
    await supabase.auth.getUser();

  if (authError || !authData.user) {
    return NextResponse.json(
      { error: "Sign in to search active users." },
      { status: 401 },
    );
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("active")
    .eq("id", authData.user.id)
    .maybeSingle();

  if (profileError) {
    return safeBackendFailure();
  }

  if (!profile?.active) {
    return NextResponse.json(
      { error: "Your account is not active." },
      { status: 403 },
    );
  }

  const search =
    new URL(request.url).searchParams.get("search")?.trim() ?? "";

  if (search.length < 2) {
    return NextResponse.json({
      users: [],
    });
  }

  const admin = createAdminClient();

  if (!admin) {
    return safeBackendFailure();
  }

  const { data: profiles, error } = await admin
    .from("profiles")
    .select("id, display_name, email, active")
    .eq("active", true);

  if (error) {
    return safeBackendFailure();
  }

  const normalisedSearch = search.toLowerCase();

  const users = (profiles ?? [])
    .filter((candidate) => candidate.id !== authData.user.id)
    .filter((candidate) => {
      const name = candidate.display_name ?? "";
      const email = candidate.email ?? "";

      return (
        name.toLowerCase().includes(normalisedSearch) ||
        email.toLowerCase().includes(normalisedSearch)
      );
    })
    .slice(0, 20)
    .map((candidate) => ({
      id: candidate.id,
      name: candidate.display_name ?? "",
      email: candidate.email ?? "",
    }));

  return NextResponse.json(
    { users },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}