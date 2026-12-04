/**
 * 运维脚本共用的密码更新语句。
 * 关键点：改密必须在同一条 UPDATE 里递增 sessionVersion，
 * 否则已经签发的旧会话会继续有效，直到自然过期。
 */
export const PASSWORD_UPDATE_SQL =
  "UPDATE users SET passwordHash = ?, loginMethod = 'password', failedLogins = 0, lockedUntil = NULL, sessionVersion = sessionVersion + 1 WHERE id = ?";

export const ADMIN_RESET_SQL =
  "UPDATE users SET passwordHash = ?, role = 'admin', failedLogins = 0, lockedUntil = NULL, sessionVersion = sessionVersion + 1, lastSignedIn = NOW() WHERE id = ?";

export async function updateUserPassword(connection, { id, passwordHash }) {
  await connection.execute(PASSWORD_UPDATE_SQL, [passwordHash, id]);
}

export async function resetAdminPassword(connection, { id, passwordHash }) {
  await connection.execute(ADMIN_RESET_SQL, [passwordHash, id]);
}
