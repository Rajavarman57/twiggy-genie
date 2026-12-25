const BASE_URL = process.env.BASE_URL ?? "http://127.0.0.1:3000";

async function req<T>(
  path: string,
  opts: RequestInit & { token?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
  };
  const res = await fetch(`${BASE_URL}${path}`, {
    ...opts,
    headers,
  });
  const data = (await res.json()) as T & { error?: { code: string; message: string } };
  if (!res.ok) {
    throw new Error(
      `${opts.method ?? "GET"} ${path} failed (${res.status}): ${JSON.stringify(data)}`,
    );
  }
  return data;
}

async function main(): Promise<void> {
  console.log(`Smoke testing against ${BASE_URL}...`);

  const { token } = await req<{ token: string }>("/api/eval/token", {
    method: "POST",
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanuts"],
      city: "bangalore",
    }),
  });
  console.log("1. eval token: OK (token=<REDACTED>)");

  const search = await req<{
    city: string;
    restaurants: { id: string; name: string; dishes: { id: string; name: string; price: number }[] }[];
  }>("/api/search?openNow=true&limit=5", { token });
  const firstRestaurant = search.restaurants[0];
  const firstDish = firstRestaurant?.dishes[0];
  if (!firstRestaurant || !firstDish) {
    throw new Error("No open veg peanut-free dish found in Bengaluru.");
  }
  console.log(
    `2. search: OK (city=${search.city}, restaurants=${search.restaurants.length}, picked=${firstDish.id} ${firstDish.name} ₹${firstDish.price})`,
  );

  const added = await req<{ cart: { version: number; total: number } }>(
    "/api/cart/items",
    {
      method: "POST",
      token,
      body: JSON.stringify({ dishId: firstDish.id, quantity: 1 }),
    },
  );
  console.log(`3. add: OK (version=${added.cart.version}, total=₹${added.cart.total})`);

  const preview = await req<{
    confirmationId: string;
    total: number;
    etaMinutes: number;
    warnings: string[];
  }>("/api/orders/preview", { method: "POST", token });
  console.log(
    `4. preview: OK (confirmationId=<REDACTED>, total=₹${preview.total}, eta=${preview.etaMinutes}m, warnings=${JSON.stringify(preview.warnings)})`,
  );

  const placed = await req<{ order: { id: string; status: string; total: number } }>(
    "/api/orders",
    {
      method: "POST",
      token,
      body: JSON.stringify({
        confirmationId: preview.confirmationId,
        acknowledgeHighValue: true,
        acknowledgeOverBudget: true,
      }),
    },
  );
  console.log(
    `5. place: OK (orderId=${placed.order.id}, status=${placed.order.status}, total=₹${placed.order.total})`,
  );

  const tracked = await req<{ order: { id: string; status: string; etaMinutes: number } }>(
    `/api/orders/${placed.order.id}`,
    { token },
  );
  console.log(
    `6. track: OK (orderId=${tracked.order.id}, status=${tracked.order.status}, eta=${tracked.order.etaMinutes}m)`,
  );
  console.log("Smoke test PASSED.");
}

main().catch((err: unknown) => {
  console.error("Smoke test FAILED:", err);
  process.exit(1);
});
