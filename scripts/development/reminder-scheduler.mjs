import fs from "node:fs";

const EXPECTED_PROJECT = "hcphsbandxcldjpyxxod";

const args = process.argv.slice(2);
const runMode = args.includes("--run");

if (args.some(arg => !["--check", "--run"].includes(arg))) {
  throw new Error("Unsupported argument.");
}

if (args.includes("--check") && runMode) {
  throw new Error("Choose either --check or --run.");
}

function readEnvFile(filename) {
  const result = {};

  for (const line of fs.readFileSync(filename, "utf8").split(/\r?\n/)) {
    const match = line.match(
      /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/
    );

    if (!match) continue;

    result[match[1]] = match[2]
      .trim()
      .replace(/^["']|["']$/g, "");
  }

  return result;
}

const env = readEnvFile(".env.local");

const linked = fs.readFileSync(
  "supabase/.temp/project-ref",
  "utf8"
).trim();

if (linked !== EXPECTED_PROJECT) {
  throw new Error("Incorrect Development project link.");
}

const supabaseUrl = new URL(
  env.NEXT_PUBLIC_SUPABASE_URL
);

if (
  supabaseUrl.hostname !==
  `${EXPECTED_PROJECT}.supabase.co`
) {
  throw new Error("Incorrect Development database.");
}

const taskEnabled =
  env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";

const personalEnabled =
  env.NEXT_PUBLIC_PHASE5_PERSONAL_REMINDERS_ENABLED === "true";

const secret = env.TASK_REMINDERS_CRON_SECRET;
const recurringSecret =
  process.env.RECURRING_TASKS_CRON_SECRET ||
  env.RECURRING_TASKS_CRON_SECRET;

if (!secret) {
  throw new Error("Cron secret missing.");
}

const recurringEnabled =
  env.NEXT_PUBLIC_SERVER_BACKED_MY_WORK_ENABLED === "true";

if (!taskEnabled || !personalEnabled || !recurringEnabled) {
  throw new Error("Reminder feature flags are not enabled.");
}

if (!recurringSecret) {
  throw new Error("Recurring occurrence cron secret missing.");
}

const baseUrl = new URL(
  process.env.DM_REMINDER_LOCAL_URL ||
  "http://127.0.0.1:3000"
);

if (
  !["127.0.0.1", "localhost"].includes(baseUrl.hostname) ||
  baseUrl.protocol !== "http:" ||
  baseUrl.username ||
  baseUrl.password ||
  baseUrl.search ||
  baseUrl.hash ||
  baseUrl.pathname !== "/"
) {
  throw new Error("Only a local Development server is permitted.");
}

console.log("DEVELOPMENT PROJECT: VERIFIED");
console.log("TASK REMINDERS: ENABLED");
console.log("PERSONAL REMINDERS: ENABLED");
console.log("CRON SECRET: CONFIGURED");
console.log("LOCAL SERVER:", baseUrl.origin);

if (!runMode) {
  console.log("SCHEDULER CHECK PASSED.");
  console.log("NO REMINDERS PROCESSED.");
  process.exit(0);
}

if (process.env.DM_ENABLE_REMINDER_SCHEDULER !== "YES") {
  throw new Error(
    "Scheduler is disabled. Explicit activation required."
  );
}

const intervalMs = 60_000;
let processing = false;
let stopping = false;

async function processReminders() {
  if (processing || stopping) return;

  processing = true;

  try {
    for (const { endpoint, cronSecret } of [
      { endpoint: "/api/cron/task-reminders", cronSecret: secret },
      { endpoint: "/api/cron/personal-task-reminders", cronSecret: secret },
      { endpoint: "/api/cron/recurring-occurrences", cronSecret: recurringSecret },
    ]) {
      if (stopping) break;

      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        30000
      );

      try {
        const response = await fetch(
          new URL(endpoint, baseUrl),
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${cronSecret}`
            },
            signal: controller.signal,
            cache: "no-store"
          }
        );

        if (!response.ok) {
          console.log(
            endpoint,
            "FAILED",
            response.status
          );
          stopping = true;
          break;
        }

        const result = await response.json();

        console.log(
          endpoint,
          "PROCESSED",
          result.processed ?? 0
        );
      } finally {
        clearTimeout(timeout);
      }
    }
  } catch (error) {
    console.error(
      "SCHEDULER ERROR:",
      error instanceof Error ? error.message : "Unknown error"
    );
    stopping = true;
  } finally {
    processing = false;
  }
}

console.log("DEVELOPMENT SCHEDULER ACTIVATED.");
console.log("Press Ctrl+C to stop.");

const timer = setInterval(() => {
  if (stopping) {
    clearInterval(timer);
    return;
  }

  void processReminders();
}, intervalMs);

process.on("SIGINT", () => {
  stopping = true;
  clearInterval(timer);
  console.log("SCHEDULER STOPPING.");
});

process.on("SIGTERM", () => {
  stopping = true;
  clearInterval(timer);
  console.log("SCHEDULER STOPPING.");
});
