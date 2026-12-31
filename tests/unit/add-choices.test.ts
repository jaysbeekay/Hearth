// #204 — the Add sheet's blank forms: each enabled record type, with every
// choice leading to a form or to the page that asks for its parent.
import { describe, expect, it } from "vitest";
import { ADD_PARENTS, addParent, blankFormChoices, hidesAdd, isAddParentKind } from "@/lib/addChoices";

const hrefs = (modules: string[], itemsOn: boolean) => blankFormChoices(modules, itemsOn).map((choice) => choice.href);

describe("the Add sheet's blank forms", () => {
  it("offers a Contract and a Warranty with no modules on", () => {
    expect(hrefs([], false)).toEqual(["/contracts/new", "/products/new"]);
  });

  it("offers one Item entry once Items are switched on, with or without the Inventory module", () => {
    expect(hrefs([], true)).toEqual(["/contracts/new", "/items/new"]);
    expect(hrefs(["INVENTORY"], true)).toEqual(["/contracts/new", "/items/new"]);
    expect(hrefs(["INVENTORY"], false)).toEqual(["/contracts/new", "/products/new", "/inventory/new"]);
  });

  it("adds each enabled module's records, nested ones through their parent chooser", () => {
    expect(hrefs(["HOME", "VEHICLES", "TRAVEL", "WEALTH"], true)).toEqual([
      "/contracts/new", "/items/new", "/home/new", "/add/repair", "/vehicles/new", "/add/service", "/travel/new", "/add/booking", "/wealth/portfolios/new",
    ]);
  });

  it("never lands on a list page", () => {
    for (const href of hrefs(["HOME", "VEHICLES", "TRAVEL", "WEALTH", "INVENTORY"], false)) expect(href).toMatch(/\/new$|^\/add\//);
  });

  it("names a form under the chosen parent for each nested record", () => {
    expect(ADD_PARENTS.repair.formHref("p1")).toBe("/home/p1/items/new");
    expect(ADD_PARENTS.service.formHref("v1")).toBe("/vehicles/v1/items/new");
    expect(ADD_PARENTS.booking.formHref("t1")).toBe("/travel/t1/segments/new");
    expect(isAddParentKind("repair")).toBe(true);
    expect(isAddParentKind("toString")).toBe(false);
    expect(isAddParentKind("contract")).toBe(false);
    expect(addParent("service")).toBe(ADD_PARENTS.service);
    expect(addParent("toString")).toBeNull();
  });
});

describe("where Add is hidden", () => {
  it("is hidden on a form screen and on Upload, and shown elsewhere", () => {
    for (const path of ["/contracts/new", "/items/abc/edit", "/contracts/abc/renew", "/import", "/add/repair", "/home/p1/items/new", "/wealth/portfolios/p1/import"]) expect(hidesAdd(path)).toBe(true);
    for (const path of ["/dashboard", "/contracts", "/contracts/abc", "/documents", "/news", "/documents/imports", "/important"]) expect(hidesAdd(path)).toBe(false);
  });
});
