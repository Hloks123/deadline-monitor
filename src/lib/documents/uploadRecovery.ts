import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { validDocumentId } from "./uploadValidation";

export async function recoverAbandonedDocumentUploads(
  admin: SupabaseClient, workspace: string, actor: string,
): Promise<"ok" | "denied" | "failed"> {
  const { data: attempts, error } = await admin.rpc("list_workspace_document_upload_cleanup", {
    target_workspace: workspace, actor,
  });
  if (error?.code === "42501") return "denied";
  if (error || !Array.isArray(attempts) || attempts.length > 25) return "failed";
  for (const attempt of attempts) {
    if (!attempt || typeof attempt !== "object" || !validDocumentId(attempt.attempt_lease)) return "failed";
    const args = { target_workspace: workspace, actor, attempt_lease: attempt.attempt_lease };
    const { data: path, error: claimError } = await admin.rpc("claim_workspace_document_upload_cleanup", args);
    if (claimError?.code === "42501") return "denied";
    if (claimError) return "failed";
    if (path === null) continue;
    if (typeof path !== "string" || !path.startsWith(`${workspace}/`) ||
        !validDocumentId(path.slice(workspace.length + 1))) return "failed";
    const { error: removeError } = await admin.storage.from("workspace-documents").remove([path]);
    if (removeError) return "failed";
    const { data: acknowledged, error: ackError } = await admin.rpc("ack_workspace_document_upload_recovery", args);
    if (ackError?.code === "42501") return "denied";
    if (ackError || acknowledged !== true) return "failed";
  }
  return "ok";
}
