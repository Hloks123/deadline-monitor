import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { invalidRequest, readJson, requireSameOrigin, safeBackendFailure } from "@/lib/admin/authorization";
import { authorizePayrollOperation, payslipToolsEnabled } from "@/lib/payslipServer";
import {
  createPayslipPdf,
  createZip,
  validatePayslipInput,
  type PayslipDesign,
  type PayslipInput,
} from "@/lib/payslipDocuments";
import { uniquePayslipFileNames } from "@/lib/payslipFileNames";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const bucket = "workspace-payslips";
const brandingBucket = "workspace-task-attachments";
const logoTypes = new Set(["image/png", "image/jpeg", "image/webp"]);

export async function POST(request: Request) {
  if (!payslipToolsEnabled()) return unavailable();
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  const authorization = await authorizePayrollOperation(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin, access } = authorization.context;

  const body: unknown = await readJson(request);
  if (!isRecord(body) ||
      typeof body.design !== "string" ||
      !isPayslipDesign(body.design) ||
      !Array.isArray(body.payslips) ||
      body.payslips.length < 1 ||
      body.payslips.length > 50 ||
      !body.payslips.every(validatePayslipInput)) {
    return NextResponse.json(
      { error: "Provide 1 to 50 valid payslips, a supported design, and preparer selection." },
      { status: 400 },
    );
  }
  const payslips = body.payslips as PayslipInput[];
  const employeePeriods = payslips.map((slip) =>
    `${slip.employeeNumber.trim().toLocaleLowerCase("en-US")}|${slip.payrollPeriod.trim()}`,
  );
  if (new Set(employeePeriods).size !== employeePeriods.length) {
    return invalidRequest("A batch can contain only one payslip per employee number and payroll period.");
  }
  const versionOfId = body.versionOfPayslipId;
  if (versionOfId !== undefined &&
      (typeof versionOfId !== "string" || !isUuid(versionOfId) || payslips.length !== 1)) {
    return invalidRequest("Choose one valid saved payslip to create a new version.");
  }
  if (typeof versionOfId === "string") {
    const { data: original, error: originalError } = await admin
      .from("workspace_payslips")
      .select("id,employee_name,employee_number,payroll_period")
      .eq("organisation_id", membership.organisationId)
      .eq("id", versionOfId)
      .is("deleted_at", null)
      .maybeSingle();
    if (originalError) return safeBackendFailure();
    const input = payslips[0];
    if (!original) return NextResponse.json({ error: "Saved payslip is unavailable." }, { status: 404 });
    if (original.employee_number !== input.employeeNumber.trim() ||
        original.payroll_period !== input.payrollPeriod.trim()) {
      return invalidRequest("A new version must keep the original employee and payroll period.");
    }
  }

  const { data: organisation, error: organisationError } = await admin
    .from("organisations")
    .select("name,branding_settings")
    .eq("id", membership.organisationId)
    .maybeSingle();
  if (organisationError || !organisation) {
    return NextResponse.json({ error: "Workspace branding could not be loaded." }, { status: 500 });
  }
  const settings = isRecord(organisation.branding_settings)
    ? organisation.branding_settings
    : {};

  let companyLogo: { bytes: Uint8Array; contentType: string } | undefined;
  if (typeof settings.logoStoragePath === "string") {
    if (!settings.logoStoragePath.startsWith(`${membership.organisationId}/branding/`) ||
        typeof settings.logoContentType !== "string" ||
        !logoTypes.has(settings.logoContentType)) {
      return NextResponse.json({ error: "Workspace logo configuration is invalid." }, { status: 500 });
    }
    const { data, error } = await admin.storage.from(brandingBucket).download(settings.logoStoragePath);
    if (error || !data) {
      return NextResponse.json({ error: "Workspace logo could not be loaded." }, { status: 500 });
    }
    companyLogo = {
      bytes: new Uint8Array(await data.arrayBuffer()),
      contentType: settings.logoContentType,
    };
  }

  const primaryColor = isColor(settings.primaryColor) ? settings.primaryColor : "#0f766e";
  const accentColor = isColor(settings.accentColor) ? settings.accentColor : "#14b8a6";
  const branding: Parameters<typeof createPayslipPdf>[2] = {
    companyName: organisation.name,
    primaryColor,
    accentColor,
    ...(companyLogo ? { companyLogo } : {}),
  };
  const includePreparer = settings.includePreparerBranding === true;
  if (includePreparer) {
    const { data: preparer, error } = await admin
      .from("organisation_document_branding")
      .select("preparer_name,preparer_logo_path,preparer_logo_content_type")
      .eq("organisation_id", membership.organisationId)
      .maybeSingle();
    if (error) {
      return NextResponse.json(
        { error: "Authorised preparer setup could not be verified. Apply the document-branding migration first." },
        { status: 503 },
      );
    }
    if (preparer && typeof preparer.preparer_name === "string" &&
        preparer.preparer_name.trim()) {
      branding.preparerName = preparer.preparer_name;
    }
    if (branding.preparerName && typeof preparer?.preparer_logo_path === "string") {
      if (!preparer.preparer_logo_path.startsWith(`${membership.organisationId}/preparer/`) ||
          typeof preparer.preparer_logo_content_type !== "string" ||
          !logoTypes.has(preparer.preparer_logo_content_type)) {
        return NextResponse.json({ error: "Preparer logo configuration is invalid." }, { status: 500 });
      }
      const { data, error: logoError } = await admin.storage
        .from(brandingBucket)
        .download(preparer.preparer_logo_path);
      if (logoError || !data) {
        return NextResponse.json({ error: "Preparer logo could not be loaded." }, { status: 500 });
      }
      branding.preparerLogo = {
        bytes: new Uint8Array(await data.arrayBuffer()),
        contentType: preparer.preparer_logo_content_type,
      };
    }
  }

  try {
    const fileNames = uniquePayslipFileNames(payslips);
    const generated = await Promise.all(payslips.map(async (payslip, index) => ({
      payslip,
      name: fileNames[index],
      bytes: await createPayslipPdf(payslip, body.design as PayslipDesign, branding),
    })));
    await saveGeneratedPayslips(
      admin,
      membership.organisationId,
      access.userId,
      generated,
      typeof versionOfId === "string" ? versionOfId : null,
      body.design as PayslipDesign,
    );
    if (generated.length === 1) {
      return new NextResponse(generated[0].bytes, {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Disposition": `attachment; filename="${generated[0].name}"`,
          "Content-Length": String(generated[0].bytes.byteLength),
          "Content-Type": "application/pdf",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const archive = createZip(generated);
    return new NextResponse(archive, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": 'attachment; filename="workspace-payslips.zip"',
        "Content-Length": String(archive.byteLength),
        "Content-Type": "application/zip",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof PayslipConflictError) {
      return NextResponse.json(
        { error: "A duplicate employee identifier or employee-period payslip already exists. Select the saved payslip to edit it and create a new version." },
        { status: 409 },
      );
    }
    console.error("Could not generate Workspace payslips.", {
      workspaceId: membership.organisationId,
      failureStage: error instanceof PayslipPersistenceError ? error.failureStage : "pdf_generation",
      ...(error instanceof PayslipPersistenceError && error.backendCode
        ? { backendCode: error.backendCode }
        : {}),
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json({ error: "Payslips could not be generated and saved." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  if (!payslipToolsEnabled()) return unavailable();
  const search = new URL(request.url).searchParams;
  const authorization = await authorizePayrollOperation(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  const period = search.get("period")?.trim() ?? "";
  if (search.has("search") || (period && !/^\d{4}-\d{2}$/.test(period))) {
    return invalidRequest("Choose a valid payslip search.");
  }
  let list = admin.from("workspace_payslips")
    .select("id,employee_name,employee_number,payroll_period,created_at")
    .eq("organisation_id", membership.organisationId)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(100);
  if (period) list = list.eq("payroll_period", period);
  const { data: payslips, error } = await list;
  if (error || !payslips) return safeBackendFailure();
  if (!payslips.length) {
    return NextResponse.json({ payslips: [] }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const { data: versions, error: versionError } = await admin
    .from("workspace_payslip_versions")
    .select("id,payslip_id,version_number,design,generated_at,generated_by,original_filename")
    .eq("organisation_id", membership.organisationId)
    .in("payslip_id", payslips.map((slip) => slip.id))
    .order("version_number", { ascending: false });
  if (versionError || !versions) return safeBackendFailure();
  return NextResponse.json({
    payslips: payslips.map((slip) => ({
      ...slip,
      versions: versions.filter((version) => version.payslip_id === slip.id),
    })),
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE(request: Request) {
  if (!payslipToolsEnabled()) return unavailable();
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body: unknown = await readJson(request);
  if (!isRecord(body) || !isUuid(body.payslipId)) return invalidRequest("Choose a saved payslip.");
  const authorization = await authorizePayrollOperation(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin, access } = authorization.context;
  const { data, error } = await admin.from("workspace_payslips")
    .update({ deleted_at: new Date().toISOString(), deleted_by: access.userId })
    .eq("organisation_id", membership.organisationId)
    .eq("id", body.payslipId)
    .is("deleted_at", null)
    .select("id")
    .maybeSingle();
  if (error) return safeBackendFailure();
  if (!data) return NextResponse.json({ error: "Saved payslip is unavailable." }, { status: 404 });
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
}

async function saveGeneratedPayslips(
  admin: NonNullable<ReturnType<typeof import("@/lib/supabase/admin").createAdminClient>>,
  workspaceId: string,
  userId: string,
  generated: Array<{ payslip: PayslipInput; name: string; bytes: Uint8Array }>,
  versionOfId: string | null,
  design: PayslipDesign,
) {
  const uploaded: string[] = [];
  let metadataAttempted = false;
  let metadataMayExist = false;
  let metadataFailureIsDefinitive = false;
  try {
    const issues = [];
    for (const item of generated) {
      const versionId = randomUUID();
      const storagePath = `${workspaceId}/${versionId}`;
      const { error } = await admin.storage.from(bucket).upload(storagePath, item.bytes, {
        contentType: "application/pdf",
        cacheControl: "0",
        upsert: false,
      });
      if (error) {
        throw new PayslipPersistenceError("storage_upload", safeBackendCode(error));
      }
      uploaded.push(storagePath);
      issues.push({
        version_id: versionId,
        storage_path: storagePath,
        employee_name: item.payslip.employeeName,
        employee_number: item.payslip.employeeNumber,
        payroll_period: item.payslip.payrollPeriod,
        employee_id_number: item.payslip.employeeId,
        income_tax_number: item.payslip.incomeTaxNumber,
        payroll_data: toStoredPayslipData(item.payslip),
        design,
        original_filename: item.name,
        size_bytes: item.bytes.byteLength,
        checksum: createHash("sha256").update(item.bytes).digest("hex"),
      });
    }
    metadataAttempted = true;
    const { data, error } = await admin.rpc("save_workspace_payslip_versions_v2", {
      target_workspace: workspaceId,
      actor_id: userId,
      version_of: versionOfId,
      issues,
    });
    if (error) {
      metadataFailureIsDefinitive = isRecord(error) && typeof error.code === "string";
      metadataMayExist = !metadataFailureIsDefinitive;
      const backendCode = safeBackendCode(error);
      if (backendCode === "23505") {
        metadataFailureIsDefinitive = true;
        throw new PayslipConflictError();
      }
      throw new PayslipPersistenceError("metadata_rpc", backendCode);
    }
    metadataMayExist = true;
    if (!Array.isArray(data) || data.length !== generated.length) {
      throw new PayslipPersistenceError("metadata_result");
    }
  } catch (saveError) {
    if (uploaded.length && (!metadataAttempted || metadataFailureIsDefinitive) && !metadataMayExist) {
      const { error } = await admin.storage.from(bucket).remove(uploaded);
      if (error) {
        console.error("Could not clean up an incomplete private payslip save.");
        throw new PayslipPersistenceError("storage_cleanup", safeBackendCode(error));
      }
    }
    throw saveError;
  }
}

class PayslipConflictError extends Error {}

class PayslipPersistenceError extends Error {
  constructor(
    readonly failureStage: "storage_upload" | "metadata_rpc" | "metadata_result" | "storage_cleanup",
    readonly backendCode?: string,
  ) {
    super("Payslip persistence failed.");
  }
}

function safeBackendCode(error: unknown) {
  if (!isRecord(error)) return undefined;
  for (const key of ["code", "statusCode"]) {
    const value = error[key];
    if (typeof value === "string" && /^[A-Za-z0-9._-]{1,32}$/.test(value)) return value;
  }
  return undefined;
}

function toStoredPayslipData(payslip: PayslipInput) {
  return {
    employee_name: payslip.employeeName,
    employee_id: payslip.employeeId,
    employee_number: payslip.employeeNumber,
    income_tax_number: payslip.incomeTaxNumber,
    payroll_period: payslip.payrollPeriod,
    currency: payslip.currency,
    department: payslip.department,
    payment_date: payslip.paymentDate,
    frequency: payslip.frequency,
    earnings: payslip.earnings,
    deductions: payslip.deductions,
  };
}

function isPayslipDesign(value: string): value is PayslipDesign {
  return value === "modern" || value === "classic" || value === "executive";
}

function isColor(value: unknown): value is string {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unavailable() {
  return NextResponse.json(
    { error: "Payslips are not enabled for this environment." },
    { status: 503 },
  );
}
