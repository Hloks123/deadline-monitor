import { NextResponse } from "next/server";
import { invalidRequest, isRecord, readJson, requireSameOrigin, safeBackendFailure } from "@/lib/admin/authorization";
import { authorizePayrollOperation, payslipToolsEnabled } from "@/lib/payslipServer";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (!payslipToolsEnabled()) {
    return NextResponse.json({ error: "Payslips are not enabled for this environment." }, { status: 503 });
  }
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const body: unknown = await readJson(request);
  const sortColumns = {
    employee_name: "employee_name",
    employee_number: "employee_number",
    payroll_period: "payroll_period",
    created_at: "created_at",
  } as const;
  if (!isRecord(body) || typeof body.workspace !== "string" ||
      typeof body.period !== "string" ||
      (body.period !== "" && !optionalMonth(body.period)) ||
      !optionalText(body.employeeName, 100) ||
      !optionalText(body.employeeNumber, 100) ||
      (body.page !== undefined &&
        (typeof body.page !== "number" || !Number.isSafeInteger(body.page) || body.page < 1)) ||
      (body.pageSize !== undefined &&
        (typeof body.pageSize !== "number" || !Number.isSafeInteger(body.pageSize) || body.pageSize < 1 || body.pageSize > 50)) ||
      (body.sortBy !== undefined && (typeof body.sortBy !== "string" || !Object.hasOwn(sortColumns, body.sortBy))) ||
      (body.sortDescending !== undefined && typeof body.sortDescending !== "boolean")) {
    return invalidRequest("Choose a valid payslip search.");
  }
  const page = typeof body.page === "number" ? body.page : 1;
  const pageSize = typeof body.pageSize === "number" ? body.pageSize : 10;
  const sortBy = typeof body.sortBy === "string" && Object.hasOwn(sortColumns, body.sortBy)
    ? body.sortBy as keyof typeof sortColumns
    : "created_at";
  const sortDescending = typeof body.sortDescending === "boolean" ? body.sortDescending : true;
  const authorization = await authorizePayrollOperation(request, body);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  const latestResult = await admin.from("workspace_payslips")
    .select("payroll_period")
    .eq("organisation_id", membership.organisationId)
    .is("deleted_at", null)
    .order("payroll_period", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestResult.error) return safeBackendFailure();
  const latestPayrollPeriod = latestResult.data?.payroll_period ?? null;
  const selectedPayrollPeriod = body.period || latestPayrollPeriod;
  let list = admin.from("workspace_payslips")
    .select("id,employee_name,employee_number,payroll_period,created_at", { count: "exact" })
    .eq("organisation_id", membership.organisationId)
    .is("deleted_at", null)
    .order(sortColumns[sortBy], { ascending: !sortDescending })
    .order("id", { ascending: true })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (selectedPayrollPeriod) list = list.eq("payroll_period", selectedPayrollPeriod);
  if (typeof body.employeeName === "string" && body.employeeName.trim()) {
    list = list.ilike("employee_name", `%${escapeLike(body.employeeName.trim())}%`);
  }
  if (typeof body.employeeNumber === "string" && body.employeeNumber.trim()) {
    list = list.ilike("employee_number", `%${escapeLike(body.employeeNumber.trim())}%`);
  }
  const { data: payslips, error, count } = await list;
  if (error || !payslips || count === null) return safeBackendFailure();
  if (!payslips.length) {
    return NextResponse.json(
      { payslips: [], total: count, page, pageSize, latestPayrollPeriod, selectedPayrollPeriod },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  function optionalText(value: unknown, maximum: number) {
    return value === undefined || typeof value === "string" && value.trim().length <= maximum;
  }

  function optionalMonth(value: unknown) {
    return value === undefined || typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  }

  function escapeLike(value: string) {
    return value.replace(/[\\%_(),]/g, "\\$&");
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
    total: count,
    page,
    pageSize,
    latestPayrollPeriod,
    selectedPayrollPeriod,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
