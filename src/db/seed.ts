import dotenv from "dotenv";
import { readFileSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { CANONICAL_ALLERGENS } from "../domain/allergens";
import { VEG_TYPES } from "../domain/diet";
import { parseOpenHours } from "../domain/hours";
import { restaurants, dishes } from "./schema";

dotenv.config({ path: ".env.local" });
dotenv.config();

const restaurantRowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating: z.number().min(0).max(5),
  open_hours: z.string().refine(
    (value) => {
      try {
        parseOpenHours(value);
        return true;
      } catch {
        return false;
      }
    },
    { message: "Invalid open_hours format (expected HH:MM-HH:MM)" },
  ),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const dishRowSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(CANONICAL_ALLERGENS)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

const restaurantsFileSchema = z.array(restaurantRowSchema).min(1);
const dishesFileSchema = z.array(dishRowSchema).min(1);

async function seed(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL is not set. Add it to .env.local before running db:seed.",
    );
  }

  const dataDir = path.resolve(process.cwd(), "data");
  const rawRestaurants: unknown = JSON.parse(
    readFileSync(path.join(dataDir, "restaurants.json"), "utf-8"),
  );
  const rawDishes: unknown = JSON.parse(
    readFileSync(path.join(dataDir, "dishes.json"), "utf-8"),
  );

  const parsedRestaurants = restaurantsFileSchema.parse(rawRestaurants);
  const parsedDishes = dishesFileSchema.parse(rawDishes);

  const restaurantIds = new Set(parsedRestaurants.map((r) => r.id));
  for (const dish of parsedDishes) {
    if (!restaurantIds.has(dish.restaurant_id)) {
      throw new Error(
        `Dish ${dish.id} references unknown restaurant_id ${dish.restaurant_id}.`,
      );
    }
  }

  const { getDb, getPool } = await import("./index");
  const db = getDb();
  const pool = getPool();

  try {
    await db.transaction(async (tx) => {
      for (const r of parsedRestaurants) {
        await tx
          .insert(restaurants)
          .values({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          })
          .onConflictDoUpdate({
            target: restaurants.id,
            set: {
              name: sql`excluded.name`,
              city: sql`excluded.city`,
              cuisine: sql`excluded.cuisine`,
              description: sql`excluded.description`,
              lat: sql`excluded.lat`,
              lng: sql`excluded.lng`,
              rating: sql`excluded.rating`,
              openHours: sql`excluded.open_hours`,
              isOpen: sql`excluded.is_open`,
              priceBand: sql`excluded.price_band`,
            },
          });
      }

      const batchSize = 250;
      for (let i = 0; i < parsedDishes.length; i += batchSize) {
        const batch = parsedDishes.slice(i, i + batchSize).map((d) => ({
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: d.allergens,
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        }));

        await tx
          .insert(dishes)
          .values(batch)
          .onConflictDoUpdate({
            target: dishes.id,
            set: {
              restaurantId: sql`excluded.restaurant_id`,
              name: sql`excluded.name`,
              vegType: sql`excluded.veg_type`,
              jainFriendly: sql`excluded.jain_friendly`,
              spiceLevel: sql`excluded.spice_level`,
              allergens: sql`excluded.allergens`,
              price: sql`excluded.price`,
              prepMinutes: sql`excluded.prep_minutes`,
              rating: sql`excluded.rating`,
            },
          });
      }
    });

    const [restaurantCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(restaurants);
    const [dishCountRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(dishes);

    console.log(
      `Seed complete: restaurants=${restaurantCountRow?.count ?? 0}, dishes=${dishCountRow?.count ?? 0}`,
    );
  } finally {
    await pool.end();
  }
}

seed().catch((err: unknown) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
