import "server-only";

import { NextResponse } from "next/server";
import { authorizeClientWork, type ClientWorkContext } from "@/lib/clientWorkApi";
import { isCompanyWorkspaceType } from "@/lib/workspaceTypes";

export function payslipToolsEnabled() {
  return process.env.NEXT_PUBLIC_PHASE5_TASK_CAPABILITIES_ENABLED === "true";
}

export async function authorizeCompanyPayrollWorkspace(
  context: ClientWorkContext,
): Promise<NextResponse | null> {
  const { membership, admin } = context;
  const { data, error } = await admin
    .from("organisations")
    .select("workspace_type")
    .eq("id", membership.organisationId)
    .maybeSingle();
  if (error) {
    return NextResponse.json(
      { error: "Workspace type could not be verified." },
      { status: 503 },
    );
  }
  if (!isCompanyWorkspaceType(data?.workspace_type)) {
    return NextResponse.json(
      { error: "Payroll and payslips are available only in Company Workspaces." },
      { status: 403 },
    );
  }
  return null;
}

export async function authorizePayrollOperation(
  request: Request,
  body?: Record<string, unknown>,
): Promise<{ context: ClientWorkContext } | { response: NextResponse }> {
  const authorization = await authorizeClientWork(request, body);
  if ("response" in authorization) return authorization;
  const { membership, admin, access } = authorization.context;
  const companyError = await authorizeCompanyPayrollWorkspace(authorization.context);
  if (companyError) return { response: companyError };
  const { data, error } = await admin
    .from("organisation_memberships")
    .select("payroll_access")
    .eq("organisation_id", membership.organisationId)
    .eq("user_id", access.userId)
    .eq("active", true)
    .maybeSingle();
  if (error) {
    return {
      response: NextResponse.json(
        { error: "Payroll permission could not be verified." },
        { status: 503 },
      ),
    };
  }
  if (data?.payroll_access !== true) {
    return {
      response: NextResponse.json(
        { error: "Specific payroll access is required for confidential payslips." },
        { status: 403 },
      ),
    };
  }
  return { context: authorization.context };
}
