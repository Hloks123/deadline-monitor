import "server-only";

import { deflateRawSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import jsPDF from "jspdf";
import { amountToCents, formatRandCents } from "./payslipAmounts";
import { drawDocumentBrandingFooter, type PdfReportImage } from "./pdfReportTemplate";

export { parsePayslipAmount, parsePayslipAmountToCents } from "./payslipAmounts";

export type PayslipLine = { description: string; amount: number };
export type PayslipInput = {
  employeeName: string;
  employeeId: string;
  employeeNumber: string;
  incomeTaxNumber: string;
  payrollPeriod: string;
  currency: string;
  department: string;
  paymentDate: string;
  frequency: string;
  earnings: PayslipLine[];
  deductions: PayslipLine[];
};
export type PayslipDesign = "modern" | "classic" | "executive";
export type PayslipBranding = {
  companyName: string;
  primaryColor: string;
  accentColor: string;
  companyLogo?: { bytes: Uint8Array; contentType: string };
  preparerName?: string;
  preparerLogo?: { bytes: Uint8Array; contentType: string };
};

const colorPattern = /^#[\da-f]{6}$/i;
const maxLines = 30;
const maxAmount = 1_000_000_000;

export function validatePayslipInput(value: unknown): value is PayslipInput {
  if (!isRecord(value) ||
      !isNonEmptyString(value.employeeName, 200) ||
      !isString(value.employeeId, 100) ||
      !isNonEmptyString(value.employeeNumber, 100) ||
      !isString(value.incomeTaxNumber, 100) ||
      !isNonEmptyString(value.payrollPeriod, 100) ||
      !isString(value.department, 100) ||
      !isString(value.paymentDate, 100) ||
      !isString(value.frequency, 50) ||
      !isNonEmptyString(value.currency, 3) ||
      value.currency.length !== 3 ||
      !isLineItems(value.earnings) ||
      !isLineItems(value.deductions) ||
      value.earnings.length === 0) return false;
  if (!isValidIdentification(value.employeeId) ||
      !isValidTaxNumber(value.incomeTaxNumber)) return false;
  const grossCents = totalInCents(value.earnings);
  const deductionCents = totalInCents(value.deductions);
  return Number.isSafeInteger(grossCents) && Number.isSafeInteger(deductionCents) &&
    grossCents <= maxAmount * 100 && deductionCents <= grossCents;
}

export function getPayslipTotals(input: PayslipInput) {
  const grossCents = totalInCents(input.earnings);
  const deductionCents = totalInCents(input.deductions);
  if (!Number.isSafeInteger(grossCents) || !Number.isSafeInteger(deductionCents)) {
    throw new Error("Payslip amounts must be valid Rand values.");
  }
  return {
    gross: grossCents / 100,
    deductions: deductionCents / 100,
    netPay: (grossCents - deductionCents) / 100,
  };
}

export function formatRand(amount: number) {
  const cents = amountToCents(amount);
  return cents === null ? "—" : formatRandCents(cents);
}

export function formatPayrollPeriod(value: string) {
  if (/^\d{4}-\d{2}$/.test(value)) {
    const [year, month] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, 1));
    if (!Number.isNaN(date.valueOf())) {
      return new Intl.DateTimeFormat("en-ZA", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(date);
    }
  }
  return value;
}

