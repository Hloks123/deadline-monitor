export type PayslipFileIdentity = {
  employeeNumber: string;
  employeeName: string;
  payrollPeriod: string;
  versionNumber?: number;
};

function safePart(value: string) {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9._-]+/gi, "_")
    .replace(/_+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 80);
  return cleaned || "unknown";
}

export function payslipFileName(
  identity: PayslipFileIdentity,
  options: { includeVersion?: boolean } = {},
) {
  const base = [
    safePart(identity.employeeNumber),
    safePart(identity.employeeName),
    safePart(identity.payrollPeriod),
  ].join("_");
  const version = options.includeVersion && Number.isSafeInteger(identity.versionNumber) &&
    (identity.versionNumber ?? 0) > 1
    ? `_v${identity.versionNumber}`
    : "";
  return `${base}${version}.pdf`;
}

export function uniquePayslipFileNames(
  identities: PayslipFileIdentity[],
  options: { includeVersion?: boolean } = {},
) {
  const used = new Set<string>();
  return identities.map((identity) => {
    const base = payslipFileName(identity, options);
    if (!used.has(base.toLocaleLowerCase("en-US"))) {
      used.add(base.toLocaleLowerCase("en-US"));
      return base;
    }
    const stem = base.slice(0, -4);
    let suffix = 2;
    let candidate = `${stem}_${suffix}.pdf`;
    while (used.has(candidate.toLocaleLowerCase("en-US"))) {
      suffix += 1;
      candidate = `${stem}_${suffix}.pdf`;
    }
    used.add(candidate.toLocaleLowerCase("en-US"));
    return candidate;
  });
}
