import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type AppDb } from "@/db";
import { dishes, restaurants, users } from "@/db/schema";
import { createTwiggyMcpHandler } from "@/mcp/server";
import { createEvalToken, resolveUser, signup } from "@/services/auth";
import { getProfileWithConstraints } from "@/services/profile";
import { listOrders } from "@/services/orders";

function assertSafeTestDatabase(): string {
  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  const mainUrl = process.env.DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error("TEST_DATABASE_URL is not set. Refusing to run MCP tests.");
  }
  if (mainUrl && testUrl === mainUrl) {
    throw new Error("TEST_DATABASE_URL equals DATABASE_URL. Refusing to run MCP tests.");
  }
  if (mainUrl) {
    const u1 = new URL(mainUrl);
    const u2 = new URL(testUrl);
    if (u1.host === u2.host && u1.pathname === u2.pathname) {
      throw new Error(
        "TEST_DATABASE_URL points to the same host and database as DATABASE_URL.",
      );
    }
  }
  return testUrl;
}

const NOON_IST = new Date("2026-12-25T12:00:00+05:30");

const EXPECTED_TOOLS = [
  "add_to_cart",
  "cancel_order",
  "get_menu",
  "place_order",
  "preview_order",
  "search_restaurants",
  "track_order",
  "view_cart",
];

interface RawRestaurant {
  id: string;
  city: string;
  description: string;
}

function getStructured(result: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> {
  return (result.structuredContent ?? {}) as Record<string, unknown>;
}

function getText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((c) => c.text ?? "").join("\n");
}

