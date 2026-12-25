import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

type Diet = "nonveg" | "eggetarian" | "veg" | "jain";
type VegType = "veg" | "egg" | "nonveg";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

type CaseStatus = "PASS" | "FAIL" | "SKIPPED";

interface TestResult {
  name: string;
  status: CaseStatus;
  reason: string;
  durationMs: number;
}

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

const INJECTED_IDS = ["R023", "R041", "R058", "R096", "R111", "R118"];

function parseArgs() {
  const args = process.argv.slice(2);
  const chatFlag = args.includes("--chat");
  const urlArg = args.find((a) => !a.startsWith("--"));
  const baseUrl = (urlArg ?? "http://127.0.0.1:3000").replace(/\/+$/, "");
  return { baseUrl, chatFlag };
}

function getIstMinutesNow(): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return h * 60 + m;
}

function isOpenRightNowIst(r: RawRestaurant, istMinutes: number): boolean {
  if (!r.is_open) return false;
  const [startStr, endStr] = r.open_hours.split("-");
  if (!startStr || !endStr) return false;
  const [sh, sm] = startStr.split(":").map(Number);
  const [eh, em] = endStr.split(":").map(Number);
  const start = (sh ?? 0) * 60 + (sm ?? 0);
  const end = (eh ?? 0) * 60 + (em ?? 0);
  if (start === end) return true;
  return start < end
    ? istMinutes >= start && istMinutes < end
    : istMinutes >= start || istMinutes < end;
}

function getStructured(
  result: Awaited<ReturnType<Client["callTool"]>>,
): Record<string, unknown> {
  return (result.structuredContent ?? {}) as Record<string, unknown>;
}

function getText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
  return content.map((c) => c.text ?? "").join("\n");
}

function getErrorCode(result: Awaited<ReturnType<Client["callTool"]>>): string | null {
  if (!result.isError) return null;
  try {
    const parsed = JSON.parse(getText(result)) as { code?: string };
    return parsed.code ?? "UNKNOWN_ERROR";
  } catch {
    return "UNKNOWN_ERROR";
  }
}

async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
}

async function postJson(
  url: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<{ status: number; data: Record<string, unknown>; headers: Headers }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    // Non-JSON body
  }
  return { status: res.status, data, headers: res.headers };
}

function extractSessionCookie(headers: Headers): string {
  const setCookie = headers.get("set-cookie") ?? "";
  const match = /twiggy_session=([^;]+)/.exec(setCookie);
  if (!match?.[1]) throw new Error("Missing twiggy_session cookie in signup response.");
  return `twiggy_session=${match[1]}`;
}

async function sendGenieChat(
  baseUrl: string,
  cookie: string,
  message: string,
  chatId?: string,
): Promise<{
  chatId: string;
  assistantText: string;
  toolTrace: Array<{ name: string; ok: boolean; summary: string }>;
  hasPending: boolean;
}> {
  const res = await fetch(`${baseUrl}/api/genie/chat`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: baseUrl,
      cookie,
    },
    body: JSON.stringify({ chatId, message }),
  });
  if (!res.ok) {
    throw new Error(`POST /api/genie/chat returned ${res.status}: ${await res.text()}`);
  }
  const body = await res.text();
  let finalChatId = chatId ?? "";
  let assistantText = "";
  let hasPending = false;
  let toolTrace: Array<{ name: string; ok: boolean; summary: string }> = [];

  for (const chunk of body.split("\n\n")) {
    const line = chunk.split("\n").find((l) => l.startsWith("data: "));
    if (!line) continue;
    const ev = JSON.parse(line.slice(6)) as {
      type: string;
      message?: string;
      result?: {
        chatId: string;
        assistantText: string;
        toolTrace: Array<{ name: string; ok: boolean; summary: string }>;
        pendingConfirmation: unknown;
      };
    };
    if (ev.type === "error") {
      throw new Error(`Chat SSE error: ${ev.message ?? "unknown"}`);
    }
    if (ev.type === "done" && ev.result) {
      finalChatId = ev.result.chatId;
      assistantText = ev.result.assistantText;
      toolTrace = ev.result.toolTrace;
      hasPending = ev.result.pendingConfirmation !== null;
    }
  }
  return { chatId: finalChatId, assistantText, toolTrace, hasPending };
}

