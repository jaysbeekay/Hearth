import { FileText, ShieldCheck, Wrench, Ticket, type LucideIcon } from "lucide-react";
import { MODULE_REGISTRY } from "@/lib/modules/registry";

// #204 — what the global Add sheet offers as a blank form. Every choice
// leads to a form: a top-level record to its own, a nested record to the
// page that asks which parent it belongs to (/add/<kind>).

export interface AddChoice {
  label: string;
  description: string;
  href: string;
  icon: LucideIcon;
}

/** A nested record: the parent it needs, and where its form lives under one. */
export const ADD_PARENTS = {
  repair: { module: "HOME", title: "Add a repair or improvement", parent: "property", parents: "properties", newParentHref: "/home/new", formHref: (id: string) => `/home/${id}/items/new` },
  service: { module: "VEHICLES", title: "Add a service record", parent: "vehicle", parents: "vehicles", newParentHref: "/vehicles/new", formHref: (id: string) => `/vehicles/${id}/items/new` },
  booking: { module: "TRAVEL", title: "Add a booking", parent: "trip", parents: "trips", newParentHref: "/travel/new", formHref: (id: string) => `/travel/${id}/segments/new` },
} as const;

export type AddParentKind = keyof typeof ADD_PARENTS;

export function isAddParentKind(kind: string): kind is AddParentKind {
  return Object.hasOwn(ADD_PARENTS, kind);
}

/** The parent a nested record is added under, or null for a kind that has none. */
export function addParent(kind: string) {
  if (kind === "repair") return ADD_PARENTS.repair;
  if (kind === "service") return ADD_PARENTS.service;
  if (kind === "booking") return ADD_PARENTS.booking;
  return null;
}

export function blankFormChoices(enabledModules: readonly string[], itemsCanonical: boolean): AddChoice[] {
  const on = (key: string) => enabledModules.includes(key);
  const choices: (AddChoice | false)[] = [
    {
      label: "A contract",
      description: "Something with a term or a recurring cost, such as insurance, a phone plan or a lease.",
      href: "/contracts/new",
      icon: FileText,
    },
    // #380: once Items are switched on, one entry covers warranties and what you own.
    itemsCanonical && {
      label: "An item",
      description: "Something you own, with or without a warranty.",
      href: "/items/new",
      icon: MODULE_REGISTRY.INVENTORY.icon,
    },
    !itemsCanonical && {
      label: "A warranty",
      description: "Something you bought, tracked by its warranty end date.",
      href: "/products/new",
      icon: ShieldCheck,
    },
    !itemsCanonical && on("INVENTORY") && {
      label: "An item you own",
      description: "Catalogue what you own, without warranty tracking.",
      href: "/inventory/new",
      icon: MODULE_REGISTRY.INVENTORY.icon,
    },
    on("HOME") && { label: "A property", description: "A home you own or rent.", href: "/home/new", icon: MODULE_REGISTRY.HOME.icon },
    on("HOME") && {
      label: "A property repair or improvement",
      description: "Logged against one of your properties, with receipts.",
      href: "/add/repair",
      icon: Wrench,
    },
    on("VEHICLES") && { label: "A vehicle", description: "A car, with its registration and insurance dates.", href: "/vehicles/new", icon: MODULE_REGISTRY.VEHICLES.icon },
    on("VEHICLES") && { label: "A vehicle service record", description: "A service or repair, logged against one of your vehicles.", href: "/add/service", icon: Wrench },
    on("TRAVEL") && { label: "A trip", description: "Somewhere you're going, with its dates.", href: "/travel/new", icon: MODULE_REGISTRY.TRAVEL.icon },
    on("TRAVEL") && { label: "A trip booking", description: "A flight, stay or activity on one of your trips.", href: "/add/booking", icon: Ticket },
    on("WEALTH") && { label: "A portfolio", description: "Shares or crypto you hold.", href: "/wealth/portfolios/new", icon: MODULE_REGISTRY.WEALTH.icon },
  ];
  return choices.filter((choice) => choice !== false);
}

/** Add isn't offered on a screen that is already a form: a create, edit, renew or import page, or Upload. */
export function hidesAdd(pathname: string): boolean {
  return /\/(new|edit|renew|import)$/.test(pathname) || pathname.startsWith("/add/");
}
