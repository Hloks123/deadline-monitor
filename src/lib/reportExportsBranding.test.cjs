/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    request = path.resolve(__dirname, "..", `${request.slice(2)}.ts`);
  }
  return originalResolve.call(this, request, parent, isMain, options);
};

const docxCapture = { document: null };
class DocxNode {
  constructor(options) {
    this.options = options;
  }
}
const fakeDocx = {
  Document: DocxNode,
  Footer: DocxNode,
  HeadingLevel: { HEADING_1: 1, HEADING_2: 2, HEADING_3: 3 },
  ImageRun: DocxNode,
  PageNumber: { CURRENT: "CURRENT_PAGE", TOTAL_PAGES: "TOTAL_PAGES" },
  Packer: {
    async toBlob(document) {
      docxCapture.document = document;
      return new Blob(["fictional docx"]);
    },
  },
  Paragraph: DocxNode,
  ShadingType: { SOLID: "solid" },
  Table: DocxNode,
  TableCell: DocxNode,
  TableRow: DocxNode,
  TextRun: DocxNode,
  WidthType: { PERCENTAGE: "percentage" },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "docx") return fakeDocx;
  if (request === "next/image") {
    return {
      __esModule: true,
      default: (props) => {
        const imageProps = { ...props };
        delete imageProps.unoptimized;
        return React.createElement("img", imageProps);
      },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};

require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText,
  filename,
);
require.extensions[".tsx"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText,
  filename,
);

const reports = require("./clientReports.ts");
const calendarReports = require("./clientCalendarReports.ts");
const { loadWorkspaceReportBranding } = require("./pdfReportTemplate.ts");
const WorkspaceReportPrintHeader = require("../components/client/WorkspaceReportPrintHeader.tsx").default;
const WorkspaceDocumentBrandingFooter = require("../components/client/WorkspaceDocumentBrandingFooter.tsx").default;
const XLSX = require("xlsx-js-style");
Module._load = originalLoad;
Module._resolveFilename = originalResolve;

const imageBuffer = fs.readFileSync(path.resolve(__dirname, "../../public/deadline-monitor-logo.png"));
const logo = {
  dataUrl: `data:image/png;base64,${imageBuffer.toString("base64")}`,
  width: imageBuffer.readUInt32BE(16),
  height: imageBuffer.readUInt32BE(20),
  format: "PNG",
};
const branding = {
  companyName: "Fictional Workspace Company",
  primaryColor: "#123456",
  accentColor: "#654321",
  logo,
};
const row = {
  id: "fictional-task-1",
  organisationId: "fictional-workspace-1",
  type: "Assigned task",
  status: "Overdue",
  normalizedStatus: "overdue",
  category: "Assigned task",
  person: "Fictional Employee",
  priority: "High",
  cells: {
    Task: "Fictional task with a deliberately long description to verify wrapping",
    Status: "Overdue",
    "Next Action": "Review the fictional task and confirm its completion date",
  },
};
const activity = {
  id: "fictional-activity-1",
  date: "2026-12-09",
  time: "09:00",
  title: "Fictional scheduled activity with a long description",
  activityType: "assigned_task",
  relatedName: "Fictional tracker",
  responsiblePerson: "Fictional Employee",
  priority: "high",
  status: "overdue",
  nextAction: "Review and confirm",
};
const summary = {
  total: 1,
  tasksScheduled: 1,
  completedTasks: 0,
  overdueWork: 1,
  recordsExpiring: 0,
  expiredRecords: 0,
  awaitingConfirmation: 0,
};

let downloadedBlob;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalDocument = global.document;
const originalWindow = global.window;
const originalImage = global.Image;
const originalFetch = global.fetch;
const originalWriteFile = XLSX.writeFile;

URL.createObjectURL = (blob) => {
  downloadedBlob = blob;
  return "blob:fictional-report";
};
URL.revokeObjectURL = () => {};
global.document = {
  createElement(tag) {
    return tag === "canvas"
      ? { getContext: () => ({ drawImage() {} }), toDataURL: () => logo.dataUrl }
      : { click() {} };
  },
};
global.window = { setTimeout() {} };
global.Image = class {
  naturalWidth = logo.width;
  naturalHeight = logo.height;
  onload;
  onerror;
  set src(_value) {
    this.onload();
  }
};
XLSX.writeFile = (workbook) => {
  downloadedBlob = null;
  global.lastWorkbook = workbook;
};

test.after(() => {
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  XLSX.writeFile = originalWriteFile;
  if (originalDocument === undefined) delete global.document;
  else global.document = originalDocument;
  if (originalWindow === undefined) delete global.window;
  else global.window = originalWindow;
  if (originalImage === undefined) delete global.Image;
  else global.Image = originalImage;
  if (originalFetch === undefined) delete global.fetch;
  else global.fetch = originalFetch;
  delete global.lastWorkbook;
});

function assertBrandCells(sheet, titleRow = "A1") {
  assert.equal(sheet[titleRow].v, branding.companyName);
  assert.equal(sheet[titleRow].s.fill.fgColor.rgb, "123456");
}

