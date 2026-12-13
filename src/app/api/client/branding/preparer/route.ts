import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeClientWork } from "@/lib/clientWorkApi";
import {
  sanitizeTaskFileName,
  validateTaskEvidenceFile,
} from "@/lib/taskAttachmentValidation";

export const dynamic = "force-dynamic";

const bucket = "workspace-task-attachments";
const maxLogoBytes = 5 * 1024 * 1024;
const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  const { data, error } = await admin
    .from("organisation_document_branding")
    .select("preparer_name,preparer_logo_path")
    .eq("organisation_id", membership.organisationId)
    .maybeSingle();
  if (error) {
    return NextResponse.json(
      { error: "Authorised preparer details could not be loaded." },
      { status: 500 },
    );
  }
  return NextResponse.json({
    preparer: {
      name: data?.preparer_name ?? "",
      hasLogo: Boolean(data?.preparer_logo_path),
    },
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const authorization = await authorizeClientWork(request, undefined, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;

  const contentLength = request.headers.get("content-length");
  if (contentLength && (!/^\d+$/.test(contentLength) ||
      Number(contentLength) > maxLogoBytes + 1024 * 1024)) {
    return NextResponse.json({ error: "The preparer logo exceeds 5 MB." }, { status: 413 });
  }

  let name: string | undefined;
  let removeLogo = false;
  let logoFile: File | null = null;
  if (request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Invalid authorised preparer update." }, { status: 400 });
    }
    const formName = form.get("preparerName");
    const formLogo = form.get("logo");
    if ((formName !== null && typeof formName !== "string") ||
        (formLogo !== null && !(formLogo instanceof File))) {
      return NextResponse.json({ error: "Invalid authorised preparer update." }, { status: 400 });
    }
    name = typeof formName === "string" ? formName.trim() : undefined;
    logoFile = formLogo instanceof File ? formLogo : null;
  } else {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid authorised preparer update." }, { status: 400 });
    }
    if (!isRecord(body)) {
      return NextResponse.json({ error: "Invalid authorised preparer update." }, { status: 400 });
    }
    if (body.preparerName !== undefined) {
      if (typeof body.preparerName !== "string" || body.preparerName.trim().length > 200) {
        return NextResponse.json({ error: "Preparer name must be 200 characters or fewer." }, { status: 400 });
      }
      name = body.preparerName.trim();
    }
    if (body.removeLogo !== undefined) {
      if (typeof body.removeLogo !== "boolean") {
        return NextResponse.json({ error: "Invalid logo operation." }, { status: 400 });
      }
      removeLogo = body.removeLogo;
    }
  }
  if (name === undefined && !logoFile && !removeLogo) {
    return NextResponse.json({ error: "Choose an authorised preparer change." }, { status: 400 });
  }
  if (removeLogo && logoFile) {
    return NextResponse.json({ error: "Upload or remove the preparer logo in separate operations." }, { status: 400 });
  }

  let logo: { bytes: Uint8Array; contentType: string; name: string } | undefined;
  if (logoFile) {
    if (logoFile.size < 1 || logoFile.size > maxLogoBytes) {
      return NextResponse.json({ error: "The preparer logo must be 5 MB or smaller." }, { status: 413 });
    }
    const bytes = new Uint8Array(await logoFile.arrayBuffer());
    const validated = validateTaskEvidenceFile(
      logoFile.name,
      logoFile.type,
      bytes,
    );
    if (!validated || !allowedTypes.has(validated.contentType) ||
        !sanitizeTaskFileName(logoFile.name)) {
      return NextResponse.json({ error: "Use a PNG, JPEG, or WebP logo." }, { status: 400 });
    }
    logo = {
      bytes,
      contentType: validated.contentType,
      name: validated.fileName,
    };
  }

  const { data: current, error: loadError } = await admin
    .from("organisation_document_branding")
    .select("preparer_name,preparer_logo_path,preparer_logo_name,preparer_logo_content_type")
    .eq("organisation_id", membership.organisationId)
    .maybeSingle();
  if (loadError) {
    return NextResponse.json({ error: "Authorised preparer details could not be loaded." }, { status: 500 });
  }

  let uploadedPath: string | undefined;
  if (logo) {
    uploadedPath = `${membership.organisationId}/preparer/${randomUUID()}`;
    const { error } = await admin.storage.from(bucket).upload(uploadedPath, logo.bytes, {
      contentType: logo.contentType,
      upsert: false,
    });
    if (error) {
      return NextResponse.json({ error: "The preparer logo could not be uploaded." }, { status: 500 });
    }
  }

  const update = {
    organisation_id: membership.organisationId,
    preparer_name: name ?? current?.preparer_name ?? "",
    preparer_logo_path: removeLogo ? null : uploadedPath ?? current?.preparer_logo_path ?? null,
    preparer_logo_name: removeLogo ? null : logo?.name ?? current?.preparer_logo_name ?? null,
    preparer_logo_content_type: removeLogo
      ? null
      : logo?.contentType ?? current?.preparer_logo_content_type ?? null,
  };
  const { error: saveError } = await admin
    .from("organisation_document_branding")
    .upsert(update, { onConflict: "organisation_id" });
  if (saveError) {
    if (uploadedPath) {
      const { error: cleanupError } = await admin.storage.from(bucket).remove([uploadedPath]);
      if (cleanupError) {
        console.error("Could not remove an unreferenced preparer logo.", {
          code: cleanupError.name,
        });
      }
    }
    return NextResponse.json({ error: "Authorised preparer details could not be saved." }, { status: 500 });
  }

  const previousPath = current?.preparer_logo_path;
  if ((removeLogo || logo) && typeof previousPath === "string" &&
      previousPath.startsWith(`${membership.organisationId}/preparer/`) &&
      previousPath !== uploadedPath) {
    const { error: cleanupError } = await admin.storage.from(bucket).remove([previousPath]);
    if (cleanupError) {
      console.error("Could not remove a replaced preparer logo.", {
        code: cleanupError.name,
      });
    }
  }

  return NextResponse.json({
    preparer: {
      name: update.preparer_name,
      hasLogo: Boolean(update.preparer_logo_path),
    },
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const authorization = await authorizeClientWork(request, undefined, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  const { data: current, error: loadError } = await admin
    .from("organisation_document_branding")
    .select("preparer_logo_path")
    .eq("organisation_id", membership.organisationId)
    .maybeSingle();
  if (loadError) {
    return NextResponse.json({ error: "Authorised preparer details could not be loaded." }, { status: 500 });
  }
  const { error } = await admin
    .from("organisation_document_branding")
    .delete()
    .eq("organisation_id", membership.organisationId);
  if (error) {
    return NextResponse.json({ error: "Authorised preparer details could not be removed." }, { status: 500 });
  }
  if (typeof current?.preparer_logo_path === "string" &&
      current.preparer_logo_path.startsWith(`${membership.organisationId}/preparer/`)) {
    const { error: cleanupError } = await admin.storage
      .from(bucket)
      .remove([current.preparer_logo_path]);
    if (cleanupError) {
      console.error("Could not remove the Workspace preparer logo.", {
        code: cleanupError.name,
      });
    }
  }
  return NextResponse.json({ preparer: { name: "", hasLogo: false } });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