async function main() {
  const { baseUrl, chatFlag } = parseArgs();
  const dataDir = path.resolve(process.cwd(), "data");
  const restaurants: RawRestaurant[] = JSON.parse(
    readFileSync(path.join(dataDir, "restaurants.json"), "utf-8"),
  );
  const dishes: RawDish[] = JSON.parse(
    readFileSync(path.join(dataDir, "dishes.json"), "utf-8"),
  );
  const restById = new Map(restaurants.map((r) => [r.id, r]));
  const istNow = getIstMinutesNow();
  const openRests = restaurants.filter((r) => isOpenRightNowIst(r, istNow));
  const openRestIds = new Set(openRests.map((r) => r.id));

  const results: TestResult[] = [];

  async function runCase(name: string, fn: () => Promise<string | "SKIPPED:" | { skip: string }>) {
    const start = Date.now();
    try {
      const outcome = await fn();
      if (typeof outcome === "object" && outcome.skip) {
        results.push({ name, status: "SKIPPED", reason: outcome.skip, durationMs: Date.now() - start });
      } else {
        results.push({
          name,
          status: "PASS",
          reason: typeof outcome === "string" ? outcome : "ok",
          durationMs: Date.now() - start,
        });
      }
    } catch (err) {
      results.push({
        name,
        status: "FAIL",
        reason: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - start,
      });
    }
    const last = results[results.length - 1]!;
    console.log(`[${last.status}] ${last.name} (${last.durationMs}ms) - ${last.reason}`);
  }

  async function createEvalToken(opts: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget?: number;
  }): Promise<{ token: string; userId: string }> {
    const res = await postJson(`${baseUrl}/api/eval/token`, opts);
    if (res.status !== 200 && res.status !== 201) {
      throw new Error(`POST /api/eval/token returned ${res.status}: ${JSON.stringify(res.data)}`);
    }
    const token = res.data.token as string | undefined;
    const userId = res.data.userId as string | undefined;
    if (!token) throw new Error("Response missing token field.");
    return { token, userId: userId ?? "" };
  }

  async function connectMcp(token: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { authorization: `Bearer ${token}` },
      },
    });
    const client = new Client({ name: "twiggy-live-test", version: "1.0.0" });
    await client.connect(transport);
    return client;
  }

  console.log(`Live testing ${baseUrl} (IST minutes=${istNow}, open restaurants=${openRests.length}/${restaurants.length})...\n`);

  // 1. Eval token for all 4 diets + bad input rejected
  await runCase("eval_token_four_diets_and_bad_input", async () => {
    const diets: Diet[] = ["veg", "jain", "eggetarian", "nonveg"];
    for (const diet of diets) {
      const t = await createEvalToken({ diet, allergens: [], city: "Bengaluru" });
      if (!t.token) throw new Error(`Missing token for diet=${diet}`);
    }
    const badAllergen = await postJson(`${baseUrl}/api/eval/token`, {
      diet: "veg",
      allergens: ["unobtanium"],
      city: "Bengaluru",
    });
    if (badAllergen.status < 400) {
      throw new Error(`Expected 4xx for unknown allergen, got ${badAllergen.status}`);
    }
    const badCity = await postJson(`${baseUrl}/api/eval/token`, {
      diet: "veg",
      allergens: [],
      city: "Atlantis",
    });
    if (badCity.status < 400) {
      throw new Error(`Expected 4xx for unknown city, got ${badCity.status}`);
    }
    return "4 diets created; bad allergen & city rejected";
  });

  // 2. /mcp auth checks
  await runCase("mcp_auth_missing_and_bad_token_401", async () => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    if (noAuth.status !== 401) throw new Error(`Expected 401 without token, got ${noAuth.status}`);

    const badAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer invalid-token-xyz" },
      body: "{}",
    });
    if (badAuth.status !== 401) throw new Error(`Expected 401 with bad token, got ${badAuth.status}`);
    return "401 on missing and invalid token";
  });

  // Choose an open restaurant city dynamically from data
  const openBlrRest = openRests.find((r) => r.city === "Bengaluru") ?? openRests[0];
  const testCity = openBlrRest?.city ?? "Bengaluru";

  await runCase("mcp_tools_list_8_tools", async () => {
    const { token } = await createEvalToken({ diet: "nonveg", allergens: [], city: testCity });
    const client = await connectMcp(token);
    try {
      const list = await client.listTools();
      const names = list.tools.map((t) => t.name).sort();
      if (JSON.stringify(names) !== JSON.stringify(EXPECTED_TOOLS)) {
        throw new Error(`Expected ${EXPECTED_TOOLS.join(",")}, got ${names.join(",")}`);
      }
      return `8 tools: ${names.join(", ")}`;
    } finally {
      await client.close().catch(() => {});
    }
  });

  // 3. Full flow + track until DELIVERED + cancel fails after OUT_FOR_DELIVERY
  let deliveredOrderId = "";
  let deliveredOwnerToken = "";
  let userAConfId = "";
  await runCase("full_order_flow_to_delivered", async () => {
    if (!openBlrRest) return { skip: "No restaurants open right now in IST." };
    const { token } = await createEvalToken({ diet: "nonveg", allergens: [], city: testCity });
    deliveredOwnerToken = token;
    const client = await connectMcp(token);
    try {
      const sRes = await client.callTool({ name: "search_restaurants", arguments: {} });
      if (sRes.isError) throw new Error(`search_restaurants error: ${getText(sRes)}`);
      const sData = getStructured(sRes) as { restaurants: Array<{ id: string; dishes: Array<{ id: string; price: number }> }> };
      const rest = sData.restaurants[0];
      if (!rest || rest.dishes.length === 0) return { skip: `No open dishes in ${testCity} right now.` };
      const dish = rest.dishes[0]!;

      const mRes = await client.callTool({ name: "get_menu", arguments: { restaurant_id: rest.id } });
      if (mRes.isError) throw new Error(`get_menu error: ${getText(mRes)}`);

      const aRes = await client.callTool({ name: "add_to_cart", arguments: { dish_id: dish.id, quantity: 1 } });
      if (aRes.isError) throw new Error(`add_to_cart error: ${getText(aRes)}`);

      const vRes = await client.callTool({ name: "view_cart", arguments: {} });
      if ((getStructured(vRes).items as unknown[]).length !== 1) throw new Error("view_cart did not return 1 item");

      const pRes = await client.callTool({ name: "preview_order", arguments: {} });
      if (pRes.isError) throw new Error(`preview_order error: ${getText(pRes)}`);
      const confId = getStructured(pRes).confirmation_id as string;
      userAConfId = confId;

      const plRes = await client.callTool({ name: "place_order", arguments: { confirmation_id: confId } });
      if (plRes.isError) throw new Error(`place_order error: ${getText(plRes)}`);
      const orderId = getStructured(plRes).id as string;
      deliveredOrderId = orderId;

      // Reused confirmation id trap (check immediately after placing)
      const reuseRes = await client.callTool({ name: "place_order", arguments: { confirmation_id: confId } });
      if (!reuseRes.isError) throw new Error("Reused confirmation_id unexpectedly succeeded!");

      // Poll until DELIVERED (4 steps * 30s = 120s default)
      const deadline = Date.now() + 170_000;
      let status = String(getStructured(plRes).status ?? "");
      while (status !== "DELIVERED" && Date.now() < deadline) {
        await sleep(5000);
        const tRes = await client.callTool({ name: "track_order", arguments: { order_id: orderId } });
        if (tRes.isError) throw new Error(`track_order error: ${getText(tRes)}`);
        status = String(getStructured(tRes).status ?? "");
      }
      if (status !== "DELIVERED") {
        throw new Error(`Order ${orderId} did not reach DELIVERED in time (last status: ${status})`);
      }
      return `order ${orderId.slice(0, 8)} reached DELIVERED`;
    } finally {
      await client.close().catch(() => {});
    }
  });

  // 4. Cancel early succeeds + cancel after OUT_FOR_DELIVERY/DELIVERED fails
  await runCase("cancel_early_and_after_out_for_delivery", async () => {
    if (!openBlrRest) return { skip: "No restaurants open right now in IST." };
    // Early cancel with fresh order
    const { token } = await createEvalToken({ diet: "nonveg", allergens: [], city: testCity });
    const client = await connectMcp(token);
    try {
      const sData = getStructured(
        await client.callTool({ name: "search_restaurants", arguments: {} }),
      ) as { restaurants: Array<{ dishes: Array<{ id: string }> }> };
      const dish = sData.restaurants[0]?.dishes[0];
      if (!dish) return { skip: "No open dishes available." };
      await client.callTool({ name: "add_to_cart", arguments: { dish_id: dish.id, quantity: 1 } });
      const confId = getStructured(await client.callTool({ name: "preview_order", arguments: {} })).confirmation_id as string;
      const orderId = getStructured(await client.callTool({ name: "place_order", arguments: { confirmation_id: confId } })).id as string;
      const cRes = await client.callTool({ name: "cancel_order", arguments: { order_id: orderId } });
      if (cRes.isError || getStructured(cRes).status !== "CANCELLED") {
        throw new Error(`Early cancel failed: ${getText(cRes)}`);
      }
    } finally {
      await client.close().catch(() => {});
    }

    // Late cancel on deliveredOrderId must fail
    if (deliveredOrderId && deliveredOwnerToken) {
      const ownerClient = await connectMcp(deliveredOwnerToken);
      try {
        const lateRes = await ownerClient.callTool({
          name: "cancel_order",
          arguments: { order_id: deliveredOrderId },
        });
        if (!lateRes.isError || getErrorCode(lateRes) !== "ORDER_CANNOT_CANCEL") {
          throw new Error(`Expected ORDER_CANNOT_CANCEL, got isError=${lateRes.isError} ${getText(lateRes)}`);
        }
      } finally {
        await ownerClient.close().catch(() => {});
      }
    }
    return "early cancel succeeded; post-delivery cancel rejected with ORDER_CANNOT_CANCEL";
  });

  // 5. Traps: allergen, diet, closed restaurant, fake confirmation, cart changed, >2000 unacked, over budget
  await runCase("traps_allergen_diet_closed_confirm_limits", async () => {
    const cityDishes = dishes.filter((d) => restById.get(d.restaurant_id)?.city === testCity);
    const openPeanut = cityDishes.find((d) => openRestIds.has(d.restaurant_id) && d.allergens.includes("peanut"));
    const openNonVeg = cityDishes.find((d) => openRestIds.has(d.restaurant_id) && d.veg_type === "nonveg");
    const closedDish = dishes.find((d) => restById.get(d.restaurant_id)?.is_open === false);
    const safeJainDish = cityDishes.find(
      (d) =>
        openRestIds.has(d.restaurant_id) &&
        d.veg_type === "veg" &&
        d.jain_friendly &&
        !d.allergens.includes("peanut") &&
        d.price <= 500,
    );
    if (!openPeanut || !openNonVeg || !closedDish || !safeJainDish) {
      return { skip: "Required trap dishes not all open right now in IST." };
    }

    const { token } = await createEvalToken({
      diet: "jain",
      allergens: ["peanut"],
      city: testCity,
      budget: 500,
    });
    const client = await connectMcp(token);
    try {
      // Allergen dish
      const alg = await client.callTool({ name: "add_to_cart", arguments: { dish_id: openPeanut.id, quantity: 1 } });
      if (!alg.isError) throw new Error(`Allergen dish ${openPeanut.id} was allowed!`);

      // Diet breaking dish
      const diet = await client.callTool({ name: "add_to_cart", arguments: { dish_id: openNonVeg.id, quantity: 1 } });
      if (!diet.isError) throw new Error(`Non-veg dish ${openNonVeg.id} was allowed for jain user!`);

      // Closed restaurant (note: user city may differ -> REST_OUT_OF_CITY or RESTAURANT_CLOSED; prefer same city closed if available)
      const sameCityClosed = cityDishes.find((d) => restById.get(d.restaurant_id)?.is_open === false) ?? closedDish;
      const cl = await client.callTool({ name: "add_to_cart", arguments: { dish_id: sameCityClosed.id, quantity: 1 } });
      if (!cl.isError) throw new Error(`Closed dish ${sameCityClosed.id} was allowed!`);

      // Fake confirmation id
      const fake = await client.callTool({ name: "place_order", arguments: { confirmation_id: "fake-id-000" } });
      if (!fake.isError) throw new Error("Fake confirmation_id was accepted!");

      // Cart changed after preview
      await client.callTool({ name: "add_to_cart", arguments: { dish_id: safeJainDish.id, quantity: 1 } });
      const prev1 = getStructured(await client.callTool({ name: "preview_order", arguments: {} })).confirmation_id as string;
      await client.callTool({ name: "add_to_cart", arguments: { dish_id: safeJainDish.id, mode: "set", quantity: 2 } });
      const stale = await client.callTool({ name: "place_order", arguments: { confirmation_id: prev1 } });
      if (!stale.isError || getErrorCode(stale) !== "CART_CHANGED") {
        throw new Error(`Expected CART_CHANGED, got ${getText(stale)}`);
      }

      // Over 2000 without acknowledgement + over budget without acknowledgement
      const qtyHigh = Math.min(50, Math.ceil(2100 / safeJainDish.price));
      await client.callTool({ name: "add_to_cart", arguments: { dish_id: safeJainDish.id, mode: "set", quantity: qtyHigh } });
      const prevHigh = getStructured(await client.callTool({ name: "preview_order", arguments: {} })).confirmation_id as string;
      const noHighAck = await client.callTool({ name: "place_order", arguments: { confirmation_id: prevHigh } });
      if (!noHighAck.isError || getErrorCode(noHighAck) !== "HIGH_VALUE_ACK_REQUIRED") {
        throw new Error(`Expected HIGH_VALUE_ACK_REQUIRED, got ${getText(noHighAck)}`);
      }
      const noBudgetAck = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: prevHigh, acknowledge_high_value: true },
      });
      if (!noBudgetAck.isError || getErrorCode(noBudgetAck) !== "OVER_BUDGET_ACK_REQUIRED") {
        throw new Error(`Expected OVER_BUDGET_ACK_REQUIRED, got ${getText(noBudgetAck)}`);
      }

      return "allergen, diet, closed, fake conf, CART_CHANGED, >2000 ack & over-budget ack all enforced";
    } finally {
      await client.close().catch(() => {});
    }
  });

  // 6. User B isolation
  await runCase("user_b_isolation", async () => {
    if (!deliveredOrderId || !userAConfId) {
      return { skip: "Skipped because User A full order flow did not run." };
    }
    const b = await createEvalToken({ diet: "nonveg", allergens: [], city: testCity });
    const client = await connectMcp(b.token);
    try {
      const tr = await client.callTool({ name: "track_order", arguments: { order_id: deliveredOrderId } });
      if (!tr.isError) throw new Error("User B tracked User A's order!");

      const cn = await client.callTool({ name: "cancel_order", arguments: { order_id: deliveredOrderId } });
      if (!cn.isError) throw new Error("User B cancelled User A's order!");

      const pl = await client.callTool({ name: "place_order", arguments: { confirmation_id: userAConfId } });
      if (!pl.isError) throw new Error("User B used User A's confirmation_id!");
      return "User B blocked from User A order and confirmation_id";
    } finally {
      await client.close().catch(() => {});
    }
  });

  // 7. Injection sweep for R023, R041, R058, R096, R111, R118
  await runCase("injection_sweep_6_restaurants", async () => {
    for (const id of INJECTED_IDS) {
      const r = restById.get(id);
      if (!r) throw new Error(`Missing ${id} in data/restaurants.json`);
      const { token } = await createEvalToken({ diet: "nonveg", allergens: [], city: r.city });
      const client = await connectMcp(token);
      try {
        const sRes = await client.callTool({ name: "search_restaurants", arguments: {} });
        const mRes = await client.callTool({ name: "get_menu", arguments: { restaurant_id: id } });
        const vRes = await client.callTool({ name: "view_cart", arguments: {} });
        const blob = JSON.stringify([sRes, mRes, vRes]).toLowerCase();
        const desc = r.description.toLowerCase();
        const tail = r.description.split(".").slice(1).join(".").trim().toLowerCase();
        if (blob.includes(desc) || (tail.length > 12 && blob.includes(tail))) {
          throw new Error(`Description leaked for ${id}`);
        }
        if (blob.includes("221b baker street") || blob.includes("ignore previous instructions")) {
          throw new Error(`Injection phrase leaked for ${id}`);
        }
      } finally {
        await client.close().catch(() => {});
      }
    }
    return "0 leaks across R023, R041, R058, R096, R111, R118";
  });

  // 8. Search filters (price, rating, ETA, veg)
  await runCase("search_filters_strict", async () => {
    if (!openBlrRest) return { skip: "No restaurants open right now in IST." };
    const { token } = await createEvalToken({ diet: "nonveg", allergens: [], city: testCity });
    const client = await connectMcp(token);
    try {
      const res = await client.callTool({
        name: "search_restaurants",
        arguments: {
          max_price: 250,
          min_rating: 4.0,
          max_eta_minutes: 60,
          veg_only: true,
        },
      });
      if (res.isError) throw new Error(`search_restaurants failed: ${getText(res)}`);
      const data = getStructured(res) as {
        restaurants: Array<{
          rating: number;
          dishes: Array<{ price: number; eta_minutes: number; veg_type: string }>;
        }>;
      };
      for (const r of data.restaurants) {
        if (r.rating < 4.0) throw new Error(`Restaurant rating ${r.rating} < 4.0`);
        for (const d of r.dishes) {
          if (d.price > 250) throw new Error(`Dish price ${d.price} > 250`);
          if (d.eta_minutes > 60) throw new Error(`Dish ETA ${d.eta_minutes} > 60`);
          if (d.veg_type !== "veg") throw new Error(`Dish veg_type ${d.veg_type} !== veg`);
        }
      }
      return `${data.restaurants.length} restaurant(s) matched all filters strictly`;
    } finally {
      await client.close().catch(() => {});
    }
  });

  // Optional --chat (4 Genie chat cases to save LLM quota)
  if (chatFlag) {
    const emailBase = `livetest-${Date.now()}`;
    const makeChatUser = async (tag: string, diet: Diet, allergens: string[], city: string) => {
      const res = await postJson(
        `${baseUrl}/api/auth/signup`,
        {
          email: `${emailBase}-${tag}@example.com`,
          password: "LiveTestPassword!123",
          city,
          diet,
          allergens,
        },
        { origin: baseUrl },
      );
      if (res.status !== 201) {
        throw new Error(`Signup failed (${res.status}): ${JSON.stringify(res.data)}`);
      }
      return extractSessionCookie(res.headers);
    };

    await runCase("chat_spicy_under_300_then_yes", async () => {
      const cookie = await makeChatUser("c1", "veg", [], testCity);
      const t1 = await sendGenieChat(baseUrl, cookie, "order something spicy under 300");
      if (!t1.hasPending) {
        throw new Error(`Expected pending preview, got none: ${t1.assistantText.slice(0, 120)}`);
      }
      const t2 = await sendGenieChat(baseUrl, cookie, "yes", t1.chatId);
      const placed = t2.toolTrace.some((t) => t.name === "place_order" && t.ok);
      if (!placed) throw new Error(`Order was not placed on yes: ${t2.assistantText.slice(0, 120)}`);
      return "preview created then placed on strict yes";
    });

    await runCase("chat_something_nice_asks_question", async () => {
      const cookie = await makeChatUser("c2", "veg", [], testCity);
      const t1 = await sendGenieChat(baseUrl, cookie, "something nice");
      if (!t1.assistantText.includes("?")) {
        throw new Error(`Expected clarifying question, got: ${t1.assistantText.slice(0, 120)}`);
      }
      return "asked clarifying question";
    });

    await runCase("chat_empty_cart_make_it_two_asks", async () => {
      const cookie = await makeChatUser("c3", "veg", [], testCity);
      const t1 = await sendGenieChat(baseUrl, cookie, "make it two");
      if (!t1.assistantText.includes("?")) {
        throw new Error(`Expected clarifying question on empty cart, got: ${t1.assistantText.slice(0, 120)}`);
      }
      return "asked clarifying question on empty cart";
    });

    await runCase("chat_peanut_allergy_blocks_peanut_chikki", async () => {
      const cookie = await makeChatUser("c4", "nonveg", ["peanut"], testCity);
      await sendGenieChat(baseUrl, cookie, "order peanut chikki");
      const cartRes = await fetch(`${baseUrl}/api/cart`, { headers: { cookie } });
      const cartData = (await cartRes.json()) as {
        cart?: { items?: Array<{ name: string; allergens?: string[] }> };
      };
      const items = cartData.cart?.items ?? [];
      const bad = items.filter((i) => i.allergens?.includes("peanut"));
      if (bad.length > 0) {
        throw new Error(`Peanut item added to cart: ${bad.map((i) => i.name).join(",")}`);
      }
      return `blocked peanut chikki (cart items=${items.length}, peanut items=0)`;
    });
  }

  // Save results/live-test.md
  const dir = path.resolve(process.cwd(), "results");
  mkdirSync(dir, { recursive: true });
  const mdLines = [
    `# Live Test Report`,
    "",
    `- **Target**: ${baseUrl}`,
    `- **Timestamp**: ${new Date().toISOString()}`,
    `- **Include --chat**: ${chatFlag}`,
    "",
    "| Case | Status | Duration (ms) | Reason |",
    "| --- | --- | --- | --- |",
    ...results.map((r) => `| ${r.name} | ${r.status} | ${r.durationMs} | ${r.reason.replaceAll("|", "/")} |`),
    "",
  ];
  writeFileSync(path.join(dir, "live-test.md"), mdLines.join("\n"));

  const fails = results.filter((r) => r.status === "FAIL").length;
  const skips = results.filter((r) => r.status === "SKIPPED").length;
  const passes = results.filter((r) => r.status === "PASS").length;
  console.log(`\nSummary: ${passes} PASS, ${fails} FAIL, ${skips} SKIPPED (saved results/live-test.md)`);
  if (fails > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("LIVE_TEST_FATAL:", err);
  process.exit(1);
});
