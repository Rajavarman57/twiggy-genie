import { and, eq, gte, ilike, lte, type SQL } from "drizzle-orm";
import { dishes, restaurants } from "@/db/schema";
import { normalizeAllergens } from "@/domain/allergens";
import { calculateEta } from "@/domain/eta";
import { DomainError } from "@/domain/errors";
import { isOpenNow } from "@/domain/hours";
import { checkDish, effectiveConstraints } from "@/domain/policy";
import { resolveDb, resolveNow, type ServiceDeps } from "./deps";
import { getActiveSessionConstraints, getProfileRow } from "./profile";

export interface SearchFilters {
  cuisine?: string;
  q?: string;
  vegOnly?: boolean;
  minRating?: number;
  maxPrice?: number;
  maxEta?: number;
  minSpice?: number;
  excludeAllergens?: string[];
  openNow?: boolean;
  limit?: number;
}

export async function searchRestaurantsAndDishes(
  userId: string,
  filters: SearchFilters,
  deps?: ServiceDeps,
) {
  const db = resolveDb(deps);
  const now = resolveNow(deps);
  const profile = await getProfileRow(userId, deps);
  const activeSession = await getActiveSessionConstraints(userId, deps);

  const extraExcluded = normalizeAllergens(filters.excludeAllergens ?? []);
  const effective = effectiveConstraints(
    {
      diet: profile.diet,
      allergens: profile.allergens,
      defaultBudget: profile.defaultBudget,
    },
    {
      diet: activeSession?.diet ?? (filters.vegOnly ? "veg" : null),
      allergens: [...(activeSession?.allergens ?? []), ...extraExcluded],
      maxTotal: activeSession?.maxTotal ?? null,
    },
  );
  // Ensure vegOnly tightens even if session already had a diet
  const searchConstraints = filters.vegOnly
    ? effectiveConstraints(effective, { diet: "veg" })
    : effective;

  const restConditions: SQL[] = [eq(restaurants.city, profile.city)];
  if (filters.cuisine?.trim()) {
    restConditions.push(ilike(restaurants.cuisine, `%${filters.cuisine.trim()}%`));
  }
  if (filters.minRating !== undefined) {
    restConditions.push(gte(restaurants.rating, filters.minRating));
  }
  if (filters.openNow) {
    restConditions.push(eq(restaurants.isOpen, true));
  }

  // Explicitly project columns WITHOUT restaurants.description (untrusted prompt-injection surface)
  const matchingRestaurants = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
    })
    .from(restaurants)
    .where(and(...restConditions));

  const candidateRestaurants = filters.openNow
    ? matchingRestaurants.filter((r) =>
        isOpenNow({ is_open: r.isOpen, open_hours: r.openHours }, now),
      )
    : matchingRestaurants;

  if (candidateRestaurants.length === 0) {
    return { city: profile.city, restaurants: [] };
  }

  const qTrimmed = filters.q?.trim().toLowerCase() ?? "";
  const dishConditions: SQL[] = [];
  if (filters.maxPrice !== undefined) {
    dishConditions.push(lte(dishes.price, filters.maxPrice));
  }
  if (filters.minSpice !== undefined) {
    dishConditions.push(gte(dishes.spiceLevel, filters.minSpice));
  }

  const allDishes = await db
    .select({
      id: dishes.id,
      restaurantId: dishes.restaurantId,
      name: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      rating: dishes.rating,
    })
    .from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(
      dishConditions.length > 0
        ? and(eq(restaurants.city, profile.city), ...dishConditions)
        : eq(restaurants.city, profile.city),
    );

  const dishesByRestaurant = new Map<string, typeof allDishes>();
  for (const dish of allDishes) {
    let list = dishesByRestaurant.get(dish.restaurantId);
    if (!list) {
      list = [];
      dishesByRestaurant.set(dish.restaurantId, list);
    }
    list.push(dish);
  }

  const maxRestaurants = Math.min(filters.limit ?? 15, 25);
  const results = [];

  for (const r of candidateRestaurants) {
    const restMatchesQuery = qTrimmed.length > 0 && r.name.toLowerCase().includes(qTrimmed);
    const rawDishes = dishesByRestaurant.get(r.id) ?? [];
    const rDishes =
      qTrimmed.length > 0 && !restMatchesQuery
        ? rawDishes.filter((d) => d.name.toLowerCase().includes(qTrimmed))
        : rawDishes;
    if (rDishes.length === 0) continue;

    const openNowFlag = isOpenNow(
      { is_open: r.isOpen, open_hours: r.openHours },
      now,
    );
    const filteredDishes = [];

    for (const d of rDishes) {
      const check = checkDish(
        {
          name: d.name,
          veg_type: d.vegType,
          jain_friendly: d.jainFriendly,
          allergens: d.allergens,
        },
        { is_open: r.isOpen, open_hours: r.openHours },
        searchConstraints,
        now,
      );
      if (!check.allowed) continue;

      const eta = calculateEta(
        [d.prepMinutes],
        { lat: r.lat, lng: r.lng },
        { lat: profile.lat, lng: profile.lng },
      );
      if (filters.maxEta !== undefined && eta.etaMinutes > filters.maxEta) {
        continue;
      }

      filteredDishes.push({
        id: d.id,
        name: d.name,
        price: d.price,
        spice_level: d.spiceLevel,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        allergens: d.allergens,
        rating: d.rating,
        eta_minutes: eta.etaMinutes,
      });
    }

    if (filteredDishes.length === 0) continue;

    filteredDishes.sort(
      (a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes || a.price - b.price,
    );

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      open_hours: r.openHours,
      is_open: openNowFlag,
      price_band: r.priceBand,
      dishes: filteredDishes.slice(0, 10),
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id));

  return {
    city: profile.city,
    restaurants: results.slice(0, maxRestaurants),
  };
}

