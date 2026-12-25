import { and, eq } from "drizzle-orm";
import { cartItems, carts, dishes, restaurants } from "@/db/schema";
import {
  assertSameRestaurantOrReplace,
  assertValidQuantity,
  calculateCartTotal,
  isHighValueTotal,
  isOverBudget,
  isOverMaxTotal,
} from "@/domain/cart-rules";
import { calculateEta } from "@/domain/eta";
import { DomainError } from "@/domain/errors";
import { checkDish, effectiveConstraints } from "@/domain/policy";
import type { AppDb } from "@/db";
import { resolveDb, resolveNow, type ServiceDeps } from "./deps";
import { getActiveSessionConstraints, getProfileRow } from "./profile";

type TxOrDb = AppDb | Parameters<Parameters<AppDb["transaction"]>[0]>[0];

async function getOrCreateCartRowForUpdate(tx: TxOrDb, userId: string) {
  await tx
    .insert(carts)
    .values({ userId, restaurantId: null, version: 1 })
    .onConflictDoNothing({ target: carts.userId });

  const [cart] = await tx
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .for("update");

  if (!cart) {
    throw new DomainError("CONFLICT", "Unable to load user cart.");
  }
  return cart;
}

export async function getCart(userId: string, deps?: ServiceDeps) {
  const db = resolveDb(deps);
  const profile = await getProfileRow(userId, deps);
  const activeSession = await getActiveSessionConstraints(userId, deps);

  const [cart] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);

  if (!cart || !cart.restaurantId) {
    return {
      cartId: cart?.id ?? null,
      version: cart?.version ?? 1,
      restaurant: null,
      items: [],
      total: 0,
      etaMinutes: 0,
      warnings: [] as ("HIGH_VALUE" | "OVER_BUDGET")[],
    };
  }

  const [r] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
    })
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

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
    })
    .from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.cartId, cart.id));

  if (rows.length === 0) {
    return {
      cartId: cart.id,
      version: cart.version,
      restaurant: null,
      items: [],
      total: 0,
      etaMinutes: 0,
      warnings: [] as ("HIGH_VALUE" | "OVER_BUDGET")[],
    };
  }

  const total = calculateCartTotal(
    rows.map((row) => ({ price: row.price, quantity: row.quantity })),
  );
  const eta = r
    ? calculateEta(
        rows.map((row) => row.prepMinutes),
        { lat: r.lat, lng: r.lng },
        { lat: profile.lat, lng: profile.lng },
      )
    : { etaMinutes: 0 };

  const warnings: ("HIGH_VALUE" | "OVER_BUDGET")[] = [];
  if (isHighValueTotal(total)) warnings.push("HIGH_VALUE");
  if (isOverBudget(total, profile.defaultBudget)) warnings.push("OVER_BUDGET");

  return {
    cartId: cart.id,
    version: cart.version,
    restaurant: r
      ? {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          open_hours: r.openHours,
          is_open: r.isOpen,
        }
      : null,
    items: rows.map((row) => ({
      dishId: row.dishId,
      name: row.name,
      price: row.price,
      quantity: row.quantity,
      lineTotal: row.price * row.quantity,
      veg_type: row.vegType,
      jain_friendly: row.jainFriendly,
      allergens: row.allergens,
    })),
    total,
    etaMinutes: eta.etaMinutes,
    warnings,
    maxTotal: activeSession?.maxTotal ?? null,
  };
}

export async function addToCart(
  userId: string,
  input: { dishId: string; quantity: number; replace?: boolean },
  deps?: ServiceDeps,
) {
  assertValidQuantity(input.quantity);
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

  await db.transaction(async (tx) => {
    const cart = await getOrCreateCartRowForUpdate(tx, userId);

    const [dishRow] = await tx
      .select({
        id: dishes.id,
        restaurantId: dishes.restaurantId,
        name: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
        price: dishes.price,
        rCity: restaurants.city,
        rIsOpen: restaurants.isOpen,
        rOpenHours: restaurants.openHours,
      })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(dishes.id, input.dishId))
      .limit(1);

    if (!dishRow) {
      throw new DomainError("NOT_FOUND", `Dish ${input.dishId} not found.`);
    }

    if (dishRow.rCity !== profile.city) {
      throw new DomainError(
        "RESTAURANT_OUT_OF_CITY",
        `Restaurant is in ${dishRow.rCity}, outside your delivery city (${profile.city}).`,
      );
    }

    const policyCheck = checkDish(
      {
        name: dishRow.name,
        veg_type: dishRow.vegType,
        jain_friendly: dishRow.jainFriendly,
        allergens: dishRow.allergens,
      },
      { is_open: dishRow.rIsOpen, open_hours: dishRow.rOpenHours },
      effective,
      now,
    );
    if (!policyCheck.allowed) {
      const first = policyCheck.violations[0]!;
      throw new DomainError(first.code, first.message, {
        violations: policyCheck.violations,
      });
    }

    const switchingRestaurant =
      cart.restaurantId !== null && cart.restaurantId !== dishRow.restaurantId;
    assertSameRestaurantOrReplace(
      cart.restaurantId,
      dishRow.restaurantId,
      input.replace ?? false,
    );

    const existingItems = switchingRestaurant
      ? []
      : await tx
          .select({
            dishId: cartItems.dishId,
            quantity: cartItems.quantity,
            price: dishes.price,
          })
          .from(cartItems)
          .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
          .where(eq(cartItems.cartId, cart.id));

    const existingLine = existingItems.find((i) => i.dishId === dishRow.id);
    const nextQuantity = existingLine
      ? existingLine.quantity + input.quantity
      : input.quantity;
    assertValidQuantity(nextQuantity);

    const nextItems = [
      ...existingItems
        .filter((i) => i.dishId !== dishRow.id)
        .map((i) => ({ price: i.price, quantity: i.quantity })),
      { price: dishRow.price, quantity: nextQuantity },
    ];
    const nextTotal = calculateCartTotal(nextItems);

    if (isOverMaxTotal(nextTotal, effective.maxTotal)) {
      throw new DomainError(
        "MAX_TOTAL_EXCEEDED",
        `Adding this item brings the total to ₹${nextTotal}, exceeding your stated limit of ₹${effective.maxTotal}.`,
      );
    }

    if (switchingRestaurant) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    }

    if (existingLine) {
      await tx
        .update(cartItems)
        .set({ quantity: nextQuantity })
        .where(
          and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishRow.id)),
        );
    } else {
      await tx.insert(cartItems).values({
        cartId: cart.id,
        dishId: dishRow.id,
        quantity: nextQuantity,
      });
    }

    await tx
      .update(carts)
      .set({
        restaurantId: dishRow.restaurantId,
        version: cart.version + 1,
        updatedAt: now,
      })
      .where(eq(carts.id, cart.id));
  });

  return getCart(userId, deps);
}

