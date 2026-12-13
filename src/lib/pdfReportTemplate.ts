import type { jsPDF } from "jspdf";

export type PdfReportImage = {
  dataUrl: string;
  width: number;
  height: number;
  format: "PNG" | "JPEG" | "WEBP";
};

export type WorkspaceReportBranding = {
  companyName: string;
  primaryColor: string;
  accentColor: string;
  logo?: PdfReportImage;
};

export type WorkspacePreparerSettings = {
  name: string;
  hasLogo: boolean;
};

export type WorkspacePreparerBranding = {
  name: string;
  logo?: PdfReportImage;
};

export type PdfReportDetails = {
  title: string;
  organisation: string;
  periodLabel: string;
  generatedAt: string;
  reference: string;
};

export type PdfReportTableRow = {
  values: string[];
  statusColor?: {
    fill: string;
    text: string;
  };
};

const margin = 12;
const footerReserve = 17;
const navy = [15, 23, 42] as const;
const teal = [15, 118, 110] as const;
const slate = [71, 85, 105] as const;

let deadlineLogoPromise: Promise<PdfReportImage> | undefined;

export function formatPdfReportTimestamp(date = new Date()) {
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Africa/Johannesburg",
  }).format(date);
}

export function createPdfReportDetails(
  title: string,
  organisation: string,
  periodLabel: string,
  date = new Date(),
): PdfReportDetails {
  const identifier = globalThis.crypto?.randomUUID?.()
    .replaceAll("-", "")
    .slice(0, 10)
    .toUpperCase() || `${date.getTime().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  return {
    title,
    organisation,
    periodLabel,
    generatedAt: formatPdfReportTimestamp(date),
    reference: `DM-${identifier}`,
  };
}

export function loadDeadlineMonitorLogo(): Promise<PdfReportImage> {
  if (!deadlineLogoPromise) {
    deadlineLogoPromise = new Promise<PdfReportImage>((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("The Deadline Monitor logo could not be prepared for the PDF."));
          return;
        }
        context.drawImage(image, 0, 0);
        resolve({
          dataUrl: canvas.toDataURL("image/png"),
          width: image.naturalWidth,
          height: image.naturalHeight,
          format: "PNG",
        });
      };
      image.onerror = () => reject(new Error("The Deadline Monitor logo could not be loaded."));
      image.src = "/deadline-monitor-logo.png";
    }).catch((error: unknown) => {
      deadlineLogoPromise = undefined;
      throw error;
    });
  }
  return deadlineLogoPromise;
}

export async function loadWorkspaceReportBranding(
  workspaceId: string,
): Promise<WorkspaceReportBranding> {
  const response = await fetch(
    `/api/reports/branding?workspace=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store" },
  );
  const result: unknown = await response.json();
  const branding = isRecord(result) ? result.branding : null;
  if (!response.ok || !isRecord(branding) ||
      typeof branding.companyName !== "string" ||
      typeof branding.hasLogo !== "boolean") {
    throw new Error("Workspace document branding could not be loaded.");
  }
  const primaryColor = isValidHexColor(branding.primaryColor)
    ? branding.primaryColor
    : "#0f766e";
  const accentColor = isValidHexColor(branding.accentColor)
    ? branding.accentColor
    : "#14b8a6";
  let logo: PdfReportImage | undefined;
  if (branding.hasLogo) {
    const logoResponse = await fetch(
    `/api/reports/branding?workspace=${encodeURIComponent(workspaceId)}&asset=company`,
      { cache: "no-store" },
    );
    if (!logoResponse.ok) {
      throw new Error("Workspace company logo could not be loaded.");
    }
    const imageUrl = URL.createObjectURL(await logoResponse.blob());
    try {
      logo = await loadImageAsPng(imageUrl);
    } finally {
      URL.revokeObjectURL(imageUrl);
    }
  }
  return {
    companyName: branding.companyName,
    primaryColor,
    accentColor,
    ...(logo ? { logo } : {}),
  };
}

export async function loadWorkspacePreparerSettings(
  workspaceId: string,
): Promise<WorkspacePreparerSettings> {
  const response = await fetch(
    `/api/reports/branding?workspace=${encodeURIComponent(workspaceId)}`,
    { cache: "no-store" },
  );
  const result: unknown = await response.json();
  const preparer = isRecord(result) ? result.preparer : null;
  if (!response.ok || !isRecord(preparer) ||
      typeof preparer.name !== "string" ||
      typeof preparer.hasLogo !== "boolean") {
    throw new Error("Authorised preparer details could not be loaded.");
  }
  return { name: preparer.name, hasLogo: preparer.hasLogo };
}

