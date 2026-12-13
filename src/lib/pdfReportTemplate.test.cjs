/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { jsPDF } = require("jspdf");

require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText,
  filename,
);

const {
  createPdfReportDetails,
  drawDocumentBrandingFooter,
  drawBrandedReportFooters,
  drawBrandedReportHeader,
  drawBrandedReportNotes,
  drawBrandedReportTable,
  drawReportSummaryIndicators,
  fitPdfReportImage,
  loadDeadlineMonitorLogo,
} = require("./pdfReportTemplate.ts");

const logoBuffer = fs.readFileSync(path.resolve(__dirname, "../../public/deadline-monitor-logo.png"));
const logoDataUrl = `data:image/png;base64,${logoBuffer.toString("base64")}`;
const logo = {
  dataUrl: logoDataUrl,
  width: logoBuffer.readUInt32BE(16),
  height: logoBuffer.readUInt32BE(20),
  format: "PNG",
};

test("the Deadline Monitor brand asset is loaded from the existing public logo", async () => {
  const previousImage = global.Image;
  const previousDocument = global.document;
  let loadedPath = "";
  global.Image = class {
    naturalWidth = logo.width;
    naturalHeight = logo.height;
    onload;
    onerror;
    set src(value) {
      loadedPath = value;
      this.onload();
    }
  };
  global.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage() {} }),
        toDataURL: () => logoDataUrl,
      };
    },
  };
  try {
    const loadedLogo = await loadDeadlineMonitorLogo();
    assert.equal(loadedPath, "/deadline-monitor-logo.png");
    assert.equal(loadedLogo.width, logo.width);
    assert.equal(loadedLogo.height, logo.height);
    assert.equal(loadedLogo.dataUrl, logoDataUrl);
  } finally {
    if (previousImage === undefined) delete global.Image;
    else global.Image = previousImage;
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  }
});

test("logo placement preserves landscape and portrait image proportions", () => {
  const wide = fitPdfReportImage({ ...logo, width: 400, height: 100 }, 10, 5, 24, 18);
  assert.deepEqual(wide, { x: 10, y: 11, width: 24, height: 6 });
  const tall = fitPdfReportImage({ ...logo, width: 100, height: 400 }, 10, 5, 24, 18);
  assert.deepEqual(tall, { x: 19.75, y: 5, width: 4.5, height: 18 });
});

function createFictionalPdf({ organisation, workspaceLogo, rowCount }) {
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const rectangles = [];
  const lines = [];
  const drawRect = pdf.rect.bind(pdf);
  const drawLine = pdf.line.bind(pdf);
  pdf.rect = (...args) => {
    rectangles.push(args);
    return drawRect(...args);
  };
  pdf.line = (...args) => {
    lines.push(args);
    return drawLine(...args);
  };
  const details = createPdfReportDetails(
    "Fictional workspace monitoring report",
    organisation,
    "1–30 November 2026",
    new Date("2026-12-06T10:15:00Z"),
  );
  const start = drawBrandedReportHeader(pdf, details, workspaceLogo, {
    companyName: organisation,
    primaryColor: "#123456",
    accentColor: "#654321",
  });
  const tableStart = drawReportSummaryIndicators(pdf, [
    { label: "Total records", value: rowCount },
    { label: "Overdue", value: 3 },
    { label: "Due soon", value: 8 },
  ], start);
  const rows = Array.from({ length: rowCount }, (_, index) => ({
    values: [
      `FICTIONAL-${String(index + 1).padStart(3, "0")}`,
      `Fictional record ${index + 1}`,
      index % 4 === 0 ? "Awaiting confirmation" : "Current",
      "Fictional follow-up action",
    ],
    statusColor: index % 4 === 0
      ? { fill: "EDE9FE", text: "5B21B6" }
      : { fill: "D1FAE5", text: "065F46" },
  }));
  const tableEnd = drawBrandedReportTable(
    pdf,
    details,
    ["Reference", "Record", "Status", "Next Action"],
    rows,
    tableStart,
    workspaceLogo,
  );
  drawBrandedReportNotes(pdf, details, [
    { text: "Fictional operational disclaimer.", italic: true },
  ], tableEnd + 2, workspaceLogo);
  drawBrandedReportFooters(pdf, logo, {
    companyName: organisation,
    primaryColor: "#123456",
    accentColor: "#654321",
  }, { name: "Fictional Authorised Preparer", logo });
  return { pdf, details, output: pdf.output(), rectangles, lines, tableStart };
}