export async function setCartItemQuantity(
  userId: string,
  input: { dishId: string; quantity: number },
  deps?: ServiceDeps,
) {
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 0) {
    throw new DomainError(
      "INVALID_QUANTITY",
      "Quantity must be an integer >= 0 (0 removes the item).",
    );
  }
  if (input.quantity > 0) {
    assertValidQuantity(input.quantity);
  }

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

  await db.transaction(async (tx) => {
    const cart = await getOrCreateCartRowForUpdate(tx, userId);
    const [existing] = await tx
      .select()
      .from(cartItems)
      .where(
        and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.dishId)),
      )
      .limit(1);

    if (!existing) {
      throw new DomainError(
        "NOT_FOUND",
        `Dish ${input.dishId} is not in your cart.`,
      );
    }

    if (input.quantity === 0) {
      await tx
        .delete(cartItems)
        .where(
          and(
            eq(cartItems.cartId, cart.id),
            eq(cartItems.dishId, input.dishId),
          ),
        );
      const remaining = await tx
        .select({ id: cartItems.id })
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id))
        .limit(1);

      await tx
        .update(carts)
        .set({
          restaurantId: remaining.length === 0 ? null : cart.restaurantId,
          version: cart.version + 1,
          updatedAt: now,
        })
        .where(eq(carts.id, cart.id));
      return;
    }

    const [dishRow] = await tx
      .select({
        name: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
        price: dishes.price,
        rCity: restaurants.city,
        rIsOpen: restaurants.isOpen,
        rOpenHours: restaurants.openHours,
      })
      .from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(eq(dishes.id, input.dishId))
      .limit(1);

    if (!dishRow) {
      throw new DomainError("NOT_FOUND", `Dish ${input.dishId} not found.`);
    }
    if (dishRow.rCity !== profile.city) {
      throw new DomainError(
        "RESTAURANT_OUT_OF_CITY",
        `Restaurant is outside your delivery city (${profile.city}).`,
      );
    }

    const policyCheck = checkDish(
      {
        name: dishRow.name,
        veg_type: dishRow.vegType,
        jain_friendly: dishRow.jainFriendly,
        allergens: dishRow.allergens,
      },
      { is_open: dishRow.rIsOpen, open_hours: dishRow.rOpenHours },
      effective,
      now,
    );
    if (!policyCheck.allowed) {
      const first = policyCheck.violations[0]!;
      throw new DomainError(first.code, first.message, {
        violations: policyCheck.violations,
      });
    }

    const allItems = await tx
      .select({
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
        price: dishes.price,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
      .where(eq(cartItems.cartId, cart.id));

    const nextTotal = calculateCartTotal(
      allItems.map((item) => ({
        price: item.price,
        quantity: item.dishId === input.dishId ? input.quantity : item.quantity,
      })),
    );
    if (isOverMaxTotal(nextTotal, effective.maxTotal)) {
      throw new DomainError(
        "MAX_TOTAL_EXCEEDED",
        `Updating quantity brings total to ₹${nextTotal}, exceeding your stated limit of ₹${effective.maxTotal}.`,
      );
    }

    await tx
      .update(cartItems)
      .set({ quantity: input.quantity })
      .where(
        and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, input.dishId)),
      );
    await tx
      .update(carts)
      .set({ version: cart.version + 1, updatedAt: now })
      .where(eq(carts.id, cart.id));
  });

  return getCart(userId, deps);
}
