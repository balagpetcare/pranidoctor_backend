import { cookies } from "next/headers";

import { TECHNICIAN_SESSION_COOKIE } from "./constants.js";
import { verifyTechnicianToken, type TechnicianJwtPayload } from "./jwt.js";

export async function getTechnicianSession(): Promise<TechnicianJwtPayload | null> {
  const jar = await cookies();
  const token = jar.get(TECHNICIAN_SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifyTechnicianToken(token);
}
