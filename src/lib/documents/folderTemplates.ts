export type FolderTemplate = {
  id: string;
  name: string;
  children: readonly { id: string; name: string }[];
};

export const folderTemplates: readonly FolderTemplate[] = [
  { id: "company-registration", name: "Company Registration and CIPC", children: [
    { id: "registration", name: "Registration Certificates" },
    { id: "cipc-filings", name: "CIPC Filings and Returns" },
    { id: "directors", name: "Directors and Changes" },
    { id: "ownership", name: "Ownership and Shareholders" },
  ] },
  { id: "governance-legal", name: "Governance and Legal", children: [
    { id: "contracts", name: "Contracts and Agreements" },
    { id: "board", name: "Board and Meeting Records" },
    { id: "policies", name: "Policies and Procedures" },
    { id: "legal", name: "Legal Matters" },
  ] },
  { id: "accounting-finance", name: "Accounting and Finance", children: [
    { id: "banking", name: "Banking and Statements" },
    { id: "financial-statements", name: "Financial Statements" },
    { id: "invoices", name: "Invoices and Receipts" },
    { id: "budgets", name: "Budgets and Forecasts" },
  ] },
  { id: "sars-tax", name: "SARS and Tax", children: [
    { id: "vat", name: "VAT" },
    { id: "income-tax", name: "Income Tax" },
    { id: "paye", name: "PAYE and Employer Returns" },
    { id: "tax-compliance", name: "Tax Compliance" },
  ] },
  { id: "human-resources", name: "Human Resources and Payroll", children: [
    { id: "employment", name: "Employment Agreements" },
    { id: "payroll", name: "Payroll" },
    { id: "leave", name: "Leave and Attendance" },
    { id: "personnel", name: "Personnel Records" },
  ] },
  { id: "insurance-risk", name: "Insurance and Risk", children: [
    { id: "policies", name: "Insurance Policies" },
    { id: "claims", name: "Claims" },
    { id: "risk-register", name: "Risk Register" },
    { id: "renewals", name: "Renewals and Schedules" },
  ] },
  { id: "property-facilities", name: "Property and Facilities", children: [
    { id: "leases", name: "Leases and Property Agreements" },
    { id: "utilities", name: "Utilities" },
    { id: "maintenance", name: "Maintenance" },
    { id: "permits", name: "Property Permits" },
  ] },
  { id: "fleet-vehicles", name: "Fleet and Vehicles", children: [
    { id: "licences", name: "Vehicle Licences" },
    { id: "roadworthy", name: "Roadworthy Certificates" },
    { id: "maintenance", name: "Service and Maintenance" },
    { id: "fleet-insurance", name: "Fleet Insurance" },
  ] },
  { id: "projects-operations", name: "Projects and Operations", children: [
    { id: "project-plans", name: "Project Plans" },
    { id: "deliverables", name: "Deliverables" },
    { id: "operating-procedures", name: "Operating Procedures" },
    { id: "reports", name: "Project Reports" },
  ] },
  { id: "procurement-suppliers", name: "Procurement and Suppliers", children: [
    { id: "supplier-agreements", name: "Supplier Agreements" },
    { id: "purchase-orders", name: "Purchase Orders" },
    { id: "supplier-compliance", name: "Supplier Compliance" },
    { id: "quotations", name: "Quotations" },
  ] },
  { id: "it-cybersecurity", name: "IT and Cybersecurity", children: [
    { id: "software-licences", name: "Software Licences" },
    { id: "security-policies", name: "Security Policies" },
    { id: "asset-register", name: "Asset Register" },
    { id: "incident-records", name: "Incident Records" },
  ] },
  { id: "education-training", name: "Education and Training", children: [
    { id: "certificates", name: "Training Certificates" },
    { id: "courses", name: "Courses and Materials" },
    { id: "training-plans", name: "Training Plans" },
    { id: "professional", name: "Professional Development" },
  ] },
  { id: "personal-administration", name: "Personal Administration", children: [
    { id: "identity", name: "Identity Documents" },
    { id: "personal-finance", name: "Personal Finance" },
    { id: "personal-insurance", name: "Personal Insurance" },
    { id: "personal-agreements", name: "Personal Agreements" },
  ] },
  { id: "company-compliance", name: "Company Compliance", children: [
    { id: "bbbee", name: "B-BBEE Certificates" },
    { id: "registrations", name: "Compliance Registrations" },
    { id: "audits", name: "Compliance Audits" },
    { id: "good-standing", name: "Letters of Good Standing" },
  ] },
  { id: "health-safety", name: "Health and Safety", children: [
    { id: "assessments", name: "Risk Assessments" },
    { id: "incident-reports", name: "Incident Reports" },
    { id: "inspections", name: "Inspections" },
    { id: "safety-training", name: "Safety Training" },
  ] },
];

export type FolderTemplateSelection = { categoryId: string; childId?: string };

export function resolveFolderTemplateSelection(selections: readonly FolderTemplateSelection[]) {
  const resolved = new Map<string, { category: FolderTemplate; children: Map<string, FolderTemplate["children"][number]> }>();
  for (const selection of selections) {
    const category = folderTemplates.find((entry) => entry.id === selection.categoryId);
    if (!category) throw new Error("Unknown folder template category.");
    const children = selection.childId === undefined
      ? category.children
      : category.children.filter((child) => child.id === selection.childId);
    if (!children.length) throw new Error("Unknown folder template subfolder.");
    let entry = resolved.get(category.id);
    if (!entry) {
      entry = { category, children: new Map() };
      resolved.set(category.id, entry);
    }
    for (const child of children) entry.children.set(child.id, child);
  }
  return [...resolved.values()].map(({ category, children }) => ({
    id: category.id,
    name: category.name,
    children: [...children.values()],
  }));
}

export function suggestFolderTemplate(filename: string): FolderTemplateSelection | null {
  const name = filename.toLowerCase().replace(/_/g, " ");
  if (/\bcipc\b/.test(name)) return { categoryId: "company-registration", childId: "registration" };
  if (/\bvat[\s_-]*201\b/.test(name)) return { categoryId: "sars-tax", childId: "vat" };
  if (/\bb[\s_-]*b[\s_-]*bee\b|\bbbbee\b/.test(name)) return { categoryId: "company-compliance", childId: "bbbee" };
  if (/\binsurance\b.*\bpolic(?:y|ies)\b|\bpolic(?:y|ies)\b.*\binsurance\b/.test(name)) {
    return { categoryId: "insurance-risk", childId: "policies" };
  }
  if (/\bbank(?:ing)?\b.*\bstatements?\b|\bstatements?\b.*\bbank(?:ing)?\b/.test(name)) {
    return { categoryId: "accounting-finance", childId: "banking" };
  }
  return null;
}
