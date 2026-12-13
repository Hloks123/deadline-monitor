import { NextResponse } from "next/server";
import { getWorkspaceAccess } from "@/lib/auth/workspace";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bucket = "workspace-task-attachments";
const logoTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const colorPattern = /^#[\da-f]{6}$/i;

export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const workspaceId = search.get("workspace") ?? "";
  const asset = search.get("asset");
  if (!isUuid(workspaceId) || (asset !== null && asset !== "company" && asset !== "preparer")) {
    return NextResponse.json({ error: "Choose a valid Workspace branding resource." }, { status: 400 });
  }

  const supabase = await createClient();
  const access = await getWorkspaceAccess(supabase);
  if (access.status !== "authorized") {
    return NextResponse.json(
      { error: "Sign in with an authorised Workspace account." },
      { status: access.status === "unauthenticated" ? 401 : access.status === "unavailable" ? 503 : 403 },
    );
  }
  const hasWorkspaceAccess = access.platformRoles.includes("administrator") ||
    access.platformRoles.includes("main_consultant") ||
    access.memberships.some((membership) => membership.organisationId === workspaceId);
  if (!hasWorkspaceAccess) {
    return NextResponse.json({ error: "You are not authorised to access this Workspace." }, { status: 403 });
  }

  const admin = createAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "Workspace branding is unavailable." }, { status: 503 });
  }
  const { data: organisation, error: organisationError } = await admin
    .from("organisations")
    .select("id,name,branding_settings")
    .eq("id", workspaceId)
    .maybeSingle();
  if (organisationError) {
    return NextResponse.json({ error: "Workspace branding could not be loaded." }, { status: 500 });
  }
  if (!organisation) {
    return NextResponse.json({ error: "Workspace was not found." }, { status: 404 });
  }

  const settings = isRecord(organisation.branding_settings) ? organisation.branding_settings : {};
  const { data: preparer, error: preparerError } = await admin
    .from("organisation_document_branding")
    .select("preparer_name,preparer_logo_path,preparer_logo_name,preparer_logo_content_type")
    .eq("organisation_id", workspaceId)
    .maybeSingle();
  if (preparerError) {
    return NextResponse.json({ error: "Authorised preparer branding could not be loaded." }, { status: 500 });
  }

  if (asset) {
    const path = asset === "company" ? settings.logoStoragePath : preparer?.preparer_logo_path;
    const contentType = asset === "company" ? settings.logoContentType : preparer?.preparer_logo_content_type;
    const expectedPrefix = asset === "company" ? `${workspaceId}/branding/` : `${workspaceId}/preparer/`;
    if (typeof path !== "string" || !path.startsWith(expectedPrefix) ||
        typeof contentType !== "string" || !logoTypes.has(contentType)) {
      return NextResponse.json({ error: "Workspace branding logo was not found." }, { status: 404 });
    }
    const { data: logo, error: logoError } = await admin.storage.from(bucket).download(path);
    if (logoError || !logo) {
      return NextResponse.json({ error: "Workspace branding logo could not be loaded." }, { status: 500 });
    }
    return new NextResponse(logo, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Length": String(logo.size),
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const branding = {
    companyName: typeof organisation.name === "string" ? organisation.name : "",
    primaryColor: isColor(settings.primaryColor) ? settings.primaryColor : null,
    accentColor: isColor(settings.accentColor) ? settings.accentColor : null,
    hasLogo: typeof settings.logoStoragePath === "string",
  };
  return NextResponse.json({
    branding,
    preparer: {
      name: typeof preparer?.preparer_name === "string" ? preparer.preparer_name : "",
      hasLogo: typeof preparer?.preparer_logo_path === "string",
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isColor(value: unknown): value is string {
  return typeof value === "string" && colorPattern.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
