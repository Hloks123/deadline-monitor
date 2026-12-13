import { NextResponse } from "next/server";
import { safeBackendFailure } from "@/lib/admin/authorization";
import { authorizePayrollOperation, payslipToolsEnabled } from "@/lib/payslipServer";
import { isUuid } from "@/lib/clientWorkApi";
import { validatePayslipInput } from "@/lib/payslipDocuments";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ payslipId: string }> },
) {
  if (!payslipToolsEnabled()) {
    return NextResponse.json({ error: "Payslips are not enabled for this environment." }, { status: 503 });
  }
  const { payslipId } = await context.params;
  const workspaceId = new URL(request.url).searchParams.get("workspace") ?? "";
  if (!isUuid(payslipId) || !isUuid(workspaceId)) {
    return NextResponse.json({ error: "Choose a valid saved payslip." }, { status: 400 });
  }

  const authorization = await authorizePayrollOperation(request);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  if (membership.organisationId !== workspaceId) {
    return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
  }

  const { data: parent, error: parentError } = await admin.from("workspace_payslips")
    .select("id")
    .eq("organisation_id", workspaceId)
    .eq("id", payslipId)
    .is("deleted_at", null)
    .maybeSingle();
  if (parentError) return safeBackendFailure();
  if (!parent) return NextResponse.json({ error: "Saved payslip is unavailable." }, { status: 404 });

  const { data: version, error: versionError } = await admin.from("workspace_payslip_versions")
    .select("design,payroll_data")
    .eq("organisation_id", workspaceId)
    .eq("payslip_id", payslipId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (versionError) return safeBackendFailure();
  const payslip = version ? readStoredPayslipData(version.payroll_data) : null;
  if (!version || !payslip ||
      !["modern", "classic", "executive"].includes(version.design)) {
    return NextResponse.json(
      { error: "This saved version predates editable payroll data. Enter its details manually to issue a corrected version." },
      { status: 409 },
    );
  }

  return NextResponse.json(
    { payslip, design: version.design },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

function readStoredPayslipData(value: unknown) {
  if (!isRecord(value)) return null;
  const payslip = {
    employeeName: value.employee_name,
    employeeId: value.employee_id,
    employeeNumber: value.employee_number,
    incomeTaxNumber: value.income_tax_number,
    payrollPeriod: value.payroll_period,
    currency: value.currency,
    department: value.department,
    paymentDate: value.payment_date,
    frequency: value.frequency,
    earnings: value.earnings,
    deductions: value.deductions,
  };
  return validatePayslipInput(payslip) ? payslip : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
