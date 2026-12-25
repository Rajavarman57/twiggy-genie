import { errorResponse } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { getOrder } from "@/services/orders";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await resolveUser(request);
    const { id } = await context.params;
    // Validate ownership immediately before opening SSE stream
    const initial = await getOrder(auth.userId, id);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;
        const send = (payload: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(payload)}\n\n`),
            );
          } catch {
            closed = true;
          }
        };

        send(initial);
        if (initial.status === "DELIVERED" || initial.status === "CANCELLED") {
          controller.close();
          return;
        }

        let lastStatus: string = initial.status;
        const started = Date.now();
        const maxDurationMs = 55_000;

        while (!closed && Date.now() - started < maxDurationMs) {
          await new Promise((resolve) => setTimeout(resolve, 2500));
          if (request.signal.aborted) {
            closed = true;
            break;
          }
          try {
            const current = await getOrder(auth.userId, id);
            if (current.status !== lastStatus) {
              lastStatus = current.status;
              send(current);
            }
            if (current.status === "DELIVERED" || current.status === "CANCELLED") {
              break;
            }
          } catch {
            break;
          }
        }

        if (!closed) {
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
