import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { authorizeClientWork } from "@/lib/clientWorkApi";
import { requireSameOrigin } from "@/lib/admin/authorization";
import {
  sanitizeTaskFileName,
  validateTaskEvidenceFile,
} from "@/lib/taskAttachmentValidation";

export const dynamic = "force-dynamic";

const taskAttachmentBucket = "workspace-task-attachments";
const colorPattern = /^#[0-9a-f]{6}$/i;
const maxLogoBytes = 5 * 1024 * 1024;
const allowedLogoTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  const { data, error } = await admin
    .from("organisations")
    .select("name,workspace_type,branding_settings")
    .eq("id", membership.organisationId)
    .maybeSingle();
  if (error || !data) {
    return NextResponse.json(
      { error: "Workspace branding could not be loaded." },
      { status: 500 },
    );
  }
  const settings = isRecord(data.branding_settings)
    ? data.branding_settings
    : {};
  return NextResponse.json(
    {
      branding: {
        companyName: typeof data.name === "string" ? data.name : "",
        primaryColor: isColor(settings.primaryColor)
          ? settings.primaryColor
          : null,
        accentColor: isColor(settings.accentColor)
          ? settings.accentColor
          : null,
        hasLogo: typeof settings.logoStoragePath === "string",
        includePreparerBranding: data.workspace_type === "company" &&
          settings.includePreparerBranding === true,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function PATCH(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  const contentLength = request.headers.get("content-length");
  if (
    contentLength &&
    (!/^\d+$/.test(contentLength) ||
      Number(contentLength) > maxLogoBytes + 1024 * 1024)
  ) {
    return NextResponse.json({ error: "The logo file exceeds 5 MB." }, { status: 413 });
  }

  const authorization = await authorizeClientWork(request, undefined, {
    managerOnly: true,
  });
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;

  let primaryColor: string | undefined;
  let accentColor: string | undefined;
  let companyName: string | undefined;
  let includePreparerBranding: boolean | undefined;
  let clearLogo = false;
  let logoFile: File | null = null;
  const isMultipart = request.headers
    .get("content-type")
    ?.toLowerCase()
    .startsWith("multipart/form-data") ?? false;
  if (isMultipart) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return NextResponse.json({ error: "Invalid Workspace branding update." }, { status: 400 });
    }
    const primary = form.get("primaryColor");
    const accent = form.get("accentColor");
    const company = form.get("companyName");
    const logo = form.get("logo");
    if (
      (primary !== null && typeof primary !== "string") ||
      (accent !== null && typeof accent !== "string") ||
      (company !== null && typeof company !== "string") ||
      (logo !== null && !(logo instanceof File))
    ) {
      return NextResponse.json({ error: "Invalid Workspace branding update." }, { status: 400 });
    }
    primaryColor = typeof primary === "string" && primary ? primary : undefined;
    accentColor = typeof accent === "string" && accent ? accent : undefined;
    companyName = typeof company === "string" ? company.trim() : undefined;
    logoFile = logo instanceof File ? logo : null;
  } else {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid Workspace branding update." }, { status: 400 });
    }
    if (!isRecord(body)) {
      return NextResponse.json({ error: "Invalid Workspace branding update." }, { status: 400 });
    }
    if (body.primaryColor !== undefined) {
      if (!isColor(body.primaryColor)) {
        return NextResponse.json({ error: "Use six-digit hexadecimal company colours." }, { status: 400 });
      }
      primaryColor = body.primaryColor;
    }
    if (body.accentColor !== undefined) {
      if (!isColor(body.accentColor)) {
        return NextResponse.json({ error: "Use six-digit hexadecimal company colours." }, { status: 400 });
      }
      accentColor = body.accentColor;
    }
    if (body.companyName !== undefined) {
      if (typeof body.companyName !== "string" || !body.companyName.trim() ||
          body.companyName.trim().length > 200) {
        return NextResponse.json({ error: "Company name must be between 1 and 200 characters." }, { status: 400 });
      }
      companyName = body.companyName.trim();
    }
    if (body.clearLogo !== undefined) {
      if (typeof body.clearLogo !== "boolean") {
        return NextResponse.json({ error: "Invalid Workspace logo operation." }, { status: 400 });
      }
      clearLogo = body.clearLogo;
    }
    if (body.includePreparerBranding !== undefined) {
      if (typeof body.includePreparerBranding !== "boolean") {
        return NextResponse.json({ error: "Invalid authorised preparer preference." }, { status: 400 });
      }
      includePreparerBranding = body.includePreparerBranding;
    }
  }

  if (
    (primaryColor !== undefined && !isColor(primaryColor)) ||
    (accentColor !== undefined && !isColor(accentColor)) ||
    (!primaryColor && !accentColor && !companyName && !logoFile && !clearLogo &&
     includePreparerBranding === undefined)
  ) {
    return NextResponse.json({ error: "Choose valid branding changes." }, { status: 400 });
  }
  if (companyName !== undefined &&
      (!companyName || companyName.length > 200)) {
    return NextResponse.json({ error: "Company name must be between 1 and 200 characters." }, { status: 400 });
  }
  if (clearLogo && logoFile) {
    return NextResponse.json({ error: "Upload or remove the company logo in separate operations." }, { status: 400 });
  }

  let logo: { bytes: Uint8Array; contentType: string; name: string } | undefined;
  if (logoFile) {
    if (logoFile.size < 1 || logoFile.size > maxLogoBytes) {
      return NextResponse.json({ error: "The logo file must be 5 MB or smaller." }, { status: 413 });
    }
    const bytes = new Uint8Array(await logoFile.arrayBuffer());
    const validated = validateTaskEvidenceFile(
      logoFile.name,
      logoFile.type,
      bytes,
    );
    if (
      !validated ||
      !allowedLogoTypes.has(validated.contentType) ||
      !sanitizeTaskFileName(logoFile.name)
    ) {
      return NextResponse.json({ error: "Use a PNG, JPEG, or WebP logo." }, { status: 400 });
    }
    logo = {
      bytes,
      contentType: validated.contentType,
      name: validated.fileName,
    };
  }

  const { data: organisation, error: loadError } = await admin
    .from("organisations")
    .select("name,workspace_type,branding_settings")
    .eq("id", membership.organisationId)
    .maybeSingle();
  if (loadError || !organisation) {
    return NextResponse.json(
      { error: "Workspace branding could not be loaded." },
      { status: 500 },
    );
  }
  const current = isRecord(organisation.branding_settings)
    ? organisation.branding_settings
    : {};
  if (includePreparerBranding !== undefined &&
      organisation.workspace_type !== "company") {
    return NextResponse.json(
      { error: "Authorised preparer branding is available only in Company Workspaces." },
      { status: 403 },
    );
  }
  const next = { ...current };
  const previousLogoPath = typeof current.logoStoragePath === "string"
    ? current.logoStoragePath
    : undefined;
  if (primaryColor) next.primaryColor = primaryColor;
  if (accentColor) next.accentColor = accentColor;
  if (includePreparerBranding !== undefined) {
    next.includePreparerBranding = includePreparerBranding;
  }
  if (clearLogo) {
    delete next.logoStoragePath;
    delete next.logoContentType;
    delete next.logoName;
  }

  let uploadedPath: string | undefined;
  if (logo) {
    uploadedPath =
      `${membership.organisationId}/branding/${randomUUID()}`;
    const { error: uploadError } = await admin.storage
      .from(taskAttachmentBucket)
      .upload(uploadedPath, logo.bytes, {
        contentType: logo.contentType,
        upsert: false,
      });
    if (uploadError) {
      return NextResponse.json(
        { error: "The company logo could not be uploaded." },
        { status: 500 },
      );
    }
    next.logoStoragePath = uploadedPath;
    next.logoContentType = logo.contentType;
    next.logoName = logo.name;
  }

  const updateQuery = admin
    .from("organisations")
    .update({
      branding_settings: next,
      ...(companyName ? { name: companyName } : {}),
    })
    .eq("id", membership.organisationId);
  const { error: updateError } = await updateQuery;
  if (updateError) {
    if (uploadedPath) {
      const { error: cleanupError } = await admin.storage
        .from(taskAttachmentBucket)
        .remove([uploadedPath]);
      if (cleanupError) {
        console.error("Could not remove an unreferenced Workspace logo.", {
          code: cleanupError.name,
        });
      }
    }
    return NextResponse.json(
      { error: "Workspace branding could not be saved." },
      { status: 500 },
    );
  }
  if ((clearLogo || logo) && previousLogoPath &&
      previousLogoPath.startsWith(`${membership.organisationId}/branding/`) &&
      previousLogoPath !== uploadedPath) {
    const { error: cleanupError } = await admin.storage
      .from(taskAttachmentBucket)
      .remove([previousLogoPath]);
    if (cleanupError) {
      console.error("Could not remove a replaced Workspace logo.", {
        code: cleanupError.name,
      });
    }
  }
  return NextResponse.json(
    {
      branding: {
        companyName: companyName ?? (typeof organisation.name === "string" ? organisation.name : ""),
        primaryColor: isColor(next.primaryColor) ? next.primaryColor : null,
        accentColor: isColor(next.accentColor) ? next.accentColor : null,
        hasLogo: typeof next.logoStoragePath === "string",
        includePreparerBranding: organisation.workspace_type === "company" &&
          next.includePreparerBranding === true,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

function isColor(value: unknown): value is string {
  return typeof value === "string" && colorPattern.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
