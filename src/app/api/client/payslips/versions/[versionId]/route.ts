import { NextResponse } from "next/server";
import { authorizePayrollOperation, payslipToolsEnabled } from "@/lib/payslipServer";
import { isUuid } from "@/lib/clientWorkApi";
import { payslipFileName } from "@/lib/payslipFileNames";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ versionId: string }> },
) {
  if (!payslipToolsEnabled()) {
    return NextResponse.json({ error: "Payslips are not enabled for this environment." }, { status: 503 });
  }
  const { versionId } = await context.params;
  const search = new URL(request.url).searchParams;
  const workspaceId = search.get("workspace") ?? "";
  const disposition = search.get("disposition") ?? "attachment";
  if (!isUuid(versionId) || !isUuid(workspaceId) ||
      !["attachment", "inline"].includes(disposition)) {
    return NextResponse.json({ error: "Choose a valid payslip version." }, { status: 400 });
  }
  const authorization = await authorizePayrollOperation(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  if (membership.organisationId !== workspaceId) {
    return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
  }
  const { data: version, error } = await admin.from("workspace_payslip_versions")
    .select("id,payslip_id,storage_path,original_filename,content_type,version_number")
    .eq("organisation_id", workspaceId)
    .eq("id", versionId)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Payslip version could not be loaded." }, { status: 503 });
  if (!version || version.storage_path !== `${workspaceId}/${versionId}`) {
    return NextResponse.json({ error: "Payslip version unavailable." }, { status: 404 });
  }
  const { data: parent, error: parentError } = await admin.from("workspace_payslips")
    .select("id,employee_name,employee_number,payroll_period")
    .eq("organisation_id", workspaceId)
    .eq("id", version.payslip_id)
    .is("deleted_at", null)
    .maybeSingle();
  if (parentError) return NextResponse.json({ error: "Payslip version could not be loaded." }, { status: 503 });
  if (!parent) return NextResponse.json({ error: "Payslip version unavailable." }, { status: 404 });
  const { data: pdf, error: storageError } = await admin.storage
    .from("workspace-payslips")
    .download(version.storage_path);
  if (storageError || !pdf) {
    return NextResponse.json({ error: "Payslip PDF could not be loaded." }, { status: 503 });
  }
  const filename = payslipFileName({
    employeeNumber: parent.employee_number,
    employeeName: parent.employee_name,
    payrollPeriod: parent.payroll_period,
    versionNumber: version.version_number,
  }, { includeVersion: true });
  return new Response(pdf, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="${filename}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
