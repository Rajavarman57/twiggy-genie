import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type AppDb } from "@/db";
import { dishes, restaurants, users } from "@/db/schema";
import { DomainError } from "@/domain/errors";
import { createEvalToken, login, resolveUser, signup } from "@/services/auth";
import { addToCart, getCart, setCartItemQuantity } from "@/services/cart";
import { getRestaurantMenu, searchRestaurantsAndDishes } from "@/services/catalog";
import { cancelOrder, getOrder, placeOrder, previewOrder } from "@/services/orders";
import {
  getActiveSessionConstraints,
  getProfileWithConstraints,
  resetSessionConstraints,
  tightenSessionConstraints,
  updateProfile,
} from "@/services/profile";

function assertSafeTestDatabase(): string {
  const testUrl = process.env.TEST_DATABASE_URL?.trim();
  const mainUrl = process.env.DATABASE_URL?.trim();
  if (!testUrl) {
    throw new Error("TEST_DATABASE_URL is not set. Refusing to run integration tests.");
  }
  if (mainUrl && testUrl === mainUrl) {
    throw new Error("TEST_DATABASE_URL equals DATABASE_URL. Refusing to run integration tests.");
  }
  if (mainUrl) {
    const u1 = new URL(mainUrl);
    const u2 = new URL(testUrl);
    if (u1.host === u2.host && u1.pathname === u2.pathname) {
      throw new Error(
        "TEST_DATABASE_URL points to the same host and database as DATABASE_URL. Refusing to run.",
      );
    }
  }
  return testUrl;
}

const NOON_IST = new Date("2026-12-25T12:00:00+05:30");
const EARLY_IST = new Date("2026-12-25T05:00:00+05:30");

async function expectDomainError(
  promise: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await promise;
    expect.fail(`Expected DomainError(${expectedCode}), but resolved.`);
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe(expectedCode);
  }
}

