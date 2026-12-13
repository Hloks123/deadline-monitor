"use client";

import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import * as XLSX from "xlsx-js-style";
import type { PayslipInput, PayslipLine } from "@/lib/payslipDocuments";
import { amountToCents, formatRandCents, parsePayslipAmount, parsePayslipAmountToCents } from "@/lib/payslipAmounts";
import {
  parseStructuredPayrollWorkbook,
  payrollImportTemplateSheets,
} from "@/lib/payrollImport";

type PayslipDesign = "modern" | "classic" | "executive";
type EditablePayslipLine = { description: string; amountInput: string };
type Brand = {
  companyName: string;
  primaryColor: string | null;
  accentColor: string | null;
  hasLogo: boolean;
  includePreparerBranding: boolean;
};
type AccessMember = { userId: string; name: string; enabled: boolean };
type PayrollAccess = {
  allowed: boolean;
  canManage: boolean;
  members: AccessMember[];
};
type PayrollTab = "Overview" | "Generate" | "Saved Payslips" | "Templates" | "Access";
type PayslipHistorySummary = {
  total: number;
  employeesOnPage: number;
  latestPeriod: string | null;
};

const departmentOptions = [
  "Administration", "Accounting", "Finance", "Human Resources", "Payroll", "IT", "Sales",
  "Marketing", "Operations", "Customer Service", "Procurement", "Logistics", "Warehouse",
  "Production", "Manufacturing", "Engineering", "Maintenance", "Quality Assurance",
  "Compliance", "Legal", "Risk Management", "Internal Audit", "Management",
  "Executive Management", "Research and Development", "Training", "Education",
  "Healthcare", "Security", "Facilities Management", "Project Management",
  "Business Development", "Consulting",
];
const frequencyOptions = [
  "Daily", "Weekly", "Fortnightly", "Twice Monthly", "Monthly", "Quarterly",
  "Annually", "Once-off", "Other",
];
const earningOptions = [
  "Basic Salary", "Basic Wage", "Ordinary Hours", "Overtime", "Sunday Pay",
  "Public Holiday Pay", "Night Shift Allowance", "Shift Allowance", "Housing Allowance",
  "Travel Allowance", "Transport Allowance", "Car Allowance", "Cellphone Allowance",
  "Data Allowance", "Meal Allowance", "Subsistence Allowance", "Standby Allowance",
  "Acting Allowance", "Commission", "Bonus", "Performance Bonus", "Incentive",
  "Annual Bonus", "Thirteenth Cheque", "Leave Pay", "Leave Encashment", "Back Pay",
  "Arrear Salary", "Reimbursement",
];
const deductionOptions = [
  "PAYE", "UIF", "Pension Fund", "Provident Fund", "Retirement Annuity", "Medical Aid",
  "Medical Aid Dependants", "Employee Loan", "Salary Advance", "Garnishee Order",
  "Maintenance Order", "Union Subscription", "Staff Association Fee", "Insurance",
  "Group Life Insurance", "Funeral Cover", "Disability Cover", "Savings Contribution",
  "Parking", "Accommodation", "Canteen", "Equipment Recovery", "Unpaid Leave Deduction",
  "Absence Deduction",
];

const designs: Array<{ value: PayslipDesign; label: string; description: string }> = [
  { value: "modern", label: "Design 1 — Modern Professional", description: "Side-by-side earnings and deductions with a highlighted net-pay band." },
  { value: "classic", label: "Design 2 — Classic Payroll", description: "Traditional full-width payroll table with clear totals." },
  { value: "executive", label: "Design 3 — Executive Premium", description: "Spacious employee details and refined colour accents." },
];