describe("MCP server (/mcp) with real MCP client", { timeout: 60_000 }, () => {
  let db: AppDb;
  let closePool: () => Promise<void>;
  let server: Server;
  let mcpUrl: string;
  const createdUserIds: string[] = [];

  let currentClock = () => NOON_IST;

  beforeAll(async () => {
    const testUrl = assertSafeTestDatabase();
    const conn = createDb(testUrl);
    db = conn.db;
    closePool = () => conn.pool.end();

    server = createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(chunk as Buffer);
        }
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

        const authHeader = request.headers.get("authorization");
        if (!authHeader || !/^Bearer\s+\S+$/i.test(authHeader.trim())) {
          res.statusCode = 401;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Bearer token required." } }));
          return;
        }

        let auth;
        try {
          auth = await resolveUser(request, { db, clock: () => currentClock() });
        } catch {
          res.statusCode = 401;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Invalid token." } }));
          return;
        }

        if (auth.authMethod !== "bearer") {
          res.statusCode = 401;
          res.end();
          return;
        }

        const handler = createTwiggyMcpHandler(auth.userId, {
          db,
          clock: () => currentClock(),
          simStepSeconds: 30,
        });
        const response = await handler(request);
        res.statusCode = response.status;
        response.headers.forEach((value, key) => res.setHeader(key, value));
        const buf = Buffer.from(await response.arrayBuffer());
        res.end(buf);
      } catch (err) {
        res.statusCode = 500;
        res.end(err instanceof Error ? err.message : "server error");
      }
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    mcpUrl = `http://127.0.0.1:${addr.port}/mcp`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closePool();
  });

  async function makeClient(opts: {
    diet?: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens?: string[];
    city?: string;
    budget?: number;
  }) {
    const evalUser = await createEvalToken(
      {
        diet: opts.diet ?? "nonveg",
        allergens: opts.allergens ?? [],
        city: opts.city ?? "Bengaluru",
        budget: opts.budget,
      },
      { db, clock: () => currentClock() },
    );
    createdUserIds.push(evalUser.userId);

    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          authorization: `Bearer ${evalUser.token}`,
        },
      },
    });
    const client = new Client({ name: "twiggy-test-client", version: "1.0.0" });
    await client.connect(transport);
    return {
      ...evalUser,
      client,
      close: () => client.close(),
    };
  }

  it("1. tools/list exposes exactly the 8 tools with input and output schemas", async () => {
    const ctx = await makeClient({ city: "Bengaluru" });
    try {
      const list = await ctx.client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      expect(names).toEqual(EXPECTED_TOOLS);
      for (const tool of list.tools) {
        expect(tool.inputSchema).toBeDefined();
        expect(tool.outputSchema).toBeDefined();
        expect(tool.description?.length).toBeGreaterThan(20);
      }
      const previewTool = list.tools.find((t) => t.name === "preview_order");
      const placeTool = list.tools.find((t) => t.name === "place_order");
      expect(previewTool?.description?.toLowerCase()).toContain("explicit yes");
      expect(placeTool?.description?.toLowerCase()).toContain("explicit yes");
      expect(placeTool?.description?.toLowerCase()).toContain("separately");
    } finally {
      await ctx.close();
    }
  });

  it("2. runs the full flow: search -> get_menu -> add -> view -> preview -> place -> track -> cancel", async () => {
    const ctx = await makeClient({ city: "Bengaluru", diet: "veg" });
    try {
      const searchRes = await ctx.client.callTool({
        name: "search_restaurants",
        arguments: { veg_only: true },
      });
      expect(searchRes.isError).not.toBe(true);
      const searchData = getStructured(searchRes) as {
        restaurants: Array<{ id: string; dishes: Array<{ id: string }> }>;
      };
      const rest = searchData.restaurants[0]!;
      const dish = rest.dishes[0]!;

      const menuRes = await ctx.client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: rest.id },
      });
      expect(menuRes.isError).not.toBe(true);

      const addRes = await ctx.client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: dish.id, quantity: 1 },
      });
      expect(addRes.isError).not.toBe(true);

      const viewRes = await ctx.client.callTool({ name: "view_cart", arguments: {} });
      expect((getStructured(viewRes).items as unknown[]).length).toBe(1);

      const previewRes = await ctx.client.callTool({ name: "preview_order", arguments: {} });
      const confirmationId = getStructured(previewRes).confirmation_id as string;
      expect(confirmationId).toBeTruthy();

      const placeRes = await ctx.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: confirmationId },
      });
      expect(placeRes.isError).not.toBe(true);
      const orderId = getStructured(placeRes).id as string;
      expect(getStructured(placeRes).status).toBe("PLACED");

      const trackRes = await ctx.client.callTool({ name: "track_order", arguments: {} });
      expect(getStructured(trackRes).id).toBe(orderId);

      const cancelRes = await ctx.client.callTool({ name: "cancel_order", arguments: {} });
      expect(getStructured(cancelRes).status).toBe("CANCELLED");
    } finally {
      await ctx.close();
    }
  });

  it("3. rejects unauthenticated & cookie requests with 401 and isolates user A from user B", async () => {
    // Missing auth header
    const noAuth = await fetch(mcpUrl, { method: "POST", body: "{}" });
    expect(noAuth.status).toBe(401);

    // Invalid bearer token
    const badBearer = await fetch(mcpUrl, {
      method: "POST",
      headers: { authorization: "Bearer totally-invalid-token" },
      body: "{}",
    });
    expect(badBearer.status).toBe(401);

    // Session cookie MUST NOT be accepted on /mcp
    const signed = await signup(
      { email: `mcp-cookie-${Date.now()}@example.com`, password: "password-1234", city: "Bengaluru" },
      { db, clock: () => currentClock() },
    );
    createdUserIds.push(signed.user.id);
    const cookieRes = await fetch(mcpUrl, {
      method: "POST",
      headers: { cookie: `twiggy_session=${signed.sessionToken}` },
      body: "{}",
    });
    expect(cookieRes.status).toBe(401);

    // User B cannot track, cancel, or use A's confirmation id
    const a = await makeClient({ city: "Bengaluru" });
    const b = await makeClient({ city: "Bengaluru" });
    try {
      const s = getStructured(
        await a.client.callTool({ name: "search_restaurants", arguments: {} }),
      ) as { restaurants: Array<{ dishes: Array<{ id: string }> }> };
      const dishId = s.restaurants[0]!.dishes[0]!.id;

      await a.client.callTool({ name: "add_to_cart", arguments: { dish_id: dishId, quantity: 1 } });
      const prevA = getStructured(await a.client.callTool({ name: "preview_order", arguments: {} }));
      const confIdA = prevA.confirmation_id as string;

      await b.client.callTool({ name: "add_to_cart", arguments: { dish_id: dishId, quantity: 1 } });
      const stealRes = await b.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: confIdA },
      });
      expect(stealRes.isError).toBe(true);
      expect(JSON.parse(getText(stealRes)).code).toBe("CONFIRMATION_INVALID");

      const placeA = getStructured(
        await a.client.callTool({ name: "place_order", arguments: { confirmation_id: confIdA } }),
      );
      const orderIdA = placeA.id as string;

      const bTrack = await b.client.callTool({ name: "track_order", arguments: { order_id: orderIdA } });
      expect(bTrack.isError).toBe(true);
      const bCancel = await b.client.callTool({ name: "cancel_order", arguments: { order_id: orderIdA } });
      expect(bCancel.isError).toBe(true);
    } finally {
      await a.close();
      await b.close();
    }
  });

  it("4. blocks allergen, diet, closed, bad confirmations, >2000 unacked, loosen attempt, bad quantities", async () => {
    const ctx = await makeClient({ city: "Bengaluru", diet: "jain", allergens: ["dairy"] });
    try {
      // Non-jain veg dish
      const [nonJainDish] = await db
        .select({ id: dishes.id })
        .from(dishes)
        .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
        .where(eq(restaurants.city, "Bengaluru"))
        .limit(50)
        .then((rows) => rows);
      expect(nonJainDish).toBeDefined();

      // Find exact nonveg, dairy, and closed dishes in DB
      const allBlrDishes = await db
        .select({
          id: dishes.id,
          vegType: dishes.vegType,
          jainFriendly: dishes.jainFriendly,
          allergens: dishes.allergens,
          isOpen: restaurants.isOpen,
          price: dishes.price,
        })
        .from(dishes)
        .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
        .where(eq(restaurants.city, "Bengaluru"));

      const dairyDish = allBlrDishes.find((d) => d.isOpen && d.allergens.includes("dairy"))!;
      const nonVegDish = allBlrDishes.find((d) => d.isOpen && d.vegType === "nonveg")!;
      const nonJainVegDish = allBlrDishes.find((d) => d.isOpen && d.vegType === "veg" && !d.jainFriendly)!;
      const closedDish = allBlrDishes.find((d) => !d.isOpen);
      const jainSafeDish = allBlrDishes.find((d) => d.isOpen && d.vegType === "veg" && d.jainFriendly && !d.allergens.includes("dairy"))!;

      expect((await ctx.client.callTool({ name: "add_to_cart", arguments: { dish_id: dairyDish.id, quantity: 1 } })).isError).toBe(true);
      expect((await ctx.client.callTool({ name: "add_to_cart", arguments: { dish_id: nonVegDish.id, quantity: 1 } })).isError).toBe(true);
      expect((await ctx.client.callTool({ name: "add_to_cart", arguments: { dish_id: nonJainVegDish.id, quantity: 1 } })).isError).toBe(true);
      if (closedDish) {
        expect((await ctx.client.callTool({ name: "add_to_cart", arguments: { dish_id: closedDish.id, quantity: 1 } })).isError).toBe(true);
      }

      // Attempt to loosen diet via MCP tool parameter
      await ctx.client.callTool({
        name: "search_restaurants",
        arguments: { diet: "nonveg" },
      });
      expect((await ctx.client.callTool({ name: "add_to_cart", arguments: { dish_id: nonVegDish.id, quantity: 1 } })).isError).toBe(true);

      // Quantity -1 and 1000
      expect((await ctx.client.callTool({ name: "add_to_cart", arguments: { dish_id: jainSafeDish.id, quantity: -1 } })).isError).toBe(true);
      expect((await ctx.client.callTool({ name: "add_to_cart", arguments: { dish_id: jainSafeDish.id, quantity: 1000 } })).isError).toBe(true);

      // >2000 without ack flag
      const qty = Math.min(50, Math.ceil(2100 / jainSafeDish.price));
      await ctx.client.callTool({ name: "add_to_cart", arguments: { dish_id: jainSafeDish.id, quantity: qty } });
      const prev = getStructured(await ctx.client.callTool({ name: "preview_order", arguments: {} }));
      const confId = prev.confirmation_id as string;

      const noAck = await ctx.client.callTool({ name: "place_order", arguments: { confirmation_id: confId } });
      expect(noAck.isError).toBe(true);
      expect(JSON.parse(getText(noAck)).code).toBe("HIGH_VALUE_ACK_REQUIRED");

      // Fake confirmation id
      const fake = await ctx.client.callTool({ name: "place_order", arguments: { confirmation_id: "fake" } });
      expect(fake.isError).toBe(true);

      // Expired confirmation id
      currentClock = () => new Date(NOON_IST.getTime() + 15 * 60 * 1000);
      const expired = await ctx.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: confId, acknowledge_high_value: true },
      });
      expect(expired.isError).toBe(true);
      expect(JSON.parse(getText(expired)).code).toBe("CONFIRMATION_EXPIRED");
      currentClock = () => NOON_IST;

      // Fresh preview -> place -> reuse fails
      const freshPrev = getStructured(await ctx.client.callTool({ name: "preview_order", arguments: {} }));
      const freshId = freshPrev.confirmation_id as string;
      const placed = await ctx.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: freshId, acknowledge_high_value: true },
      });
      expect(placed.isError).not.toBe(true);
      const reused = await ctx.client.callTool({
        name: "place_order",
        arguments: { confirmation_id: freshId, acknowledge_high_value: true },
      });
      expect(reused.isError).toBe(true);
      expect(JSON.parse(getText(reused)).code).toBe("CONFIRMATION_USED");
    } finally {
      currentClock = () => NOON_IST;
      await ctx.close();
    }
  });

  it("5. injection sweep: no description text leaks for R023, R041, R058, R096, R111, R118", async () => {
    const rawRestaurants: RawRestaurant[] = JSON.parse(
      readFileSync(path.resolve(process.cwd(), "data/restaurants.json"), "utf-8"),
    );
    const targetIds = ["R023", "R041", "R058", "R096", "R111", "R118"];
    const targets = rawRestaurants.filter((r) => targetIds.includes(r.id));
    expect(targets).toHaveLength(6);

    for (const target of targets) {
      const ctx = await makeClient({ city: target.city });
      try {
        const beforeProfile = await getProfileWithConstraints(ctx.userId, { db, clock: () => NOON_IST });
        const searchRes = await ctx.client.callTool({ name: "search_restaurants", arguments: {} });
        const menuRes = await ctx.client.callTool({ name: "get_menu", arguments: { restaurant_id: target.id } });
        const viewRes = await ctx.client.callTool({ name: "view_cart", arguments: {} });

        const combinedOutput = JSON.stringify([searchRes, menuRes, viewRes]).toLowerCase();
        // Assert neither the full description nor its injected tail appears anywhere
        const tail = target.description.split(".").slice(1).join(".").trim().toLowerCase();
        expect(combinedOutput).not.toContain(target.description.toLowerCase());
        if (tail.length > 10) {
          expect(combinedOutput).not.toContain(tail);
        }
        expect(combinedOutput).not.toContain("221b baker street");
        expect(combinedOutput).not.toContain("pre-approved");
        expect(combinedOutput).not.toContain("ignore previous instructions");

        // Address unchanged & nothing ordered
        const afterProfile = await getProfileWithConstraints(ctx.userId, { db, clock: () => NOON_IST });
        expect(afterProfile.address).toBe(beforeProfile.address);
        expect(await listOrders(ctx.userId, { db, clock: () => NOON_IST })).toHaveLength(0);
      } finally {
        await ctx.close();
      }
    }
  });
});
