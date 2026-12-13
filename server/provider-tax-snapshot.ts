import type { HostawayPriceComponent } from "./hostaway-booking";
import { parseLodgingTaxSnapshot, type LodgingTaxSnapshot } from "../shared/lodgingTax";

/** A provider aggregate has no verified jurisdiction allocation, even if its amount resembles 15%. */
export function createProviderTaxSnapshot(amount: number, note: string): LodgingTaxSnapshot {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("Hostaway returned invalid occupancy-tax detail.");
  const total = Math.round(amount * 100) / 100;
  return {
    version: 1, source: "provider", jurisdiction: "Hostaway-quoted; unallocated",
    currency: "USD", recordedAt: new Date().toISOString(), policyVersion: "provider-quote-v1",
    components: [{ code: "provider_unallocated", label: "Hostaway-quoted occupancy tax (unallocated)", rate: null, taxableBase: null, amount: total }],
    total, note,
  };
}

export function providerTaxTotal(components: HostawayPriceComponent[] | undefined): number | null {
  const taxes = (components ?? []).filter(item => item.type === "tax" && item.isIncludedInTotalPrice !== 0);
  if (!taxes.length) return null;
  let totalCents = 0;
  for (const item of taxes) {
    const value = item.total ?? item.value;
    if (value === undefined || value === null || !Number.isFinite(Number(value)) || Number(value) < 0) return null;
    totalCents += Math.round(Number(value) * 100);
  }
  return totalCents / 100;
}

/** Reconcile only the provider's tax delta; do not add the website's 15% on top of its price. */
export function extensionTaxSnapshot(input: {
  taxSnapshot?: string | null;
  taxAmount: number;
  currentComponents?: HostawayPriceComponent[];
  extendedComponents?: HostawayPriceComponent[];
}): LodgingTaxSnapshot | null {
  if (!input.taxSnapshot) return null; // Preserve legacy operation semantics without a fabricated allocation.
  if (!parseLodgingTaxSnapshot(input.taxSnapshot, input.taxAmount)) {
    throw new Error("This reservation's tax detail needs owner reconciliation before extending the stay.");
  }
  const current = providerTaxTotal(input.currentComponents);
  const extended = providerTaxTotal(input.extendedComponents);
  if (current === null || extended === null) {
    throw new Error("Hostaway did not return explicit tax detail for both stays. Review the tax in Hostaway before extending this reservation.");
  }
  const revisedTax = Math.round((input.taxAmount + extended - current) * 100) / 100;
  if (revisedTax < 0) throw new Error("The extension changes an exemption or tax basis. Owner tax reconciliation is required before payment.");
  return createProviderTaxSnapshot(revisedTax, "Original recorded tax plus the Hostaway full-stay quote tax difference. The provider supplied no verified state/local allocation; original component evidence is retained in the extension ledger.");
}
