import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const dietEnum = pgEnum("diet", ["nonveg", "eggetarian", "veg", "jain"]);

export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);

export const orderStatusEnum = pgEnum("order_status", [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  isEval: boolean("is_eval").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const profiles = pgTable(
  "profiles",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    diet: dietEnum("diet").notNull().default("nonveg"),
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    city: text("city").notNull(),
    address: text("address").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    defaultBudget: integer("default_budget"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "profiles_default_budget_positive",
      sql`${table.defaultBudget} IS NULL OR ${table.defaultBudget} > 0`,
    ),
  ],
);

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    label: text("label"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [index("api_tokens_user_id_idx").on(table.userId)],
);

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (table) => [
    check(
      "restaurants_price_band_range",
      sql`${table.priceBand} >= 1 AND ${table.priceBand} <= 4`,
    ),
    check(
      "restaurants_rating_range",
      sql`${table.rating} >= 0 AND ${table.rating} <= 5`,
    ),
    index("restaurants_city_idx").on(table.city),
    index("restaurants_city_is_open_idx").on(table.city, table.isOpen),
    index("restaurants_city_cuisine_idx").on(table.city, table.cuisine),
  ],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: vegTypeEnum("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (table) => [
    check("dishes_price_positive", sql`${table.price} > 0`),
    check("dishes_prep_minutes_positive", sql`${table.prepMinutes} > 0`),
    check(
      "dishes_spice_level_range",
      sql`${table.spiceLevel} >= 0 AND ${table.spiceLevel} <= 5`,
    ),
    check(
      "dishes_rating_range",
      sql`${table.rating} >= 0 AND ${table.rating} <= 5`,
    ),
    index("dishes_restaurant_id_idx").on(table.restaurantId),
    index("dishes_restaurant_veg_idx").on(table.restaurantId, table.vegType),
    index("dishes_restaurant_jain_idx").on(
      table.restaurantId,
      table.jainFriendly,
    ),
    index("dishes_price_idx").on(table.price),
  ],
);

export const carts = pgTable(
  "carts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id").references(() => restaurants.id, {
      onDelete: "set null",
    }),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [check("carts_version_positive", sql`${table.version} >= 1`)],
);

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "restrict" }),
    quantity: integer("quantity").notNull(),
  },
  (table) => [
    uniqueIndex("cart_items_cart_dish_unique").on(table.cartId, table.dishId),
    check(
      "cart_items_quantity_range",
      sql`${table.quantity} >= 1 AND ${table.quantity} <= 50`,
    ),
  ],
);

export const confirmations = pgTable(
  "confirmations",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    cartVersion: integer("cart_version").notNull(),
    total: integer("total").notNull(),
    addressSnapshot: text("address_snapshot").notNull(),
    profileSnapshotHash: text("profile_snapshot_hash").notNull().default(""),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("confirmations_total_positive", sql`${table.total} > 0`),
    check(
      "confirmations_cart_version_positive",
      sql`${table.cartVersion} >= 1`,
    ),
    index("confirmations_user_expires_idx").on(table.userId, table.expiresAt),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    status: orderStatusEnum("status").notNull().default("PLACED"),
    total: integer("total").notNull(),
    addressSnapshot: text("address_snapshot").notNull(),
    etaMinutes: integer("eta_minutes").notNull(),
    placedAt: timestamp("placed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    preparingAt: timestamp("preparing_at", { withTimezone: true }),
    outForDeliveryAt: timestamp("out_for_delivery_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (table) => [
    check("orders_total_positive", sql`${table.total} > 0`),
    check("orders_eta_non_negative", sql`${table.etaMinutes} >= 0`),
    index("orders_user_placed_idx").on(table.userId, table.placedAt),
    index("orders_user_restaurant_idx").on(table.userId, table.restaurantId),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "restrict" }),
    nameSnapshot: text("name_snapshot").notNull(),
    priceSnapshot: integer("price_snapshot").notNull(),
    quantity: integer("quantity").notNull(),
  },
  (table) => [
    check("order_items_price_positive", sql`${table.priceSnapshot} > 0`),
    check(
      "order_items_quantity_range",
      sql`${table.quantity} >= 1 AND ${table.quantity} <= 50`,
    ),
    index("order_items_order_id_idx").on(table.orderId),
    index("order_items_dish_id_idx").on(table.dishId),
  ],
);

export const sessionConstraints = pgTable(
  "session_constraints",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    diet: dietEnum("diet"),
    maxTotal: integer("max_total"),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "session_constraints_max_total_positive",
      sql`${table.maxTotal} IS NULL OR ${table.maxTotal} > 0`,
    ),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const chats = pgTable(
  "chats",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New chat"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("chats_user_updated_idx").on(table.userId, table.updatedAt)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    chatId: uuid("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: text("content").notNull(),
    toolCalls: jsonb("tool_calls"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("chat_messages_chat_created_idx").on(table.chatId, table.createdAt)],
);

export const pendingConfirmations = pgTable(
  "pending_confirmations",
  {
    chatId: uuid("chat_id")
      .primaryKey()
      .references(() => chats.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    confirmationId: text("confirmation_id").notNull(),
    stage: text("stage").notNull(), // "CONFIRM" | "ACK_WARNINGS"
    preview: jsonb("preview").notNull(),
    highValueAcked: boolean("high_value_acked").notNull().default(false),
    overBudgetAcked: boolean("over_budget_acked").notNull().default(false),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("pending_confirmations_user_idx").on(table.userId)],
);
