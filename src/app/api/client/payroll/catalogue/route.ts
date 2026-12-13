import { NextResponse } from "next/server";
import { requireSameOrigin } from "@/lib/admin/authorization";
import { authorizeClientWork, isUuid } from "@/lib/clientWorkApi";
import { authorizeCompanyPayrollWorkspace } from "@/lib/payslipServer";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const authorization = await authorizeClientWork(request);
  if ("response" in authorization) return authorization.response;
  const companyError = await authorizeCompanyPayrollWorkspace(authorization.context);
  if (companyError) return companyError;
  const { membership, admin } = authorization.context;
  const { data, error } = await admin
    .from("payslip_catalogue_items")
    .select("item_type,name")
    .eq("organisation_id", membership.organisationId)
    .eq("active", true)
    .order("name", { ascending: true });
  if (error) return NextResponse.json({ error: "Payslip catalogue could not be loaded." }, { status: 500 });
  return NextResponse.json({ items: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const authorization = await authorizeClientWork(request, undefined, { managerOnly: true });
  if ("response" in authorization) return authorization.response;
  const companyError = await authorizeCompanyPayrollWorkspace(authorization.context);
  if (companyError) return companyError;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid catalogue item." }, { status: 400 });
  }
  if (!isRecord(body) ||
      !["department", "earning", "deduction"].includes(String(body.itemType)) ||
      typeof body.name !== "string" ||
      !body.name.trim() ||
      body.name.trim().length > 100 ||
      (typeof body.workspace === "string" && !isUuid(body.workspace))) {
    return NextResponse.json({ error: "Provide a valid catalogue item." }, { status: 400 });
  }
  const { membership, admin } = authorization.context;
  const name = body.name.trim();
  const { data: existing } = await admin
    .from("payslip_catalogue_items")
    .select("id")
    .eq("organisation_id", membership.organisationId)
    .eq("item_type", body.itemType)
    .ilike("name", name)
    .maybeSingle();
  if (existing) return NextResponse.json({ error: "That catalogue item already exists." }, { status: 409 });
  const { error } = await admin
    .from("payslip_catalogue_items")
    .insert({ organisation_id: membership.organisationId, item_type: body.itemType, name });
  if (error) return NextResponse.json({ error: "Catalogue item could not be created." }, { status: 500 });
  return NextResponse.json({ item: { itemType: body.itemType, name } }, { status: 201 });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
