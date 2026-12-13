import TaxLineItems from "./TaxLineItems";

export interface RecordedBookingChargesProps {
  subtotal?: number | string | null;
  nightlyRate?: number | string;
  nights?: number;
  cleaningFee?: number | string;
  extraGuestFee?: number | string;
  discountAmount?: number | string | null;
  discountLabel?: string | null;
  addonsSnapshot?: unknown;
  customLineItems?: { label: string; amount: number }[];
  taxSnapshot: unknown;
  taxAmount: number | string;
  totalAmount?: number | string;
}

export function recordedAddonLines(raw: unknown): { name: string; price: number }[] {
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.filter(line => line && typeof line.name === "string" && Number.isFinite(Number(line.price)))
      .map(line => ({ name: line.name, price: Number(line.price) })) : [];
  } catch { return []; }
}

/** Recorded amounts only. A revised stay need not equal current nights × original rate. */
export default function RecordedBookingCharges(props: RecordedBookingChargesProps) {
  const subtotal = props.subtotal != null ? Number(props.subtotal) : Number(props.nightlyRate ?? 0) * (props.nights ?? 0);
  const addons = [...recordedAddonLines(props.addonsSnapshot), ...(props.customLineItems ?? []).map(item => ({ name: item.label, price: item.amount }))];
  const cleaning = Number(props.cleaningFee ?? 0);
  const extra = Number(props.extraGuestFee ?? 0);
  const discount = Number(props.discountAmount ?? 0);
  const other = props.totalAmount == null ? 0 : Math.round((Number(props.totalAmount) - subtotal - cleaning - extra - Number(props.taxAmount) + discount - addons.reduce((sum, item) => sum + item.price, 0)) * 100) / 100;
  const row = (label: string, amount: number, key: string) => <div key={key} className={`flex justify-between gap-4 ${amount < 0 ? "text-green-700" : "text-muted-foreground"}`}>
    <span>{label}</span><span className="shrink-0">{amount < 0 ? "−" : ""}${Math.abs(amount).toFixed(2)}</span>
  </div>;
  return <div className="space-y-2 text-sm" data-recorded-booking-charges>
    {row("Accommodation subtotal", subtotal, "room")}
    {row("Cleaning fee", cleaning, "cleaning")}
    {extra !== 0 && row("Extra guest fee", extra, "extra")}
    {addons.map((item, index) => row(item.name, item.price, `addon-${index}`))}
    {discount !== 0 && row(props.discountLabel || "Nightly discount", -discount, "discount")}
    {other !== 0 && row("Other recorded charges / credits (unitemized)", other, "other")}
    <TaxLineItems snapshot={props.taxSnapshot} total={props.taxAmount} />
  </div>;
}
