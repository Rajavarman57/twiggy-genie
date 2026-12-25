import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { config } from "dotenv";
config({ path: ".env.local" });
import { eq } from "drizzle-orm";
import { createDb } from "@/db";
import { users } from "@/db/schema";
import { createTwiggyMcpHandler } from "@/mcp/server";
import { createEvalToken, resolveUser } from "@/services/auth";
import { runGenieTurn } from "@/services/genie";

const NOON_IST = new Date("2026-12-25T12:00:00+05:30");

async function main() {
  const dbUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!dbUrl) throw new Error("TEST_DATABASE_URL missing");
  const { db, pool } = createDb(dbUrl);

  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === "string") headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(", "));
      }
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${req.url ?? "/mcp"}`;
      const request = new Request(url, {
        method: req.method ?? "POST",
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
      });
      const auth = await resolveUser(request, { db, clock: () => NOON_IST });
      if (auth.authMethod !== "bearer") {
        res.statusCode = 401;
        res.end();
        return;
      }
      const handler = createTwiggyMcpHandler(auth.userId, {
        db,
        clock: () => NOON_IST,
        simStepSeconds: 30,
      });
      const response = await handler(request);
      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.statusCode = 401;
      res.end();
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const mcpUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;

  const evalUser = await createEvalToken(
    { diet: "veg", allergens: ["peanut"], city: "Bengaluru" },
    { db, clock: () => NOON_IST },
  );

  const deps = { db, clock: () => NOON_IST, simStepSeconds: 30 };
  const prompts = [
    "Find me a spicy veg dish under 300 and add the best one to my cart",
    "make it two",
    "swap it for something less spicy from the same restaurant",
    "preview my order",
    "yes",
    "track my order",
  ];

  let chatId: string | undefined;
  try {
    for (const msg of prompts) {
      console.log(`\n=== USER: ${msg} ===`);
      const res = await runGenieTurn({
        userId: evalUser.userId,
        chatId,
        message: msg,
        mcpUrl,
        deps,
      });
      chatId = res.chatId;
      console.log("TOOLS:", res.toolTrace.map((t) => `${t.name}(${JSON.stringify(t.args)}) -> ${t.ok ? "OK" : "ERR"}: ${t.summary}`));
      console.log("ASSISTANT:", res.assistantText);
      if (res.pendingConfirmation) {
        console.log("PENDING:", res.pendingConfirmation.stage, "total:", res.pendingConfirmation.preview.total);
      }
      if (res.orderPlaced) {
        console.log("ORDER_PLACED:", res.orderPlaced.id, res.orderPlaced.status, res.orderPlaced.total);
      }
    }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(users).where(eq(users.id, evalUser.userId));
    await pool.end();
  }
}

main().catch((err) => {
  console.error("LIVE_CHECK_ERR:", err);
  process.exit(1);
});
