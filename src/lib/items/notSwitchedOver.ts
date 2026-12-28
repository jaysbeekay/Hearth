/**
 * #380 — the backfills rebuild the staged Items from Products and Inventory
 * items. Once Items are switched on (app setting `items.canonical`) they are
 * the household's records and the old tables are no longer written, so a
 * backfill would overwrite every edit made since and retire every Item made
 * since. There is no override: restore a backup taken before the switch-over
 * instead.
 */
export async function assertNotSwitchedOver(prisma: {
  appSetting: { findUnique(args: { where: { key: string } }): Promise<{ value: string | null } | null> };
}): Promise<void> {
  const row = await prisma.appSetting.findUnique({ where: { key: "items.canonical" } });
  if (row?.value === "1") {
    throw new Error("Items are switched on in this database (items.canonical): the backfill must not run after the switch-over.");
  }
}