export async function loadWorkspacePreparerBranding(
  workspaceId: string,
): Promise<WorkspacePreparerBranding | null> {
  const settings = await loadWorkspacePreparerSettings(workspaceId);
  if (!settings.name.trim()) return null;
  if (!settings.hasLogo) return { name: settings.name };

  const response = await fetch(
    `/api/reports/branding?workspace=${encodeURIComponent(workspaceId)}&asset=preparer`,
    { cache: "no-store" },
  );
  if (!response.ok) {
    throw new Error("Authorised preparer logo could not be loaded.");
  }
  const imageUrl = URL.createObjectURL(await response.blob());
  try {
    return { name: settings.name, logo: await loadImageAsPng(imageUrl) };
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

function loadImageAsPng(source: string): Promise<PdfReportImage> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("Workspace logo could not be prepared for export."));
        return;
      }
      context.drawImage(image, 0, 0);
      resolve({
        dataUrl: canvas.toDataURL("image/png"),
        width: image.naturalWidth,
        height: image.naturalHeight,
        format: "PNG",
      });
    };
    image.onerror = () => reject(new Error("Workspace company logo could not be loaded."));
    image.src = source;
  });
}

function colorFromHex(value: string | undefined, fallback: readonly [number, number, number]) {
  if (!value || !isValidHexColor(value)) return fallback;
  return [
    parseInt(value.slice(1, 3), 16),
    parseInt(value.slice(3, 5), 16),
    parseInt(value.slice(5, 7), 16),
  ] as const;
}

function isValidHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function drawImageContain(pdf: jsPDF, image: PdfReportImage, x: number, y: number, maxWidth: number, maxHeight: number) {
  const placement = fitPdfReportImage(image, x, y, maxWidth, maxHeight);
  if (!placement) return;
  pdf.addImage(
    image.dataUrl,
    image.format,
    placement.x,
    placement.y,
    placement.width,
    placement.height,
  );
}

export function fitPdfReportImage(
  image: PdfReportImage,
  x: number,
  y: number,
  maxWidth: number,
  maxHeight: number,
) {
  if (image.width <= 0 || image.height <= 0) return undefined;
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return {
    x: x + (maxWidth - width) / 2,
    y: y + (maxHeight - height) / 2,
    width,
    height,
  };
}

export function drawBrandedReportHeader(
  pdf: jsPDF,
  details: PdfReportDetails,
  workspaceLogo?: PdfReportImage,
  theme?: WorkspaceReportBranding,
) {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const logoBoxWidth = 22;
  const logoBoxHeight = 19;
  const companyName = theme?.companyName.trim() || details.organisation || "Deadline Monitor";
  const companyX = margin + logoBoxWidth + 5;
  if (workspaceLogo) drawImageContain(pdf, workspaceLogo, margin, 7, logoBoxWidth, logoBoxHeight);
  const textCompanyX = workspaceLogo ? companyX : margin;
  const textCompanyWidth = pageWidth - margin - textCompanyX;

  pdf.setTextColor(...colorFromHex(theme?.primaryColor, navy));
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(13);
  const companyLines = pdf.splitTextToSize(companyName, textCompanyWidth);
  pdf.text(companyLines, textCompanyX, 12);
  const titleY = 12 + companyLines.length * 5 + 1;
  pdf.setTextColor(...colorFromHex(theme?.accentColor, teal));
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(10);
  const titleLines = pdf.splitTextToSize(details.title, textCompanyWidth);
  pdf.text(titleLines, textCompanyX, titleY);

  pdf.setTextColor(...slate);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(8);
  const workspaceLines = pdf.splitTextToSize(
    `Workspace: ${details.organisation}`,
    pageWidth - margin * 2,
  );
  const workspaceY = Math.max(30, titleY + titleLines.length * 4.2 + 2);
  pdf.text(workspaceLines, margin, workspaceY);

  const metadataY = workspaceY + workspaceLines.length * 3.8 + 2;
  const metadataWidth = (pageWidth - margin * 2) / 3;
  const metadata = [
    `Period: ${details.periodLabel}`,
    `Generated: ${details.generatedAt}`,
    `Report reference: ${details.reference}`,
  ];
  let metadataLines = 1;
  metadata.forEach((value, index) => {
    const lines = pdf.splitTextToSize(value, metadataWidth - 3);
    metadataLines = Math.max(metadataLines, lines.length);
    const x = margin + index * metadataWidth;
    pdf.text(lines, index === 2 ? x + metadataWidth - 1 : x, metadataY, {
      align: index === 2 ? "right" : "left",
    });
  });

  const separatorY = metadataY + metadataLines * 4 + 2;
  pdf.setDrawColor(...colorFromHex(theme?.primaryColor, teal));
  pdf.setLineWidth(0.5);
  pdf.line(margin, separatorY, pageWidth - margin, separatorY);
  return separatorY + 5;
}

