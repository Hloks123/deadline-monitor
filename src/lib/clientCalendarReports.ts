import {
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import jsPDF from "jspdf";
import * as XLSX from "xlsx-js-style";
import { createDocxBrandingFooter } from "./docxBranding";
import type { ClientActivity } from "@/lib/clientActivities";
import {
  activityStatusLabel,
  activityTypeLabel,
  formatCalendarDate,
  getCalendarWeekDays,
} from "@/components/client/calendar/calendarUtils";
import {
  createPdfReportDetails,
  drawBrandedReportFooters,
  drawBrandedReportHeader,
  drawBrandedReportNotes,
  drawBrandedReportTable,
  drawReportSummaryIndicators,
  loadDeadlineMonitorLogo,
  loadWorkspacePreparerBranding,
  loadWorkspaceReportBranding,
  type WorkspacePreparerBranding,
  type WorkspaceReportBranding,
} from "@/lib/pdfReportTemplate";

export type ClientCalendarReportFormat = "csv" | "xlsx" | "pdf" | "docx";
export type ClientCalendarReportType = "monthly_calendar" | "weekly_calendar" | "activity_list";

export type ClientCalendarSummary = {
  total: number;
  tasksScheduled: number;
  completedTasks: number;
  overdueWork: number;
  recordsExpiring: number;
  expiredRecords: number;
  awaitingConfirmation: number;
};

export const clientCalendarReportDisclaimer =
  "Deadline-Monitor information is an operational monitoring aid and not a legal, tax or regulatory compliance certification. Verify deadlines against the relevant authority and source record. No confidential source documents are included.";

export function summarizeClientCalendarActivities(
  activities: ClientActivity[],
  today: string,
): ClientCalendarSummary {
  return {
    total: activities.length,
    tasksScheduled: activities.filter((activity) =>
      ["recurring_task", "assigned_task"].includes(activity.activityType) && activity.status !== "completed" &&
      activity.status !== "cancelled" && activity.status !== "skipped"
    ).length,
    completedTasks: activities.filter((activity) =>
      ["recurring_task", "assigned_task"].includes(activity.activityType) && activity.status === "completed"
    ).length,
    overdueWork: activities.filter((activity) => activity.status === "overdue").length,
    recordsExpiring: activities.filter((activity) =>
      activity.activityType === "record_expiry" &&
      activity.date >= today &&
      activity.status !== "completed" &&
      activity.status !== "expired"
    ).length,
    expiredRecords: activities.filter((activity) =>
      activity.activityType === "record_expiry" && activity.status === "expired"
    ).length,
    awaitingConfirmation: activities.filter((activity) => activity.status === "awaiting_confirmation").length,
  };
}

function activityValues(activity: ClientActivity): string[] {
  return [
    activity.date,
    activity.time || "All day",
    activity.title,
    activityTypeLabel(activity.activityType),
    activity.relatedName || "",
    activity.responsiblePerson || "",
    activity.priority ? activity.priority[0].toUpperCase() + activity.priority.slice(1) : "",
    activityStatusLabel(activity),
    activity.nextAction || "",
  ];
}

const activityColumns = [
  "Date",
  "Time",
  "Activity",
  "Activity Type",
  "Related Record / Tracker",
  "Responsible Person",
  "Priority",
  "Status",
  "Next Action",
];

function activityRows(activities: ClientActivity[]): string[][] {
  return activities.map(activityValues);
}

function safeFilePart(value: string): string {
  return value.trim().replace(/[^a-z0-9-]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "report";
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function generatedAt() {
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(new Date());
}

function csvEscape(value: string): string {
  const safeValue = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safeValue.replaceAll('"', '""')}"`;
}

function downloadCsv(activities: ClientActivity[], name: string) {
  const csv = [activityColumns, ...activityRows(activities)]
    .map((row) => row.map(csvEscape).join(","))
    .join("\r\n");
  downloadBlob(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }), name);
}

function statusStyle(status: string) {
  if (status === "Completed") return { fill: "DCFCE7", text: "166534" };
  if (status === "Overdue" || status === "Expired") return { fill: "FEE2E2", text: "991B1B" };
  if (status === "Awaiting confirmation") return { fill: "EDE9FE", text: "5B21B6" };
  if (status === "Paused" || status === "Cancelled" || status === "Skipped") return { fill: "E2E8F0", text: "334155" };
  return { fill: "DBEAFE", text: "1E40AF" };
}