test("fictional PDF exports support both logos and repeat branded tables and footers across pages", () => {
  const companyLogo = { ...logo, width: 400, height: 200 };
  const result = createFictionalPdf({
    organisation: "Fictional Workspace Company",
    workspaceLogo: companyLogo,
    rowCount: 85,
  });
  assert.ok(result.pdf.getNumberOfPages() > 1);
  assert.match(result.output, /Fictional workspace monitoring report/);
  assert.match(result.output, /Report reference/);
  assert.match(result.output, /Deadline Monitor/);
  assert.match(result.output, /Prepared by Fictional Authorised Preparer/);
  assert.match(result.output, /Page 1 of/);
  assert.match(result.output, /Page 2 of/);
  assert.ok((result.output.match(/\(Reference\) Tj/g) || []).length >= result.pdf.getNumberOfPages());
});

test("PDF table columns align within print margins and footer rules stay above the page edge", () => {
  const result = createFictionalPdf({
    organisation: "Fictional Workspace",
    workspaceLogo: undefined,
    rowCount: 2,
  });
  const pageWidth = result.pdf.internal.pageSize.getWidth();
  const pageHeight = result.pdf.internal.pageSize.getHeight();
  const headerCells = result.rectangles.filter(([, y]) => Math.abs(y - result.tableStart) < 0.01);
  assert.equal(headerCells.length, 4);
  assert.equal(headerCells[0][0], 12);
  assert.ok(Math.abs(headerCells[headerCells.length - 1][0] + headerCells[headerCells.length - 1][2] - (pageWidth - 12)) < 0.01);
  assert.ok(result.lines.some(([, y1, x2, y2]) =>
    y1 === pageHeight - 17 && y2 === pageHeight - 17 && x2 === pageWidth - 12,
  ));
});

test("the shared PDF footer keeps preparer branding left of the Deadline Monitor logo", () => {
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const images = [];
  const addImage = pdf.addImage.bind(pdf);
  pdf.addImage = (...args) => {
    images.push(args);
    return addImage(...args);
  };
  drawDocumentBrandingFooter(pdf, logo, {
    preparer: { name: "Fictional Authorised Preparer", logo: { ...logo, width: 400, height: 100 } },
    pageLabel: "Page 1 of 1",
  });
  assert.equal(images.length, 2);
  const [deadlineX] = images[0].slice(2, 3);
  const [preparerX, , preparerWidth] = images[1].slice(2, 5);
  assert.ok(preparerX + preparerWidth < deadlineX);
  const output = pdf.output();
  assert.match(output, /Prepared by Fictional Authorised Preparer/);
  assert.match(output, /Deadline Monitor/);
  assert.match(output, /Page 1 of 1/);
});

test("fictional PDF export falls back to a long Workspace name when no company logo is available", () => {
  const company = "Fictional Regional Infrastructure and Environmental Compliance Services Company Limited";
  const result = createFictionalPdf({
    organisation: company,
    workspaceLogo: undefined,
    rowCount: 2,
  });
  assert.equal(result.pdf.getNumberOfPages(), 1);
  assert.ok(result.output.includes("Fictional Regional Infrastructure"));
  assert.ok(result.output.includes("Environmental Compliance"));
  assert.ok(result.output.includes("Company Limited"));
});

test("branded report headers prioritize the Workspace logo, name and colours", () => {
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const companyLogo = { ...logo, width: 400, height: 200 };
  const details = createPdfReportDetails(
    "Today's Task Schedule",
    "Fictional Workspace",
    "9 December 2026",
    new Date("2026-12-09T08:00:00Z"),
  );
  const imageCalls = [];
  const textColours = [];
  const addImage = pdf.addImage.bind(pdf);
  const setTextColor = pdf.setTextColor.bind(pdf);
  pdf.addImage = (...args) => {
    imageCalls.push(args);
    return addImage(...args);
  };
  pdf.setTextColor = (...args) => {
    textColours.push(args);
    return setTextColor(...args);
  };

  drawBrandedReportHeader(pdf, details, companyLogo, {
    companyName: "Fictional Workspace Company",
    primaryColor: "#123456",
    accentColor: "#654321",
  });

  const output = pdf.output();
  assert.equal(imageCalls.length, 1, "the Workspace logo replaces the default logo in the header");
  assert.ok(output.includes("Fictional Workspace Company"));
  assert.ok(output.includes("Today's Task Schedule"));
  assert.ok(textColours.some((colour) => colour.join(",") === "18,52,86"));
  assert.ok(textColours.some((colour) => colour.join(",") === "101,67,33"));
});
