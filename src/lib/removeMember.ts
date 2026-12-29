import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

/** Thrown when the change would leave the household without an admin. */
export class LastAdminError extends Error {}

/**
 * The longest-standing admin other than this member, or null when there is
 * none. Pass the transaction that makes the change, so two admins leaving
 * at the same moment can't each count the other as the one who stays.
 */
export function findOtherAdmin(client: Prisma.TransactionClient, userId: string) {
  return client.user.findFirst({
    where: { role: "ADMIN", id: { not: userId } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
}

/**
 * Every table whose required createdById stops its member from being deleted
 * (ON DELETE RESTRICT), plus the staged items, which copy it without a
 * foreign key. tests/unit/delete-own-account.test.ts checks this list
 * against the schema.
 */
export const CREATED_BY_TABLES = [
  "contracts",
  "products",
  "webhook_endpoints",
  "trips",
  "properties",
  "vehicles",
  "inventory_items",
  "portfolios",
  "items",
] as const;

/** Those that say who added them, marked as added by a former member. */
export const SHOWS_CREATOR: readonly (typeof CREATED_BY_TABLES)[number][] = [
  "contracts",
  "products",
  "trips",
  "properties",
  "vehicles",
  "inventory_items",
  "items",
];

/**
 * Deletes a member's account and everything private to it, and keeps the
 * household's records: those the member added are handed to the
 * longest-standing remaining admin and marked creatorRemoved. The schema's foreign keys do the rest:
 * passkeys, push subscriptions, reset links and chats go with the user row;
 * "last changed by", snoozes, uploads and shared links lose the name only.
 *
 * The Security log entry is written with it, since the 90 days its email
 * address is kept for count from that entry (src/lib/securityLogRetention.ts).
 *
 * Returns false if there was no such member. Throws LastAdminError,
 * with nothing changed, when no other admin would be left.
 */
export async function removeMember(userId: string, logDetail: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!user) return false;
    const heir = await findOtherAdmin(tx, userId);
    if (!heir) throw new LastAdminError();

    for (const table of CREATED_BY_TABLES) {
      // Raw SQL so updatedAt stays as it is: the records haven't changed, and
      // offline edits are checked against it.
      const mark = SHOWS_CREATOR.includes(table) ? Prisma.sql`, "creatorRemoved" = 1` : Prisma.empty;
      await tx.$executeRaw`UPDATE ${Prisma.raw(`"${table}"`)} SET "createdById" = ${heir.id}${mark} WHERE "createdById" = ${userId}`;
    }
    // Keyed by user id without a foreign key, so nothing else removes them.
    await tx.syncOperationReceipt.deleteMany({ where: { userId } });
    await tx.passkeyChallenge.deleteMany({ where: { userId } });
    await tx.user.delete({ where: { id: userId } });
    await tx.securityEventLog.create({
      data: { type: "USER_DELETED", userId, email: user.email, detail: logDetail },
    });
    return true;
  });
}