function brandRgb(value: string | undefined, fallback: string) {
  return (value || fallback).slice(1).toUpperCase();
}

function brandStyles(branding?: WorkspaceReportBranding) {
  return {
    font: { bold: true, sz: 16, color: { rgb: "FFFFFF" } },
    fill: { fgColor: { rgb: brandRgb(branding?.primaryColor, "#0F766E") } },
  };
}

function calendarSheet(
  month: string,
  activities: ClientActivity[],
  organisation: string,
  branding?: WorkspaceReportBranding,
) {
  const monthGridDays = (() => {
    const [year, monthNumber] = month.split("-").map(Number);
    const first = new Date(Date.UTC(year, monthNumber - 1, 1));
    const offset = (first.getUTCDay() + 6) % 7;
    const start = new Date(Date.UTC(year, monthNumber - 1, 1 - offset));
    return Array.from({ length: 42 }, (_, index) => {
      const current = new Date(start);
      current.setUTCDate(start.getUTCDate() + index);
      return current.toISOString().slice(0, 10);
    });
  })();
  const rows: Array<Array<string | { v: string; s: object }>> = [
    [branding?.companyName || "Deadline-Monitor"],
    ["Organisation", organisation],
    ["Monthly Monitoring Calendar", month],
    ["Generated", generatedAt()],
    [],
  ];
  rows.push(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
  for (let week = 0; week < 6; week += 1) {
    rows.push(monthGridDays.slice(week * 7, week * 7 + 7).map((date) => {
      const dayNumber = String(Number(date.slice(-2)));
      const dayActivities = activities.filter((activity) => activity.date === date);
      const content = [dayNumber, ...dayActivities.map((activity) =>
        `${activity.status === "completed" ? "✓" : activity.status === "overdue" || activity.status === "expired" ? "!" : "•"} ${activity.title} [${activityStatusLabel(activity)}]`
      )].join("\n");
      const tone = dayActivities[0] ? statusStyle(activityStatusLabel(dayActivities[0])) : undefined;
      return {
        v: content,
        s: {
          alignment: { vertical: "top", wrapText: true },
          fill: { fgColor: { rgb: tone?.fill || (date.startsWith(`${month}-`) ? "FFFFFF" : "F1F5F9") } },
          font: { color: { rgb: "0F172A" } },
        },
      };
    }));
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["A1"].s = brandStyles(branding);
  sheet["A3"].s = {
    font: { bold: true, color: { rgb: brandRgb(branding?.accentColor, "#14B8A6") } },
  };
  ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].forEach((_, columnIndex) => {
    const cell = sheet[XLSX.utils.encode_cell({ r: 5, c: columnIndex })];
    if (cell) cell.s = {
      font: { bold: true, color: { rgb: "FFFFFF" } },
      fill: { fgColor: { rgb: brandRgb(branding?.primaryColor, "#0F766E") } },
      alignment: { horizontal: "center", vertical: "center" },
    };
  });
  sheet["!cols"] = Array.from({ length: 7 }, () => ({ wch: 28 }));
  sheet["!rows"] = [{ hpt: 26 }, { hpt: 22 }, { hpt: 22 }, { hpt: 22 }, { hpt: 8 }, { hpt: 24 }, ...Array.from({ length: 6 }, () => ({ hpt: 82 }))];
  return sheet;
}

function weekSheet(
  activities: ClientActivity[],
  organisation: string,
  periodLabel: string,
  branding?: WorkspaceReportBranding,
) {
  const firstActivityDate = activities[0]?.date;
  const days = firstActivityDate ? getCalendarWeekDays(firstActivityDate) : [];
  const rows: Array<Array<string | { v: string; s: object }>> = [
    [branding?.companyName || "Deadline-Monitor"],
    ["Organisation", organisation],
    ["Weekly Monitoring Calendar", periodLabel],
    [],
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
    days.map((date) => {
      const dayActivities = activities.filter((activity) => activity.date === date);
      return {
        v: [formatCalendarDate(date, { day: "numeric", month: "short" }), ...dayActivities.map((activity) =>
          `${activity.time ? `${activity.time} ` : ""}${activity.title} [${activityStatusLabel(activity)}]`
        )].join("\n"),
        s: { alignment: { vertical: "top", wrapText: true }, fill: { fgColor: { rgb: "FFFFFF" } } },
      };
    }),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["A1"].s = brandStyles(branding);
  sheet["A3"].s = {
    font: { bold: true, color: { rgb: brandRgb(branding?.accentColor, "#14B8A6") } },
  };
  ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].forEach((_, columnIndex) => {
    const cell = sheet[XLSX.utils.encode_cell({ r: 4, c: columnIndex })];
    if (cell) cell.s = {
      font: { bold: true, color: { rgb: "FFFFFF" } },
      fill: { fgColor: { rgb: brandRgb(branding?.primaryColor, "#0F766E") } },
      alignment: { horizontal: "center", vertical: "center" },
    };
  });
  sheet["!cols"] = Array.from({ length: 7 }, () => ({ wch: 28 }));
  sheet["!rows"] = [{ hpt: 26 }, { hpt: 22 }, { hpt: 22 }, { hpt: 8 }, { hpt: 24 }, { hpt: 160 }];
  return sheet;
}

function exportExcel(
  type: ClientCalendarReportType,
  month: string,
  periodLabel: string,
  activities: ClientActivity[],
  organisation: string,
  name: string,
  branding?: WorkspaceReportBranding,
  preparer?: WorkspacePreparerBranding | null,
) {
  const book = XLSX.utils.book_new();
  if (type !== "activity_list") {
    const sheet = type === "weekly_calendar"
      ? weekSheet(activities, organisation, periodLabel, branding)
      : calendarSheet(month, activities, organisation, branding);
    addExcelBrandingFooter(sheet, type === "weekly_calendar" ? 6 : 12, 6, preparer);
    XLSX.utils.book_append_sheet(book, sheet, type === "weekly_calendar" ? "Week View" : "Calendar");
  }
  const headerRow = 5;
  const activitySheet = XLSX.utils.aoa_to_sheet([
    [branding?.companyName || "Deadline-Monitor"],
    ["Organisation", organisation],
    ["Report", type === "weekly_calendar" ? "Weekly Monitoring Calendar" : type === "monthly_calendar" ? "Monthly Monitoring Calendar" : "Monthly Activity List"],
    ["Reporting period", periodLabel],
    [],
    activityColumns,
    ...activityRows(activities),
  ]);
  activitySheet["A1"].s = brandStyles(branding);
  activitySheet["A3"].s = {
    font: { bold: true, color: { rgb: brandRgb(branding?.accentColor, "#14B8A6") } },
  };
  activitySheet["!cols"] = activityColumns.map((column) => ({ wch: Math.min(34, Math.max(14, column.length + 4)) }));
  activitySheet["!freeze"] = { xSplit: 0, ySplit: headerRow + 1 };
  activityColumns.forEach((_, columnIndex) => {
    const cell = activitySheet[XLSX.utils.encode_cell({ r: headerRow, c: columnIndex })];
    if (cell) cell.s = {
      font: { bold: true, color: { rgb: "FFFFFF" } },
      fill: { fgColor: { rgb: brandRgb(branding?.primaryColor, "#0F766E") } },
      alignment: { wrapText: true, vertical: "center" },
    };
  });
  activitySheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: headerRow, c: 0 }, e: { r: headerRow + activities.length, c: activityColumns.length - 1 } }) };
  activities.forEach((activity, index) => {
    const cell = activitySheet[XLSX.utils.encode_cell({ r: headerRow + 1 + index, c: 7 })];
    if (cell) {
      const color = statusStyle(activityStatusLabel(activity));
      cell.s = { font: { bold: true, color: { rgb: color.text } }, fill: { fgColor: { rgb: color.fill } } };
    }
  });
  addExcelBrandingFooter(activitySheet, headerRow + activities.length + 2, activityColumns.length - 1, preparer);
  XLSX.utils.book_append_sheet(book, activitySheet, "Activity List");
  XLSX.writeFile(book, name);
}

