import type { User } from "../../drizzle/schema";

/** 只把界面需要的字段发给浏览器，绝不返回 passwordHash / lockedUntil。 */
export type PublicUser = {
  id: number;
  name: string | null;
  email: string | null;
  role: "user" | "admin";
  lastSignedIn: Date;
};

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    lastSignedIn: user.lastSignedIn,
  };
}
