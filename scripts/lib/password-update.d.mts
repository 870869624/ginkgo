export const PASSWORD_UPDATE_SQL: string;
export const ADMIN_RESET_SQL: string;
export function updateUserPassword(
  connection: { execute(sql: string, params: unknown[]): Promise<unknown> },
  input: { id: number; passwordHash: string },
): Promise<void>;
export function resetAdminPassword(
  connection: { execute(sql: string, params: unknown[]): Promise<unknown> },
  input: { id: number; passwordHash: string },
): Promise<void>;
