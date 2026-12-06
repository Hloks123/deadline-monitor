import "server-only";
import { NextResponse } from "next/server";
import { invalidRequest, safeBackendFailure } from "@/lib/admin/authorization";
import { validDocumentId } from "@/lib/documents/uploadValidation";
import { createClient } from "@/lib/supabase/server";

export async function requireDocumentWorkspace(workspace: unknown) {
  if (!validDocumentId(workspace)) return { response: invalidRequest("Select a valid Workspace.") } as const;
  const supabase = await createClient();
  const { data: user, error: userError } = await supabase.auth.getUser();
  if (userError && userError.name !== "AuthSessionMissingError") return { response: safeBackendFailure() } as const;
  if (!user.user) return { response: NextResponse.json({ error: "Sign in to continue." }, { status: 401 }) } as const;
  const { data: allowed, error } = await supabase.rpc("can_access_workspace_documents", {
    target_organisation_id: workspace,
  });
  if (error) return { response: safeBackendFailure() } as const;
  if (allowed !== true) return { response: NextResponse.json({ error: "Workspace access denied." }, { status: 403 }) } as const;
  return { supabase, userId: user.user.id, workspace } as const;
}