export default function ClientPayslipGenerator({ workspaceId }: { workspaceId: string }) {
  const [activeTab, setActiveTab] = useState<PayrollTab>("Overview");
  const [historySummary, setHistorySummary] = useState<PayslipHistorySummary>({
    total: 0,
    employeesOnPage: 0,
    latestPeriod: null,
  });
  const [access, setAccess] = useState<PayrollAccess | null>(null);
  const [brand, setBrand] = useState<Brand | null>(null);
  const [preparerAvailable, setPreparerAvailable] = useState(false);
  const [preparerName, setPreparerName] = useState("");
  const [preparerHasLogo, setPreparerHasLogo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [design, setDesign] = useState<PayslipDesign>("modern");
  const [includePreparer, setIncludePreparer] = useState(false);
  const [employeeName, setEmployeeName] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [employeeNumber, setEmployeeNumber] = useState("");
  const [incomeTaxNumber, setIncomeTaxNumber] = useState("");
  const [department, setDepartment] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const [frequency, setFrequency] = useState("");
  const [period, setPeriod] = useState("");
  const [currency] = useState("ZAR");
  const [earnings, setEarnings] = useState<EditablePayslipLine[]>([]);
  const [deductions, setDeductions] = useState<EditablePayslipLine[]>([]);
  const [queued, setQueued] = useState<PayslipInput[]>([]);
  const [importPreview, setImportPreview] = useState<{
    payslips: PayslipInput[];
    design: PayslipDesign | null;
  } | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [versionOfPayslipId, setVersionOfPayslipId] = useState<string | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [customItems, setCustomItems] = useState<Array<{ itemType: "department" | "earning" | "deduction"; name: string }>>([]);
  const [customDepartmentName, setCustomDepartmentName] = useState("");
  const requestId = useRef(0);
  const selectedWorkspaceId = useRef(workspaceId);
  const previousWorkspaceId = useRef(workspaceId);
  useEffect(() => {
    selectedWorkspaceId.current = workspaceId;
  }, [workspaceId]);
  useEffect(() => {
    if (previousWorkspaceId.current === workspaceId) return;
    previousWorkspaceId.current = workspaceId;
    setActiveTab("Overview");
    setQueued([]);
    setImportPreview(null);
    setImportErrors([]);
    setVersionOfPayslipId(null);
    setEmployeeName("");
    setEmployeeId("");
    setEmployeeNumber("");
    setIncomeTaxNumber("");
    setDepartment("");
    setPaymentDate("");
    setFrequency("");
    setPeriod("");
    setEarnings([]);
    setDeductions([]);
    setCustomDepartmentName("");
    setHistorySummary({ total: 0, employeesOnPage: 0, latestPeriod: null });
    setError("");
    setNotice("");
  }, [workspaceId]);

  const load = useCallback(async (signal?: AbortSignal) => {
    const currentRequestId = ++requestId.current;
    const isCurrent = () =>
      requestId.current === currentRequestId &&
      selectedWorkspaceId.current === workspaceId &&
      !signal?.aborted;
    if (!workspaceId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadedWorkspaceId(null);
    setError("");
    try {
      const [accessResponse, brandResponse, preparerResponse, catalogueResponse] = await Promise.all([
        fetch(`/api/client/payroll/access?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store", signal }),
        fetch(`/api/client/branding?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store", signal }),
        fetch(`/api/client/branding/preparer?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store", signal }),
        fetch(`/api/client/payroll/catalogue?workspace=${encodeURIComponent(workspaceId)}`, { cache: "no-store", signal }),
      ]);
      const [accessResult, brandResult, preparerResult, catalogueResult] = await Promise.all([
        accessResponse.json() as Promise<unknown>,
        brandResponse.json() as Promise<unknown>,
        preparerResponse.json() as Promise<unknown>,
        catalogueResponse.json() as Promise<unknown>,
      ]);
      if (!accessResponse.ok || !isRecord(accessResult) || typeof accessResult.allowed !== "boolean" ||
          typeof accessResult.canManage !== "boolean" || !Array.isArray(accessResult.members)) {
        throw new Error(errorFrom(accessResult, "Payroll access could not be verified."));
      }
      if (!brandResponse.ok || !isRecord(brandResult) || !isBrand(brandResult.branding)) {
        throw new Error(errorFrom(brandResult, "Workspace branding could not be loaded."));
      }
      if (!preparerResponse.ok || !isRecord(preparerResult) ||
          !isRecord(preparerResult.preparer) ||
          typeof preparerResult.preparer.name !== "string" ||
          typeof preparerResult.preparer.hasLogo !== "boolean") {
        throw new Error(errorFrom(preparerResult, "Authorised preparer details could not be loaded."));
      }
      if (!catalogueResponse.ok || !isRecord(catalogueResult) || !Array.isArray(catalogueResult.items)) {
        throw new Error(errorFrom(catalogueResult, "Payslip catalogue could not be loaded."));
      }
      if (!isCurrent()) return;
      setAccess({
        allowed: accessResult.allowed,
        canManage: accessResult.canManage,
        members: accessResult.members.filter(isAccessMember),
      });
      setBrand(brandResult.branding);
      setPreparerName(preparerResult.preparer.name);
      setPreparerAvailable(Boolean(preparerResult.preparer.name.trim()));
      setPreparerHasLogo(preparerResult.preparer.hasLogo);
      setIncludePreparer(
        brandResult.branding.includePreparerBranding === true &&
        Boolean(preparerResult.preparer.name.trim()),
      );
      setCustomItems(catalogueResult.items.filter(isCatalogueItem));
      setLoadedWorkspaceId(workspaceId);
    } catch (loadError) {
      if (isCurrent()) {
        setError(loadError instanceof Error ? loadError.message : "Payroll access could not be verified.");
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load]);

  const current: PayslipInput = {
    employeeName,
    employeeId,
    employeeNumber,
    incomeTaxNumber,
    payrollPeriod: period,
    currency,
    department,
    paymentDate,
    frequency,
    earnings: toPayslipLines(earnings) ?? [],
    deductions: toPayslipLines(deductions) ?? [],
  };
  const totals = useMemo(() => {
    const grossCents = sumEditableCents(earnings);
    const deductionCents = sumEditableCents(deductions);
    return {
      gross: grossCents,
      deductions: deductionCents,
      net: grossCents === null || deductionCents === null ? null : grossCents - deductionCents,
    };
  }, [earnings, deductions]);
  const validCurrent = toPayslipLines(earnings) !== null &&
    toPayslipLines(deductions) !== null && validPayslip(current);
  const employeeIdError = employeeId.trim() && !validIdentification(employeeId)
    ? "Enter a valid ID or passport number, or leave this optional field blank."
    : "";
  const incomeTaxNumberError = incomeTaxNumber.trim() && !validTaxNumber(incomeTaxNumber)
    ? "Income Tax Number must contain 10 digits, or leave this optional field blank."
    : "";
  const amountsOverLimit = (totals.gross ?? 0) > 100_000_000_000 ||
    (totals.deductions ?? 0) > 100_000_000_000;
  const deductionsExceedGross = totals.gross !== null && totals.deductions !== null &&
    totals.deductions > totals.gross;
  const previewBrand = brand ?? {
    companyName: "Workspace company",
    primaryColor: null,
    accentColor: null,
    hasLogo: false,
    includePreparerBranding: false,
  };

  function addToQueue() {
    if (!validCurrent) {
      setError(hasInvalidAmount(earnings) || hasInvalidAmount(deductions)
        ? "Enter a valid amount for every earning and deduction. Use no more than two decimal places."
        : "Enter an employee, period, at least one earning, and deductions no greater than gross pay.");
      return;
    }
    setError("");
    setNotice("");
    setQueued((items) => [...items, structuredClone(current)]);
    setEmployeeName("");
    setEmployeeId("");
    setEmployeeNumber("");
    setIncomeTaxNumber("");
    setDepartment("");
    setPaymentDate("");
    setFrequency("");
    setEarnings([]);
    setDeductions([]);
  }

  async function editSavedPayslip(payslipId: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/client/payslips/${encodeURIComponent(payslipId)}/edit?workspace=${encodeURIComponent(workspaceId)}`,
        { cache: "no-store" },
      );
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !isPayslipInput(result.payslip) ||
          !isPayslipDesignValue(result.design)) {
        throw new Error(errorFrom(result, "The saved payslip could not be opened for editing."));
      }
      const payslip = result.payslip;
      setEmployeeName(payslip.employeeName);
      setEmployeeId(payslip.employeeId);
      setEmployeeNumber(payslip.employeeNumber);
      setIncomeTaxNumber(payslip.incomeTaxNumber);
      setDepartment(payslip.department);
      setPaymentDate(payslip.paymentDate);
      setFrequency(payslip.frequency);
      setPeriod(payslip.payrollPeriod);
      setEarnings(payslip.earnings.map((item) => ({
        description: item.description,
        amountInput: item.amount.toFixed(2),
      })));
      setDeductions(payslip.deductions.map((item) => ({
        description: item.description,
        amountInput: item.amount.toFixed(2),
      })));
      setQueued([]);
      setVersionOfPayslipId(payslipId);
      setDesign(result.design);
      setNotice("Saved payslip loaded. Downloading it will create a new version and preserve the issued copy.");
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "The saved payslip could not be opened for editing.");
    } finally {
      setBusy(false);
    }
  }

  async function importWorkbook(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setNotice("");
    setImportErrors([]);
    setImportPreview(null);
    try {
      if (file.size < 1 || file.size > 10 * 1024 * 1024 ||
          !/\.(xlsx|xls)$/i.test(file.name)) {
        throw new Error("Choose an Excel payroll workbook up to 10 MB.");
      }
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
      if (!workbook.SheetNames.length) throw new Error("The workbook has no worksheet.");
      const sheetRows = Object.fromEntries(workbook.SheetNames.map((name) => [
        name,
        XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[name], {
          defval: "",
          raw: false,
        }),
      ]));
      const structuredSheets = workbook.SheetNames.some((name) =>
        ["employees", "payrollperiods", "earnings", "deductions", "employercontributions"]
          .includes(normalizeHeader(name)),
      );
      let imported: PayslipInput[];
      let importedDesign: PayslipDesign | null = null;
      if (structuredSheets) {
        const parsed = parseStructuredPayrollWorkbook(sheetRows);
        if (parsed.errors.length) {
          setImportErrors(parsed.errors);
          setNotice("No payslips were added. Correct the listed workbook rows and import again.");
          return;
        }
        imported = parsed.payslips;
        importedDesign = parsed.design;
      } else {
        const contributions = sheetRows.EmployerContributions ?? sheetRows["Employer Contributions"] ?? [];
        if (contributions.some((row) => Object.values(row).some((value) => stringCell(value)))) {
          setImportErrors(["Employer Contributions: contributions are not yet represented in saved payslip records or PDFs; no workbook rows were imported."]);
          setNotice("No payslips were added. Employer-contribution support is not available yet.");
          return;
        }
        const payrollSheet = workbook.SheetNames.find((name) => normalizeHeader(name) === "payroll");
        const firstSheet = workbook.Sheets[payrollSheet ?? workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
          defval: "",
          raw: false,
        });
        imported = parsePayrollRows(rows);
      }
      if (!imported.length || imported.length > 50) {
        throw new Error("The workbook must contain between 1 and 50 employee payslips.");
      }
      if (!imported.every(validPayslip)) {
        throw new Error("The workbook contains missing details, invalid amounts, or deductions exceeding gross earnings.");
      }
      setImportPreview({ payslips: imported, design: importedDesign });
      setNotice(`Review ${imported.length} payslip${imported.length === 1 ? "" : "s"} below. Nothing has been added to the batch or saved yet.`);
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "The Excel workbook could not be imported.");
    }
  }

  function confirmImport() {
    if (!importPreview) return;
    if (queued.length + importPreview.payslips.length > 50) {
      setImportErrors(["A batch can contain at most 50 payslips. Clear the current batch before confirming this import."]);
      return;
    }
    const existing = new Set(queued.map((payslip) =>
      `${payslip.employeeNumber.trim().toLocaleLowerCase("en-US")}|${payslip.payrollPeriod}`,
    ));
    const seen = new Set<string>();
    for (const payslip of importPreview.payslips) {
      const key = `${payslip.employeeNumber.trim().toLocaleLowerCase("en-US")}|${payslip.payrollPeriod}`;
      if (existing.has(key) || seen.has(key)) {
        setImportErrors([`Duplicate employee-period payslip (${payslip.employeeNumber}, ${payslip.payrollPeriod}); no rows were added.`]);
        return;
      }
      seen.add(key);
    }
    setQueued((items) => [...items, ...importPreview.payslips]);
    if (importPreview.design) setDesign(importPreview.design);
    setImportPreview(null);
    setImportErrors([]);
    setNotice(`${seen.size} validated payslip${seen.size === 1 ? "" : "s"} added to the batch. Nothing is saved until you generate the documents.`);
  }

  async function downloadPayslips() {
    const payslips = queued.length ? queued : validCurrent ? [current] : [];
    if (!payslips.length) {
      setError("Add or import at least one valid payslip before generating documents.");
      return;
    }
    if (versionOfPayslipId && payslips.length !== 1) {
      setError("Create a new version for one saved payslip at a time.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/client/payslips?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          design,
          includePreparer,
          payslips,
          ...(versionOfPayslipId ? { versionOfPayslipId } : {}),
        }),
      });
      if (!response.ok) {
        const result: unknown = await response.json();
        throw new Error(errorFrom(result, "Payslips could not be generated."));
      }
      const blob = await response.blob();
      const extension = payslips.length > 1 ? "zip" : "pdf";
      downloadBlob(
        blob,
        filenameFromDisposition(response.headers.get("content-disposition")) ||
          `workspace-payslips.${extension}`,
      );
      setVersionOfPayslipId(null);
      setHistoryRevision((revision) => revision + 1);
      setNotice(`${payslips.length} payslip${payslips.length === 1 ? "" : "s"} generated.`);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Payslips could not be generated.");
    } finally {
      setBusy(false);
    }
  }

  async function createDepartment() {
    const name = customDepartmentName.trim();
    if (!name) return;
    setError("");
    try {
      const response = await fetch(`/api/client/payroll/catalogue?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace: workspaceId, itemType: "department", name }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Department could not be created."));
      setDepartment(name);
      setCustomDepartmentName("");
      await load();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Department could not be created.");
    }
  }

  async function changePayrollAccess(userId: string, enabled: boolean) {
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/client/payroll/access?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, enabled }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Payroll access could not be updated."));
      await load();
    } catch (permissionError) {
      setError(permissionError instanceof Error ? permissionError.message : "Payroll access could not be updated.");
    }
  }

  function downloadTemplate() {
    const book = XLSX.utils.book_new();
    for (const [name, rows] of payrollImportTemplateSheets) {
      XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
    }
    XLSX.writeFile(book, "payroll-import-template.xlsx");
  }

  if (!workspaceId) return null;
  return (
    <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
      <header>
        <h2 className="text-xl font-bold text-slate-950">Payroll &amp; Payslips</h2>
        <p className="mt-1 text-sm text-slate-600">Confidential payroll documents use only the figures you enter or import. Statutory tax and deduction calculations are not performed.</p>
      </header>
      {error && <p role="alert" className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {loading ? <p role="status">Checking payroll permissions…</p> : loadedWorkspaceId !== workspaceId ? (
        error ? null : <p role="status">Reloading payroll access for the selected Workspace…</p>
      ) : !access ? (
        <p role="alert" className="text-sm text-red-800">Payroll permission could not be verified.</p>
      ) : (
        <>
          {!access.allowed ? (
            <p role="status" className="rounded-lg bg-slate-50 p-4 text-sm text-slate-700">Payslips are restricted to users with specific payroll access. Ask a Workspace Manager to grant this permission.</p>
          ) : (
            <>
              <nav aria-label="Payroll and payslip sections" className="overflow-x-auto rounded-lg border border-slate-200">
                <div role="tablist" aria-label="Payroll tabs" className="flex min-w-max gap-1 p-2">
                  {(["Overview", "Generate", "Saved Payslips", "Templates", "Access"] as const).map((tab) => (
                    <button key={tab} type="button" role="tab" aria-selected={activeTab === tab}
                      onClick={() => setActiveTab(tab)}
                      className={`min-h-10 rounded-lg px-3 text-sm font-semibold ${activeTab === tab ? "bg-teal-800 text-white" : "text-slate-700 hover:bg-slate-100"}`}>
                      {tab}
                    </button>
                  ))}
                </div>
              </nav>
              {activeTab === "Overview" && (
                <section aria-label="Payroll overview" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <SummaryCard label="Saved payslips" value={String(historySummary.total)} />
                  <SummaryCard label="Employees shown on loaded page" value={String(historySummary.employeesOnPage)} />
                  <SummaryCard label="Latest payroll period" value={historySummary.latestPeriod ? formatPayrollPeriod(historySummary.latestPeriod) : "—"} />
                  <SummaryCard label="Exports" value="PDF · ZIP · Excel" />
                  <p className="text-xs text-slate-600 sm:col-span-2 xl:col-span-4">Counts are scoped to this Company Workspace. Employee count reflects the loaded history page; the latest period and total are server-reported. No payroll calculations are performed.</p>
                </section>
              )}
              {activeTab === "Templates" && (
                <section aria-label="Approved payslip designs" className="grid gap-4 lg:grid-cols-3">
                  {designs.map((item) => (
                    <article key={item.value} className="rounded-lg border border-slate-200 p-4">
                      <h3 className="font-semibold text-slate-900">{item.label}</h3>
                      <p className="mt-2 text-sm text-slate-600">{item.description}</p>
                      <button type="button" className="mt-4 min-h-10 rounded border border-teal-700 px-3 text-sm font-semibold text-teal-800"
                        onClick={() => { setDesign(item.value); setActiveTab("Generate"); }}>
                        Use this design
                      </button>
                    </article>
                  ))}
                  <div className="rounded-lg border border-slate-200 p-4 lg:col-span-3">
                    <h3 className="font-semibold text-slate-900">Payroll import template</h3>
                    <p className="mt-2 text-sm text-slate-600">Download a workbook template for preparing employee and payroll line items.</p>
                    <button type="button" onClick={downloadTemplate} className="mt-3 min-h-10 rounded border border-slate-300 px-3 text-sm font-semibold text-slate-800">Download Excel template</button>
                  </div>
                </section>
              )}
              {activeTab === "Access" && (
                access.canManage ? (
                  <section aria-label="Payroll access management" className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <h3 className="font-semibold text-slate-900">Confidential payroll access</h3>
                    <p className="mt-1 text-sm text-slate-700">Only explicitly authorised Workspace users can generate or access payslips.</p>
                    <div className="mt-3 space-y-2">
                      {access.members.map((member) => (
                        <label key={member.userId} className="flex items-center gap-3 text-sm">
                          <input type="checkbox" checked={member.enabled} onChange={(event) => void changePayrollAccess(member.userId, event.target.checked)} />
                          <span>{member.name || "Workspace user"}{member.enabled ? " · Payroll access" : ""}</span>
                        </label>
                      ))}
                    </div>
                  </section>
                ) : (
                  <p role="status" className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">Only an authorised Company Workspace Manager can change payroll access.</p>
                )
              )}
              <div hidden={activeTab !== "Generate"} className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-semibold text-slate-700">
                  Payslip design
                  <select value={design} onChange={(event) => setDesign(event.target.value as PayslipDesign)} className={fieldClass}>
                    {designs.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                </label>
                <div className="self-end text-sm text-slate-600">{designs.find((item) => item.value === design)?.description}</div>
                {!preparerAvailable && (
                  <p className="text-sm text-slate-600 sm:col-span-2">
                    No authorised preparer is configured. Team → Access controls this optional branding preference.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-3">
                <label className="min-h-11 cursor-pointer rounded border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800">
                  Import payroll from Excel
                  <input type="file" accept=".xlsx,.xls" onChange={(event) => void importWorkbook(event)} className="sr-only" />
                </label>
                <button type="button" onClick={downloadTemplate} className="min-h-11 rounded border border-slate-300 px-4 text-sm font-semibold text-slate-800">Download Excel template</button>
              </div>
              {importErrors.length > 0 && (
                <section role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
                  <h3 className="font-semibold">Workbook validation errors</h3>
                  <ul className="mt-2 list-inside list-disc space-y-1">
                    {importErrors.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}
                  </ul>
                </section>
              )}
              {importPreview && (
                <section aria-label="Payroll import preview" className="space-y-3 rounded-lg border border-teal-200 bg-teal-50/40 p-4">
                  <div>
                    <h3 className="font-semibold text-slate-950">Review payroll import</h3>
                    <p className="mt-1 text-sm text-slate-700">{importPreview.payslips.length} payslips validated{importPreview.design ? ` · ${importPreview.design} design` : ""}. Confirm to add them to the in-memory batch. No records are saved by this action.</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] text-left text-sm">
                      <thead className="bg-white text-xs uppercase text-slate-600"><tr><th className="p-2">Employee</th><th className="p-2">Employee Number</th><th className="p-2">Payroll Period</th><th className="p-2">Earnings</th><th className="p-2">Deductions</th><th className="p-2">Net Pay</th></tr></thead>
                      <tbody>{importPreview.payslips.map((slip) => {
                        const gross = sumPayslipCents(slip.earnings);
                        const deductionsTotal = sumPayslipCents(slip.deductions);
                        return <tr key={`${slip.employeeNumber}:${slip.payrollPeriod}`} className="border-t border-slate-200">
                          <td className="p-2">{slip.employeeName}</td>
                          <td className="p-2">{slip.employeeNumber}</td>
                          <td className="p-2">{slip.payrollPeriod}</td>
                          <td className="p-2">{formatCents(gross)}</td>
                          <td className="p-2">{formatCents(deductionsTotal)}</td>
                          <td className="p-2">{gross !== null && deductionsTotal !== null ? formatCents(gross - deductionsTotal) : "—"}</td>
                        </tr>;
                      })}</tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={confirmImport} className="min-h-10 rounded bg-teal-700 px-4 text-sm font-semibold text-white">Confirm and add to batch</button>
                    <button type="button" onClick={() => { setImportPreview(null); setImportErrors([]); setNotice(""); }} className="min-h-10 rounded border border-slate-300 px-4 text-sm">Cancel import</button>
                  </div>
                </section>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-semibold text-slate-700">Employee name *
                  <input value={employeeName} maxLength={200} onChange={(event) => setEmployeeName(event.target.value)} className={fieldClass} />
                </label>
                <label className="text-sm font-semibold text-slate-700">Employee Number *
                  <input value={employeeNumber} maxLength={100} inputMode="text" onChange={(event) => setEmployeeNumber(event.target.value)} className={fieldClass} />
                </label>
                <label className="text-sm font-semibold text-slate-700">Employee ID / Passport Number (optional)
                  <input value={employeeId} maxLength={100} aria-invalid={Boolean(employeeIdError)} aria-describedby={employeeIdError ? "employee-id-error" : undefined} onChange={(event) => setEmployeeId(event.target.value)} className={fieldClass} />
                  {employeeIdError && <span id="employee-id-error" role="alert" className="mt-1 block text-xs font-normal text-red-700">{employeeIdError}</span>}
                </label>
                <label className="text-sm font-semibold text-slate-700">Employee Income Tax Number (optional)
                  <input value={incomeTaxNumber} maxLength={100} inputMode="numeric" aria-invalid={Boolean(incomeTaxNumberError)} aria-describedby={incomeTaxNumberError ? "income-tax-number-error" : undefined} onChange={(event) => setIncomeTaxNumber(event.target.value)} className={fieldClass} />
                  {incomeTaxNumberError && <span id="income-tax-number-error" role="alert" className="mt-1 block text-xs font-normal text-red-700">{incomeTaxNumberError}</span>}
                </label>
                <label className="text-sm font-semibold text-slate-700">Payroll period *
                  <input type="month" value={period} onChange={(event) => setPeriod(event.target.value)} className={fieldClass} />
                </label>
                <div className="min-h-11 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <span className="block font-semibold text-slate-700">Currency</span>
                  <strong className="mt-1 block text-slate-900">R — South African Rand</strong>
                </div>
                <label className="text-sm font-semibold text-slate-700">Department (optional)
                  <input list="department-options" value={department} maxLength={100} onChange={(event) => setDepartment(event.target.value)} className={fieldClass} />
                  <datalist id="department-options">
                    {[...new Set([...departmentOptions, ...customItems.filter((item) => item.itemType === "department").map((item) => item.name)])].map((item) => <option key={item} value={item} />)}
                  </datalist>
                </label>
                {access.canManage && (
                  <div className="flex items-end gap-2">
                    <label className="flex-1 text-sm font-semibold text-slate-700">Custom Department
                      <input value={customDepartmentName} maxLength={100} onChange={(event) => setCustomDepartmentName(event.target.value)} className={fieldClass} />
                    </label>
                    <button type="button" onClick={() => void createDepartment()} className="mb-0.5 min-h-11 rounded border border-teal-700 px-3 text-sm text-teal-800">Add Department</button>
                  </div>
                )}
                <label className="text-sm font-semibold text-slate-700">Payment date (optional)
                  <input type="date" value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className={fieldClass} />
                </label>
                <label className="text-sm font-semibold text-slate-700">Payroll frequency (optional)
                  <input list="frequency-options" value={frequency} maxLength={50} onChange={(event) => setFrequency(event.target.value)} className={fieldClass} />
                  <datalist id="frequency-options">
                    {frequencyOptions.map((item) => <option key={item} value={item} />)}
                  </datalist>
                </label>
              </div>
              <div className="grid gap-5 lg:grid-cols-2">
                        <LineItems title="Earnings" items={earnings} onChange={setEarnings} options={earningOptions} customOptions={customItems.filter((item) => item.itemType === "earning").map((item) => item.name)} canManage={access.canManage} workspaceId={workspaceId} onCustomCreated={async () => load()} />
                        <LineItems title="Deductions" items={deductions} onChange={setDeductions} options={deductionOptions} customOptions={customItems.filter((item) => item.itemType === "deduction").map((item) => item.name)} canManage={access.canManage} workspaceId={workspaceId} onCustomCreated={async () => load()} />
              </div>
              <div className="grid gap-2 rounded-lg bg-slate-50 p-4 text-sm sm:grid-cols-3">
                        <p>Gross earnings: <strong>{formatCents(totals.gross)}</strong></p>
                        <p>Total deductions: <strong>{formatCents(totals.deductions)}</strong></p>
                        <p>Net pay: <strong className={(totals.net ?? 0) < 0 ? "text-red-700" : "text-teal-800"}>{formatCents(totals.net)}</strong></p>
              </div>
              {hasInvalidAmount(earnings) || hasInvalidAmount(deductions) ? <p role="alert" className="text-sm text-red-700">Each amount is required and must be a non-negative Rand amount with no more than two decimal places.</p> :
                amountsOverLimit ? <p role="alert" className="text-sm text-red-700">Gross earnings and total deductions cannot exceed R 1,000,000,000.00.</p> :
                  deductionsExceedGross ? <p role="alert" className="text-sm text-red-700">Total deductions cannot exceed gross earnings.</p> : null}
              <p id="payslip-required-fields" className="text-sm text-slate-600">
                To generate a payslip, enter an employee name and number, payroll period, and at least one earning with a description and valid amount. Each deduction also needs a description and valid amount.
              </p>
              <div className="flex flex-wrap gap-3">
                <button type="button" aria-describedby="payslip-required-fields" disabled={!validCurrent || queued.length >= 50} onClick={addToQueue} className="min-h-11 rounded border border-teal-700 px-4 font-semibold text-teal-800 disabled:opacity-50">Add payslip to batch</button>
                <button type="button" aria-describedby="payslip-required-fields" disabled={busy || (!queued.length && !validCurrent) || Boolean(versionOfPayslipId && queued.length > 1)} onClick={() => void downloadPayslips()} className="min-h-11 rounded bg-teal-700 px-5 font-semibold text-white disabled:opacity-50">{busy ? "Generating…" : queued.length > 1 ? `Download ${queued.length} PDFs as ZIP` : "Download individual PDF"}</button>
                {queued.length > 0 && <button type="button" onClick={() => setQueued([])} className="min-h-11 rounded border border-slate-300 px-4 text-sm">Clear batch ({queued.length})</button>}
              </div>
              {queued.length > 0 && <p className="text-sm text-slate-600">{queued.length} payslip{queued.length === 1 ? "" : "s"} queued for the downloadable batch.</p>}
              {versionOfPayslipId && <p className="text-sm text-teal-800">The next individual payslip will be saved as a new version. Keep the Employee Number and payroll period unchanged; clear a multi-employee batch first.</p>}
              <LivePayslipPreview
                design={design}
                workspaceId={workspaceId}
                brand={previewBrand}
                employeeName={employeeName}
                employeeId={employeeId}
                employeeNumber={employeeNumber}
                incomeTaxNumber={incomeTaxNumber}
                department={department}
                paymentDate={paymentDate}
                frequency={frequency}
                period={period}
                earnings={earnings}
                deductions={deductions}
                totals={totals}
                includePreparer={includePreparer}
                preparerAvailable={preparerAvailable}
                preparerName={preparerName}
                preparerHasLogo={preparerHasLogo}
              />
              </div>
              <div hidden={activeTab !== "Saved Payslips"}>
                <SavedPayslips
                  workspaceId={workspaceId}
                  selectedPayslipId={versionOfPayslipId}
                  onSelectVersion={setVersionOfPayslipId}
                  onEdit={(payslipId) => void editSavedPayslip(payslipId)}
                  refreshKey={historyRevision}
                  onSummary={setHistorySummary}
                />
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <article className="rounded-lg border border-slate-200 bg-slate-50 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">{label}</p>
      <p className="mt-2 text-xl font-bold text-slate-950">{value}</p>
    </article>
  );
}

function LineItems({
  title,
  items,
  onChange,
  options,
  customOptions,
  canManage,
  workspaceId,
  onCustomCreated,
}: {
  title: string;
  items: EditablePayslipLine[];
  onChange: React.Dispatch<React.SetStateAction<EditablePayslipLine[]>>;
  options: string[];
  customOptions: string[];
  canManage: boolean;
  workspaceId: string;
  onCustomCreated: () => Promise<void>;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [customName, setCustomName] = useState("");
  const [catalogueError, setCatalogueError] = useState("");
  const catalogued = [...new Set([...options, ...customOptions])]
    .filter((item) => item.toLowerCase().includes(search.toLowerCase()));

  async function createCustomItem() {
    setCatalogueError("");
    const name = customName.trim();
    if (!name) return;
    try {
      const itemType = title === "Earnings" ? "earning" : "deduction";
      const response = await fetch(`/api/client/payroll/catalogue?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspace: workspaceId, itemType, name }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Custom catalogue item could not be created."));
      setCustomName("");
      await onCustomCreated();
    } catch (error) {
      setCatalogueError(error instanceof Error ? error.message : "Custom catalogue item could not be created.");
    }
  }

  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 font-semibold text-slate-900">{title}</legend>
      <button type="button" onClick={() => setSearchOpen((open) => !open)} className="min-h-9 rounded border border-slate-300 px-3 text-sm">
        Search {title}
      </button>
      {searchOpen && (
        <div className="space-y-2 rounded border border-slate-200 p-3">
          <input aria-label={`Search ${title}`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${title.toLowerCase()}`} className="min-h-10 w-full rounded border border-slate-300 px-3 text-sm" />
          <div className="max-h-40 overflow-auto">
            {catalogued.map((item) => (
              <button key={item} type="button" onClick={() => {
                onChange((current) => [...current, { description: item, amountInput: "" }]);
                setSearchOpen(false);
                setSearch("");
              }} className="block min-h-9 w-full rounded px-2 text-left text-sm hover:bg-slate-100">{item}</button>
            ))}
            {!catalogued.length && <p className="text-sm text-slate-600">No matches found.</p>}
          </div>
          {canManage && (
            <div className="flex gap-2">
              <input aria-label={`Custom ${title.toLowerCase()} name`} value={customName} onChange={(event) => setCustomName(event.target.value)} placeholder={`+ Add ${title === "Earnings" ? "Earnings" : "Deduction"}`} className="min-h-9 flex-1 rounded border border-slate-300 px-2 text-sm" />
              <button type="button" onClick={() => void createCustomItem()} className="rounded border border-teal-700 px-3 text-sm text-teal-800">Add</button>
            </div>
          )}
          {catalogueError && <p role="alert" className="text-sm text-red-700">{catalogueError}</p>}
        </div>
      )}
      {items.map((item, index) => (
        <div key={`${title}-${index}`} className="grid grid-cols-[1fr_8rem_auto] gap-2">
          <input aria-label={`${title} description ${index + 1}`} maxLength={100} value={item.description} onChange={(event) => onChange((current) => current.map((line, i) => i === index ? { ...line, description: event.target.value } : line))} className="min-h-10 rounded border border-slate-300 px-2 text-sm" />
          <label className="sr-only" htmlFor={`${title.toLowerCase()}-amount-${index}`}>{title} amount {index + 1}</label>
          <input id={`${title.toLowerCase()}-amount-${index}`} aria-label={`${title} amount ${index + 1}`} aria-invalid={parsePayslipAmountToCents(item.amountInput) === null} inputMode="decimal" maxLength={32} type="text" value={item.amountInput} onChange={(event) => onChange((current) => current.map((line, i) => i === index ? { ...line, amountInput: event.target.value } : line))} className="min-h-10 rounded border border-slate-300 px-2 text-sm" />
          <button type="button" aria-label={`Remove ${title.toLowerCase()} ${index + 1}`} onClick={() => onChange((current) => current.filter((_, i) => i !== index))} className="rounded border border-slate-300 px-2 text-sm">×</button>
        </div>
      ))}
      <button type="button" disabled={items.length >= 30} onClick={() => onChange((current) => [...current, { description: "", amountInput: "" }])} className="min-h-9 rounded border border-slate-300 px-3 text-sm disabled:opacity-50">Add {title.toLowerCase()} item</button>
    </fieldset>
  );
}

type SavedPayslipVersion = {
  id: string;
  version_number: number;
  design: PayslipDesign;
  generated_at: string;
  original_filename: string;
};
type SavedPayslip = {
  id: string;
  employee_name: string;
  employee_number: string;
  payroll_period: string;
  created_at: string;
  versions: SavedPayslipVersion[];
};

type PayslipSortColumn = "employee_name" | "employee_number" | "payroll_period" | "created_at";

function SavedPayslips({
  workspaceId,
  selectedPayslipId,
  onSelectVersion,
  onEdit,
  refreshKey,
  onSummary,
}: {
  workspaceId: string;
  selectedPayslipId: string | null;
  onSelectVersion: (payslipId: string | null) => void;
  onEdit: (payslipId: string) => void;
  refreshKey: number;
  onSummary: (summary: PayslipHistorySummary) => void;
}) {
  const [payslips, setPayslips] = useState<SavedPayslip[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [employeeName, setEmployeeName] = useState("");
  const [employeeNumber, setEmployeeNumber] = useState("");
  const [period, setPeriod] = useState("");
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState<PayslipSortColumn>("created_at");
  const [sortDescending, setSortDescending] = useState(true);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  const [loadedQueryKey, setLoadedQueryKey] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const pageSize = 20;
  const queryKey = JSON.stringify([workspaceId, period, employeeName, employeeNumber, page, pageSize, sortBy, sortDescending, refreshKey, refresh]);
  const loading = loadedQueryKey !== queryKey;

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch("/api/client/payslips/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace: workspaceId,
          period,
          employeeName: employeeName.trim(),
          employeeNumber: employeeNumber.trim(),
          page,
          pageSize,
          sortBy,
          sortDescending,
        }),
        cache: "no-store",
        signal: controller.signal,
      }).then(async (response) => {
        const result: unknown = await response.json();
        if (!response.ok || !isRecord(result) || !Array.isArray(result.payslips) ||
            !result.payslips.every(isSavedPayslip) ||
            typeof result.total !== "number" || !Number.isSafeInteger(result.total) ||
            typeof result.page !== "number" || typeof result.pageSize !== "number" ||
            !(result.latestPayrollPeriod === null || typeof result.latestPayrollPeriod === "string") ||
            !(result.selectedPayrollPeriod === null || typeof result.selectedPayrollPeriod === "string")) {
          throw new Error(errorFrom(result, "Saved payslips could not be loaded."));
        }
        if (!period && result.selectedPayrollPeriod) setPeriod(result.selectedPayrollPeriod);
        const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
        if (page > lastPage) {
          setTotal(result.total);
          setPage(lastPage);
          return;
        }
        setPayslips(result.payslips);
        setTotal(result.total);
        onSummary({
          total: result.total,
          employeesOnPage: new Set(result.payslips.map((slip) => slip.employee_number.toLocaleLowerCase("en-US"))).size,
          latestPeriod: result.selectedPayrollPeriod,
        });
        setError("");
      }).catch((loadError: unknown) => {
        if (!controller.signal.aborted) {
          setError(loadError instanceof Error ? loadError.message : "Saved payslips could not be loaded.");
        }
      }).finally(() => {
        if (!controller.signal.aborted) setLoadedQueryKey(queryKey);
      });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [workspaceId, period, employeeName, employeeNumber, page, sortBy, sortDescending, refreshKey, refresh, queryKey, onSummary]);

  async function deletePayslip(payslipId: string) {
    if (!window.confirm("Remove this payslip from the saved list? Its issued versions will be retained.")) return;
    setError("");
    try {
      const response = await fetch(`/api/client/payslips?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payslipId }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(errorFrom(result, "Payslip could not be removed."));
      if (selectedPayslipId === payslipId) onSelectVersion(null);
      setSelectedIds((ids) => ids.filter((id) => id !== payslipId));
      setRefresh((current) => current + 1);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Payslip could not be removed.");
    }
  }

  function sortByColumn(column: PayslipSortColumn) {
    if (sortBy === column) setSortDescending((descending) => !descending);
    else {
      setSortBy(column);
      setSortDescending(column === "created_at");
    }
    setPage(1);
  }

  async function selectAllFiltered() {
    setError("");
    try {
      const response = await fetch("/api/client/payslips/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace: workspaceId,
          period,
          employeeName: employeeName.trim(),
          employeeNumber: employeeNumber.trim(),
          page: 1,
          pageSize: 50,
          sortBy,
          sortDescending,
        }),
        cache: "no-store",
      });
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !Array.isArray(result.payslips) ||
          !result.payslips.every(isSavedPayslip) || typeof result.total !== "number") {
        throw new Error(errorFrom(result, "The filtered payslips could not be selected."));
      }
      if (result.total > 50) {
        throw new Error(`This selection contains ${result.total} payslips. Narrow the filters to 50 or fewer before downloading.`);
      }
      setSelectedIds(result.payslips.map((slip) => slip.id));
    } catch (selectionError) {
      setError(selectionError instanceof Error ? selectionError.message : "The filtered payslips could not be selected.");
    }
  }

  async function downloadSelected(format: "zip" | "excel") {
    if (!selectedIds.length) return;
    setExporting(true);
    setError("");
    try {
      const response = await fetch(`/api/client/payslips/downloads?workspace=${encodeURIComponent(workspaceId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, payslipIds: selectedIds }),
      });
      if (!response.ok) {
        const result: unknown = await response.json();
        throw new Error(errorFrom(result, "Selected payslips could not be exported."));
      }
      downloadBlob(
        await response.blob(),
        filenameFromDisposition(response.headers.get("content-disposition")) ||
          (format === "zip" ? "selected-payslips.zip" : "selected-payslips.xlsx"),
      );
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : "Selected payslips could not be exported.");
    } finally {
      setExporting(false);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const firstItem = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastItem = Math.min(page * pageSize, total);
  const pageIds = payslips.map((slip) => slip.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));

  return (
    <section aria-label="Saved payroll documents" className="space-y-3 rounded-lg border border-slate-200 p-4">
      <header>
        <h3 className="font-semibold text-slate-900">Payroll / Payslips</h3>
        <p className="text-sm text-slate-600">Private Workspace payslips and retained issue history.</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-sm font-medium text-slate-700">Payroll Period
          <input aria-label="Payroll Period" type="month" required value={period}
            onChange={(event) => { setPeriod(event.target.value); setPage(1); }}
            className={fieldClass} />
        </label>
        <label className="text-sm font-medium text-slate-700">Employee name
          <input value={employeeName} onChange={(event) => { setEmployeeName(event.target.value); setPage(1); }} className={fieldClass} />
        </label>
        <label className="text-sm font-medium text-slate-700">Employee number
          <input value={employeeNumber} onChange={(event) => { setEmployeeNumber(event.target.value); setPage(1); }} className={fieldClass} />
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-slate-700">{total} matching payslip{total === 1 ? "" : "s"}</span>
        <button type="button" onClick={() => { setEmployeeName(""); setEmployeeNumber(""); setPage(1); }}
          disabled={!employeeName && !employeeNumber}
          className="min-h-9 rounded border border-slate-300 px-3 text-xs font-semibold disabled:opacity-50">Clear Employee Filters</button>
        <button type="button" onClick={() => void selectAllFiltered()} disabled={loading || exporting} className="min-h-9 rounded border border-slate-300 px-3 text-xs font-semibold">Select all filtered (up to 50)</button>
        <span className="text-xs text-slate-600">{selectedIds.length} selected across loaded pages</span>
        <button type="button" onClick={() => void downloadSelected("zip")} disabled={!selectedIds.length || exporting} className="min-h-9 rounded border border-teal-700 px-3 text-xs font-semibold text-teal-800">{exporting ? "Preparing…" : "Download selected PDFs (ZIP)"}</button>
        <button type="button" onClick={() => void downloadSelected("excel")} disabled={!selectedIds.length || exporting} className="min-h-9 rounded border border-teal-700 px-3 text-xs font-semibold text-teal-800">{exporting ? "Preparing…" : "Export selected to Excel"}</button>
        {selectedIds.length > 0 && <button type="button" onClick={() => setSelectedIds([])} className="min-h-9 rounded border border-slate-300 px-3 text-xs">Clear selection</button>}
      </div>
      {loading ? <p role="status" className="text-sm text-slate-600">Loading saved payslips…</p> :
        total === 0 ? <p className="rounded border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">No saved payslips match this search. Generated payslips will appear here with their preserved issue versions.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1120px] border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
                <tr>
                  <th scope="col" className="border-b border-slate-200 p-3">
                    <input type="checkbox" aria-label="Select all payslips on this page" checked={allPageSelected}
                      onChange={(event) => setSelectedIds((ids) => event.target.checked
                        ? [...new Set([...ids, ...pageIds])]
                        : ids.filter((id) => !pageIds.includes(id)))} />
                  </th>
                  <th scope="col" className="border-b border-slate-200 p-3">
                    <button type="button" onClick={() => sortByColumn("employee_name")} className="font-semibold">
                      Employee Name{sortBy === "employee_name" ? sortDescending ? " ↓" : " ↑" : ""}
                    </button>
                  </th>
                  <th scope="col" className="border-b border-slate-200 p-3">
                    <button type="button" onClick={() => sortByColumn("employee_number")} className="font-semibold">
                      Employee Number{sortBy === "employee_number" ? sortDescending ? " ↓" : " ↑" : ""}
                    </button>
                  </th>
                  <th scope="col" className="border-b border-slate-200 p-3">
                    <button type="button" onClick={() => sortByColumn("payroll_period")} className="font-semibold">
                      Payroll Period{sortBy === "payroll_period" ? sortDescending ? " ↓" : " ↑" : ""}
                    </button>
                  </th>
                  <th scope="col" className="border-b border-slate-200 p-3">Payslip Design</th>
                  <th scope="col" className="border-b border-slate-200 p-3">Latest Version</th>
                  <th scope="col" className="border-b border-slate-200 p-3">Date Generated</th>
                  <th scope="col" className="border-b border-slate-200 p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
            {payslips.map((slip) => {
              const latest = latestPayslipVersion(slip.versions);
              const latestBase = latest
                ? `/api/client/payslips/versions/${encodeURIComponent(latest.id)}?workspace=${encodeURIComponent(workspaceId)}`
                : null;
              return (
                <tr key={slip.id} className="align-top even:bg-slate-50/60">
                  <td className="border-b border-slate-200 p-3">
                    <input type="checkbox" checked={selectedIds.includes(slip.id)}
                      aria-label={`Select payslip for ${slip.employee_name}, ${slip.payroll_period}`}
                      onChange={(event) => setSelectedIds((ids) => event.target.checked
                        ? [...new Set([...ids, slip.id])]
                        : ids.filter((id) => id !== slip.id))} />
                  </td>
                  <td className="border-b border-slate-200 p-3 font-semibold text-slate-900">{slip.employee_name}</td>
                  <td className="border-b border-slate-200 p-3">{slip.employee_number}</td>
                  <td className="border-b border-slate-200 p-3">{formatPayrollPeriod(slip.payroll_period)}</td>
                  <td className="border-b border-slate-200 p-3">
                    {latest ? designs.find((item) => item.value === latest.design)?.label ?? latest.design : "—"}
                  </td>
                  <td className="border-b border-slate-200 p-3">
                    {latest ? `Version ${latest.version_number}` : "—"}
                  </td>
                  <td className="border-b border-slate-200 p-3">
                    {formatDisplayDate((latest?.generated_at ?? slip.created_at).slice(0, 10))}
                  </td>
                  <td className="border-b border-slate-200 p-3">
                    <div className="flex min-w-[210px] flex-wrap gap-2">
                      {latestBase && (
                        <>
                          <a href={`${latestBase}&disposition=inline`} target="_blank" rel="noreferrer" className="font-medium text-teal-800 underline">Preview</a>
                          <a href={`${latestBase}&disposition=attachment`} className="font-medium text-teal-800 underline">Download</a>
                        </>
                      )}
                      <button type="button" disabled={loading} onClick={() => {
                        if (selectedPayslipId === slip.id) onSelectVersion(null);
                        else onEdit(slip.id);
                      }}
                        className="min-h-9 rounded border border-teal-700 px-3 text-xs font-semibold text-teal-800">
                        {selectedPayslipId === slip.id ? "Editing latest" : "Edit latest version"}
                      </button>
                      <button type="button" onClick={() => void deletePayslip(slip.id)}
                        className="min-h-9 rounded border border-slate-300 px-3 text-xs text-slate-700">Remove</button>
                    </div>
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs font-medium text-teal-800 underline">
                        View Version History ({slip.versions.length})
                      </summary>
                      <ul className="mt-2 space-y-2">
                        {slip.versions.map((version) => {
                          const base = `/api/client/payslips/versions/${encodeURIComponent(version.id)}?workspace=${encodeURIComponent(workspaceId)}`;
                          return (
                            <li key={version.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2 text-xs">
                              <span>Version {version.version_number} · {designs.find((item) => item.value === version.design)?.label ?? version.design} · {formatDisplayDate(version.generated_at.slice(0, 10))}</span>
                              <span className="flex gap-3">
                                <a href={`${base}&disposition=inline`} target="_blank" rel="noreferrer" className="font-medium text-teal-800 underline">Preview</a>
                                <a href={`${base}&disposition=attachment`} className="font-medium text-teal-800 underline">Download</a>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  </td>
                </tr>
              );
            })}
              </tbody>
            </table>
          </div>
        )}
      {!loading && total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
          <p className="text-sm text-slate-600">Showing {firstItem}–{lastItem} of {total}</p>
          <nav aria-label="Payslip history pages" className="flex items-center gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((current) => current - 1)}
              className="min-h-9 rounded border border-slate-300 px-3 text-sm disabled:opacity-50">Previous</button>
            <span className="text-sm text-slate-700">Page {page} of {pageCount}</span>
            <button type="button" disabled={page >= pageCount} onClick={() => setPage((current) => current + 1)}
              className="min-h-9 rounded border border-slate-300 px-3 text-sm disabled:opacity-50">Next</button>
          </nav>
        </div>
      )}
    </section>
  );
}

function latestPayslipVersion(versions: SavedPayslipVersion[]) {
  return versions.reduce<SavedPayslipVersion | null>(
    (latest, version) =>
      !latest || version.version_number > latest.version_number ? version : latest,
    null,
  );
}

function isSavedPayslip(value: unknown): value is SavedPayslip {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.employee_name === "string" &&
    typeof value.employee_number === "string" &&
    typeof value.payroll_period === "string" &&
    typeof value.created_at === "string" &&
    Array.isArray(value.versions) &&
    value.versions.every((version) => isRecord(version) &&
      typeof version.id === "string" &&
      typeof version.version_number === "number" &&
      (version.design === "modern" || version.design === "classic" || version.design === "executive") &&
      typeof version.generated_at === "string" &&
      typeof version.original_filename === "string");
}

export function LivePayslipPreview({
  design,
  workspaceId,
  brand,
  employeeName,
  employeeId,
  employeeNumber,
  incomeTaxNumber,
  department,
  paymentDate,
  frequency,
  period,
  earnings,
  deductions,
  totals,
  includePreparer,
  preparerAvailable,
  preparerName,
  preparerHasLogo,
}: {
  design: PayslipDesign;
  workspaceId: string;
  brand: Brand;
  employeeName: string;
  employeeId: string;
  employeeNumber: string;
  incomeTaxNumber: string;
  department: string;
  paymentDate: string;
  frequency: string;
  period: string;
  earnings: EditablePayslipLine[];
  deductions: EditablePayslipLine[];
  totals: { gross: number | null; deductions: number | null; net: number | null };
  includePreparer: boolean;
  preparerAvailable: boolean;
  preparerName: string;
  preparerHasLogo: boolean;
}) {
  const primary = brand.primaryColor || "#123456";
  const accent = brand.accentColor || "#14b8a6";
  const companyLogo = brand.hasLogo ? (
    <Image src={`/api/client/branding/logo?workspace=${encodeURIComponent(workspaceId)}`} alt="" width={80} height={48} unoptimized className="max-h-12 w-auto max-w-20 object-contain" />
  ) : null;
  const dmLogo = <Image src="/deadline-monitor-logo.png" alt="Deadline Monitor" width={40} height={14} className="max-h-4 w-auto max-w-10 object-contain" />;
  const preparer = includePreparer && preparerAvailable ? (
    <div className="flex max-w-[60%] items-center gap-2 text-xs text-slate-600">
      {preparerHasLogo && <Image src={`/api/client/branding/preparer/logo?workspace=${encodeURIComponent(workspaceId)}`} alt="" width={64} height={32} unoptimized className="max-h-8 w-auto max-w-16 shrink-0 object-contain" />}
      <span className="break-words">Prepared by {preparerName}</span>
    </div>
  ) : null;
  const deadlineBrand = <div className="flex items-center gap-2 whitespace-nowrap text-[10px] text-slate-600"><span>Deadline Monitor</span>{dmLogo}</div>;

  if (design === "classic") {
    const rows = [
      ...earnings.map((item) => ({ description: item.description || "Earning", earning: centsForInput(item.amountInput), deduction: null })),
      ...deductions.map((item) => ({ description: item.description || "Deduction", earning: null, deduction: centsForInput(item.amountInput) })),
    ];
    return (
      <div aria-label="Payslip preview" className="mx-auto w-full max-w-2xl border border-slate-300 bg-white p-6 text-slate-950 shadow-sm">
        <header className="grid grid-cols-[1fr_auto] items-start border-b-2 pb-3" style={{ borderColor: "#1e293b" }}>
          <div className="flex items-center gap-3">{companyLogo}<strong>{brand.companyName}</strong></div>
          <div className="text-right text-xs"><b>PAY PERIOD</b><div>{formatPayrollPeriod(period) || "-"}</div></div>
        </header>
        <div className="py-3 text-center"><h3 className="font-serif text-2xl font-bold">EMPLOYEE PAYSLIP</h3><p className="text-xs font-bold tracking-widest">CONFIDENTIAL</p></div>
        <div className="grid grid-cols-2 border border-slate-800 text-xs">
          <div className="border-r border-slate-800 p-2"><b>Employee:</b> {employeeName || "-"}<br /><b>Employee No:</b> {employeeNumber || "-"}<br /><b>ID / Passport:</b> {employeeId || "-"}<br /><b>Income Tax No:</b> {incomeTaxNumber || "-"}<br /><b>Department:</b> {department || "-"}</div>
          <div className="p-2"><b>Payment Date:</b> {formatDisplayDate(paymentDate)}<br /><b>Frequency:</b> {frequency || "-"}<br /><b>Currency:</b> Rand</div>
        </div>
        <table className="mt-4 w-full border-collapse text-xs">
          <thead><tr className="border border-slate-800 bg-slate-100"><th className="border-r border-slate-800 p-2 text-left">DESCRIPTION</th><th className="w-28 border-r border-slate-800 p-2 text-right">EARNINGS (R)</th><th className="w-28 p-2 text-right">DEDUCTIONS (R)</th></tr></thead>
          <tbody>{rows.map((row, index) => <tr key={index} className="border border-slate-800"><td className="border-r border-slate-800 p-2">{row.description}</td><td className="border-r border-slate-800 p-2 text-right">{row.earning === null ? "-" : formatCents(row.earning)}</td><td className="p-2 text-right">{row.deduction === null ? "-" : formatCents(row.deduction)}</td></tr>)}</tbody>
          <tfoot><tr className="border-2 border-slate-950 font-bold"><td className="p-2">TOTALS</td><td className="border-l border-slate-950 p-2 text-right">{formatCents(totals.gross)}</td><td className="border-l border-slate-950 p-2 text-right">{formatCents(totals.deductions)}</td></tr></tfoot>
        </table>
        <div className="mt-4 flex items-center justify-between border-4 border-double border-slate-950 p-3"><strong>NET PAY</strong><strong className="text-lg">{formatCents(totals.net)}</strong></div>
        <div className="mt-5 flex flex-wrap items-end justify-between gap-3 border-t pt-3">{preparer || <div />}<div className="ml-auto">{deadlineBrand}</div></div>
      </div>
    );
  }

  const executive = design === "executive";
  return (
    <div aria-label="Payslip preview" className="mx-auto w-full max-w-2xl border border-slate-300 bg-white p-6 text-slate-950 shadow-sm">
      <header className={executive ? "border-b pb-3" : "grid grid-cols-[1fr_auto] rounded p-3 text-white"} style={executive ? { borderColor: accent } : { backgroundColor: primary }}>
        <div className="flex items-center gap-3">{companyLogo}<strong style={{ color: executive ? "#1e293b" : "#ffffff" }}>{brand.companyName}</strong></div>
        {executive ? <div className="mt-2 flex items-end justify-between"><strong className="text-3xl">PAYSLIP</strong><div className="text-right text-xs"><b>PAY PERIOD</b><div>{formatPayrollPeriod(period) || "-"}</div></div></div> : <div className="text-right text-xs"><b>PAY PERIOD</b><div>{formatPayrollPeriod(period) || "-"}</div></div>}
      </header>
      {!executive && <h3 className="py-4 text-center text-xl font-bold" style={{ color: accent }}>PAYSLIP</h3>}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="rounded bg-slate-100 p-3 text-xs"><b>EMPLOYEE DETAILS</b><p>{employeeName || "-"}</p><p>Employee No.: {employeeNumber || "-"}</p>{employeeId && <p>ID / Passport: {employeeId}</p>}<p>Department: {department || "-"}</p>{incomeTaxNumber && <p>Income Tax No.: {incomeTaxNumber}</p>}</div>
        <div className="rounded bg-slate-100 p-3 text-xs"><b>PAYMENT INFORMATION</b><p>Payment Date: {formatDisplayDate(paymentDate)}</p><p>Frequency: {frequency || "-"}</p><p>Currency: Rand</p></div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <PreviewItems title="EARNINGS" items={earnings} color={executive ? "#1e293b" : primary} />
        <PreviewItems title="DEDUCTIONS" items={deductions} color={executive ? "#1e293b" : accent} />
      </div>
      {executive ? (
        <div className="mt-4 rounded bg-teal-50 p-3 text-xs"><p className="flex justify-between"><span>Gross Earnings</span><b>{formatCents(totals.gross)}</b></p><p className="mt-2 flex justify-between"><span>Total Deductions</span><b>{formatCents(totals.deductions)}</b></p></div>
      ) : (
        <div className="mt-4 grid grid-cols-2 gap-3 text-xs"><div className="rounded bg-teal-50 p-3"><b>Gross earnings</b><div>{formatCents(totals.gross)}</div></div><div className="rounded bg-teal-50 p-3"><b>Deduction total</b><div>{formatCents(totals.deductions)}</div></div></div>
      )}
      <div className="mt-4 flex items-center justify-between rounded p-4 text-white" style={{ backgroundColor: primary }}><strong>NET PAY</strong><strong className="text-xl" style={{ color: "#FFFFFF" }}>{formatCents(totals.net)}</strong></div>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t pt-3">{preparer || <div />}<div className="ml-auto">{deadlineBrand}</div></div>
    </div>
  );
}

function PreviewItems({ title, items, color }: { title: string; items: EditablePayslipLine[]; color: string }) {
  return <div><h3 className="rounded-t p-2 text-sm font-bold text-white" style={{ backgroundColor: color }}>{title}</h3>{items.map((item, index) => <div key={index} className="flex justify-between gap-2 border-b px-2 py-2 text-xs"><span>{item.description || "Item"}</span><span>{formatCents(centsForInput(item.amountInput))}</span></div>)}</div>;
}

export function parsePayrollRows(rows: Array<Record<string, unknown>>): PayslipInput[] {
  const grouped = new Map<string, PayslipInput>();
  for (const raw of rows) {
    const row = new Map(Object.entries(raw).map(([key, value]) => [normalizeHeader(key), value]));
    const employee = stringCell(row.get("employee"));
    const employeeNumber = stringCell(row.get("employeenumber"));
    const id = stringCell(row.get("employeeidpassport") || row.get("employeeid"));
    const incomeTaxNumber = stringCell(row.get("incometaxnumber"));
    const department = stringCell(row.get("department"));
    const paymentDate = stringCell(row.get("paymentdate"));
    const frequency = stringCell(row.get("frequency"));
    const payrollPeriod = stringCell(row.get("payrollperiod"));
    const currency = (stringCell(row.get("currency")) || "ZAR").toUpperCase();
    const type = stringCell(row.get("type")).toLowerCase();
    const description = stringCell(row.get("description"));
    const amount = parsePayslipAmount(String(row.get("amount") ?? ""));
    if (!employee || !payrollPeriod || !/^[A-Z]{3}$/.test(currency) ||
        !description || amount === null ||
        (type !== "earning" && type !== "deduction")) {
      throw new Error("Each Excel row needs its required employee and payroll fields, an earning/deduction type, and a valid amount such as 177,12 or 177.12.");
    }
    const key = `${employeeNumber || id || employee.toLowerCase()}|${payrollPeriod}|${currency}`;
    let payslip = grouped.get(key);
    if (!payslip) {
      payslip = { employeeName: employee, employeeId: id, employeeNumber, incomeTaxNumber, payrollPeriod, currency, department, paymentDate, frequency, earnings: [], deductions: [] };
      grouped.set(key, payslip);
    }
    (type === "earning" ? payslip.earnings : payslip.deductions).push({ description, amount });
  }
  return [...grouped.values()];
}

function normalizeHeader(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function stringCell(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

function formatDisplayDate(value: string) {
  if (!value) return "-";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(`${value}T12:00:00Z`);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat("en-ZA", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatPayrollPeriod(value: string) {
  if (!value) return "";
  if (!/^\d{4}-\d{2}$/.test(value)) return value;
  const [year, month] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, 1));
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat("en-ZA", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function validIdentification(value: string) {
  const text = value.trim();
  return !text || /^\d{13}$/.test(text) ||
    /^[A-Z0-9][A-Z0-9 -]{4,19}$/i.test(text);
}

function isPayslipInput(value: unknown): value is PayslipInput {
  return isRecord(value) &&
    typeof value.employeeName === "string" &&
    typeof value.employeeId === "string" &&
    typeof value.employeeNumber === "string" &&
    typeof value.incomeTaxNumber === "string" &&
    typeof value.payrollPeriod === "string" &&
    typeof value.currency === "string" &&
    typeof value.department === "string" &&
    typeof value.paymentDate === "string" &&
    typeof value.frequency === "string" &&
    Array.isArray(value.earnings) &&
    value.earnings.every((item) => isRecord(item) &&
      typeof item.description === "string" && typeof item.amount === "number") &&
    Array.isArray(value.deductions) &&
    value.deductions.every((item) => isRecord(item) &&
      typeof item.description === "string" && typeof item.amount === "number");
}

function isPayslipDesignValue(value: unknown): value is PayslipDesign {
  return value === "modern" || value === "classic" || value === "executive";
}

function validTaxNumber(value: string) {
  const text = value.trim();
  return !text || /^\d{10}$/.test(text);
}

export function validPayslip(value: PayslipInput) {
  const earningsCents = sumPayslipCents(value.earnings);
  const deductionCents = sumPayslipCents(value.deductions);
  return Boolean(value.employeeName.trim()) && value.employeeName.length <= 200 &&
    Boolean(value.employeeNumber?.trim()) && value.employeeNumber.length <= 100 &&
    value.employeeId.length <= 100 && validIdentification(value.employeeId) &&
    (!value.incomeTaxNumber || validTaxNumber(value.incomeTaxNumber)) &&
    Boolean(value.payrollPeriod.trim()) &&
    typeof value.department === "string" && value.department.length <= 100 &&
    typeof value.paymentDate === "string" && value.paymentDate.length <= 100 &&
    typeof value.frequency === "string" && value.frequency.length <= 50 &&
    /^[A-Z]{3}$/.test(value.currency) && value.earnings.length > 0 &&
    value.earnings.length <= 30 && value.deductions.length <= 30 &&
    [...value.earnings, ...value.deductions].every((item) =>
      item.description.trim().length > 0 &&
      item.description.length <= 100 &&
      Number.isFinite(item.amount) &&
      item.amount >= 0 &&
      item.amount <= 1_000_000_000
    ) &&
    earningsCents !== null && deductionCents !== null &&
    earningsCents <= 100_000_000_000 &&
    deductionCents <= earningsCents;
}

function toPayslipLines(items: EditablePayslipLine[]): PayslipLine[] | null {
  const lines: PayslipLine[] = [];
  for (const item of items) {
    const cents = parsePayslipAmountToCents(item.amountInput);
    if (cents === null) return null;
    lines.push({ description: item.description, amount: cents / 100 });
  }
  return lines;
}

function hasInvalidAmount(items: EditablePayslipLine[]) {
  return items.some((item) => parsePayslipAmountToCents(item.amountInput) === null);
}

function sumEditableCents(items: EditablePayslipLine[]): number | null {
  let total = 0;
  for (const item of items) {
    const cents = parsePayslipAmountToCents(item.amountInput);
    if (cents === null) return null;
    total += cents;
  }
  return Number.isSafeInteger(total) ? total : null;
}

function sumPayslipCents(items: PayslipLine[]): number | null {
  let total = 0;
  for (const item of items) {
    const cents = amountToCents(item.amount);
    if (cents === null || cents / 100 !== item.amount) return null;
    total += cents;
  }
  return Number.isSafeInteger(total) ? total : null;
}

function centsForInput(value: string): number | null {
  return parsePayslipAmountToCents(value);
}

function formatCents(cents: number | null) {
  return cents === null ? "—" : formatRandCents(cents);
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function filenameFromDisposition(value: string | null) {
  const filename = value?.match(/filename="([a-z0-9._-]+)"/i)?.[1];
  return filename && filename.toLocaleLowerCase("en-US").endsWith(".pdf")
    ? filename
    : filename && /\.(zip|xlsx)$/i.test(filename)
      ? filename
      : null;
}

function isBrand(value: unknown): value is Brand {
  return isRecord(value) &&
    typeof value.companyName === "string" &&
    (value.primaryColor === null || typeof value.primaryColor === "string") &&
    (value.accentColor === null || typeof value.accentColor === "string") &&
    typeof value.hasLogo === "boolean" &&
    typeof value.includePreparerBranding === "boolean";
}

function isAccessMember(value: unknown): value is AccessMember {
  return isRecord(value) && typeof value.userId === "string" &&
    typeof value.name === "string" && typeof value.enabled === "boolean";
}

function isCatalogueItem(value: unknown): value is { itemType: "department" | "earning" | "deduction"; name: string } {
  return isRecord(value) &&
    (value.itemType === "department" || value.itemType === "earning" || value.itemType === "deduction") &&
    typeof value.name === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorFrom(value: unknown, fallback: string) {
  return isRecord(value) && typeof value.error === "string" ? value.error : fallback;
}

const fieldClass = "mt-1 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-slate-900";
