import type { NextRequest } from "next/server";
import { errorResponse, noStore } from "@/server/instagram/http";
import { AppError } from "@/server/errors";
import { logger } from "@/server/log";
import { getSetting } from "@/server/settings";
import {
  idSchema,
  parseStudioInput,
  studioDraftSchema,
  studioEditSchema,
  studioStateSchema,
  studioBearerLooksValid,
  verifyStudioBearer,
} from "@/server/studio-api";
import {
  studioCampaigns,
  studioCampaignDetail,
  studioCreateDraft,
  studioEditDraft,
  studioSetCampaignActive,
  studioStatus,
} from "@/server/repos/studio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const log = logger("studio-api");
type Ctx = { params: Promise<{ path?: string[] }> };

async function readBody(req: NextRequest): Promise<unknown> {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json"))
    throw new AppError("VALIDATION", "Expected JSON");
  const raw = await req.text();
  if (raw.length > 16000) throw new AppError("VALIDATION", "Payload too large");
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError("VALIDATION", "Invalid JSON");
  }
}
async function route(req: NextRequest, ctx: Ctx) {
  try {
    const bearer = req.headers.get("authorization");
    if (!studioBearerLooksValid(bearer) || !verifyStudioBearer(bearer, await getSetting("studio.apiKeyHash")))
      throw new AppError("UNAUTHORIZED", "Invalid or disabled Studio integration key");
    const path = (await ctx.params).path ?? [];
    let result: unknown;
    if (req.method === "GET" && path.length === 1 && path[0] === "status") result = await studioStatus();
    else if (path[0] === "campaigns" && path.length === 1 && req.method === "GET") {
      const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000)
        throw new AppError("VALIDATION", "Invalid offset");
      result = await studioCampaigns(offset);
    } else if (path[0] === "campaigns" && path.length === 1 && req.method === "POST")
      result = await studioCreateDraft(parseStudioInput(studioDraftSchema, await readBody(req)));
    else if (path[0] === "campaigns" && path.length === 2 && req.method === "GET")
      result = await studioCampaignDetail(parseStudioInput(idSchema, path[1]));
    else if (path[0] === "campaigns" && path.length === 2 && req.method === "PATCH")
      result = await studioEditDraft(
        parseStudioInput(idSchema, path[1]),
        parseStudioInput(studioEditSchema, await readBody(req)),
      );
    else if (path[0] === "campaigns" && path.length === 3 && path[2] === "status" && req.method === "POST")
      result = await studioSetCampaignActive(
        parseStudioInput(idSchema, path[1]),
        parseStudioInput(studioStateSchema, await readBody(req)).active,
      );
    else throw new AppError("NOT_FOUND", "Unknown Studio endpoint");
    return Response.json(result, { headers: noStore() });
  } catch (err) {
    return errorResponse(err, log);
  }
}
export const GET = route;
export const POST = route;
export const PATCH = route;
