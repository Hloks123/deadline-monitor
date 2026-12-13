import { NextResponse } from "next/server";
import { authorizeClientWork } from "@/lib/clientWorkApi";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  const { data: branding, error } = await admin
    .from("organisation_document_branding")
    .select("preparer_logo_path,preparer_logo_name,preparer_logo_content_type")
    .eq("organisation_id", membership.organisationId)
    .maybeSingle();
  if (error) {
    return NextResponse.json({ error: "The preparer logo could not be loaded." }, { status: 500 });
  }
  const path = branding?.preparer_logo_path;
  const name = branding?.preparer_logo_name;
  const contentType = branding?.preparer_logo_content_type;
  if (
    typeof path !== "string" ||
    !path.startsWith(`${membership.organisationId}/preparer/`) ||
    typeof name !== "string" ||
    !["image/png", "image/jpeg", "image/webp"].includes(contentType || "")
  ) {
    return NextResponse.json({ error: "Authorised preparer logo not found." }, { status: 404 });
  }
  const { data: logo, error: downloadError } = await admin.storage
    .from("workspace-task-attachments")
    .download(path);
  if (downloadError || !logo) {
    return NextResponse.json({ error: "The preparer logo could not be loaded." }, { status: 500 });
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
