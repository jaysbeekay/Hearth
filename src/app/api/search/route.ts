import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { formatDate, formatPropertyAddress } from "@/lib/utils";
import { getUserPreferences } from "@/lib/userPreferences";
import { TRADE_TYPE_LABELS } from "@/lib/validation/wealth";
import { DOCUMENT_KIND_MODULE, OWNED_DOCUMENT_KINDS } from "@/lib/documents/kinds";
import type { DocumentKind } from "@/lib/documents/documentQueries";
import { searchDocumentsFts, searchItemDocumentsFts, hitOwnerIds, hitDocIds, sortByHitRank } from "@/lib/documents/documentSearch";
import { collapseVersionHits } from "@/lib/documents/searchVersions";
import { SEARCH_GROUP_LIMIT, matchedViaFields, missingSubtitle, olderLabel, ownerSubtitle, withArchived } from "@/lib/searchResultText";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { itemDocumentSearchResults, itemSearchResults } from "@/lib/items/itemSearch";
import {
  bothMatch,
  contractFilterWheres,
  contractMissingParts,
  CONTRACT_MISSING_SELECT,
  contractRules,
  hasListFilters,
  inventoryMissingParts,
  inventoryRules,
  parseSearchFilters,
  productFilterWheres,
  productMissingParts,
  PRODUCT_MISSING_SELECT,
  productRules,
  vehicleFilterWheres,
  vehicleMissingParts,
  VEHICLE_MISSING_SELECT,
  vehicleRules,
} from "@/lib/recordFilters";
import { loadDueSelection, type ListDueKind } from "@/lib/listDue";
import { getDueContext } from "@/lib/appSettings";

export interface SearchResult {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  group: string;
  // True when the query only matched text inside an attached document, not
  // any of the record's own fields — surfaced in the UI so a Contract and
  // one of its Documents both showing up for the same query reads as
  // intentional, not duplicated.
  matchedInDocument?: boolean;
}

const LIMIT = SEARCH_GROUP_LIMIT;

