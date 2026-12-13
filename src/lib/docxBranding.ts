import {
  Footer,
  ImageRun,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type { PdfReportImage, WorkspacePreparerBranding } from "./pdfReportTemplate";

const noBorder = { style: "nil" as const, size: 0, color: "FFFFFF", space: 0 };
const borderless = {
  top: noBorder,
  bottom: noBorder,
  left: noBorder,
  right: noBorder,
  insideHorizontal: noBorder,
  insideVertical: noBorder,
};

function docxImage(image: PdfReportImage, maxWidth: number, maxHeight: number) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  const bytes = Uint8Array.from(
    atob(image.dataUrl.slice(image.dataUrl.indexOf(",") + 1)),
    (character) => character.charCodeAt(0),
  );
  return new ImageRun({
    data: bytes,
    transformation: {
      width: image.width * scale,
      height: image.height * scale,
    },
    type: "png",
  });
}

export function createDocxBrandingFooter(
  deadlineLogo: PdfReportImage,
  preparer?: WorkspacePreparerBranding | null,
) {
  const preparerContent = preparer?.name.trim()
    ? [
        ...(preparer.logo ? [docxImage(preparer.logo, 60, 22)] : []),
        new TextRun({ text: `Prepared by ${preparer.name}`, color: "475569", size: 14 }),
      ]
    : [];
  const footer = docxImage(deadlineLogo, 60, 22);
  return new Footer({
    children: [
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        columnWidths: [6000, 2400, 6000],
        borders: borderless,
        rows: [
          new TableRow({
            children: [
              new TableCell({
                width: { size: 42, type: WidthType.PERCENTAGE },
                borders: borderless,
                children: [new Paragraph({ children: preparerContent })],
              }),
              new TableCell({
                width: { size: 16, type: WidthType.PERCENTAGE },
                borders: borderless,
                children: [new Paragraph({
                  alignment: "center",
                  children: [
                    new TextRun({ text: "Page ", color: "64748B", size: 14 }),
                    new TextRun({ children: [PageNumber.CURRENT], color: "64748B", size: 14 }),
                    new TextRun({ text: " of ", color: "64748B", size: 14 }),
                    new TextRun({ children: [PageNumber.TOTAL_PAGES], color: "64748B", size: 14 }),
                  ],
                })],
              }),
              new TableCell({
                width: { size: 42, type: WidthType.PERCENTAGE },
                borders: borderless,
                children: [new Paragraph({
                  alignment: "right",
                  children: [
                    new TextRun({ text: "Deadline Monitor  ", color: "64748B", size: 14 }),
                    footer,
                  ],
                })],
              }),
            ],
          }),
        ],
      }),
    ],
  });
}
