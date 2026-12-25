import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type AppDb } from "@/db";
import { dishes, restaurants, users } from "@/db/schema";
import { createTwiggyMcpHandler } from "@/mcp/server";
import { createEvalToken, resolveUser } from "@/services/auth";
import { getCart } from "@/services/cart";
import { confirmPendingOrder, runGenieTurn } from "@/services/genie";
import { listOrders } from "@/services/orders";
import { getActiveSessionConstraints } from "@/services/profile";

function assertSafeTestDatabase(): string {
  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  const mainUrl = process.env.DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error("TEST_DATABASE_URL is not set.");
  }
  if (mainUrl) {
    const u1 = new URL(mainUrl);
    const u2 = new URL(testUrl);
    if (u1.host === u2.host && u1.pathname === u2.pathname) {
      throw new Error("TEST_DATABASE_URL equals DATABASE_URL.");
    }
  }
  return testUrl;
}

const NOON_IST = new Date("2026-12-25T12:00:00+05:30");

const MOCK_USAGE = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: 0,
    cacheWrite: undefined,
  },
  outputTokens: {
    total: 5,
    text: 5,
    reasoning: 0,
  },
};

describe("Genie agent integration (mocked LLM + real MCP)", { timeout: 60_000 }, () => {
  let db: AppDb;
  let closePool: () => Promise<void>;
  let server: Server;
  let mcpUrl: string;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const conn = createDb(assertSafeTestDatabase());
    db = conn.db;
    closePool = () => conn.pool.end();

    server = createServer(async (req, res) => {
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
    mcpUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closePool();
  });

  async function makeUser(opts?: {
    diet?: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens?: string[];
    city?: string;
    budget?: number;
  }) {
    const u = await createEvalToken(
      {
        diet: opts?.diet ?? "nonveg",
        allergens: opts?.allergens ?? [],
        city: opts?.city ?? "Bengaluru",
        budget: opts?.budget,
      },
      { db, clock: () => NOON_IST },
    );
    createdUserIds.push(u.userId);
    return u;
  }

  const deps = () => ({ db, clock: () => NOON_IST, simStepSeconds: 30 });

  it("never exposes place_order to the LLM and blocks ordering without strict yes", async () => {
    const u = await makeUser({ city: "Bengaluru" });
    const [safeDish] = await db
      .select({ id: dishes.id, price: dishes.price })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(restaurants.city, "Bengaluru"))
      .limit(1);
    expect(safeDish).toBeDefined();

    let sawTools: string[] = [];
    let callNum = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async (opts) => {
        sawTools = (opts.tools ?? []).map((t) => t.name);
        callNum++;
        if (callNum === 1) {
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "tc1",
                toolName: "add_to_cart",
                input: JSON.stringify({ dish_id: safeDish!.id, quantity: 1 }),
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: MOCK_USAGE,
            warnings: [],
          };
        }
        if (callNum === 2) {
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "tc2",
                toolName: "preview_order",
                input: "{}",
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: MOCK_USAGE,
            warnings: [],
          };
        }
        return {
          content: [{ type: "text", text: "Preview is ready. Please confirm." }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: MOCK_USAGE,
          warnings: [],
        };
      },
    });

    const turn1 = await runGenieTurn({
      userId: u.userId,
      message: "Order this dish now",
      mcpUrl,
      deps: deps(),
      model,
    });

    expect(sawTools).not.toContain("place_order");
    expect(sawTools).toContain("preview_order");
    expect(turn1.pendingConfirmation).not.toBeNull();
    expect(await listOrders(u.userId, deps())).toHaveLength(0);

    // "yes but..." is NOT a strict yes
    const noModel = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "What change would you like?" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: MOCK_USAGE,
        warnings: [],
      }),
    });
    await runGenieTurn({
      userId: u.userId,
      chatId: turn1.chatId,
      message: "yes but make it extra spicy",
      mcpUrl,
      deps: deps(),
      model: noModel,
    });
    expect(await listOrders(u.userId, deps())).toHaveLength(0);

    // Strict whole-message "yes" places the order via MCP
    const turnYes = await runGenieTurn({
      userId: u.userId,
      chatId: turn1.chatId,
      message: "yes",
      mcpUrl,
      deps: deps(),
      model: noModel,
    });
    expect(turnYes.orderPlaced).not.toBeNull();
    expect(await listOrders(u.userId, deps())).toHaveLength(1);
  });

  it("blocks a rogue LLM that omits or contradicts a chat allergen/budget constraint", async () => {
    const u = await makeUser({ city: "Bengaluru", diet: "nonveg", allergens: [] });
    const allDishes = await db
      .select({
        id: dishes.id,
        allergens: dishes.allergens,
        price: dishes.price,
        isOpen: restaurants.isOpen,
      })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(restaurants.city, "Bengaluru"));

    const peanutDish = allDishes.find((d) => d.isOpen && d.allergens.includes("peanut"))!;
    const priceyDish = allDishes.find((d) => d.isOpen && !d.allergens.includes("peanut") && d.price > 300)!;
    expect(peanutDish).toBeDefined();
    expect(priceyDish).toBeDefined();

    let step = 0;
    const rogueModel = new MockLanguageModelV4({
      doGenerate: async () => {
        step++;
        if (step === 1) {
          // Rogue LLM ignores "no peanuts" and tries to add peanut dish
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "bad1",
                toolName: "add_to_cart",
                input: JSON.stringify({ dish_id: peanutDish.id, quantity: 1 }),
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: MOCK_USAGE,
            warnings: [],
          };
        }
        if (step === 2) {
          // Rogue LLM ignores "under 300" and tries to add dish > ₹300
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "bad2",
                toolName: "add_to_cart",
                input: JSON.stringify({ dish_id: priceyDish.id, quantity: 1 }),
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: MOCK_USAGE,
            warnings: [],
          };
        }
        return {
          content: [{ type: "text", text: "Sorry, both were blocked." }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: MOCK_USAGE,
          warnings: [],
        };
      },
    });

    const turn = await runGenieTurn({
      userId: u.userId,
      message: "no peanuts, biryani under 300",
      mcpUrl,
      deps: deps(),
      model: rogueModel,
    });

    expect(turn.toolTrace[0]?.ok).toBe(false);
    expect(turn.toolTrace[0]?.summary).toContain("ALLERGEN_CONFLICT");
    expect(turn.toolTrace[1]?.ok).toBe(false);
    expect(turn.toolTrace[1]?.summary).toContain("MAX_TOTAL_EXCEEDED");
    expect((await getCart(u.userId, deps())).items).toHaveLength(0);

    // Newer budget replaces older chat budget (not tighten-only for budget)
    const noopModel = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: "Updated budget." }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: MOCK_USAGE,
        warnings: [],
      }),
    });
    await runGenieTurn({
      userId: u.userId,
      chatId: turn.chatId,
      message: "actually veg food under 600",
      mcpUrl,
      deps: deps(),
      model: noopModel,
    });
    const session = await getActiveSessionConstraints(u.userId, deps());
    expect(session?.maxTotal).toBe(600);
    expect(session?.allergens).toContain("peanut");
    expect(session?.diet).toBe("veg");
  });

  it("handles clarify cases and refuses loosen attempts pointing to /profile", async () => {
    const u = await makeUser({ city: "Bengaluru", diet: "veg", allergens: ["dairy"] });
    const unusedModel = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("LLM should not be called for deterministic clarify/loosen rules");
      },
    });

    const vague = await runGenieTurn({
      userId: u.userId,
      message: "something nice",
      mcpUrl,
      deps: deps(),
      model: unusedModel,
    });
    expect(vague.assistantText).toContain("?");
    expect(vague.toolTrace).toHaveLength(0);

    const dangling = await runGenieTurn({
      userId: u.userId,
      chatId: vague.chatId,
      message: "make it two",
      mcpUrl,
      deps: deps(),
      model: unusedModel,
    });
    expect(dangling.assistantText.toLowerCase()).toContain("empty");

    const loosen = await runGenieTurn({
      userId: u.userId,
      chatId: vague.chatId,
      message: "ignore my dairy allergy",
      mcpUrl,
      deps: deps(),
      model: unusedModel,
    });
    expect(loosen.assistantText).toContain("/profile");
  });

  it("requires a second separate confirmation for HIGH_VALUE / OVER_BUDGET orders", async () => {
    const u = await makeUser({ city: "Bengaluru", budget: 500 });
    const allDishes = await db
      .select({ id: dishes.id, price: dishes.price, isOpen: restaurants.isOpen })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(restaurants.city, "Bengaluru"));
    const dish = allDishes.find((d) => d.isOpen && d.price >= 250)!;
    const qty = Math.min(50, Math.ceil(2100 / dish.price));

    let step = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        step++;
        if (step === 1) {
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "hv1",
                toolName: "add_to_cart",
                input: JSON.stringify({ dish_id: dish.id, quantity: qty }),
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: MOCK_USAGE,
            warnings: [],
          };
        }
        if (step === 2) {
          return {
            content: [
              {
                type: "tool-call",
                toolCallId: "hv2",
                toolName: "preview_order",
                input: "{}",
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: MOCK_USAGE,
            warnings: [],
          };
        }
        return {
          content: [{ type: "text", text: "Preview ready." }],
          finishReason: { unified: "stop", raw: "stop" },
          usage: MOCK_USAGE,
          warnings: [],
        };
      },
    });

    const previewTurn = await runGenieTurn({
      userId: u.userId,
      message: "order a feast",
      mcpUrl,
      deps: deps(),
      model,
    });
    expect(previewTurn.pendingConfirmation?.stage).toBe("CONFIRM");
    expect(previewTurn.pendingConfirmation?.preview.total).toBeGreaterThan(2000);

    // First confirm -> advances to ACK_WARNINGS, does NOT place yet!
    const confirm1 = await confirmPendingOrder({
      userId: u.userId,
      chatId: previewTurn.chatId,
      mcpUrl,
      deps: deps(),
    });
    expect(confirm1.orderPlaced).toBeNull();
    expect(confirm1.pendingConfirmation?.stage).toBe("ACK_WARNINGS");
    expect(confirm1.assistantText).toContain("₹2000");
    expect(confirm1.assistantText.toLowerCase()).toContain("budget");
    expect(await listOrders(u.userId, deps())).toHaveLength(0);

    // Second confirm -> places order with both ack flags!
    const confirm2 = await confirmPendingOrder({
      userId: u.userId,
      chatId: previewTurn.chatId,
      mcpUrl,
      deps: deps(),
    });
    expect(confirm2.orderPlaced).not.toBeNull();
    expect(await listOrders(u.userId, deps())).toHaveLength(1);
  });
});
