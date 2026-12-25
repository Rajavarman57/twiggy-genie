import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http";
import { createTwiggyMcpHandler } from "@/mcp/server";
import { resolveUser } from "@/services/auth";

export const dynamic = "force-dynamic";

async function handleMcp(request: Request): Promise<Response> {
  // Cookies are explicitly NOT accepted on /mcp — require Authorization: Bearer <token>
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !/^Bearer\s+\S+$/i.test(authHeader.trim())) {
    return NextResponse.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: "Bearer token required on /mcp.",
        },
      },
      { status: 401 },
    );
  }

  let auth;
  try {
    auth = await resolveUser(request);
  } catch (err) {
    return errorResponse(err);
  }

  if (auth.authMethod !== "bearer") {
    return NextResponse.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: "Bearer token required on /mcp.",
        },
      },
      { status: 401 },
    );
  }

  const handler = createTwiggyMcpHandler(auth.userId);
  return handler(request);
}

export async function GET(request: Request): Promise<Response> {
  return handleMcp(request);
}

export async function POST(request: Request): Promise<Response> {
  return handleMcp(request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handleMcp(request);
}
