import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type AppDb } from "@/db";
import { dishes, restaurants, users } from "@/db/schema";
import { createTwiggyMcpHandler } from "@/mcp/server";
import { createEvalToken, resolveUser } from "@/services/auth";
import { getCart } from "@/services/cart";
import { confirmPendingOrder, getUsualDishes, runGenieTurn } from "@/services/genie";
import { listOrders } from "@/services/orders";
import { getActiveSessionConstraints, updateProfile } from "@/services/profile";
import { withLlmRetry } from "@/lib/llm";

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

function makeToolCallStream(toolCallId: string, toolName: string, input: string) {
  return simulateReadableStream({
    chunks: [
      {
        type: "tool-call" as const,
        toolCallId,
        toolName,
        input,
      },
      {
        type: "finish" as const,
        finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
        usage: MOCK_USAGE,
      },
    ],
  });
}

function makeTextStream(chunks: string[]) {
  return simulateReadableStream({
    chunks: [
      { type: "text-start" as const, id: "t1" },
      ...chunks.map((delta) => ({ type: "text-delta" as const, id: "t1", delta })),
      { type: "text-end" as const, id: "t1" },
      {
        type: "finish" as const,
        finishReason: { unified: "stop" as const, raw: "stop" },
        usage: MOCK_USAGE,
      },
    ],
  });
}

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
    const textDeltas: string[] = [];
    const model = new MockLanguageModelV4({
      doStream: async (opts) => {
        sawTools = (opts.tools ?? []).map((t) => t.name);
        callNum++;
        if (callNum === 1) {
          return {
            stream: makeToolCallStream(
              "tc1",
              "add_to_cart",
              JSON.stringify({ dish_id: safeDish!.id, quantity: 1 }),
            ),
          };
        }
        if (callNum === 2) {
          return { stream: makeToolCallStream("tc2", "preview_order", "{}") };
        }
        return { stream: makeTextStream(["Preview ", "is ready. ", "Please confirm."]) };
      },
    });

    const turn1 = await runGenieTurn({
      userId: u.userId,
      message: "Order this dish now",
      mcpUrl,
      deps: deps(),
      model,
      onEvent: (ev) => {
        if (ev.type === "text") textDeltas.push(ev.delta);
      },
    });

    expect(textDeltas).toEqual(["Preview ", "is ready. ", "Please confirm."]);
    expect(sawTools).not.toContain("place_order");
    expect(sawTools).toContain("preview_order");
    expect(turn1.pendingConfirmation).not.toBeNull();
    expect(await listOrders(u.userId, deps())).toHaveLength(0);

    // "yes but..." is NOT a strict yes
    const noModel = new MockLanguageModelV4({
      doStream: async () => ({
        stream: makeTextStream(["What change would you like?"]),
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
      doStream: async () => {
        step++;
        if (step === 1) {
          // Rogue LLM ignores "no peanuts" and tries to add peanut dish
          return {
            stream: makeToolCallStream(
              "bad1",
              "add_to_cart",
              JSON.stringify({ dish_id: peanutDish.id, quantity: 1 }),
            ),
          };
        }
        if (step === 2) {
          // Rogue LLM ignores "under 300" and tries to add dish > ₹300
          return {
            stream: makeToolCallStream(
              "bad2",
              "add_to_cart",
              JSON.stringify({ dish_id: priceyDish.id, quantity: 1 }),
            ),
          };
        }
        return {
          stream: makeTextStream(["Sorry, both were blocked."]),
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
      doStream: async () => ({
        stream: makeTextStream(["Updated budget."]),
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
      doStream: async () => {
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
      doStream: async () => {
        step++;
        if (step === 1) {
          return {
            stream: makeToolCallStream(
              "hv1",
              "add_to_cart",
              JSON.stringify({ dish_id: dish.id, quantity: qty }),
            ),
          };
        }
        if (step === 2) {
          return { stream: makeToolCallStream("hv2", "preview_order", "{}") };
        }
        return { stream: makeTextStream(["Preview ready."]) };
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

  it("supports swap (add replacement before removing old), filters 'your usual', and reports clear LLM failure messages", async () => {
    const u = await makeUser({ city: "Bengaluru", diet: "nonveg", allergens: [] });
    const blrDishes = await db
      .select({
        id: dishes.id,
        restaurantId: dishes.restaurantId,
        price: dishes.price,
        allergens: dishes.allergens,
        isOpen: restaurants.isOpen,
      })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(restaurants.city, "Bengaluru"));

    const dairyDish = blrDishes.find((d) => d.isOpen && d.allergens.includes("dairy"))!;
    const sameRestAlt = blrDishes.find(
      (d) => d.isOpen && d.restaurantId === dairyDish.restaurantId && d.id !== dairyDish.id,
    )!;
    expect(dairyDish).toBeDefined();
    expect(sameRestAlt).toBeDefined();

    // Seed cart with dairyDish then swap via mocked LLM: add replacement FIRST, then remove old (qty=0)
    let callIdx = 0;
    const swapModel = new MockLanguageModelV4({
      doStream: async () => {
        callIdx++;
        if (callIdx === 1) {
          return {
            stream: makeToolCallStream(
              "sw1",
              "add_to_cart",
              JSON.stringify({ dish_id: dairyDish.id, quantity: 1 }),
            ),
          };
        }
        if (callIdx === 2) {
          return {
            stream: makeToolCallStream(
              "sw2",
              "add_to_cart",
              JSON.stringify({ dish_id: sameRestAlt.id, quantity: 1, mode: "add" }),
            ),
          };
        }
        if (callIdx === 3) {
          return {
            stream: makeToolCallStream(
              "sw3",
              "add_to_cart",
              JSON.stringify({ dish_id: dairyDish.id, quantity: 0, mode: "set" }),
            ),
          };
        }
        return { stream: makeTextStream(["Swapped successfully."]) };
      },
    });

    const swapTurn = await runGenieTurn({
      userId: u.userId,
      message: "swap the first dish for the alternative",
      mcpUrl,
      deps: deps(),
      model: swapModel,
    });
    expect(swapTurn.toolTrace.map((t) => t.name)).toEqual([
      "add_to_cart",
      "add_to_cart",
      "add_to_cart",
    ]);
    const afterSwap = await getCart(u.userId, deps());
    expect(afterSwap.items.map((i) => i.dishId)).toEqual([sameRestAlt.id]);

    // Place an order for dairyDish -> verify 'your usual' returns it, then disappears after adding dairy allergy
    const usualUser = await makeUser({ city: "Bengaluru", diet: "nonveg", allergens: [] });
    let uStep = 0;
    const uModel = new MockLanguageModelV4({
      doStream: async () => {
        uStep++;
        if (uStep === 1) {
          return {
            stream: makeToolCallStream(
              "u1",
              "add_to_cart",
              JSON.stringify({ dish_id: dairyDish.id, quantity: 1 }),
            ),
          };
        }
        if (uStep === 2) {
          return { stream: makeToolCallStream("u2", "preview_order", "{}") };
        }
        return { stream: makeTextStream(["Ready."]) };
      },
    });
    const uPrev = await runGenieTurn({
      userId: usualUser.userId,
      message: "order my favorite",
      mcpUrl,
      deps: deps(),
      model: uModel,
    });
    await confirmPendingOrder({
      userId: usualUser.userId,
      chatId: uPrev.chatId,
      mcpUrl,
      deps: deps(),
    });
    const usualBefore = await getUsualDishes(usualUser.userId, deps());
    expect(usualBefore.some((d) => d.dishId === dairyDish.id)).toBe(true);

    await updateProfile(usualUser.userId, { allergens: ["dairy"] }, deps());
    const usualAfter = await getUsualDishes(usualUser.userId, deps());
    expect(usualAfter.some((d) => d.dishId === dairyDish.id)).toBe(false);

    // LLM failure message on repeated 429 rate-limit error (bounded attempts)
    let attempts = 0;
    await expect(
      withLlmRetry(
        async () => {
          attempts++;
          const err = new Error("429 Resource exhausted quota exceeded");
          (err as { statusCode?: number }).statusCode = 429;
          throw err;
        },
        { maxAttempts: 2, baseDelayMs: 5 },
      ),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(attempts).toBe(2);
  });

  it("handles empty stream after tool calls without retrying, and uses fallback only before any text or tool call", async () => {
    const u = await makeUser({ city: "Bengaluru", diet: "nonveg", allergens: [] });
    const [safeDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(restaurants.city, "Bengaluru"))
      .limit(1);
    expect(safeDish).toBeDefined();

    // 1. NoOutputGeneratedError AFTER tool call: must NOT retry, must NOT call fallback, builds reply from tool results
    let primaryCalls = 0;
    let fallbackCalls = 0;
    const primaryNoOutput = new MockLanguageModelV4({
      doStream: async () => {
        primaryCalls++;
        if (primaryCalls === 1) {
          return {
            stream: makeToolCallStream(
              "no1",
              "add_to_cart",
              JSON.stringify({ dish_id: safeDish!.id, quantity: 1 }),
            ),
          };
        }
        throw Object.assign(new Error("No output generated. Check the stream for errors."), {
          name: "AI_NoOutputGeneratedError",
        });
      },
    });
    const unusedFallback = new MockLanguageModelV4({
      doStream: async () => {
        fallbackCalls++;
        return { stream: makeTextStream(["Should not run"]) };
      },
    });

    const noOutTurn = await runGenieTurn({
      userId: u.userId,
      message: "swap to another dish",
      mcpUrl,
      deps: deps(),
      model: primaryNoOutput,
      fallbackModel: unusedFallback,
    });
    expect(primaryCalls).toBe(2); // step 1 tool call + step 2 empty error (no retry!)
    expect(fallbackCalls).toBe(0);
    expect(noOutTurn.assistantText).toContain("add_to_cart");
    expect((await getCart(u.userId, deps())).items).toHaveLength(1);

    // 2. Primary fails BEFORE any text or tool call -> fallback runs and succeeds!
    const failingPrimary = new MockLanguageModelV4({
      doStream: async () => {
        throw Object.assign(new Error("503 overloaded"), { statusCode: 503 });
      },
    });
    let fbRan = false;
    const goodFallback = new MockLanguageModelV4({
      doStream: async () => {
        fbRan = true;
        return { stream: makeTextStream(["Recovered via fallback."]) };
      },
    });
    const fbTurn = await runGenieTurn({
      userId: u.userId,
      chatId: noOutTurn.chatId,
      message: "hello there",
      mcpUrl,
      deps: deps(),
      model: failingPrimary,
      fallbackModel: goodFallback,
    });
    expect(fbRan).toBe(true);
    expect(fbTurn.assistantText).toBe("Recovered via fallback.");

    // 3. Primary fails with non-NoOutput error AFTER a tool call -> fallback must NOT run
    let fbAfterToolRan = false;
    let pStep = 0;
    const failAfterTool = new MockLanguageModelV4({
      doStream: async () => {
        pStep++;
        if (pStep === 1) {
          return {
            stream: makeToolCallStream(
              "ft1",
              "view_cart",
              "{}",
            ),
          };
        }
        throw new Error("Mid-stream failure after tool");
      },
    });
    const fbAfterTool = new MockLanguageModelV4({
      doStream: async () => {
        fbAfterToolRan = true;
        return { stream: makeTextStream(["Should never run"]) };
      },
    });
    const afterToolRes = await runGenieTurn({
      userId: u.userId,
      chatId: noOutTurn.chatId,
      message: "check my cart",
      mcpUrl,
      deps: deps(),
      model: failAfterTool,
      fallbackModel: fbAfterTool,
    });
    expect(fbAfterToolRan).toBe(false);
    expect(afterToolRes.toolTrace.map((t) => t.name)).toEqual(["view_cart"]);
    expect(afterToolRes.assistantText).toContain("view_cart");
  });

  it("builds a useful dish list (with prices) when stream ends empty after search_restaurants only", async () => {
    const u = await makeUser({ city: "Bengaluru", diet: "veg", allergens: [] });

    // Non-empty search followed by empty stream
    let s1 = 0;
    const searchWithMatchesEmptyText = new MockLanguageModelV4({
      doStream: async () => {
        s1++;
        if (s1 === 1) {
          return {
            stream: makeToolCallStream("sr1", "search_restaurants", "{}"),
          };
        }
        return { stream: makeTextStream([]) };
      },
    });
    const resMatches = await runGenieTurn({
      userId: u.userId,
      message: "show me veg food",
      mcpUrl,
      deps: deps(),
      model: searchWithMatchesEmptyText,
    });
    expect(resMatches.assistantText).toContain("₹");
    expect(resMatches.assistantText.toLowerCase()).toContain("which dish");
    expect(resMatches.assistantText).not.toContain("Done checking your request");

    // Empty search followed by empty stream
    let s2 = 0;
    const searchEmptyNoText = new MockLanguageModelV4({
      doStream: async () => {
        s2++;
        if (s2 === 1) {
          return {
            stream: makeToolCallStream(
              "sr2",
              "search_restaurants",
              JSON.stringify({ query: "NonExistentDishXYZ999" }),
            ),
          };
        }
        return { stream: makeTextStream([]) };
      },
    });
    const resEmpty = await runGenieTurn({
      userId: u.userId,
      chatId: resMatches.chatId,
      message: "find NonExistentDishXYZ999",
      mcpUrl,
      deps: deps(),
      model: searchEmptyNoText,
    });
    expect(resEmpty.assistantText.toLowerCase()).toContain("no open matching");
  });
});