function addExcelBrandingFooter(
  sheet: XLSX.WorkSheet,
  rowIndex: number,
  lastColumn: number,
  preparer?: WorkspacePreparerBranding | null,
) {
  const footerStyle = { font: { color: { rgb: "475569" }, italic: true } };
  const firstCell = XLSX.utils.encode_cell({ r: rowIndex, c: 0 });
  const lastCell = XLSX.utils.encode_cell({ r: rowIndex, c: lastColumn });
  if (preparer?.name.trim()) {
    sheet[firstCell] = { t: "s", v: `Prepared by ${preparer.name}`, s: footerStyle };
  }
  sheet[lastCell] = {
    t: "s",
    v: lastColumn === 0 && preparer?.name.trim()
      ? `Prepared by ${preparer.name} · Deadline Monitor`
      : "Deadline Monitor",
    s: footerStyle,
  };
  sheet["!ref"] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: rowIndex, c: lastColumn },
  });
}

async function exportPdf(
  type: ClientCalendarReportType,
  month: string,
  periodLabel: string,
  organisation: string,
  activities: ClientActivity[],
  summary: ClientCalendarSummary,
  name: string,
  branding?: WorkspaceReportBranding,
  preparer?: WorkspacePreparerBranding | null,
) {
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const title = type === "monthly_calendar" ? "Monthly Monitoring Calendar"
    : type === "weekly_calendar" ? "Weekly Monitoring Calendar" : "Monthly Activity List";
  const details = createPdfReportDetails(title, organisation, periodLabel);
  const logo = await loadDeadlineMonitorLogo();
  let y = drawBrandedReportHeader(pdf, details, branding?.logo, branding);
  y = drawReportSummaryIndicators(pdf, [
    { label: "Total activities", value: summary.total },
    { label: "Tasks scheduled", value: summary.tasksScheduled },
    { label: "Completed tasks", value: summary.completedTasks },
    { label: "Overdue work", value: summary.overdueWork },
    { label: "Records expiring", value: summary.recordsExpiring },
    { label: "Expired records", value: summary.expiredRecords },
    { label: "Awaiting confirmation", value: summary.awaitingConfirmation },
  ], y, branding);

  if (type === "monthly_calendar") {
    const [year, monthNumber] = month.split("-").map(Number);
    const first = new Date(Date.UTC(year, monthNumber - 1, 1));
    const offset = (first.getUTCDay() + 6) % 7;
    const start = new Date(Date.UTC(year, monthNumber - 1, 1 - offset));
    const days = Array.from({ length: 42 }, (_, index) => {
      const current = new Date(start);
      current.setUTCDate(start.getUTCDate() + index);
      return current.toISOString().slice(0, 10);
    });
    const top = y;
    const weekdayHeight = 8;
    const gridHeight = 112;
    const cellWidth = (pageWidth - margin * 2) / 7;
    const cellHeight = gridHeight / 6;
    pdf.setFontSize(8);
    ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].forEach((day, index) => {
      pdf.setFillColor(
        parseInt(brandRgb(branding?.primaryColor, "#0F766E").slice(0, 2), 16),
        parseInt(brandRgb(branding?.primaryColor, "#0F766E").slice(2, 4), 16),
        parseInt(brandRgb(branding?.primaryColor, "#0F766E").slice(4, 6), 16),
      );
      pdf.rect(margin + index * cellWidth, top, cellWidth, weekdayHeight, "F");
      pdf.setTextColor(255, 255, 255);
      pdf.setFont("helvetica", "bold");
      pdf.text(day, margin + index * cellWidth + 1.5, top + 5);
    });
    days.forEach((date, index) => {
      const col = index % 7;
      const row = Math.floor(index / 7);
      const x = margin + col * cellWidth;
      const y = top + weekdayHeight + row * cellHeight;
      const inMonth = date.startsWith(`${month}-`);
      pdf.setFillColor(inMonth ? 255 : 241, inMonth ? 255 : 245, inMonth ? 255 : 249);
      pdf.rect(x, y, cellWidth, cellHeight, "FD");
      pdf.setTextColor(inMonth ? 15 : 148, inMonth ? 23 : 163, inMonth ? 42 : 184);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(8);
      pdf.text(String(Number(date.slice(-2))), x + 1.5, y + 4);
      const dayActivities = activities.filter((activity) => activity.date === date);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(6.5);
      dayActivities.slice(0, 2).forEach((activity, activityIndex) => {
        const status = activityStatusLabel(activity);
        const mark = activity.status === "completed" ? "✓" : activity.status === "overdue" || activity.status === "expired" ? "!" : "•";
        const lines = pdf.splitTextToSize(`${mark} ${activity.time ? `${activity.time} ` : ""}${activity.title} · ${status}`, cellWidth - 3);
        pdf.setTextColor(51, 65, 85);
        const firstLine = lines[0] || "";
        pdf.text(lines.length > 1 ? `${firstLine.slice(0, -1)}…` : firstLine, x + 1.5, y + 9 + activityIndex * 5);
      });
      if (dayActivities.length > 2) {
        pdf.setFontSize(6);
        pdf.text(`+${dayActivities.length - 2} more`, x + 1.5, y + 19);
      }
    });
    y = top + weekdayHeight + gridHeight;
    pdf.addPage();
    y = drawBrandedReportHeader(pdf, details, branding?.logo, branding) + 2;
    y = drawBrandedReportTable(
      pdf,
      details,
      activityColumns,
      activities.map((activity) => ({
        values: activityValues(activity),
        statusColor: statusStyle(activityStatusLabel(activity)),
      })),
      y,
      branding?.logo,
      branding,
    );
  } else {
    y = drawBrandedReportTable(
      pdf,
      details,
      activityColumns,
      activities.map((activity) => ({
        values: activityValues(activity),
        statusColor: statusStyle(activityStatusLabel(activity)),
      })),
      y,
      branding?.logo,
      branding,
    );
  }

  const legend = "Legend: Completed · Scheduled task · Overdue / Expired · Awaiting confirmation · Expiring soon";
  const notesHeight =
    pdf.splitTextToSize(legend, pageWidth - margin * 2).length * 7.5 * 0.42 + 5 +
    pdf.splitTextToSize(clientCalendarReportDisclaimer, pageWidth - margin * 2).length * 7 * 0.42 + 5;
  if (y + notesHeight + 3 > pageHeight - 17) {
    pdf.addPage();
    y = drawBrandedReportHeader(pdf, details, branding?.logo, branding) + 3;
  }
  drawBrandedReportNotes(pdf, details, [
    { text: legend, bold: true },
    { text: clientCalendarReportDisclaimer, italic: true },
  ], y + 3, branding?.logo, branding);
  drawBrandedReportFooters(pdf, logo, branding, preparer);
  downloadBlob(pdf.output("blob"), name);
}