export function drawReportSummaryIndicators(
  pdf: jsPDF,
  indicators: Array<{ label: string; value: string | number }>,
  startY: number,
  theme?: WorkspaceReportBranding,
) {
  if (!indicators.length) return startY;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const gap = 2;
  const width = (pageWidth - margin * 2 - gap * (indicators.length - 1)) / indicators.length;
  const height = 15;

  indicators.forEach((indicator, index) => {
    const x = margin + index * (width + gap);
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(...colorFromHex(theme?.accentColor, [203, 213, 225]));
    pdf.roundedRect(x, startY, width, height, 1, 1, "FD");
    pdf.setTextColor(...slate);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(6.5);
    const labelLines = pdf.splitTextToSize(indicator.label, width - 3).slice(0, 2);
    pdf.text(labelLines, x + width / 2, startY + 4.5, { align: "center" });
    pdf.setTextColor(...navy);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(10);
    pdf.text(String(indicator.value), x + width / 2, startY + 12.5, { align: "center" });
  });
  return startY + height + 5;
}

function drawTableHeading(
  pdf: jsPDF,
  columns: string[],
  y: number,
  widths: number[],
  pageMargin: number,
  theme?: WorkspaceReportBranding,
) {
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  const wrapped = columns.map((column, index) => pdf.splitTextToSize(column, widths[index] - 3));
  const lineCount = Math.max(1, ...wrapped.map((lines) => lines.length));
  const height = Math.max(10, lineCount * 4 + 3);
  let x = pageMargin;
  columns.forEach((_, index) => {
    pdf.setFillColor(...colorFromHex(theme?.primaryColor, teal));
    pdf.setDrawColor(255, 255, 255);
    pdf.rect(x, y, widths[index], height, "FD");
    pdf.setTextColor(255, 255, 255);
    pdf.text(wrapped[index], x + 1.5, y + 4.5);
    x += widths[index];
  });
  return y + height;
}

export function drawBrandedReportTable(
  pdf: jsPDF,
  details: PdfReportDetails,
  columns: string[],
  rows: PdfReportTableRow[],
  startY: number,
  workspaceLogo?: PdfReportImage,
  theme?: WorkspaceReportBranding,
) {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const tableWidth = pageWidth - margin * 2;
  const weights = columns.map((column) => {
    const name = column.toLowerCase();
    if (/next action|related|description|tracker|record|activity|task|subject/.test(name)) return 1.6;
    if (/date|time|priority|status|risk|days|type/.test(name)) return 0.85;
    return 1;
  });
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const widths = weights.map((weight) => tableWidth * weight / totalWeight);
  let y = drawTableHeading(pdf, columns, startY, widths, margin, theme);

  rows.forEach((row, rowIndex) => {
    const wrapped = row.values.map((value, index) =>
      pdf.splitTextToSize(value, widths[index] - 3),
    );
    const lineCount = Math.max(1, ...wrapped.map((lines) => lines.length));
    let lineOffset = 0;
    while (lineOffset < lineCount) {
      let availableHeight = pageHeight - footerReserve - y;
      if (availableHeight < 10) {
        pdf.addPage();
        y = drawBrandedReportHeader(pdf, details, workspaceLogo, theme) + 2;
        y = drawTableHeading(pdf, columns, y, widths, margin, theme);
        availableHeight = pageHeight - footerReserve - y;
      }

      const maxLinesOnPage = Math.max(1, Math.floor((availableHeight - 3) / 4));
      const linesOnPage = Math.min(lineCount - lineOffset, maxLinesOnPage);
      const height = Math.max(10, linesOnPage * 4 + 3);
      let x = margin;
      row.values.forEach((_, index) => {
        const statusColumn = columns.findIndex((column) =>
          column === "Status" || column === "Delivery / Status",
        );
        const cellStatus = index === statusColumn;
        if (cellStatus && row.statusColor) {
          const fill = row.statusColor.fill;
          pdf.setFillColor(
            parseInt(fill.slice(0, 2), 16),
            parseInt(fill.slice(2, 4), 16),
            parseInt(fill.slice(4, 6), 16),
          );
        } else {
          const rowFill = rowIndex % 2 === 0 ? [255, 255, 255] : [248, 250, 252];
          pdf.setFillColor(rowFill[0], rowFill[1], rowFill[2]);
        }
        pdf.setDrawColor(203, 213, 225);
        pdf.rect(x, y, widths[index], height, "FD");
        if (cellStatus && row.statusColor) {
          const color = row.statusColor.text;
          pdf.setTextColor(
            parseInt(color.slice(0, 2), 16),
            parseInt(color.slice(2, 4), 16),
            parseInt(color.slice(4, 6), 16),
          );
          pdf.setFont("helvetica", "bold");
        } else {
          pdf.setTextColor(...navy);
          pdf.setFont("helvetica", "normal");
        }
        pdf.setFontSize(8);
        pdf.text(
          wrapped[index].slice(lineOffset, lineOffset + linesOnPage),
          x + 1.5,
          y + 5,
        );
        x += widths[index];
      });
      y += height;
      lineOffset += linesOnPage;
      if (lineOffset < lineCount) {
        pdf.addPage();
        y = drawBrandedReportHeader(pdf, details, workspaceLogo, theme) + 2;
        y = drawTableHeading(pdf, columns, y, widths, margin, theme);
      }
    }
  });
  return y;
}

