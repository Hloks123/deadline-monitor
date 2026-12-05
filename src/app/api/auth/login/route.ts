import { handleLoginPost } from "@/lib/auth/login";
import {
  getWorkspaceAccess,
  getWorkspacePath,
} from "@/lib/auth/workspace";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleLoginPost(request, {
    createClient,
    getWorkspaceAccess,
    getWorkspacePath,
  });
}
