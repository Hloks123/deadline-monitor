import { NextResponse } from "next/server";
import { authorizeClientWork } from "@/lib/clientWorkApi";

export const dynamic = "force-dynamic";

const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  const { data: organisation, error: settingsError } = await admin
    .from("organisations")
    .select("branding_settings")
    .eq("id", membership.organisationId)
    .maybeSingle();
  if (settingsError) {
    return NextResponse.json({ error: "The Workspace logo could not be loaded." }, { status: 500 });
  }
  const settings = isRecord(organisation?.branding_settings)
    ? organisation.branding_settings
    : {};
  const path = settings.logoStoragePath;
  const contentType = settings.logoContentType;
  const name = settings.logoName;
  if (
    typeof path !== "string" ||
    !path.startsWith(`${membership.organisationId}/branding/`) ||
    typeof contentType !== "string" ||
    !allowedTypes.has(contentType) ||
    typeof name !== "string"
  ) {
    return NextResponse.json({ error: "Workspace logo not found." }, { status: 404 });
  }
  const { data: logo, error: downloadError } = await admin.storage
    .from("workspace-task-attachments")
    .download(path);
  if (downloadError || !logo) {
    return NextResponse.json({ error: "The Workspace logo could not be loaded." }, { status: 500 });
  }
  return new NextResponse(logo, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Content-Length": String(logo.size),
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
