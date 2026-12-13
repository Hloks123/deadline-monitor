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
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");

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
  ].join("-");

  const version =
    options.includeVersion &&
    Number.isSafeInteger(identity.versionNumber) &&
    (identity.versionNumber ?? 0) > 1
      ? `-v${identity.versionNumber}`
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
    const key = base.toLocaleLowerCase("en-US");

    if (!used.has(key)) {
      used.add(key);
      return base;
    }

    const stem = base.slice(0, -4);
    let suffix = 2;
    let candidate = `${stem}-${suffix}.pdf`;

    while (used.has(candidate.toLocaleLowerCase("en-US"))) {
      suffix += 1;
      candidate = `${stem}-${suffix}.pdf`;
    }

    used.add(candidate.toLocaleLowerCase("en-US"));
    return candidate;
  });
}
