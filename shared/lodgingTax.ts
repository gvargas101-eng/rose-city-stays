/** Owner-confirmed jurisdiction: all current properties are inside Tyler city limits. */
export const TYLER_TAX_RATE = 0.15;

export interface LodgingTaxComponent {
  code: string;
  label: string;
  rate: number | null;
  taxableBase: number | null;
  amount: number;
}

export interface LodgingTaxSnapshot {
  version: 1;
  source: "calculated" | "owner_override" | "provider";
  jurisdiction: string;
  policyVersion?: string;
  currency?: "USD";
  recordedAt?: string;
  basis?: LodgingTaxInput;
  components: LodgingTaxComponent[];
  total: number;
  note?: string;
}

export interface LodgingTaxInput {
  nightlySubtotal: number;
  discountAmount?: number;
  cleaningFee?: number;
  extraGuestFee?: number;
  /** Occupancy-related charges only; refundable deposit holds are never included. */
  lodgingFees?: number[];
}

function cents(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 100_000_000) {
    throw new Error("Tax amounts must be finite, nonnegative monetary amounts.");
  }
  return Math.round((value + Number.EPSILON) * 100);
}

/** Each remittable component rounds independently; the total is their exact sum. */
export function calculateLodgingTax(input: LodgingTaxInput): LodgingTaxSnapshot {
  const room = cents(input.nightlySubtotal);
  const discount = cents(input.discountAmount ?? 0);
  if (discount > room) throw new Error("Nightly discount cannot exceed room rent.");
  const baseCents = room - discount + cents(input.cleaningFee ?? 0)
    + cents(input.extraGuestFee ?? 0)
    + (input.lodgingFees ?? []).reduce((sum, amount) => sum + cents(amount), 0);
  const definitions = [
    { code: "tx_state_hot", label: "Texas state hotel occupancy tax", basisPoints: 600 },
    { code: "tyler_city_hot", label: "Tyler city hotel occupancy tax", basisPoints: 700 },
    { code: "tyler_additional_hot", label: "Tyler additional hotel occupancy tax", basisPoints: 200 },
  ];
  const components = definitions.map(({ code, label, basisPoints }) => ({
    code, label, rate: basisPoints / 10_000,
    taxableBase: baseCents / 100,
    amount: Math.round(baseCents * basisPoints / 10_000) / 100,
  }));
  return {
    version: 1, source: "calculated", jurisdiction: "Tyler, Texas", components,
    policyVersion: "tyler-hot-2026-12", currency: "USD", recordedAt: new Date().toISOString(),
    basis: { ...input, lodgingFees: [...(input.lodgingFees ?? [])] },
    total: components.reduce((sum, item) => sum + cents(item.amount), 0) / 100,
  };
}

/** A custom total is never proportionally relabeled as state/local tax. */
export function createCustomTaxSnapshot(amount: number, note?: string): LodgingTaxSnapshot {
  const total = cents(amount) / 100;
  return {
    version: 1, source: "owner_override", jurisdiction: "Tyler, Texas",
    policyVersion: "tyler-hot-2026-12", currency: "USD", recordedAt: new Date().toISOString(),
    components: [{ code: "owner_override", label: "Occupancy tax — owner adjusted", rate: null, taxableBase: null, amount: total }],
    total,
    note: note?.trim().slice(0, 1000) || "Owner-entered tax amount; exemption allocation not recorded.",
  };
}

/** Read only recorded evidence. Reject corrupt/stale snapshots instead of inventing an allocation. */
export function parseLodgingTaxSnapshot(raw: unknown, expectedTotal?: number | string | null): LodgingTaxSnapshot | null {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!value || value.version !== 1 || !["calculated", "owner_override", "provider"].includes(value.source)
      || typeof value.jurisdiction !== "string" || !Array.isArray(value.components)
      || !value.components.length || value.components.length > 20
      || typeof value.total !== "number" || cents(value.total) / 100 !== value.total) return null;
    for (const item of value.components) {
      if (!item || typeof item.code !== "string" || typeof item.label !== "string"
        || !item.code || !item.label || typeof item.amount !== "number"
        || cents(item.amount) / 100 !== item.amount
        || (item.rate !== null && (typeof item.rate !== "number" || !Number.isFinite(item.rate) || item.rate < 0 || item.rate > 1))
        || (item.taxableBase !== null && (typeof item.taxableBase !== "number" || cents(item.taxableBase) / 100 !== item.taxableBase))) return null;
    }
    const sum = value.components.reduce((total: number, item: LodgingTaxComponent) => total + cents(item.amount), 0);
    if (sum !== cents(value.total)) return null;
    if (expectedTotal !== undefined && expectedTotal !== null
      && (String(expectedTotal).trim() === "" || sum !== cents(Number(expectedTotal)))) return null;
    return value as LodgingTaxSnapshot;
  } catch {
    return null;
  }
}

export function getLodgingTaxLines(raw: unknown, total: number | string): LodgingTaxComponent[] {
  const snapshot = parseLodgingTaxSnapshot(raw, total);
  if (snapshot) return snapshot.components;
  let amount = 0;
  try { amount = cents(Number(total)) / 100; } catch { /* Do not fabricate a component. */ }
  return [{ code: "unallocated", label: "Occupancy tax (recorded total; unallocated)", rate: null, taxableBase: null, amount }];
}
