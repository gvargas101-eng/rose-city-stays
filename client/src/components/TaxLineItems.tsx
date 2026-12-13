import { getLodgingTaxLines, parseLodgingTaxSnapshot } from "@shared/lodgingTax";

export interface TaxLineItemsProps {
  snapshot: unknown;
  total: number | string;
  className?: string;
  rowClassName?: string;
}

/** Never infer an allocation or a rate from a historical aggregate amount. */
export default function TaxLineItems({ snapshot, total, className = "space-y-1", rowClassName = "flex justify-between gap-4 text-muted-foreground" }: TaxLineItemsProps) {
  const recorded = parseLodgingTaxSnapshot(snapshot, total);
  return (
    <div className={className} data-tax-source={recorded?.source ?? "recorded_unallocated"}>
      {getLodgingTaxLines(snapshot, total).map((line, index) => (
        <div key={`${line.code}-${index}`} className={rowClassName}>
          <span title={line.taxableBase == null ? undefined : `Taxable lodging: $${line.taxableBase.toFixed(2)}`}>
            {line.label}{line.rate == null ? "" : ` (${Number((line.rate * 100).toFixed(4))}%)`}
          </span>
          <span className="shrink-0">${line.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        </div>
      ))}
      {recorded?.note && <p className="text-xs text-muted-foreground">{recorded.note}</p>}
    </div>
  );
}

export function ReservationTaxReference({ snapshot, total }: Pick<TaxLineItemsProps, "snapshot" | "total">) {
  return <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-2 text-sm" data-reservation-tax-reference>
    <p className="text-xs text-muted-foreground">Original reservation taxes — reference only. Already included in the reservation total; not added again to this balance payment.</p>
    <TaxLineItems snapshot={snapshot} total={total} />
  </div>;
}

/** Support the balance API's recorded reservation fields, including its earlier original* aliases. */
export function getReservationTaxReference(record: {
  reservationTaxSnapshot?: unknown;
  reservationTaxAmount?: number | string | null;
  originalTaxSnapshot?: unknown;
  originalTaxAmount?: number | string | null;
}) {
  return { snapshot: record.reservationTaxSnapshot ?? record.originalTaxSnapshot ?? null,
    total: record.reservationTaxAmount ?? record.originalTaxAmount ?? 0 };
}