async function exportWord(
  type: ClientCalendarReportType,
  month: string,
  periodLabel: string,
  organisation: string,
  activities: ClientActivity[],
  summary: ClientCalendarSummary,
  name: string,
  branding?: WorkspaceReportBranding,
  preparer?: WorkspacePreparerBranding | null,
) {
  const grouped = new Map<string, ClientActivity[]>();
  for (const activity of activities) {
    const day = grouped.get(activity.date) || [];
    day.push(activity);
    grouped.set(activity.date, day);
  }
  const schedule = [...grouped.entries()].sort(([left], [right]) => left.localeCompare(right)).flatMap(([date, dayActivities]) => [
    new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(formatCalendarDate(date))] }),
    ...dayActivities.map((activity) => new Paragraph({
      bullet: { level: 0 },
      children: [new TextRun(`${activity.time ? `${activity.time} · ` : "All day · "}${activity.title} · ${activityTypeLabel(activity.activityType)} · ${activityStatusLabel(activity)} · ${activity.responsiblePerson || "Unassigned"}`)],
    })),
  ]);
  const tableRows = [
    new TableRow({ children: activityColumns.map((column) => new TableCell({
      shading: { type: ShadingType.SOLID, color: (branding?.primaryColor || "#0F766E").slice(1).toUpperCase() },
      children: [new Paragraph({ children: [new TextRun({ text: column, bold: true, color: "FFFFFF" })] })],
    })) }),
    ...activities.map((activity) => new TableRow({ children: activityValues(activity).map((value, index) => {
      const status = statusStyle(activityStatusLabel(activity));
      return new TableCell({
        shading: index === 7 ? { type: ShadingType.SOLID, color: status.fill } : undefined,
        children: [new Paragraph({ children: [new TextRun({ text: value, color: index === 7 ? status.text : undefined })] })],
      });
    }) })),
  ];
  const primaryColor = brandRgb(branding?.primaryColor, "#0F766E");
  const accentColor = brandRgb(branding?.accentColor, "#14B8A6");
  const title = type === "monthly_calendar" ? "Monthly Monitoring Calendar"
    : type === "weekly_calendar" ? "Weekly Monitoring Calendar" : "Monthly Activity List";
  const imageWidth = branding?.logo
    ? Math.min(180, 60 * branding.logo.width / branding.logo.height)
    : 0;
  const logoBytes = branding?.logo
    ? Uint8Array.from(atob(branding.logo.dataUrl.split(",")[1]), (character) => character.charCodeAt(0))
    : undefined;
  const workspaceLogo = branding?.logo && logoBytes
    ? new ImageRun({
        data: logoBytes,
        transformation: {
          width: imageWidth,
          height: imageWidth * branding.logo.height / branding.logo.width,
        },
        type: "png",
      })
    : null;
  const document = new Document({
    sections: [{
      properties: { page: { size: { orientation: "landscape" }, margin: { top: 720, right: 720, bottom: 720, left: 720 } } },
      footers: { default: createDocxBrandingFooter(await loadDeadlineMonitorLogo(), preparer) },
      children: [
        ...(workspaceLogo ? [new Paragraph({ children: [workspaceLogo] })] : []),
        new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: branding?.companyName || "Deadline-Monitor", bold: true, color: primaryColor })] }),
        new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: `${title} · ${periodLabel}`, color: accentColor })] }),
        new Paragraph({ children: [new TextRun({ text: "Organisation: ", bold: true }), new TextRun(organisation)] }),
        new Paragraph({ children: [new TextRun({ text: "Generated: ", bold: true }), new TextRun(generatedAt())] }),
        new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(type === "weekly_calendar" ? "Weekly summary" : "Monthly summary")] }),
        new Paragraph({ children: [new TextRun(`Total activities: ${summary.total}  |  Tasks scheduled: ${summary.tasksScheduled}  |  Completed tasks: ${summary.completedTasks}  |  Overdue work: ${summary.overdueWork}  |  Records expiring: ${summary.recordsExpiring}  |  Expired records: ${summary.expiredRecords}  |  Awaiting confirmation: ${summary.awaitingConfirmation}`)] }),
        ...(type === "activity_list" ? [] : [
          new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(type === "weekly_calendar" ? "Grouped schedule" : "Monthly grouped schedule")] }),
          ...schedule,
        ]),
        new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun("Activity table")] }),
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          columnWidths: activityColumns.map(() => Math.floor(15360 / activityColumns.length)),
          rows: tableRows,
        }),
        new Paragraph({ spacing: { before: 240 }, children: [new TextRun({ text: "Legend: Completed · Scheduled task · Expiring soon · Overdue / Expired · Awaiting confirmation", italics: true, color: "475569" })] }),
        new Paragraph({ spacing: { before: 120 }, children: [new TextRun({ text: clientCalendarReportDisclaimer, italics: true, color: "475569" })] }),
      ],
    }],
  });
  downloadBlob(await Packer.toBlob(document), name);
}

