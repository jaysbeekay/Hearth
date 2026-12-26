// #674 — one household with a record in every Due situation, for the tests
// that pin what each caller of the Due record loader shows. Fixed ids, and a
// fixed clock: 31 Oct 2026 in UTC, already 1 Nov in the household's zone.
import { prisma } from "@/lib/prisma";
import { setAppSetting } from "@/lib/appSettings";
import { createTestUser, setModuleEnabled } from "./testDb";

export const HOUSEHOLD_NOW = new Date("2026-10-31T20:00:00.000Z");
export const HOUSEHOLD_ZONE = "Australia/Sydney";

const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const gone = new Date("2026-10-01T00:00:00.000Z");

export async function seedDueHousehold() {
  await setAppSetting("household.timezone", HOUSEHOLD_ZONE);
  // #243 — Cost reviews are on, every six months; fixed here so the Streaming
  // plan's review day doesn't follow the day the tests are run.
  await setAppSetting("costReview.since", "2026-10-01");
  await setModuleEnabled("VEHICLES", true);
  await setModuleEnabled("HOME", true);
  await setModuleEnabled("TRAVEL", true);
  const { id: createdById } = await createTestUser();

  await prisma.vehicle.createMany({
    data: [
      { id: "car", label: "Car", regoExpiry: day("2026-10-30"), insuranceExpiry: day("2026-11-12"), nextServiceDue: day("2026-12-25"), licensePlate: "ABC123", createdById },
      // No date of its own: only the fixed-term registration below, which has ended.
      { id: "ute", label: "Ute", licensePlate: "UTE001", createdById },
      { id: "bike", label: "Bike", createdById },
      { id: "sold", label: "Sold car", regoExpiry: day("2026-11-05"), licensePlate: "OLD001", archivedAt: gone, createdById },
      { id: "binned-car", label: "Binned car", regoExpiry: day("2026-11-05"), deletedAt: gone, createdById },
    ],
  });
  const contract = { category: "OTHER" as const, provider: "Provider", renewalType: "MANUAL_RENEWAL" as const, createdById };
  const auto = { ...contract, renewalType: "AUTO_RENEW" as const };
  const fixed = { ...contract, renewalType: "FIXED_TERM" as const };
  await prisma.contract.createMany({
    data: [
      { ...contract, id: "expired", title: "Expired plan", endDate: day("2026-10-29") },
      { ...contract, id: "phone", title: "Phone plan", endDate: day("2026-11-10"), cost: 30, billingFrequency: "MONTHLY" },
      { ...contract, id: "later", title: "Later plan", endDate: day("2027-01-10") },
      { ...contract, id: "review", title: "Scanned plan", endDate: day("2026-11-14"), extractionPending: true },
      { ...contract, id: "cancelled", title: "Cancelled plan", endDate: day("2026-11-05"), status: "CANCELLED" },
      { ...contract, id: "binned", title: "Binned plan", endDate: day("2026-11-05"), deletedAt: gone },
      { ...auto, id: "gym", title: "Gym", endDate: day("2026-12-20"), noticePeriodDays: 30 },
      { ...auto, id: "notice-passed", title: "Magazine", endDate: day("2026-11-18"), noticePeriodDays: 30 },
      { ...auto, id: "streaming", title: "Streaming", cost: 15, billingFrequency: "MONTHLY", startDate: day("2026-08-01") },
      { ...auto, id: "carried-on", title: "Internet", endDate: day("2026-10-15") },
      { ...fixed, id: "ended", title: "Old loan", endDate: day("2026-10-01") },
      { ...auto, id: "car-policy", title: "Car policy", category: "CAR_INSURANCE", vehicleId: "car", endDate: day("2026-11-15") },
      { ...fixed, id: "ute-rego", title: "Ute registration", category: "REGISTRATION", vehicleId: "ute", endDate: day("2026-10-20") },
      { ...fixed, id: "flat-lease", title: "Flat lease", endDate: day("2026-11-25") },
    ],
  });
  await prisma.product.createMany({
    data: [
      { id: "fridge", description: "Fridge", manufacturer: "Bosch", serialNumber: "F1", warrantyEndDate: day("2026-11-20"), createdById },
      { id: "tv", description: "TV", serialNumber: "T1", warrantyEndDate: day("2026-10-20"), createdById },
      { id: "kettle", description: "Kettle", serialNumber: "K1", createdById },
      { id: "binned-item", description: "Binned toaster", warrantyEndDate: day("2026-11-20"), deletedAt: gone, createdById },
    ],
  });
  await prisma.property.createMany({
    data: [
      { id: "flat", label: "Flat", isRented: true, createdById },
      { id: "unit", label: "Unit", isRented: true, createdById },
      { id: "house", label: "House", isRented: true, createdById },
      { id: "sold-house", label: "Sold house", isRented: true, archivedAt: gone, createdById },
    ],
  });
  await prisma.rentalAgreement.createMany({
    data: [
      // Covered: the linked Contract ends on the lease end.
      { id: "flat-tenancy", propertyId: "flat", contractId: "flat-lease", tenantName: "Ann", weeklyRent: 500, leaseEnd: day("2026-11-25") },
      { id: "unit-tenancy", propertyId: "unit", tenantName: "Sam", weeklyRent: 500, leaseStart: day("2026-01-01"), leaseEnd: day("2026-11-28") },
      { id: "unit-history", propertyId: "unit", tenantName: "Bob", weeklyRent: 400, leaseStart: day("2025-01-01"), leaseEnd: day("2026-11-03") },
      { id: "house-tenancy", propertyId: "house", tenantName: "Kim", weeklyRent: 600, leaseEnd: day("2026-10-10") },
      { id: "sold-tenancy", propertyId: "sold-house", tenantName: "Lee", weeklyRent: 600, leaseEnd: day("2026-11-10") },
    ],
  });
  // The timeline's other events, which are never Due.
  await prisma.vehicleItem.createMany({
    data: [
      { id: "car-tyres", vehicleId: "car", type: "SERVICE", title: "New tyres", date: day("2026-11-09") },
      { id: "car-receipt", vehicleId: "car", type: "PURCHASE", title: "Purchase receipt", date: day("2026-12-01") },
      { id: "car-past", vehicleId: "car", type: "SERVICE", title: "Oil change", date: day("2026-09-01") },
      { id: "sold-past", vehicleId: "sold", type: "SERVICE", title: "Sold car service", date: day("2026-11-09") },
      { id: "car-binned", vehicleId: "car", type: "SERVICE", title: "Binned service", date: day("2026-11-09"), deletedAt: gone },
    ],
  });
  await prisma.homeItem.createMany({
    data: [
      { id: "unit-gutters", propertyId: "unit", type: "MAINTENANCE", title: "Gutters", date: day("2026-11-13") },
      { id: "unit-past", propertyId: "unit", type: "MAINTENANCE", title: "Paint", date: day("2026-08-01") },
    ],
  });
  await prisma.trip.create({ data: { id: "trip", title: "Hobart", createdById } });
  await prisma.tripSegment.createMany({
    data: [
      { id: "stay", tripId: "trip", type: "LODGING", title: "Hotel", startDate: day("2026-10-30"), endDate: day("2026-11-02") },
      { id: "flight", tripId: "trip", type: "FLIGHT", title: "Flight home", startDate: day("2026-11-04") },
      { id: "past-flight", tripId: "trip", type: "FLIGHT", title: "Flight out", startDate: day("2026-10-29"), endDate: day("2026-10-29") },
    ],
  });
  return { createdById };
}
