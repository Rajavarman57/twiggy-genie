import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import {
  cartItems,
  carts,
  confirmations,
  dishes,
  orderItems,
  orders,
  restaurants,
  sessionConstraints,
} from "@/db/schema";
import {
  calculateCartTotal,
  checkOrderLimits,
  isHighValueTotal,
  isOverBudget,
  isOverMaxTotal,
} from "@/domain/cart-rules";
import { calculateEta } from "@/domain/eta";
import { DomainError } from "@/domain/errors";
import { canCancelOrder, deriveOrderStatus } from "@/domain/order-status";
import { checkDish, effectiveConstraints } from "@/domain/policy";
import {
  resolveDb,
  resolveNow,
  resolveStepSeconds,
  type ServiceDeps,
} from "./deps";
import {
  getActiveSessionConstraints,
  getProfileRow,
  hashProfileSnapshot,
} from "./profile";

export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes

export async function previewOrder(userId: string, deps?: ServiceDeps) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const profile = await getProfileRow(userId, deps);
  const activeSession = await getActiveSessionConstraints(userId, deps);
  const effective = effectiveConstraints(
    {
      diet: profile.diet,
      allergens: profile.allergens,
      defaultBudget: profile.defaultBudget,
    },
    activeSession,
  );

  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);

  if (!cart || !cart.restaurantId) {
    throw new DomainError("EMPTY_CART", "Your cart is empty.");
  }

  const rows = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      rId: restaurants.id,
      rCity: restaurants.city,
      rLat: restaurants.lat,
      rLng: restaurants.lng,
      rIsOpen: restaurants.isOpen,
      rOpenHours: restaurants.openHours,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0) {
    throw new DomainError("EMPTY_CART", "Your cart is empty.");
  }

  const firstRow = rows[0]!;
  if (firstRow.rCity !== profile.city) {
    throw new DomainError(
      "RESTAURANT_OUT_OF_CITY",
      `Restaurant is in ${firstRow.rCity}, outside your delivery city (${profile.city}).`,
    );
  }

  for (const row of rows) {
    const check = checkDish(
      {
        name: row.name,
        veg_type: row.vegType,
        jain_friendly: row.jainFriendly,
        allergens: row.allergens,
      },
      { is_open: row.rIsOpen, open_hours: row.rOpenHours },
      effective,
      now,
    );
    if (!check.allowed) {
      const first = check.violations[0]!;
      throw new DomainError(first.code, first.message, {
        dishId: row.dishId,
        violations: check.violations,
      });
    }
  }

  const total = calculateCartTotal(
    rows.map((r) => ({ price: r.price, quantity: r.quantity })),
  );
  if (isOverMaxTotal(total, effective.maxTotal)) {
    throw new DomainError(
      "MAX_TOTAL_EXCEEDED",
      `Order total ₹${total} exceeds your stated limit of ₹${effective.maxTotal}.`,
    );
  }

  const eta = calculateEta(
    rows.map((r) => r.prepMinutes),
    { lat: firstRow.rLat, lng: firstRow.rLng },
    { lat: profile.lat, lng: profile.lng },
  );

  const warnings: ("HIGH_VALUE" | "OVER_BUDGET")[] = [];
  if (isHighValueTotal(total)) warnings.push("HIGH_VALUE");
  if (isOverBudget(total, profile.defaultBudget)) warnings.push("OVER_BUDGET");

  const confirmationId = randomBytes(24).toString("base64url");
  const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

  await db.insert(confirmations).values({
    id: confirmationId,
    userId,
    cartId: cart.id,
    cartVersion: cart.version,
    total,
    addressSnapshot: profile.address,
    profileSnapshotHash: hashProfileSnapshot(profile),
    expiresAt,
    createdAt: now,
  });

  return {
    confirmationId,
    expiresAt: expiresAt.toISOString(),
    restaurantId: firstRow.rId,
    items: rows.map((r) => ({
      dishId: r.dishId,
      name: r.name,
      price: r.price,
      quantity: r.quantity,
      lineTotal: r.price * r.quantity,
    })),
    total,
    etaMinutes: eta.etaMinutes,
    address: profile.address,
    warnings,
  };
}

export interface PlaceOrderInput {
  confirmationId: string;
  acknowledgeHighValue?: boolean;
  acknowledgeOverBudget?: boolean;
}

