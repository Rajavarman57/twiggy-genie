import { z } from "zod";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import {
  getChatHistory,
  listUserChats,
  runGenieTurn,
  type GenieStreamEvent,
} from "@/services/genie";

export const runtime = "nodejs";
export const maxDuration = 60;

const chatRequestSchema = z.object({
  chatId: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2000),
});

function resolveMcpUrl(request: Request): string {
  const configuredBase = process.env.APP_BASE_URL?.trim().replace(/\/+$/, "");
  if (configuredBase) {
    return `${configuredBase}/mcp`;
  }
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  const proto = request.headers.get("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return `${proto}://${host}/mcp`;
}

export async function GET(request: Request) {
  try {
    const auth = await resolveUser(request);
    const { searchParams } = new URL(request.url);
    const chatId = searchParams.get("chatId");
    if (chatId) {
      const history = await getChatHistory(auth.userId, chatId);
      return Response.json(history);
    }
    const chats = await listUserChats(auth.userId);
    return Response.json({ chats });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    const body = chatRequestSchema.parse(await request.json());
    const mcpUrl = resolveMcpUrl(request);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event: GenieStreamEvent | { type: "error"; message: string }) => {
          try {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
            );
          } catch {
            // Client disconnected
          }
        };

        try {
          await runGenieTurn({
            userId: auth.userId,
            chatId: body.chatId,
            message: body.message,
            mcpUrl,
            onEvent: (event) => send(event),
          });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Failed to process message.";
          send({ type: "error", message });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
