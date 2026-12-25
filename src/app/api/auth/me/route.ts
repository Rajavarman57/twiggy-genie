import { errorResponse } from "@/lib/http";
import { resolveUser } from "@/services/auth";
import { getProfileWithConstraints } from "@/services/profile";

export async function GET(request: Request) {
  try {
    const auth = await resolveUser(request);
    const profile = await getProfileWithConstraints(auth.userId);
    return Response.json({ userId: auth.userId, profile });
  } catch (err) {
    return errorResponse(err);
  }
}
