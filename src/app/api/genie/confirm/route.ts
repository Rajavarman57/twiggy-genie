import { z } from "zod";
import { errorResponse, verifyCsrfForCookie } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import {
  clearPendingConfirmation,
  confirmPendingOrder,
  type GenieStreamEvent,
} from "@/services/genie";

export const runtime = "nodejs";
export const maxDuration = 60;

const confirmSchema = z.object({
  chatId: z.string().uuid(),
  action: z.enum(["confirm", "cancel"]).default("confirm"),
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

export async function POST(request: Request) {
  try {
    const auth = await resolveUser(request);
    verifyCsrfForCookie(request, auth.authMethod);
    const body = confirmSchema.parse(await request.json());

    if (body.action === "cancel") {
      await clearPendingConfirmation(auth.userId, body.chatId);
      return Response.json({ cleared: true });
    }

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
          await confirmPendingOrder({
            userId: auth.userId,
            chatId: body.chatId,
            mcpUrl,
            onEvent: (event) => send(event),
          });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Failed to confirm order.";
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
