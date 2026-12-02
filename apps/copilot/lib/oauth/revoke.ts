import { prisma } from "@/lib/prisma"

/**
 * Revoke every OAuth grant for a set of users. Called when a member role
 * changes or an organization starts requiring SSO: tokens are bound to the
 * roles and sign-in method they were issued under.
 */
export async function revokeOauthTokensForUsers(
  userIds: readonly string[]
): Promise<void> {
  if (userIds.length === 0) return
  const now = new Date()
  const where = { userId: { in: [...userIds] }, revoked: null }
  await prisma.$transaction([
    prisma.oauthRefreshToken.updateMany({ where, data: { revoked: now } }),
    prisma.oauthAccessToken.updateMany({ where, data: { revoked: now } }),
  ])
}

/** Revoke every OAuth grant for a user. */
export async function revokeOauthTokensForUser(userId: string): Promise<void> {
  await revokeOauthTokensForUsers([userId])
}

/** Revoke grants bound to a session, used on sign-out. */
export async function revokeOauthTokensForSession(
  sessionId: string
): Promise<void> {
  const now = new Date()
  await prisma.$transaction([
    prisma.oauthRefreshToken.updateMany({
      where: { sessionId, revoked: null },
      data: { revoked: now },
    }),
    prisma.oauthAccessToken.updateMany({
      where: { sessionId, revoked: null },
      data: { revoked: now },
    }),
  ])
}