// #332/#362 — the nav said "Policies & contracts" / "Purchases &
// warranties" for a while and now says "Contracts" / "Warranties" again.
// A query consisting of just one of those generic category words, old or
// new, finds every record of that type, not only ones whose
// title/provider/description happens to literally contain the word —
// matching what a user typing that word almost certainly means.
const CONTRACT_ALIASES = new Set(["contract", "contracts", "policy", "policies"]);
const PRODUCT_ALIASES = new Set(["warranty", "warranties", "purchase", "purchases"]);
// #456 - "rego" and "registration" mean the Registration Category, even where
// the title doesn't say so.
const REGISTRATION_ALIASES = new Set(["rego", "registration", "registrations"]);

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const q = request.nextUrl.searchParams.get("q")?.trim() ?? "";

  // #205/#328/#395 — the same filter parameters as the lists (?due=,
  // ?missing=details, ?review=1, ?noDocument=1, ?important=1), with the
  // rules from src/lib/recordFilters.ts and src/lib/listDue.ts. The old
  // single `filter=` values still work. Filters narrow Contracts and
  // Warranties (all filters), Vehicles (Due and Missing key details;
  // Vehicles are left out under any other filter) and Inventory items
  // (Missing key details only; left out under any other filter). Trips,
  // Property, Wealth and Document-name hits don't take part in filters:
  // they only appear for search text, and then unfiltered.
  // Once Items are switched on (#380), Items take every filter the Warranties
  // did, whether or not they have a Warranty (src/lib/items/itemSearch.ts).
  const filters = parseSearchFilters(request.nextUrl.searchParams);
  const filter = hasListFilters(filters);
  const vehicleFilterOnly = !filters.review && !filters.noDocument && !filters.important;
  // Inventory items only have Missing key details; any other filter leaves them out.
  const inventoryFilterOk = !filter || (filters.missingDetails && !filters.due && vehicleFilterOnly);

  const textOk = q.length >= 2;
  if (!textOk && !filter) {
    return NextResponse.json({ groups: {} }, { headers: { "Cache-Control": "no-store" } });
  }

  // #384/#994 — Due is the Due record loader's, exactly as on the lists
  // (ADR 0002): each query keeps the rows the loader marks in the state
  // asked for, so Search has no end-date range of its own.
  const { due } = filters;
  const dueSelection = due ? await loadDueSelection(["contract", "warranty", "vehicle"], await getDueContext()) : null;

  // Missing key details is rough in the database too (ADR 0007). A query with
  // anything left to check in memory can't be limited until after that check.
  const { missingDetails } = filters;
  const dueMatches = (kind: ListDueKind) => due && dueSelection?.matches(kind, due);
  const contractMatches = bothMatch(dueMatches("contract"), missingDetails && contractRules.missingDetails.matches);
  const warrantyMatches = bothMatch(dueMatches("warranty"), missingDetails && productRules.missingDetails.matches);
  const vehicleMatches = bothMatch(dueMatches("vehicle"), missingDetails && vehicleRules.missingDetails.matches);
  const inventoryMatches = missingDetails ? inventoryRules.missingDetails.matches : null;

  // #380: once Items are switched on they are what Search finds, in place
  // of the Warranties and Inventory items left in the old tables.
  const [enabledModules, items] = await Promise.all([getEnabledModuleKeys(), itemsAreCanonical()]);
  const contains = { contains: q };
  const qNormalized = q.toLowerCase();
  const isContractAlias = textOk && CONTRACT_ALIASES.has(qNormalized);
  const isProductAlias = textOk && PRODUCT_ALIASES.has(qNormalized);
  const isRegistrationAlias = textOk && REGISTRATION_ALIASES.has(qNormalized);
  const queries: Promise<SearchResult[]>[] = [];

  // #314 — one ranked, indexed FTS5 query across all 9 document tables'
  // filename/extracted-text content, replacing the per-table `contains`
  // scans this file used to run. Each per-kind block below resolves its
  // hits' docIds through that kind's own Prisma delegate (applying the same
  // owner-liveness filters as before) and re-sorts back into FTS rank order,
  // since that resolution step can drop hits and doesn't preserve rank.
  //
  // #398 review — only the kinds whose results can show: the module is on,
  // and the list filters don't leave that kind out (below), so other
  // Documents can't fill the ranked hits and push out ones that would show.
  const searchKinds: DocumentKind[] = [
    "INBOX",
    ...OWNED_DOCUMENT_KINDS.filter((kind) => {
      if (items && (kind === "PRODUCT" || kind === "INVENTORY_ITEM")) return false;
      const moduleKey = DOCUMENT_KIND_MODULE[kind];
      if (moduleKey !== null && !enabledModules.has(moduleKey)) return false;
      if (kind === "VEHICLE_ITEM") return vehicleFilterOnly;
      if (kind === "INVENTORY_ITEM") return inventoryFilterOk;
      return true;
    }),
  ];
  const [ftsHits, { dateFormat }] = textOk
    ? await Promise.all([searchDocumentsFts(q, { limit: 60, kinds: searchKinds }), getUserPreferences()])
    : [[], { dateFormat: null }];
  const itemDocHits = items && textOk ? await searchItemDocumentsFts(q) : [];
  const day = (d: Date | null | undefined) => (d ? formatDate(d, dateFormat) : null);

  queries.push(
    prisma.contract
      .findMany({
        where: {
          deletedAt: null,
          AND: [
            ...(textOk && !isContractAlias
              ? [
                  {
                    OR: [
                      { title: contains },
                      { provider: contains },
                      { contractNumber: contains },
                      ...(isRegistrationAlias ? [{ category: "REGISTRATION" as const }] : []),
                      { id: { in: hitOwnerIds(ftsHits, "CONTRACT") } },
                    ],
                  },
                ]
              : []),
            ...contractFilterWheres(filters),
          ],
        },
        select: {
          id: true,
          title: true,
          provider: true,
          contractNumber: true,
          ...CONTRACT_MISSING_SELECT,
        },
        // Most-recent-first: relevant always, but load-bearing for
        // isContractAlias/missing* results, which can return far more rows
        // than LIMIT with no relevance signal to rank by otherwise.
        orderBy: { createdAt: "desc" },
        // With an in-memory check the limit applies after it.
        ...(contractMatches ? {} : { take: LIMIT }),
      })
      .then((rows) => (contractMatches ? rows.filter(contractMatches).slice(0, LIMIT) : rows))
      .then((rows) =>
        rows.map((r) => ({
          id: r.id,
          title: r.title,
          subtitle: filters.missingDetails
            ? missingSubtitle(contractMissingParts(r))
            : !isContractAlias && textOk && matchedViaFields(q, [r.contractNumber]) && !matchedViaFields(q, [r.title, r.provider])
              ? [r.provider, r.contractNumber].filter(Boolean).join(" · ")
              : r.provider,
          href: `/contracts/${r.id}`,
          group: "Contracts",
          matchedInDocument: textOk && !isContractAlias ? !matchedViaFields(q, [r.title, r.provider, r.contractNumber]) : false,
        })),
      ),
  );

  // Items take the Warranties' place in the order of the groups.
  if (items) {
    queries.push(
      itemSearchResults({ q, textOk, warrantyAlias: isProductAlias, filters, dueMatches: dueMatches("warranty"), documentHits: itemDocHits }),
    );
  }
  if (!items) queries.push(
    prisma.product
      .findMany({
        where: {
          deletedAt: null,
          AND: [
            ...(textOk && !isProductAlias
              ? [
                  {
                    OR: [
                      { description: contains },
                      { manufacturer: contains },
                      { model: contains },
                      { vendor: contains },
                      { serialNumber: contains },
                      { barcode: contains },
                      { id: { in: hitOwnerIds(ftsHits, "PRODUCT") } },
                    ],
                  },
                ]
              : []),
            ...productFilterWheres(filters),
          ],
        },
        select: {
          id: true,
          description: true,
          manufacturer: true,
          vendor: true,
          ...PRODUCT_MISSING_SELECT,
        },
        // See the equivalent comment on the contract query above.
        orderBy: { createdAt: "desc" },
        ...(warrantyMatches ? {} : { take: LIMIT }),
      })
      .then((rows) => (warrantyMatches ? rows.filter(warrantyMatches).slice(0, LIMIT) : rows))
      .then((rows) =>
        rows.map((r) => ({
          id: r.id,
          title: r.description,
          subtitle: filters.missingDetails
            ? missingSubtitle(productMissingParts(r))
            : !isProductAlias &&
              textOk &&
              matchedViaFields(q, [r.serialNumber, r.barcode]) &&
              !matchedViaFields(q, [r.description, r.manufacturer, r.vendor])
              ? [r.manufacturer, `# ${r.serialNumber ?? r.barcode}`].filter(Boolean).join(" · ")
              : (r.manufacturer ?? undefined),
          href: `/products/${r.id}`,
          group: "Warranties",
          matchedInDocument: textOk && !isProductAlias
            ? !matchedViaFields(q, [r.description, r.manufacturer, r.vendor, r.serialNumber, r.barcode])
            : false,
        })),
      ),
  );

  if (textOk) {
    const contractDocIds = hitDocIds(ftsHits, "CONTRACT");
    if (contractDocIds.length > 0) {
      queries.push(
        prisma.document
          .findMany({
            where: { id: { in: contractDocIds }, deletedAt: null, contract: { deletedAt: null } },
            select: { id: true, filename: true, contract: { select: { id: true, title: true } } },
          })
          .then(async (rows) =>
            (await collapseVersionHits("CONTRACT", sortByHitRank(rows, ftsHits)))
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                subtitle: ownerSubtitle(olderLabel(r), r.contract.title),
                href: `/contracts/${r.contract.id}`,
                group: "Documents",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }

    // An Item's Documents have their own index, so they rank among
    // themselves and follow the other kinds' Documents.
    queries.push(itemDocumentSearchResults(q, itemDocHits));

    const productDocIds = hitDocIds(ftsHits, "PRODUCT");
    if (productDocIds.length > 0) {
      queries.push(
        prisma.productDocument
          .findMany({
            where: { id: { in: productDocIds }, deletedAt: null, product: { deletedAt: null } },
            select: { id: true, filename: true, product: { select: { id: true, description: true } } },
          })
          .then(async (rows) =>
            (await collapseVersionHits("PRODUCT", sortByHitRank(rows, ftsHits)))
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                subtitle: ownerSubtitle(olderLabel(r), r.product.description),
                href: `/products/${r.product.id}`,
                group: "Documents",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }
  }

  if (enabledModules.has("VEHICLES") && (textOk || filter) && vehicleFilterOnly) {
    queries.push(
      prisma.vehicle
        .findMany({
          where: {
            deletedAt: null,
            AND: [
              ...(textOk
                ? [
                    {
                      OR: [
                        { label: contains },
                        { make: contains },
                        { model: contains },
                        { licensePlate: contains },
                        { vin: contains },
                      ],
                    },
                  ]
                : []),
              // No review/noDocument/important equivalent: vehicles have no
              // extraction-review flag, so those filters skip vehicles
              // entirely (vehicleFilterOnly above).
              ...vehicleFilterWheres(filters),
            ],
          },
          select: { id: true, label: true, make: true, model: true, ...VEHICLE_MISSING_SELECT },
          // See the equivalent comment on the contract query above.
          orderBy: { createdAt: "desc" },
          ...(vehicleMatches ? {} : { take: LIMIT }),
        })
        .then((rows) => (vehicleMatches ? rows.filter(vehicleMatches).slice(0, LIMIT) : rows))
        .then((rows) =>
          rows.map((r) => ({
            id: r.id,
            title: r.label,
            subtitle: withArchived(
              filters.missingDetails
                ? missingSubtitle(vehicleMissingParts(r))
                : textOk && matchedViaFields(q, [r.vin, r.licensePlate]) && !matchedViaFields(q, [r.make, r.model])
                  ? [[r.make, r.model].filter(Boolean).join(" "), r.licensePlate ?? r.vin]
                      .filter(Boolean)
                      .join(" · ")
                  : [r.make, r.model].filter(Boolean).join(" ") || undefined,
              r.archivedAt,
            ),
            href: `/vehicles/${r.id}`,
            group: "Vehicles",
          })),
        ),
    );

    const vehicleItemDocIds = textOk ? hitDocIds(ftsHits, "VEHICLE_ITEM") : [];
    if (vehicleItemDocIds.length > 0) {
      queries.push(
        prisma.vehicleItemDocument
          .findMany({
            where: { id: { in: vehicleItemDocIds }, deletedAt: null, vehicleItem: { deletedAt: null, vehicle: { deletedAt: null } } },
            select: {
              id: true,
              filename: true,
              vehicleItem: { select: { title: true, date: true, vehicleId: true, vehicle: { select: { label: true } } } },
            },
          })
          .then(async (rows) =>
            (await collapseVersionHits("VEHICLE_ITEM", sortByHitRank(rows, ftsHits)))
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                subtitle: ownerSubtitle(olderLabel(r), r.vehicleItem.title, day(r.vehicleItem.date), r.vehicleItem.vehicle.label),
                href: `/vehicles/${r.vehicleItem.vehicleId}`,
                group: "Documents",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }
  }

  if (enabledModules.has("TRAVEL") && textOk) {
    queries.push(
      prisma.trip
        .findMany({
          where: { deletedAt: null, OR: [{ title: contains }, { destination: contains }] },
          select: { id: true, title: true, destination: true },
          take: LIMIT,
        })
        .then((rows) =>
          rows.map((r) => ({
            id: r.id,
            title: r.title,
            subtitle: r.destination ?? undefined,
            href: `/travel/${r.id}`,
            group: "Travel",
          })),
        ),
    );

    queries.push(
      prisma.tripSegment
        .findMany({
          where: { confirmationCode: contains, deletedAt: null, trip: { deletedAt: null } },
          select: { id: true, title: true, confirmationCode: true, tripId: true, trip: { select: { title: true } } },
          take: LIMIT,
        })
        .then((rows) =>
          rows.map((r) => ({
            id: r.id,
            title: r.title,
            subtitle: [r.trip.title, `Conf. ${r.confirmationCode}`].filter(Boolean).join(" · "),
            href: `/travel/${r.tripId}`,
            group: "Travel",
          })),
        ),
    );

    const tripSegmentDocIds = hitDocIds(ftsHits, "TRIP_SEGMENT");
    if (tripSegmentDocIds.length > 0) {
      queries.push(
        prisma.tripSegmentDocument
          .findMany({
            where: { id: { in: tripSegmentDocIds }, deletedAt: null, tripSegment: { deletedAt: null, trip: { deletedAt: null } } },
            select: {
              id: true,
              filename: true,
              tripSegment: { select: { title: true, startDate: true, tripId: true, trip: { select: { title: true } } } },
            },
          })
          .then(async (rows) =>
            (await collapseVersionHits("TRIP_SEGMENT", sortByHitRank(rows, ftsHits)))
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                subtitle: ownerSubtitle(olderLabel(r), r.tripSegment.title, day(r.tripSegment.startDate), r.tripSegment.trip.title),
                href: `/travel/${r.tripSegment.tripId}`,
                group: "Documents",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }
  }

  if (enabledModules.has("HOME") && textOk) {
    queries.push(
      prisma.property
        .findMany({
          where: {
            deletedAt: null,
            OR: [
              { label: contains },
              { street: contains },
              { suburb: contains },
              { state: contains },
              { postcode: contains },
              { country: contains },
            ],
          },
          select: {
            id: true,
            label: true,
            street: true,
            suburb: true,
            state: true,
            postcode: true,
            country: true,
            archivedAt: true,
          },
          take: LIMIT,
        })
        .then((rows) =>
          rows.map((r) => ({
            id: r.id,
            title: r.label,
            subtitle: withArchived(formatPropertyAddress(r) || undefined, r.archivedAt),
            href: `/home/${r.id}`,
            group: "Properties",
          })),
        ),
    );

    queries.push(
      prisma.homeItem
        .findMany({
          where: { OR: [{ title: contains }, { provider: contains }], deletedAt: null, property: { deletedAt: null } },
          select: {
            id: true,
            title: true,
            propertyId: true,
            property: { select: { label: true } },
          },
          take: LIMIT,
        })
        .then((rows) =>
          rows.map((r) => ({
            id: r.id,
            title: r.title,
            subtitle: r.property.label,
            href: `/home/${r.propertyId}`,
            group: "Properties",
          })),
        ),
    );

    const homeItemDocIds = hitDocIds(ftsHits, "HOME_ITEM");
    if (homeItemDocIds.length > 0) {
      queries.push(
        prisma.homeItemDocument
          .findMany({
            where: { id: { in: homeItemDocIds }, deletedAt: null, homeItem: { deletedAt: null, property: { deletedAt: null } } },
            select: {
              id: true,
              filename: true,
              homeItem: { select: { id: true, propertyId: true, title: true, date: true, property: { select: { label: true } } } },
            },
          })
          .then(async (rows) =>
            (await collapseVersionHits("HOME_ITEM", sortByHitRank(rows, ftsHits)))
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                subtitle: ownerSubtitle(olderLabel(r), r.homeItem.title, day(r.homeItem.date), r.homeItem.property.label),
                href: `/home/${r.homeItem.propertyId}`,
                group: "Documents",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }

    // #314 — rental statements had zero search coverage before this change.
    const rentalStatementDocIds = hitDocIds(ftsHits, "RENTAL_STATEMENT");
    if (rentalStatementDocIds.length > 0) {
      queries.push(
        prisma.rentalStatementDocument
          .findMany({
            where: { id: { in: rentalStatementDocIds }, deletedAt: null, rentalStatement: { deletedAt: null, property: { deletedAt: null } } },
            select: {
              id: true,
              filename: true,
              rentalStatement: {
                select: { id: true, propertyId: true, statementDate: true, periodStart: true, property: { select: { label: true } } },
              },
            },
          })
          .then(async (rows) =>
            (await collapseVersionHits("RENTAL_STATEMENT", sortByHitRank(rows, ftsHits)))
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                subtitle: ownerSubtitle(
                  olderLabel(r),
                  "Rental statement",
                  day(r.rentalStatement.statementDate ?? r.rentalStatement.periodStart),
                  r.rentalStatement.property.label,
                ),
                href: `/home/${r.rentalStatement.propertyId}/rental`,
                group: "Documents",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }
  }

  if (!items && enabledModules.has("INVENTORY") && (textOk || filter) && inventoryFilterOk) {
    queries.push(
      prisma.inventoryItem
        .findMany({
          where: {
            deletedAt: null,
            AND: [
              ...(textOk ? [{ OR: [{ label: contains }, { brand: contains }, { model: contains }] }] : []),
              ...(filters.missingDetails ? [inventoryRules.missingDetails.where] : []),
            ],
          },
          select: { id: true, label: true, brand: true, deletedAt: true, serialNumber: true },
          // See the equivalent comment on the contract query above.
          orderBy: { createdAt: "desc" },
          ...(inventoryMatches ? {} : { take: LIMIT }),
        })
        .then((rows) => (inventoryMatches ? rows.filter(inventoryMatches).slice(0, LIMIT) : rows))
        .then((rows) =>
          rows.map((r) => ({
            id: r.id,
            title: r.label,
            subtitle: filters.missingDetails ? missingSubtitle(inventoryMissingParts(r)) : (r.brand ?? undefined),
            href: `/inventory/${r.id}`,
            group: "Inventory",
          })),
        ),
    );

    const inventoryItemDocIds = textOk ? hitDocIds(ftsHits, "INVENTORY_ITEM") : [];
    if (inventoryItemDocIds.length > 0) {
      queries.push(
        prisma.inventoryItemDocument
          .findMany({
            where: { id: { in: inventoryItemDocIds }, deletedAt: null, inventoryItem: { deletedAt: null } },
            select: { id: true, filename: true, inventoryItem: { select: { id: true, label: true } } },
          })
          .then(async (rows) =>
            (await collapseVersionHits("INVENTORY_ITEM", sortByHitRank(rows, ftsHits)))
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                subtitle: ownerSubtitle(olderLabel(r), r.inventoryItem.label),
                href: `/inventory/${r.inventoryItem.id}`,
                group: "Documents",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }
  }

  if (enabledModules.has("WEALTH") && textOk) {
    queries.push(
      prisma.portfolio
        .findMany({
          where: { name: contains },
          select: { id: true, name: true },
          take: LIMIT,
        })
        .then((rows) =>
          rows.map((r) => ({
            id: r.id,
            title: r.name,
            href: `/wealth/portfolios/${r.id}`,
            group: "Wealth",
          })),
        ),
    );

    // #314 — trade documents had zero search coverage before this change.
    // Portfolios and Holdings have no Trash (deleting one cascades its
    // Trades' TradeDocument rows away, which the fts_trade_documents_ad
    // trigger keeps in sync); a Trade does (#427), so its Documents are left
    // out while it's in Trash.
    const tradeDocIds = hitDocIds(ftsHits, "TRADE");
    if (tradeDocIds.length > 0) {
      queries.push(
        prisma.tradeDocument
          .findMany({
            where: { id: { in: tradeDocIds }, deletedAt: null, trade: { deletedAt: null } },
            select: {
              id: true,
              filename: true,
              trade: {
                select: { id: true, type: true, date: true, holding: { select: { id: true, portfolioId: true, ticker: true } } },
              },
            },
          })
          .then(async (rows) =>
            (await collapseVersionHits("TRADE", sortByHitRank(rows, ftsHits)))
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                subtitle: ownerSubtitle(olderLabel(r), TRADE_TYPE_LABELS[r.trade.type] ?? "Trade", day(r.trade.date), r.trade.holding.ticker),
                href: `/wealth/portfolios/${r.trade.holding.portfolioId}/holdings/${r.trade.holding.id}`,
                group: "Documents",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }
  }

  // #199 — an unfiled document is still findable by name/content, so a
  // household member who half-remembers uploading something isn't limited
  // to browsing the Documents inbox tab to rediscover it.
  if (textOk) {
    const inboxDocIds = hitDocIds(ftsHits, "INBOX");
    if (inboxDocIds.length > 0) {
      queries.push(
        prisma.inboxDocument
          .findMany({
            where: { id: { in: inboxDocIds } },
            select: { id: true, filename: true },
          })
          .then((rows) =>
            sortByHitRank(rows, ftsHits)
              .slice(0, LIMIT)
              .map((r) => ({
                id: r.id,
                title: r.filename,
                href: "/documents/inbox",
                group: "Inbox",
                matchedInDocument: !matchedViaFields(q, [r.filename]),
              })),
          ),
      );
    }
  }

  const results = (await Promise.all(queries)).flat();
  const groups: Record<string, SearchResult[]> = {};
  for (const r of results) {
    (groups[r.group] ??= []).push(r);
  }
  // #398 review — each kind's block is ranked; across kinds, rank too, not
  // Contract Documents first whatever matched best.
  if (groups.Documents) groups.Documents = sortByHitRank(groups.Documents, ftsHits);

  return NextResponse.json({ groups }, { headers: { "Cache-Control": "no-store" } });
}
