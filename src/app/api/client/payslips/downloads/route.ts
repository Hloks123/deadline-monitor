import { NextResponse } from "next/server";
import * as XLSX from "xlsx-js-style";
import { invalidRequest, isRecord, readJson, requireSameOrigin } from "@/lib/admin/authorization";
import { isUuid } from "@/lib/clientWorkApi";
import { authorizePayrollOperation, payslipToolsEnabled } from "@/lib/payslipServer";
import {
  createZip,
  getPayslipTotals,
  validatePayslipInput,
} from "@/lib/payslipDocuments";
import { uniquePayslipFileNames } from "@/lib/payslipFileNames";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!payslipToolsEnabled()) {
    return NextResponse.json({ error: "Payslips are not enabled for this environment." }, { status: 503 });
  }
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  const body: unknown = await readJson(request);
  if (
    !isRecord(body) ||
    (body.format !== "zip" && body.format !== "excel") ||
    !Array.isArray(body.payslipIds) ||
    body.payslipIds.length < 1 ||
    body.payslipIds.length > 50 ||
    !body.payslipIds.every(isUuid) ||
    new Set(body.payslipIds).size !== body.payslipIds.length
  ) {
    return invalidRequest("Choose between 1 and 50 distinct saved payslips and a supported export format.");
  }
  const authorization = await authorizePayrollOperation(request, body);
  if ("response" in authorization) return authorization.response;
  const { membership, admin } = authorization.context;
  const workspaceId = membership.organisationId;
  const ids = body.payslipIds;

  const { data: payslips, error: payslipError } = await admin
    .from("workspace_payslips")
    .select("id,employee_name,employee_number,payroll_period")
    .eq("organisation_id", workspaceId)
    .is("deleted_at", null)
    .in("id", ids);
  if (payslipError) {
    return NextResponse.json({ error: "Selected payslips could not be loaded." }, { status: 503 });
  }
  if (!payslips || payslips.length !== ids.length) {
    return NextResponse.json({ error: "One or more selected payslips are unavailable in this Workspace." }, { status: 404 });
  }

  const { data: versions, error: versionError } = await admin
    .from("workspace_payslip_versions")
    .select("id,payslip_id,version_number,design,storage_path,original_filename,content_type,payroll_data,generated_at")
    .eq("organisation_id", workspaceId)
    .in("payslip_id", ids)
    .order("version_number", { ascending: false });
  if (versionError || !versions) {
    return NextResponse.json({ error: "Selected payslip versions could not be loaded." }, { status: 503 });
  }

  const latestVersions = payslips.map((payslip) => ({
    payslip,
    version: versions.find((version) => version.payslip_id === payslip.id),
  }));
  if (latestVersions.some(({ version }) => !version)) {
    return NextResponse.json({ error: "One or more selected payslips have no downloadable version." }, { status: 409 });
  }

  if (body.format === "zip") {
    const files: Array<{ name: string; bytes: Uint8Array }> = [];
    const fileNames = uniquePayslipFileNames(latestVersions.map(({ payslip, version }) => ({
      employeeNumber: payslip.employee_number,
      employeeName: payslip.employee_name,
      payrollPeriod: payslip.payroll_period,
      versionNumber: version!.version_number,
    })), { includeVersion: true });
    for (const [index, item] of latestVersions.entries()) {
      const version = item.version!;
      if (
        version.storage_path !== `${workspaceId}/${version.id}` ||
        version.content_type !== "application/pdf"
      ) {
        return NextResponse.json({ error: "A selected payslip has invalid private-storage metadata." }, { status: 409 });
      }
      const { data: pdf, error } = await admin.storage
        .from("workspace-payslips")
        .download(version.storage_path);
      if (error || !pdf) {
        return NextResponse.json({ error: "A selected payslip PDF could not be loaded." }, { status: 503 });
      }
      files.push({
        name: fileNames[index],
        bytes: new Uint8Array(await pdf.arrayBuffer()),
      });
    }
    const archive = createZip(files);
    return new NextResponse(archive, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": 'attachment; filename="selected-payslips.zip"',
        "Content-Length": String(archive.byteLength),
        "Content-Type": "application/zip",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const records = latestVersions.map(({ payslip, version }) => {
    const payrollData = version?.payroll_data;
    if (!isRecord(payrollData)) return null;
    const input = {
      employeeName: payrollData.employee_name,
      employeeId: payrollData.employee_id,
      employeeNumber: payrollData.employee_number,
      incomeTaxNumber: payrollData.income_tax_number,
      payrollPeriod: payrollData.payroll_period,
      currency: payrollData.currency,
      department: payrollData.department,
      paymentDate: payrollData.payment_date,
      frequency: payrollData.frequency,
      earnings: payrollData.earnings,
      deductions: payrollData.deductions,
    };
    return validatePayslipInput(input)
      ? { payslip, version: version!, input }
      : null;
  });
  if (records.some((record) => !record)) {
    return NextResponse.json({ error: "An older saved payslip does not contain exportable payroll details." }, { status: 409 });
  }

  const summaryRows: Array<Array<string | number>> = [["Employee", "Employee Number", "Payroll Period", "Department", "Currency", "Gross Earnings", "Deductions", "Net Pay", "Version", "Design", "Generated At"]];
  const lineRows: Array<Array<string | number>> = [["Employee Number", "Payroll Period", "Type", "Description", "Amount", "Currency"]];
  for (const record of records) {
    const { input, version } = record!;
    const totals = getPayslipTotals(input);
    summaryRows.push([
      input.employeeName,
      input.employeeNumber,
      input.payrollPeriod,
      input.department,
      input.currency,
      totals.gross,
      totals.deductions,
      totals.netPay,
      version.version_number,
      version.design,
      version.generated_at,
    ]);
    for (const item of input.earnings) {
      lineRows.push([input.employeeNumber, input.payrollPeriod, "Earning", item.description, item.amount, input.currency]);
    }
    for (const item of input.deductions) {
      lineRows.push([input.employeeNumber, input.payrollPeriod, "Deduction", item.description, item.amount, input.currency]);
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(summaryRows), "Payslips");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(lineRows), "Line Items");
  const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(bytes, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="selected-payslips.xlsx"',
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