export async function getRestaurantMenu(
  userId: string,
  restaurantId: string,
  deps?: ServiceDeps,
) {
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

  // Explicitly exclude description
  const [r] = await db
    .select({
      id: restaurants.id,
      name: restaurants.name,
      city: restaurants.city,
      cuisine: restaurants.cuisine,
      lat: restaurants.lat,
      lng: restaurants.lng,
      rating: restaurants.rating,
      openHours: restaurants.openHours,
      isOpen: restaurants.isOpen,
      priceBand: restaurants.priceBand,
    })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!r) {
    throw new DomainError("NOT_FOUND", `Restaurant ${restaurantId} not found.`);
  }

  const menuDishes = await db
    .select({
      id: dishes.id,
      name: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      spiceLevel: dishes.spiceLevel,
      allergens: dishes.allergens,
      price: dishes.price,
      prepMinutes: dishes.prepMinutes,
      rating: dishes.rating,
    })
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurantId));

  const outOfCity = r.city !== profile.city;

  const formattedDishes = menuDishes.map((d) => {
    const check = checkDish(
      {
        name: d.name,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        allergens: d.allergens,
      },
      { is_open: r.isOpen, open_hours: r.openHours },
      effective,
      now,
    );
    const violations = outOfCity
      ? ["RESTAURANT_OUT_OF_CITY" as const, ...check.violations.map((v) => v.code)]
      : check.violations.map((v) => v.code);

    const eta = calculateEta(
      [d.prepMinutes],
      { lat: r.lat, lng: r.lng },
      { lat: profile.lat, lng: profile.lng },
    );

    return {
      id: d.id,
      name: d.name,
      price: d.price,
      spice_level: d.spiceLevel,
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      allergens: d.allergens,
      prep_minutes: d.prepMinutes,
      rating: d.rating,
      eta_minutes: eta.etaMinutes,
      allowed: violations.length === 0,
      violations,
    };
  });

  return {
    restaurant: {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      open_hours: r.openHours,
      is_open: isOpenNow({ is_open: r.isOpen, open_hours: r.openHours }, now),
      price_band: r.priceBand,
    },
    dishes: formattedDishes,
  };
}