export function drawBrandedReportNotes(
  pdf: jsPDF,
  details: PdfReportDetails,
  notes: Array<{ text: string; bold?: boolean; italic?: boolean }>,
  startY: number,
  workspaceLogo?: PdfReportImage,
  theme?: WorkspaceReportBranding,
) {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const textWidth = pageWidth - margin * 2;
  let y = startY;

  notes.forEach((note) => {
    const lines = pdf.splitTextToSize(note.text, textWidth);
    const fontSize = note.italic ? 7 : 7.5;
    const height = lines.length * fontSize * 0.42 + 3;
    if (y + height > pageHeight - footerReserve) {
      pdf.addPage();
      y = drawBrandedReportHeader(pdf, details, workspaceLogo, theme) + 3;
    }
    pdf.setFont("helvetica", note.bold ? "bold" : note.italic ? "italic" : "normal");
    pdf.setFontSize(fontSize);
    const textColor = note.italic ? slate : navy;
    pdf.setTextColor(textColor[0], textColor[1], textColor[2]);
    pdf.text(lines, margin, y);
    y += height + 2;
  });
  return y;
}

export function drawBrandedReportFooters(
  pdf: jsPDF,
  deadlineLogo: PdfReportImage,
  theme?: WorkspaceReportBranding,
  preparer?: WorkspacePreparerBranding | null,
) {
  const pageCount = pdf.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page);
    drawDocumentBrandingFooter(pdf, deadlineLogo, {
      preparer,
      pageLabel: `Page ${page} of ${pageCount}`,
      lineColor: theme?.primaryColor,
    });
  }
}

export function drawDocumentBrandingFooter(
  pdf: jsPDF,
  deadlineLogo: PdfReportImage,
  options: {
    preparer?: WorkspacePreparerBranding | null;
    pageLabel?: string;
    lineColor?: string;
  } = {},
) {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const footerY = pageHeight - 8;
  const logoBoxWidth = 16;
  const logoBoxHeight = 7;
  const logoX = pageWidth - margin - logoBoxWidth;
  const logoY = pageHeight - 15;
  const textRight = logoX - 3;

  pdf.setDrawColor(...colorFromHex(options.lineColor, [203, 213, 225]));
  pdf.setLineWidth(0.3);
  pdf.line(margin, pageHeight - 17, pageWidth - margin, pageHeight - 17);
  drawImageContain(pdf, deadlineLogo, logoX, logoY, logoBoxWidth, logoBoxHeight);

  pdf.setTextColor(...slate);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(6.5);
  pdf.text("Deadline Monitor", textRight, footerY, { align: "right" });
  if (options.pageLabel) {
    pdf.setFontSize(7);
    pdf.text(options.pageLabel, pageWidth / 2, footerY, { align: "center" });
  }
  if (options.preparer?.name.trim()) {
    let textX = margin;
    if (options.preparer.logo) {
      const placement = fitPdfReportImage(options.preparer.logo, margin, logoY, 20, logoBoxHeight);
      if (placement) {
        drawImageContain(pdf, options.preparer.logo, margin, logoY, 20, logoBoxHeight);
        textX = placement.x + placement.width + 3;
      }
    }
    const textWidth = Math.max(12, pageWidth / 2 - textX - 6);
    const lines = pdf.splitTextToSize(`Prepared by ${options.preparer.name}`, textWidth);
    pdf.text(lines.slice(0, 2), textX, footerY - (lines.length > 1 ? 2 : 0));
  }
}