function allDocxText(value, collected = []) {
  if (typeof value === "string") collected.push(value);
  else if (Array.isArray(value)) value.forEach((item) => allDocxText(item, collected));
  else if (value && typeof value === "object") {
    if (typeof value.text === "string") collected.push(value.text);
    Object.values(value).forEach((item) => allDocxText(item, collected));
  }
  return collected;
}

function containsDocxNode(value, Type) {
  if (value instanceof Type) return true;
  if (Array.isArray(value)) return value.some((item) => containsDocxNode(item, Type));
  if (value && typeof value === "object") return containsDocxNode(value.options, Type);
  return false;
}

test("report Excel exports use the selected Workspace name and brand colours", async () => {
  await reports.exportClientReport({
    format: "xlsx",
    organisation: branding.companyName,
    reportTitle: "Today's Task Schedule",
    periodLabel: "9 December 2026",
    columns: ["Task", "Status", "Next Action"],
    rows: [row],
    branding,
  });
  const reportSheet = global.lastWorkbook.Sheets.Report;
  const summarySheet = global.lastWorkbook.Sheets.Summary;
  assertBrandCells(reportSheet);
  assert.equal(reportSheet.A7.s.fill.fgColor.rgb, "123456");
  assert.equal(summarySheet.A1.v, branding.companyName);
  assert.equal(summarySheet.A1.s.fill.fgColor.rgb, "123456");
  assert.equal(summarySheet.B1.s.fill.fgColor.rgb, "654321");
});