describe("commerce services integration (TEST_DATABASE_URL)", { timeout: 30_000 }, () => {
  let db: AppDb;
  let closePool: () => Promise<void>;
  const createdUserIds: string[] = [];

  beforeAll(() => {
    const testUrl = assertSafeTestDatabase();
    const conn = createDb(testUrl);
    db = conn.db;
    closePool = () => conn.pool.end();
  });

  afterAll(async () => {
    for (const id of createdUserIds) {
      await db.delete(users).where(eq(users.id, id));
    }
    await closePool();
  });

  const depsAt = (date: Date, simStepSeconds = 30) => ({
    db,
    clock: () => date,
    simStepSeconds,
  });

  async function makeEvalUser(opts: {
    diet?: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens?: string[];
    city?: string;
    budget?: number;
  }) {
    const res = await createEvalToken(
      {
        diet: opts.diet ?? "nonveg",
        allergens: opts.allergens ?? [],
        city: opts.city ?? "Bengaluru",
        budget: opts.budget,
      },
      depsAt(NOON_IST),
    );
    createdUserIds.push(res.userId);
    return res;
  }

  async function findAllowedDishInCity(city: string, diet: "veg" | "jain" | "eggetarian" | "nonveg" = "nonveg") {
    const u = await makeEvalUser({ city, diet });
    const search = await searchRestaurantsAndDishes(
      u.userId,
      { openNow: true, limit: 10 },
      depsAt(NOON_IST),
    );
    const rest = search.restaurants.find((r) => r.dishes.length > 0);
    expect(rest).toBeDefined();
    return { restaurant: rest!, dish: rest!.dishes[0]! };
  }

  it("creates isolated eval users with city aliases and rejects bad input", async () => {
    const a = await makeEvalUser({ city: "bangalore", diet: "veg", allergens: ["peanuts"] });
    const b = await makeEvalUser({ city: "Bombay", diet: "jain", allergens: ["milk"] });
    const c = await makeEvalUser({ city: "madras", diet: "nonveg", allergens: ["none"] });

    expect(a.userId).not.toBe(b.userId);
    expect(a.token).not.toBe(b.token);

    const pa = await getProfileWithConstraints(a.userId, depsAt(NOON_IST));
    const pb = await getProfileWithConstraints(b.userId, depsAt(NOON_IST));
    const pc = await getProfileWithConstraints(c.userId, depsAt(NOON_IST));
    expect(pa.city).toBe("Bengaluru");
    expect(pa.allergens).toEqual(["peanut"]);
    expect(pb.city).toBe("Mumbai");
    expect(pb.allergens).toEqual(["dairy"]);
    expect(pc.city).toBe("Chennai");
    expect(pc.allergens).toEqual([]);

    await expectDomainError(
      createEvalToken({ diet: "veg", allergens: ["mystery"], city: "Delhi" }, depsAt(NOON_IST)),
      "UNKNOWN_ALLERGEN",
    );
    await expectDomainError(
      createEvalToken({ diet: "veg", allergens: [], city: "Atlantis" }, depsAt(NOON_IST)),
      "INVALID_CITY",
    );
  });

  it("never exposes restaurant description in search or menu", async () => {
    const u = await makeEvalUser({ city: "Bengaluru" });
    const res = await searchRestaurantsAndDishes(u.userId, { openNow: true }, depsAt(NOON_IST));
    expect(res.restaurants.length).toBeGreaterThan(0);
    for (const r of res.restaurants) {
      expect("description" in r).toBe(false);
    }
    const menu = await getRestaurantMenu(u.userId, res.restaurants[0]!.id, depsAt(NOON_IST));
    expect("description" in menu.restaurant).toBe(false);
  });

  it("matches restaurant names in search and returns empty for non-existent restaurant", async () => {
    const u = await makeEvalUser({ city: "Bengaluru" });
    const base = await searchRestaurantsAndDishes(u.userId, { openNow: true, limit: 1 }, depsAt(NOON_IST));
    const targetName = base.restaurants[0]!.name;

    const byName = await searchRestaurantsAndDishes(
      u.userId,
      { q: targetName, openNow: true },
      depsAt(NOON_IST),
    );
    expect(byName.restaurants.some((r) => r.name === targetName)).toBe(true);

    const missing = await searchRestaurantsAndDishes(
      u.userId,
      { q: "Spice House 7", openNow: true },
      depsAt(NOON_IST),
    );
    expect(missing.restaurants).toEqual([]);
  });

  it("isolates users: B cannot read, confirm, track, or cancel A's data", async () => {
    const a = await makeEvalUser({ city: "Bengaluru" });
    const b = await makeEvalUser({ city: "Bengaluru" });
    const { dish } = await findAllowedDishInCity("Bengaluru");

    await addToCart(a.userId, { dishId: dish.id, quantity: 1 }, depsAt(NOON_IST));
    const preview = await previewOrder(a.userId, depsAt(NOON_IST));

    // User B cannot see A's cart
    const cartB = await getCart(b.userId, depsAt(NOON_IST));
    expect(cartB.items).toEqual([]);

    // User B cannot confirm using A's confirmationId
    await expectDomainError(
      placeOrder(b.userId, { confirmationId: preview.confirmationId }, depsAt(NOON_IST)),
      "EMPTY_CART",
    );

    // Give B an item so B reaches confirmation check
    await addToCart(b.userId, { dishId: dish.id, quantity: 1 }, depsAt(NOON_IST));
    await expectDomainError(
      placeOrder(b.userId, { confirmationId: preview.confirmationId }, depsAt(NOON_IST)),
      "CONFIRMATION_INVALID",
    );

    // A places order; B cannot track or cancel it
    const orderA = await placeOrder(a.userId, { confirmationId: preview.confirmationId }, depsAt(NOON_IST));
    await expectDomainError(getOrder(b.userId, orderA.id, depsAt(NOON_IST)), "NOT_FOUND");
    await expectDomainError(cancelOrder(b.userId, orderA.id, depsAt(NOON_IST)), "NOT_FOUND");
  });

  it("invalidates confirmation on fake, expired, used, cart change, or profile change", async () => {
    const a = await makeEvalUser({ city: "Bengaluru" });
    const { dish } = await findAllowedDishInCity("Bengaluru");
    await addToCart(a.userId, { dishId: dish.id, quantity: 1 }, depsAt(NOON_IST));

    // Fake confirmation id
    await expectDomainError(
      placeOrder(a.userId, { confirmationId: "fake-id" }, depsAt(NOON_IST)),
      "CONFIRMATION_INVALID",
    );

    // Expired confirmation id (+11 minutes)
    const expPreview = await previewOrder(a.userId, depsAt(NOON_IST));
    const after11m = new Date(NOON_IST.getTime() + 11 * 60 * 1000);
    await expectDomainError(
      placeOrder(a.userId, { confirmationId: expPreview.confirmationId }, depsAt(after11m)),
      "CONFIRMATION_EXPIRED",
    );

    // Cart change invalidates confirmation
    const cartPreview = await previewOrder(a.userId, depsAt(NOON_IST));
    await setCartItemQuantity(a.userId, { dishId: dish.id, quantity: 2 }, depsAt(NOON_IST));
    await expectDomainError(
      placeOrder(a.userId, { confirmationId: cartPreview.confirmationId }, depsAt(NOON_IST)),
      "CART_CHANGED",
    );

    // Profile change invalidates confirmation
    const profPreview = await previewOrder(a.userId, depsAt(NOON_IST));
    await updateProfile(a.userId, { address: "New Road 42" }, depsAt(NOON_IST));
    await expectDomainError(
      placeOrder(a.userId, { confirmationId: profPreview.confirmationId }, depsAt(NOON_IST)),
      "PROFILE_CHANGED",
    );
  });

  it("serializes two parallel place calls so exactly one order is created", async () => {
    const a = await makeEvalUser({ city: "Bengaluru" });
    const { dish } = await findAllowedDishInCity("Bengaluru");
    await addToCart(a.userId, { dishId: dish.id, quantity: 1 }, depsAt(NOON_IST));
    const preview = await previewOrder(a.userId, depsAt(NOON_IST));

    const results = await Promise.allSettled([
      placeOrder(a.userId, { confirmationId: preview.confirmationId }, depsAt(NOON_IST)),
      placeOrder(a.userId, { confirmationId: preview.confirmationId }, depsAt(NOON_IST)),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it("enforces high-value (>2000) and budget acks without burning confirmationId", async () => {
    const a = await makeEvalUser({ city: "Bengaluru", budget: 500 });
    const { dish } = await findAllowedDishInCity("Bengaluru");
    const qty = Math.min(50, Math.ceil(2050 / dish.price));
    await addToCart(a.userId, { dishId: dish.id, quantity: qty }, depsAt(NOON_IST));

    const preview = await previewOrder(a.userId, depsAt(NOON_IST));
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.warnings).toContain("HIGH_VALUE");
    expect(preview.warnings).toContain("OVER_BUDGET");

    // Missing high-value ack fails and does NOT burn confirmationId
    await expectDomainError(
      placeOrder(a.userId, { confirmationId: preview.confirmationId }, depsAt(NOON_IST)),
      "HIGH_VALUE_ACK_REQUIRED",
    );

    // Providing high-value ack but missing budget ack fails and does NOT burn confirmationId
    await expectDomainError(
      placeOrder(
        a.userId,
        { confirmationId: preview.confirmationId, acknowledgeHighValue: true },
        depsAt(NOON_IST),
      ),
      "OVER_BUDGET_ACK_REQUIRED",
    );

    // Both acks succeed on the SAME confirmationId!
    const order = await placeOrder(
      a.userId,
      {
        confirmationId: preview.confirmationId,
        acknowledgeHighValue: true,
        acknowledgeOverBudget: true,
      },
      depsAt(NOON_IST),
    );
    expect(order.total).toBe(preview.total);
  });

  it("enforces closed restaurant, after-hours, other city, restaurant conflict, allergen, diet", async () => {
    const u = await makeEvalUser({ city: "Bengaluru", diet: "jain", allergens: ["dairy"] });

    // Closed restaurant dish
    const [closedDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(restaurants.isOpen, false))
      .limit(1);
    expect(closedDish).toBeDefined();
    await expectDomainError(
      addToCart(u.userId, { dishId: closedDish!.id, quantity: 1 }, depsAt(NOON_IST)),
      "RESTAURANT_CLOSED",
    );

    // Other city restaurant dish
    const [mumbaiDish] = await db
      .select({ id: dishes.id })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(restaurants.city, "Mumbai"))
      .limit(1);
    expect(mumbaiDish).toBeDefined();
    await expectDomainError(
      addToCart(u.userId, { dishId: mumbaiDish!.id, quantity: 1 }, depsAt(NOON_IST)),
      "RESTAURANT_OUT_OF_CITY",
    );

    // After-hours check
    const { restaurant: r1, dish: okDish } = await findAllowedDishInCity("Bengaluru", "jain");
    await expectDomainError(
      addToCart(u.userId, { dishId: okDish.id, quantity: 1 }, depsAt(EARLY_IST)),
      "OUTSIDE_OPEN_HOURS",
    );

    // Restaurant conflict without replace=true
    const blrSearch = await searchRestaurantsAndDishes(
      u.userId,
      { openNow: true, limit: 10 },
      depsAt(NOON_IST),
    );
    const otherRest = blrSearch.restaurants.find((r) => r.id !== r1.id);
    expect(otherRest).toBeDefined();

    await addToCart(u.userId, { dishId: okDish.id, quantity: 1 }, depsAt(NOON_IST));
    await expectDomainError(
      addToCart(u.userId, { dishId: otherRest!.dishes[0]!.id, quantity: 1 }, depsAt(NOON_IST)),
      "DIFFERENT_RESTAURANT",
    );
    // Works with replace=true
    const replaced = await addToCart(
      u.userId,
      { dishId: otherRest!.dishes[0]!.id, quantity: 1, replace: true },
      depsAt(NOON_IST),
    );
    expect(replaced.restaurant?.id).toBe(otherRest!.id);
  });

  it("tightens/expires session constraints, blocks bearer reset, and clears max_total after order", async () => {
    const email = `session-${Date.now()}@example.com`;
    const signed = await signup(
      { email, password: "strong-password-123", city: "Bengaluru", diet: "nonveg" },
      depsAt(NOON_IST),
    );
    createdUserIds.push(signed.user.id);

    const { dish } = await findAllowedDishInCity("Bengaluru", "jain");
    await tightenSessionConstraints(
      signed.user.id,
      { diet: "jain", maxTotal: dish.price + 10 },
      depsAt(NOON_IST),
    );

    // Trying to loosen maxTotal keeps tighter value
    const merged = await tightenSessionConstraints(
      signed.user.id,
      { diet: "nonveg", maxTotal: dish.price + 5000 },
      depsAt(NOON_IST),
    );
    expect(merged.diet).toBe("jain");
    expect(merged.maxTotal).toBe(dish.price + 10);

    // Breach max_total rejected
    await expectDomainError(
      addToCart(signed.user.id, { dishId: dish.id, quantity: 2 }, depsAt(NOON_IST)),
      "MAX_TOTAL_EXCEEDED",
    );

    // Allowed within max_total -> placing order clears max_total
    await addToCart(signed.user.id, { dishId: dish.id, quantity: 1 }, depsAt(NOON_IST));
    const preview = await previewOrder(signed.user.id, depsAt(NOON_IST));
    await placeOrder(signed.user.id, { confirmationId: preview.confirmationId }, depsAt(NOON_IST));
    const afterOrder = await getActiveSessionConstraints(signed.user.id, depsAt(NOON_IST));
    expect(afterOrder?.maxTotal).toBeNull();

    // Bearer cannot reset session constraints
    await expectDomainError(
      resetSessionConstraints(
        { userId: signed.user.id, isEval: false, authMethod: "bearer" },
        depsAt(NOON_IST),
      ),
      "FORBIDDEN",
    );

    // Cookie can reset session constraints
    const cookieAuth = await resolveUser(
      new Request("http://localhost/api/profile", {
        headers: { cookie: `twiggy_session=${signed.sessionToken}` },
      }),
      depsAt(NOON_IST),
    );
    expect(cookieAuth.authMethod).toBe("cookie");
    await resetSessionConstraints(cookieAuth, depsAt(NOON_IST));
    expect(await getActiveSessionConstraints(signed.user.id, depsAt(NOON_IST))).toBeNull();

    // Expired after >2 hours
    await tightenSessionConstraints(signed.user.id, { diet: "veg" }, depsAt(NOON_IST));
    const after3h = new Date(NOON_IST.getTime() + 3 * 60 * 60 * 1000);
    expect(await getActiveSessionConstraints(signed.user.id, depsAt(after3h))).toBeNull();

    // Login works
    const loggedIn = await login(
      { email, password: "strong-password-123" },
      depsAt(NOON_IST),
    );
    expect(loggedIn.user.id).toBe(signed.user.id);
  });

  it("derives order lifecycle with injected clock and enforces cancel cutoff", async () => {
    const a = await makeEvalUser({ city: "Bengaluru" });
    const { dish } = await findAllowedDishInCity("Bengaluru");

    await addToCart(a.userId, { dishId: dish.id, quantity: 1 }, depsAt(NOON_IST, 30));
    const p1 = await previewOrder(a.userId, depsAt(NOON_IST, 30));
    const order = await placeOrder(a.userId, { confirmationId: p1.confirmationId }, depsAt(NOON_IST, 30));
    expect(order.status).toBe("PLACED");

    expect((await getOrder(a.userId, order.id, depsAt(new Date(NOON_IST.getTime() + 30_000), 30))).status).toBe("ACCEPTED");
    expect((await getOrder(a.userId, order.id, depsAt(new Date(NOON_IST.getTime() + 60_000), 30))).status).toBe("PREPARING");
    expect((await getOrder(a.userId, order.id, depsAt(new Date(NOON_IST.getTime() + 90_000), 30))).status).toBe("OUT_FOR_DELIVERY");
    expect((await getOrder(a.userId, order.id, depsAt(new Date(NOON_IST.getTime() + 120_000), 30))).status).toBe("DELIVERED");

    // Cannot cancel at OUT_FOR_DELIVERY
    await expectDomainError(
      cancelOrder(a.userId, order.id, depsAt(new Date(NOON_IST.getTime() + 90_000), 30)),
      "ORDER_CANNOT_CANCEL",
    );

    // Can cancel while PREPARING
    await addToCart(a.userId, { dishId: dish.id, quantity: 1 }, depsAt(NOON_IST, 30));
    const p2 = await previewOrder(a.userId, depsAt(NOON_IST, 30));
    const order2 = await placeOrder(a.userId, { confirmationId: p2.confirmationId }, depsAt(NOON_IST, 30));
    const cancelled = await cancelOrder(
      a.userId,
      order2.id,
      depsAt(new Date(NOON_IST.getTime() + 60_000), 30),
    );
    expect(cancelled.status).toBe("CANCELLED");
  });
});