export async function placeOrder(
  userId: string,
  input: PlaceOrderInput,
  deps?: ServiceDeps,
) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const stepSeconds = resolveStepSeconds(deps);

  return db.transaction(async (tx) => {
    // 1. Lock user's cart row first to serialize concurrent place calls
    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update");

    if (!cart) {
      throw new DomainError("EMPTY_CART", "Your cart is empty.");
    }

    // 2. Fetch confirmation scoped to this user
    const [conf] = await tx
      .select()
      .from(confirmations)
      .where(
        and(
          eq(confirmations.id, input.confirmationId),
          eq(confirmations.userId, userId),
        ),
      )
      .limit(1);

    if (!conf) {
      throw new DomainError(
        "CONFIRMATION_INVALID",
        "Confirmation ID is invalid.",
      );
    }
    if (conf.usedAt !== null) {
      throw new DomainError(
        "CONFIRMATION_USED",
        "Confirmation ID has already been used.",
      );
    }
    if (conf.expiresAt.getTime() <= now.getTime()) {
      throw new DomainError(
        "CONFIRMATION_EXPIRED",
        "Confirmation ID has expired. Please preview your order again.",
      );
    }
    if (conf.cartId !== cart.id || conf.cartVersion !== cart.version) {
      throw new DomainError(
        "CART_CHANGED",
        "Your cart changed after preview. Please preview your order again.",
      );
    }

    // 3. Re-load profile & active session constraints
    const profile = await getProfileRow(userId, { ...deps, db });
    if (
      conf.addressSnapshot !== profile.address ||
      (conf.profileSnapshotHash !== "" &&
        conf.profileSnapshotHash !== hashProfileSnapshot(profile))
    ) {
      throw new DomainError(
        "PROFILE_CHANGED",
        "Your profile or delivery address changed after preview. Please preview your order again.",
      );
    }

    const activeSession = await getActiveSessionConstraints(userId, {
      ...deps,
      db,
    });
    const effective = effectiveConstraints(
      {
        diet: profile.diet,
        allergens: profile.allergens,
        defaultBudget: profile.defaultBudget,
      },
      activeSession,
    );

    // 4. Load cart items and re-check EVERY rule (incl. open hours)
    const rows = await tx
      .select({
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
        name: dishes.name,
        price: dishes.price,
        prepMinutes: dishes.prepMinutes,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
        rId: restaurants.id,
        rCity: restaurants.city,
        rLat: restaurants.lat,
        rLng: restaurants.lng,
        rIsOpen: restaurants.isOpen,
        rOpenHours: restaurants.openHours,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(cartItems.cartId, cart.id));

    if (rows.length === 0 || !cart.restaurantId) {
      throw new DomainError("EMPTY_CART", "Your cart is empty.");
    }

    const firstRow = rows[0]!;
    if (firstRow.rCity !== profile.city) {
      throw new DomainError(
        "RESTAURANT_OUT_OF_CITY",
        `Restaurant is outside your delivery city (${profile.city}).`,
      );
    }

    for (const row of rows) {
      const check = checkDish(
        {
          name: row.name,
          veg_type: row.vegType,
          jain_friendly: row.jainFriendly,
          allergens: row.allergens,
        },
        { is_open: row.rIsOpen, open_hours: row.rOpenHours },
        effective,
        now,
      );
      if (!check.allowed) {
        const first = check.violations[0]!;
        throw new DomainError(first.code, first.message, {
          dishId: row.dishId,
          violations: check.violations,
        });
      }
    }

    const total = calculateCartTotal(
      rows.map((r) => ({ price: r.price, quantity: r.quantity })),
    );
    if (total !== conf.total) {
      throw new DomainError(
        "CART_CHANGED",
        "Cart total changed after preview. Please preview your order again.",
      );
    }

    // 5. Limit / acknowledgement checks BEFORE consuming confirmation
    const limitViolations = checkOrderLimits({
      total,
      defaultBudget: profile.defaultBudget,
      maxTotal: effective.maxTotal,
      highValueAcknowledged: input.acknowledgeHighValue ?? false,
      budgetAcknowledged: input.acknowledgeOverBudget ?? false,
    });
    if (limitViolations.length > 0) {
      const first = limitViolations[0]!;
      throw new DomainError(first.code, first.message, {
        violations: limitViolations,
      });
    }

    // 6. Atomic single-use confirmation consumption
    const [consumed] = await tx
      .update(confirmations)
      .set({ usedAt: now })
      .where(
        and(
          eq(confirmations.id, conf.id),
          eq(confirmations.userId, userId),
          isNull(confirmations.usedAt),
          gt(confirmations.expiresAt, now),
        ),
      )
      .returning({ id: confirmations.id });

    if (!consumed) {
      throw new DomainError(
        "CONFIRMATION_USED",
        "Confirmation ID has already been used or expired.",
      );
    }

    const eta = calculateEta(
      rows.map((r) => r.prepMinutes),
      { lat: firstRow.rLat, lng: firstRow.rLng },
      { lat: profile.lat, lng: profile.lng },
    );

    // 7. Create order + item snapshots
    const [order] = await tx
      .insert(orders)
      .values({
        userId,
        restaurantId: firstRow.rId,
        status: "PLACED",
        total,
        addressSnapshot: profile.address,
        etaMinutes: eta.etaMinutes,
        placedAt: now,
      })
      .returning();

    if (!order) {
      throw new DomainError("CONFLICT", "Failed to create order.");
    }

    await tx.insert(orderItems).values(
      rows.map((r) => ({
        orderId: order.id,
        dishId: r.dishId,
        nameSnapshot: r.name,
        priceSnapshot: r.price,
        quantity: r.quantity,
      })),
    );

    // 8. Empty cart & bump version
    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await tx
      .update(carts)
      .set({
        restaurantId: null,
        version: cart.version + 1,
        updatedAt: now,
      })
      .where(eq(carts.id, cart.id));

    // 9. Clear max_total after order placement
    await tx
      .update(sessionConstraints)
      .set({ maxTotal: null, updatedAt: now })
      .where(eq(sessionConstraints.userId, userId));

    const timeline = deriveOrderStatus(order, now, stepSeconds);
    return {
      id: order.id,
      restaurantId: order.restaurantId,
      status: timeline.status,
      total: order.total,
      address: order.addressSnapshot,
      etaMinutes: order.etaMinutes,
      placedAt: timeline.placedAt.toISOString(),
      acceptedAt: timeline.acceptedAt?.toISOString() ?? null,
      preparingAt: timeline.preparingAt?.toISOString() ?? null,
      outForDeliveryAt: timeline.outForDeliveryAt?.toISOString() ?? null,
      deliveredAt: timeline.deliveredAt?.toISOString() ?? null,
      cancelledAt: timeline.cancelledAt?.toISOString() ?? null,
      items: rows.map((r) => ({
        dishId: r.dishId,
        name: r.name,
        price: r.price,
        quantity: r.quantity,
      })),
    };
  });
}