export async function exportClientCalendarReport(input: {
  format: ClientCalendarReportFormat;
  type: ClientCalendarReportType;
  month: string;
  periodLabel: string;
  organisation: string;
  activities: ClientActivity[];
  summary: ClientCalendarSummary;
  workspaceId?: string;
  branding?: WorkspaceReportBranding;
  includePreparer?: boolean;
}) {
  if (!input.activities.length) throw new Error("Cannot export an empty Calendar report.");
  if (input.format === "csv" && input.type !== "activity_list") {
    throw new Error("CSV is available for Monthly Activity List only.");
  }
  const base = `deadline-monitor-${safeFilePart(input.type)}-${input.month}`;
  if (input.format === "csv") {
    downloadCsv(input.activities, `${base}.csv`);
    return;
  }
  const branding = input.branding ?? (input.workspaceId
    ? await loadWorkspaceReportBranding(input.workspaceId)
    : undefined);
  let preparer: WorkspacePreparerBranding | null = null;
  if (input.includePreparer) {
    if (!input.workspaceId) throw new Error("Select one Workspace before including preparer branding.");
    preparer = await loadWorkspacePreparerBranding(input.workspaceId);
    if (!preparer) throw new Error("Authorised preparer details are not configured.");
  }
  if (input.format === "xlsx") {
    exportExcel(input.type, input.month, input.periodLabel, input.activities, input.organisation, `${base}.xlsx`, branding, preparer);
    return;
  }
  if (input.format === "pdf") {
    await exportPdf(input.type, input.month, input.periodLabel, input.organisation, input.activities, input.summary, `${base}.pdf`, branding, preparer);
    return;
  }
  await exportWord(input.type, input.month, input.periodLabel, input.organisation, input.activities, input.summary, `${base}.docx`, branding, preparer);
}
