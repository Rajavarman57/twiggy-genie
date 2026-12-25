import { errorResponse } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { getUsualDishes } from "@/services/genie";

export async function GET(request: Request) {
  try {
    const auth = await resolveUser(request);
    const usual = await getUsualDishes(auth.userId);
    return Response.json({ usual });
  } catch (err) {
    return errorResponse(err);
  }
}