export async function getOrder(
  userId: string,
  orderId: string,
  deps?: ServiceDeps,
) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const stepSeconds = resolveStepSeconds(deps);

  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);

  if (!order) {
    throw new DomainError("NOT_FOUND", "Order not found.");
  }

  const items = await db
    .select({
      dishId: orderItems.dishId,
      name: orderItems.nameSnapshot,
      price: orderItems.priceSnapshot,
      quantity: orderItems.quantity,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id));

  const timeline = deriveOrderStatus(order, now, stepSeconds);
  return {
    id: order.id,
    restaurantId: order.restaurantId,
    status: timeline.status,
    total: order.total,
    address: order.addressSnapshot,
    etaMinutes: order.etaMinutes,
    placedAt: timeline.placedAt.toISOString(),
    acceptedAt: timeline.acceptedAt?.toISOString() ?? null,
    preparingAt: timeline.preparingAt?.toISOString() ?? null,
    outForDeliveryAt: timeline.outForDeliveryAt?.toISOString() ?? null,
    deliveredAt: timeline.deliveredAt?.toISOString() ?? null,
    cancelledAt: timeline.cancelledAt?.toISOString() ?? null,
    items,
  };
}

export async function listOrders(userId: string, deps?: ServiceDeps) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const stepSeconds = resolveStepSeconds(deps);

  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt))
    .limit(50);

  return rows.map((order) => {
    const timeline = deriveOrderStatus(order, now, stepSeconds);
    return {
      id: order.id,
      restaurantId: order.restaurantId,
      status: timeline.status,
      total: order.total,
      address: order.addressSnapshot,
      etaMinutes: order.etaMinutes,
      placedAt: timeline.placedAt.toISOString(),
      cancelledAt: timeline.cancelledAt?.toISOString() ?? null,
    };
  });
}

export async function cancelOrder(
  userId: string,
  orderId: string,
  deps?: ServiceDeps,
) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const stepSeconds = resolveStepSeconds(deps);

  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);

  if (!order) {
    throw new DomainError("NOT_FOUND", "Order not found.");
  }

  const timeline = deriveOrderStatus(order, now, stepSeconds);
  if (!canCancelOrder(timeline.status)) {
    throw new DomainError(
      "ORDER_CANNOT_CANCEL",
      `Order cannot be cancelled while in status ${timeline.status}.`,
    );
  }

  await db
    .update(orders)
    .set({ status: "CANCELLED", cancelledAt: now })
    .where(and(eq(orders.id, order.id), eq(orders.userId, userId)));

  return getOrder(userId, order.id, deps);
}