function formatDisplayDate(value: string) {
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

export async function createPayslipPdf(
  input: PayslipInput,
  design: PayslipDesign,
  branding: PayslipBranding,
) {
  if (!validatePayslipInput(input)) {
    throw new Error("Payslip details are incomplete or invalid.");
  }
  if (!isPayslipDesign(design)) throw new Error("Choose a supported payslip design.");
  if (!colorPattern.test(branding.primaryColor) ||
      !colorPattern.test(branding.accentColor)) {
    throw new Error("Workspace branding contains invalid colours.");
  }

  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 14;
  const primary = rgb(branding.primaryColor);
  const accent = rgb(branding.accentColor);
  const dark = [30, 41, 59] as const;
  const totals = getPayslipTotals(input);
  const dmLogo = readFile(join(process.cwd(), "public", "deadline-monitor-logo.png"));

  const addImageContained = (
    bytes: Uint8Array,
    mime: string,
    x: number,
    y: number,
    maxWidth: number,
    maxHeight: number,
  ) => {
    const data = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
    const properties = pdf.getImageProperties(data);
    const scale = Math.min(maxWidth / properties.width, maxHeight / properties.height);
    const width = properties.width * scale;
    const height = properties.height * scale;
    pdf.addImage(data, mimeToFormat(mime), x, y, width, height);
    return { width, height };
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number, color = [226, 232, 240]) => {
    pdf.setDrawColor(color[0], color[1], color[2]);
    pdf.line(x1, y1, x2, y2);
  };
  const text = (value: string, x: number, y: number, options?: { size?: number; bold?: boolean; color?: readonly number[] }) => {
    pdf.setFont("helvetica", options?.bold ? "bold" : "normal");
    pdf.setFontSize(options?.size ?? 10);
    const color = options?.color ?? dark;
    pdf.setTextColor(color[0], color[1], color[2]);
    pdf.text(value, x, y);
  };
  const wrapped = (value: string, maxWidth: number, size = 8) => {
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(size);
    return pdf.splitTextToSize(value || "-", maxWidth);
  };
  const addHeader = () => {
    if (design === "classic") {
      if (branding.companyLogo) {
        addImageContained(branding.companyLogo.bytes, branding.companyLogo.contentType, margin, 11, 26, 14);
      }
      const nameX = branding.companyLogo ? margin + 30 : margin;
      text(branding.companyName, nameX, 18, { size: 13, bold: true, color: dark });
      text("PAY PERIOD", pageWidth - margin - 48, 15, { size: 6, bold: true, color: dark });
      text(formatPayrollPeriod(input.payrollPeriod), pageWidth - margin - 48, 21, { size: 9, bold: true, color: dark });
      pdf.setDrawColor(dark[0], dark[1], dark[2]);
      pdf.setLineWidth(0.8);
      pdf.line(margin, 31, pageWidth - margin, 31);
      pdf.setFont("times", "bold");
      pdf.setFontSize(19);
      pdf.setTextColor(dark[0], dark[1], dark[2]);
      pdf.text("EMPLOYEE PAYSLIP", pageWidth / 2, 44, { align: "center" });
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(7);
      pdf.setTextColor(dark[0], dark[1], dark[2]);
      pdf.text("CONFIDENTIAL", pageWidth / 2, 50, { align: "center" });
      return;
    }
    if (design === "executive") {
      if (branding.companyLogo) {
        addImageContained(branding.companyLogo.bytes, branding.companyLogo.contentType, margin, 10, 28, 16);
      }
      const nameX = branding.companyLogo ? margin + 32 : margin;
      text(branding.companyName, nameX, 19, { size: 13, bold: true, color: dark });
      text("PAYSLIP", margin, 36, { size: 25, bold: true, color: dark });
      text("EMPLOYEE PAYSLIP", margin, 43, { size: 7, bold: true, color: dark });
      text("PAY PERIOD", pageWidth - margin - 52, 17, { size: 6, bold: true, color: accent });
      text(formatPayrollPeriod(input.payrollPeriod), pageWidth - margin - 52, 23, { size: 8, bold: true });
      drawLine(margin, 48, pageWidth - margin, 48, accent);
      pdf.setTextColor(accent[0], accent[1], accent[2]);
      return;
    }
    pdf.setFillColor(primary[0], primary[1], primary[2]);
    pdf.roundedRect(margin, 9, pageWidth - margin * 2, 24, 2, 2, "F");
    if (branding.companyLogo) {
      addImageContained(branding.companyLogo.bytes, branding.companyLogo.contentType, margin + 4, 12, 22, 18);
    }
    const nameX = branding.companyLogo ? margin + 30 : margin + 4;
    text(branding.companyName, nameX, 22, { size: 12, bold: true, color: [255, 255, 255] });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.setTextColor(255, 255, 255);
    pdf.text("PAY PERIOD", pageWidth - margin - 4, 17, { align: "right" });
    pdf.text(formatPayrollPeriod(input.payrollPeriod), pageWidth - margin - 4, 23, { align: "right" });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(16);
    pdf.setTextColor(255, 255, 255);
    pdf.text("PAYSLIP", pageWidth / 2, 43, { align: "center" });
  };
  const addEmployeeDetails = (top: number) => {
    if (design === "classic") {
      const width = pageWidth - margin * 2;
      const col1 = 24;
      const col2 = 36;
      const col3 = 34;
      const rowHeight = 8;
      const data = [
        ["Employee", input.employeeName, "Payment Date", input.paymentDate?.trim() ? formatDisplayDate(input.paymentDate.trim()) : "-"],
        ["Employee No:", input.employeeNumber, "Frequency:", input.frequency?.trim() || "-"],
        ["ID / Passport:", input.employeeId?.trim() || "-", "Currency:", "Rand"],
        ["Department", input.department?.trim() || "-", "Income Tax No:", input.incomeTaxNumber?.trim() || "-"],
      ];
      pdf.setDrawColor(dark[0], dark[1], dark[2]);
      pdf.setLineWidth(0.25);
      data.forEach((row, rowIndex) => {
        const y = top + rowIndex * rowHeight;
        pdf.rect(margin, y, width, rowHeight);
        pdf.line(margin + col1, y, margin + col1, y + rowHeight);
        pdf.line(margin + col1 + col2, y, margin + col1 + col2, y + rowHeight);
        pdf.line(margin + col1 + col2 + col3, y, margin + col1 + col2 + col3, y + rowHeight);
        text(row[0], margin + 2, y + 5.2, { size: 7, bold: true });
        text(row[1], margin + col1 + 2, y + 5.2, { size: 7 });
        text(row[2], margin + col1 + col2 + 2, y + 5.2, { size: 7, bold: true });
        text(row[3], margin + col1 + col2 + col3 + 2, y + 5.2, { size: 7 });
      });
      return top + rowHeight * 4 + 6;
    }
    if (design === "executive") {
      const colWidth = (pageWidth - margin * 2 - 8) / 2;
      pdf.setFillColor(240, 249, 249);
      pdf.roundedRect(margin, top, colWidth, 50, 2, 2, "F");
      pdf.roundedRect(margin + colWidth + 8, top, colWidth, 50, 2, 2, "F");
      text("EMPLOYEE DETAILS", margin + 5, top + 8, { size: 7, bold: true, color: accent });
        const employeeNameLines = wrapped(input.employeeName, colWidth - 10, 8.5);
        text("Employee:", margin + 5, top + 16, { size: 7, bold: true, color: accent });
        employeeNameLines.forEach((line: string, index: number) =>
          text(line, margin + 5, top + 21 + index * 4.2, { size: 8.5, bold: true }),
        );
        const employeeSecondaryY = top + 21 + employeeNameLines.length * 4.2;
        text(`Employee No.: ${input.employeeNumber}`, margin + 5, employeeSecondaryY + 3, { size: 8 });
        text(`ID / Passport: ${input.employeeId?.trim() || "-"}`, margin + 5, employeeSecondaryY + 10, { size: 8 });
        if (input.incomeTaxNumber?.trim()) text(`Income Tax No.: ${input.incomeTaxNumber.trim()}`, margin + 5, employeeSecondaryY + 17, { size: 7.5 });
      text("PAYMENT INFORMATION", margin + colWidth + 13, top + 8, { size: 7, bold: true, color: accent });
      text(`Payment date: ${input.paymentDate?.trim() ? formatDisplayDate(input.paymentDate.trim()) : "-"}`, margin + colWidth + 13, top + 17, { size: 8.5 });
      text(`Frequency: ${input.frequency?.trim() || "-"}`, margin + colWidth + 13, top + 26, { size: 8 });
      text("Currency: Rand", margin + colWidth + 13, top + 35, { size: 8 });
      text(`Department: ${input.department?.trim() || "-"}`, margin + colWidth + 13, top + 44, { size: 8 });
      return top + 58;
    }
    const colWidth = (pageWidth - margin * 2 - 5) / 2;
    pdf.setFillColor(232, 242, 248);
    pdf.roundedRect(margin, top - 5, colWidth, 42, 1.5, 1.5, "F");
    pdf.roundedRect(margin + colWidth + 5, top - 5, colWidth, 42, 1.5, 1.5, "F");
    text("EMPLOYEE DETAILS", margin + 4, top + 2, { size: 7, bold: true, color: dark });
    const employeeNameLines = wrapped(input.employeeName, colWidth - 8, 8);
    text("Employee:", margin + 4, top + 10, { size: 7, bold: true, color: dark });
    employeeNameLines.forEach((line: string, index: number) =>
      text(line, margin + 4, top + 16 + index * 4.2, { size: 8, bold: true }),
    );
    const secondEmployeeY = top + 16 + employeeNameLines.length * 4.2;
    text(`Employee No.: ${input.employeeNumber}`, margin + 4, secondEmployeeY, { size: 8 });
    text(`ID / Passport: ${input.employeeId?.trim() || "-"}`, margin + 4, secondEmployeeY + 7, { size: 8 });
    if (input.incomeTaxNumber?.trim()) text(`Income Tax No.: ${input.incomeTaxNumber.trim()}`, margin + 4, secondEmployeeY + 14, { size: 7.5 });
    text(`Department: ${input.department?.trim() || "-"}`, margin + colWidth + 9, top + 32, { size: 8 });
    text("PAYMENT INFORMATION", margin + colWidth + 9, top + 2, { size: 7, bold: true, color: dark });
    text(`Payment date: ${input.paymentDate?.trim() ? formatDisplayDate(input.paymentDate.trim()) : "-"}`, margin + colWidth + 9, top + 11, { size: 8 });
    text(`Frequency: ${input.frequency?.trim() || "-"}`, margin + colWidth + 9, top + 18, { size: 8 });
    text("Currency: Rand", margin + colWidth + 9, top + 25, { size: 8 });
    return top + 44;
  };
  const money = (amount: number) => formatRand(amount);
  const table = (
    heading: string,
    lines: PayslipLine[],
    x: number,
    y: number,
    width: number,
    rowsHeight: number,
    headerColor: readonly number[],
    includeTitle = true,
  ) => {
    let cursor = y;
    if (includeTitle) {
      text(heading.toUpperCase(), x, cursor, { size: 8, bold: true, color: headerColor });
      cursor += 6;
    }
    pdf.setFillColor(headerColor[0], headerColor[1], headerColor[2]);
    pdf.rect(x, cursor, width, 7, "F");
    text("Description", x + 2, cursor + 4.7, { size: 7, bold: true, color: [255, 255, 255] });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(7);
    pdf.setTextColor(255, 255, 255);
    pdf.text("Amount", x + width - 2, cursor + 4.7, { align: "right" });
    cursor += 7;
    for (const [index, item] of lines.entries()) {
      const descriptionLines = wrapped(item.description, width - 22, 8);
      const rowHeight = Math.max(rowsHeight, descriptionLines.length * 4 + 4);
      if (cursor + rowHeight > pageHeight - 22) {
        pdf.addPage();
        addHeader();
        cursor = 55;
        text(heading.toUpperCase(), x, cursor, { size: 8, bold: true, color: headerColor });
        cursor += 6;
        pdf.setFillColor(headerColor[0], headerColor[1], headerColor[2]);
        pdf.rect(x, cursor, width, 7, "F");
        text("Description", x + 2, cursor + 4.7, { size: 7, bold: true, color: [255, 255, 255] });
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(7);
        pdf.setTextColor(255, 255, 255);
        pdf.text("Amount", x + width - 2, cursor + 4.7, { align: "right" });
        cursor += 7;
      }
      if (index % 2 === 0) {
        pdf.setFillColor(248, 250, 252);
        pdf.rect(x, cursor, width, rowHeight, "F");
      }
      descriptionLines.forEach((line: string, lineIndex: number) =>
        text(line, x + 2, cursor + 5.4 + lineIndex * 4, { size: 8 }),
      );
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(8);
      pdf.setTextColor(dark[0], dark[1], dark[2]);
      pdf.text(money(item.amount), x + width - 2, cursor + rowsHeight * 0.68, { align: "right" });
      cursor += rowHeight;
    }
    drawLine(x, cursor, x + width, cursor);
    return cursor;
  };

  addHeader();
  let y = addEmployeeDetails(design === "classic" ? 62 : 51);
  if (design === "modern") {
    const gap = 6;
    const colWidth = (pageWidth - margin * 2 - gap) / 2;
    const tableTop = y + 3;
    const earnEnd = table("Earnings", input.earnings, margin, tableTop, colWidth, 8, primary);
    const deductEnd = table("Deductions", input.deductions, margin + colWidth + gap, tableTop, colWidth, 8, accent);
    pdf.setFillColor(240, 249, 249);
    pdf.rect(margin, earnEnd, colWidth, 8, "F");
    text("Gross earnings", margin + 2, earnEnd + 5.4, { size: 8, bold: true });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.text(money(totals.gross), margin + colWidth - 2, earnEnd + 5.4, { align: "right" });
    pdf.setFillColor(240, 249, 249);
    pdf.rect(margin + colWidth + gap, deductEnd, colWidth, 8, "F");
    text("Deductions total", margin + colWidth + gap + 2, deductEnd + 5.4, { size: 8, bold: true });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.text(money(totals.deductions), margin + colWidth * 2 + gap - 2, deductEnd + 5.4, { align: "right" });
    y = Math.max(earnEnd, deductEnd) + 11;

    pdf.setFillColor(primary[0], primary[1], primary[2]);
    pdf.roundedRect(margin, y, pageWidth - margin * 2, 23, 2, 2, "F");
    text("NET PAY", margin + 6, y + 15, { size: 11, bold: true, color: [255, 255, 255] });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(15);
    pdf.setTextColor(255, 255, 255);
    pdf.text(money(totals.netPay), pageWidth - margin - 6, y + 15, { align: "right" });
  } else if (design === "classic") {
    const width = pageWidth - margin * 2;
    const descriptionWidth = 82;
    const earningsWidth = 42;
    const earningsX = margin + descriptionWidth;
    const deductionsX = earningsX + earningsWidth;
    pdf.setDrawColor(dark[0], dark[1], dark[2]);
    pdf.setLineWidth(0.25);
    pdf.setFillColor(245, 247, 250);
    pdf.rect(margin, y, width, 9, "F");
    text("DESCRIPTION", margin + 3, y + 6.2, { size: 7, bold: true });
    text("EARNINGS (R)", earningsX + earningsWidth / 2, y + 6.2, { size: 7, bold: true });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(7);
    pdf.text(
      "DEDUCTIONS (R)",
      deductionsX + (pageWidth - margin - deductionsX) / 2,
      y + 6.2,
      { align: "center" },
    );
    y += 9;

    const rows = [
      ...input.earnings.map((earning) => ({ earning, deduction: undefined })),
      ...input.deductions.map((deduction) => ({ earning: undefined, deduction })),
    ];
    for (const { earning, deduction } of rows) {
      const description = earning?.description ?? deduction?.description ?? "-";
      const descriptionLines = wrapped(description, descriptionWidth - 6, 8);
      const rowHeight = Math.max(8, descriptionLines.length * 4 + 4);
      if (y + rowHeight > pageHeight - 22) {
        pdf.addPage();
        addHeader();
        y = 55;
      }
      pdf.setDrawColor(dark[0], dark[1], dark[2]);
      pdf.setLineWidth(0.25);
      pdf.rect(margin, y, width, rowHeight);
      pdf.line(earningsX, y, earningsX, y + rowHeight);
      pdf.line(deductionsX, y, deductionsX, y + rowHeight);
      pdf.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);
      descriptionLines.forEach((line: string, index: number) =>
        text(line, margin + 3, y + 5.4 + index * 4, { size: 8 }),
      );
      if (earning) {
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8);
        pdf.setTextColor(dark[0], dark[1], dark[2]);
        pdf.text(money(earning.amount), earningsX + earningsWidth - 3, y + 5.4, { align: "right" });
      } else {
        pdf.text("-", earningsX + earningsWidth - 3, y + 5.4, { align: "right" });
      }
      if (deduction) {
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(8);
        pdf.setTextColor(dark[0], dark[1], dark[2]);
        pdf.text(money(deduction.amount), pageWidth - margin - 3, y + 5.4, { align: "right" });
      } else {
        pdf.text("-", pageWidth - margin - 3, y + 5.4, { align: "right" });
      }
      y += rowHeight;
    }
    pdf.setDrawColor(dark[0], dark[1], dark[2]);
    pdf.setLineWidth(0.25);
    pdf.rect(margin, y, width, 9);
    pdf.line(earningsX, y, earningsX, y + 9);
    pdf.line(deductionsX, y, deductionsX, y + 9);
    text("TOTALS", margin + 3, y + 6, { size: 8, bold: true });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.text(money(totals.gross), earningsX + earningsWidth - 3, y + 6, { align: "right" });
    pdf.text(money(totals.deductions), pageWidth - margin - 3, y + 6, { align: "right" });
    y += 15;
    pdf.setDrawColor(dark[0], dark[1], dark[2]);
    pdf.setLineWidth(0.25);
    pdf.rect(margin, y, width, 17);
    pdf.rect(margin + 1.2, y + 1.2, width - 2.4, 14.6);
    text("NET PAY", margin + 5, y + 11.5, { size: 11, bold: true, color: dark });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(16);
    pdf.setTextColor(dark[0], dark[1], dark[2]);
    pdf.text(money(totals.netPay), pageWidth - margin - 5, y + 11.5, { align: "right" });
  } else {
    const half = (pageWidth - margin * 2 - 8) / 2;
    const tableTop = y + 4;
    const leftEnd = table("Earnings", input.earnings, margin, tableTop, half, 9, dark);
    const rightEnd = table("Deductions", input.deductions, margin + half + 8, tableTop, half, 9, dark);
    y = Math.max(leftEnd, rightEnd) + 12;

    pdf.setFillColor(240, 249, 249);
    pdf.roundedRect(margin, y, pageWidth - margin * 2, 32, 3, 3, "F");
    text("Gross earnings", margin + 6, y + 10, { size: 8, bold: true, color: dark });
    text(money(totals.gross), margin + 6, y + 18, { size: 10, bold: true });
    text("Total deductions", margin + 6, y + 26, { size: 8, bold: true, color: dark });
    text(money(totals.deductions), margin + 60, y + 26, { size: 10, bold: true });
    y += 38;
    pdf.setFillColor(primary[0], primary[1], primary[2]);
    pdf.roundedRect(margin, y, pageWidth - margin * 2, 23, 2, 2, "F");
    text("NET PAY", margin + 6, y + 15, { size: 11, bold: true, color: [255, 255, 255] });
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(14);
    pdf.setTextColor(255, 255, 255);
    pdf.text(money(totals.netPay), pageWidth - margin - 6, y + 15, { align: "right" });
  }

  const toPdfImage = (bytes: Uint8Array, contentType: string): PdfReportImage => {
    const dataUrl = `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
    const properties = pdf.getImageProperties(dataUrl);
    return {
      dataUrl,
      width: properties.width,
      height: properties.height,
      format: mimeToFormat(contentType),
    };
  };
  const deadlineLogo = toPdfImage(new Uint8Array(await dmLogo), "image/png");
  const preparerLogo = branding.preparerLogo
    ? toPdfImage(branding.preparerLogo.bytes, branding.preparerLogo.contentType)
    : undefined;
  drawDocumentBrandingFooter(pdf, deadlineLogo, {
    lineColor: branding.primaryColor,
    preparer: branding.preparerName
      ? { name: branding.preparerName, ...(preparerLogo ? { logo: preparerLogo } : {}) }
      : undefined,
  });
  return new Uint8Array(pdf.output("arraybuffer"));
}

export function createZip(files: Array<{ name: string; bytes: Uint8Array }>) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name.replace(/[\\/\\:*?"<>|]/g, "-"), "utf8");
    const data = Buffer.from(file.bytes);
    const compressed = requireDeflate(data);
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0, 6);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, compressed);

    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(0, 8);
    directory.writeUInt16LE(8, 10);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(compressed.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, name);
    offset += header.length + name.length + compressed.length;
  }
  const directoryBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, directoryBytes, end]));
}

function requireDeflate(data: Buffer) {
  return deflateRawSync(data);
}

function crc32(data: Buffer) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isPayslipDesign(value: string): value is PayslipDesign {
  return value === "modern" || value === "classic" || value === "executive";
}

function isLineItems(value: unknown): value is PayslipLine[] {
  return Array.isArray(value) && value.length <= maxLines &&
    value.every((item) => {
      if (!isRecord(item) || !isNonEmptyString(item.description, 100) ||
          typeof item.amount !== "number" || !Number.isFinite(item.amount) ||
          item.amount < 0 || item.amount > maxAmount) return false;
      const cents = amountToCents(item.amount);
      return cents !== null && cents / 100 === item.amount;
    });
}

function totalInCents(items: PayslipLine[]) {
  return items.reduce((sum, item) => sum + (amountToCents(item.amount) ?? Number.NaN), 0);
}

function rgb(hex: string): [number, number, number] {
  const value = hex.slice(1);
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function mimeToFormat(mime: string): "PNG" | "JPEG" | "WEBP" {
  if (mime === "image/png") return "PNG";
  if (mime === "image/jpeg") return "JPEG";
  if (mime === "image/webp") return "WEBP";
  throw new Error("Unsupported logo format.");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidIdentification(value: string) {
  const text = value.trim();
  if (!text) return true;
  return /^\d{13}$/.test(text) ||
    /^[A-Z0-9][A-Z0-9 -]{4,19}$/i.test(text);
}

export function isValidTaxNumber(value: string) {
  const text = value.trim();
  return !text || /^\d{10}$/.test(text);
}

function isString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}

function isNonEmptyString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}