test("print report headers use the selected Workspace logo, name and colours", () => {
  const markup = renderToStaticMarkup(React.createElement(WorkspaceReportPrintHeader, {
    branding,
    className: "report-print-header",
    title: "Today's Task Schedule",
    details: "Fictional Workspace · 9 December 2026",
    generatedAt: "9 December 2026",
  }));
  assert.match(markup, /Fictional Workspace Company/);
  assert.match(markup, /data:image\/png;base64/);
  assert.match(markup, /color:#123456/);
  assert.match(markup, /color:#654321/);
  assert.doesNotMatch(markup, /deadline-monitor-logo\.png/);
});

test("print footer separates optional preparer branding from the authentic Deadline Monitor logo", () => {
  const markup = renderToStaticMarkup(React.createElement(WorkspaceDocumentBrandingFooter, {
    className: "report-print-footer",
    workspaceId: "fictional-workspace-1",
    preparer: { name: "Fictional Authorised Preparer", hasLogo: true },
  }));
  assert.match(markup, /Prepared by Fictional Authorised Preparer/);
  assert.match(markup, /asset=preparer/);
  assert.match(markup, /deadline-monitor-logo\.png/);
  assert.match(markup, /Deadline Monitor/);
});

test("branding requests are scoped to the explicitly selected Workspace", async () => {
  global.fetch = async (url, options) => {
    assert.equal(url, "/api/reports/branding?workspace=fictional-workspace-1");
    assert.deepEqual(options, { cache: "no-store" });
    return {
      ok: true,
      async json() {
        return {
          branding: {
            companyName: "Fictional Workspace Company",
            primaryColor: "#123456",
            accentColor: "#654321",
            hasLogo: false,
          },
        };
      },
    };
  };
  const loaded = await loadWorkspaceReportBranding("fictional-workspace-1");
  assert.equal(loaded.companyName, branding.companyName);
  assert.equal(loaded.primaryColor, branding.primaryColor);
  assert.equal(loaded.accentColor, branding.accentColor);
  assert.equal(loaded.logo, undefined);
});

test("report Word exports retain editable branded content and landscape table layout", async () => {
  await reports.exportClientReport({
    format: "docx",
    organisation: branding.companyName,
    reportTitle: "Today's Task Schedule",
    periodLabel: "9 December 2026",
    columns: ["Task", "Tracker", "Person", "Due Date", "Priority", "Status", "Next Action"],
    rows: [row],
    branding,
  });
  const section = docxCapture.document.options.sections[0];
  const text = allDocxText(section).join(" ");
  assert.match(text, /Fictional Workspace Company/);
  assert.match(text, /Today's Task Schedule/);
  assert.match(text, /Deadline Monitor/);
  assert.equal(section.properties.page.size.orientation, "landscape");
  assert.ok(containsDocxNode(section.children, fakeDocx.ImageRun));
});

test("Word report footer uses selected preparer branding and the Deadline Monitor logo", async () => {
  const previousCreateObjectURL = URL.createObjectURL;
  const previousFetch = global.fetch;
  URL.createObjectURL = () => "blob:fictional-preparer-logo";
  global.fetch = async (url, options) => {
    assert.deepEqual(options, { cache: "no-store" });
    if (url === "/api/reports/branding?workspace=fictional-workspace-1") {
      return {
        ok: true,
        async json() {
          return { preparer: { name: "Fictional Authorised Preparer", hasLogo: true } };
        },
      };
    }
    assert.equal(url, "/api/reports/branding?workspace=fictional-workspace-1&asset=preparer");
    return { ok: true, async blob() { return new Blob([imageBuffer]); } };
  };
  try {
    await reports.exportClientReport({
      format: "docx",
      organisation: branding.companyName,
      reportTitle: "Today's Task Schedule",
      periodLabel: "9 December 2026",
      columns: ["Task", "Status"],
      rows: [row],
      workspaceId: "fictional-workspace-1",
      branding,
      includePreparer: true,
    });
  } finally {
    URL.createObjectURL = previousCreateObjectURL;
    if (previousFetch === undefined) delete global.fetch;
    else global.fetch = previousFetch;
  }
  const footer = docxCapture.document.options.sections[0].footers.default;
  const text = allDocxText(footer).join(" ");
  assert.match(text, /Prepared by Fictional Authorised Preparer/);
  assert.match(text, /Deadline Monitor/);
  assert.ok(containsDocxNode(footer, fakeDocx.ImageRun));
});

test("report PDF exports render the Workspace branding and full table text", async () => {
  const previousCreateElement = global.document.createElement;
  global.document.createElement = (tag) => tag === "canvas"
    ? { getContext: () => ({ drawImage() {} }), toDataURL: () => logo.dataUrl }
    : { click() {} };
  await reports.exportClientReport({
    format: "pdf",
    organisation: branding.companyName,
    reportTitle: "Today's Task Schedule",
    periodLabel: "9 December 2026",
    columns: ["Task", "Status", "Next Action"],
    rows: [row],
    branding,
  });
  global.document.createElement = previousCreateElement;
  const output = Buffer.from(await downloadedBlob.arrayBuffer()).toString("latin1");
  assert.match(output, /Fictional Workspace Company/);
  assert.match(output, /Today's Task Schedule/);
  assert.match(output, /deliberately long/);
  assert.match(output, /Deadline Monitor/);
});

test("CSV reports remain data-only and do not request Workspace branding", async () => {
  let fetched = false;
  global.fetch = async () => {
    fetched = true;
    throw new Error("CSV must not load branding.");
  };
  await reports.exportClientReport({
    format: "csv",
    organisation: "Fictional selected organisation",
    reportTitle: "Today's Task Schedule",
    periodLabel: "9 December 2026",
    columns: ["Task", "Status"],
    rows: [row],
    workspaceId: "fictional-workspace-1",
  });
  const csv = await downloadedBlob.text();
  assert.equal(fetched, false);
  assert.match(csv, /Fictional task/);
  assert.doesNotMatch(csv, /Fictional Workspace Company/);
});

test("calendar CSV remains data-only", async () => {
  let fetched = false;
  global.fetch = async () => {
    fetched = true;
    throw new Error("CSV must not load branding.");
  };
  await calendarReports.exportClientCalendarReport({
    format: "csv",
    type: "activity_list",
    month: "2026-12",
    periodLabel: "December 2026",
    organisation: "Fictional selected organisation",
    activities: [activity],
    summary,
    workspaceId: "fictional-workspace-1",
  });
  const csv = await downloadedBlob.text();
  assert.equal(fetched, false);
  assert.match(csv, /Fictional scheduled activity/);
  assert.doesNotMatch(csv, /Fictional Workspace Company/);
});

test("calendar Excel exports brand calendar and activity worksheets", async () => {
  await calendarReports.exportClientCalendarReport({
    format: "xlsx",
    type: "monthly_calendar",
    month: "2026-12",
    periodLabel: "December 2026",
    organisation: branding.companyName,
    activities: [activity],
    summary,
    branding,
  });
  const workbook = global.lastWorkbook;
  assertBrandCells(workbook.Sheets.Calendar);
  assertBrandCells(workbook.Sheets["Activity List"]);
  assert.equal(workbook.Sheets["Activity List"].A6.v, "Date");
  assert.equal(workbook.Sheets["Activity List"]["!autofilter"].ref, "A6:I7");
});

test("calendar Word and PDF exports preserve Workspace branding and complete activity details", async () => {
  await calendarReports.exportClientCalendarReport({
    format: "docx",
    type: "monthly_calendar",
    month: "2026-12",
    periodLabel: "December 2026",
    organisation: branding.companyName,
    activities: [activity],
    summary,
    branding,
  });
  const word = allDocxText(docxCapture.document.options.sections[0].children).join(" ");
  assert.match(word, /Fictional Workspace Company/);
  assert.match(word, /Monthly Monitoring Calendar/);

  const previousCreateElement = global.document.createElement;
  global.document.createElement = (tag) => tag === "canvas"
    ? { getContext: () => ({ drawImage() {} }), toDataURL: () => logo.dataUrl }
    : { click() {} };
  await calendarReports.exportClientCalendarReport({
    format: "pdf",
    type: "monthly_calendar",
    month: "2026-12",
    periodLabel: "December 2026",
    organisation: branding.companyName,
    activities: [activity],
    summary,
    branding,
  });
  global.document.createElement = previousCreateElement;
  const pdf = Buffer.from(await downloadedBlob.arrayBuffer()).toString("latin1");
  assert.match(pdf, /Fictional Workspace Company/);
  assert.match(pdf, /Fictional scheduled/);
  assert.match(pdf, /description/);
});
