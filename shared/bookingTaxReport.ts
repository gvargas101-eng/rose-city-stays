import { parseLodgingTaxSnapshot } from "./lodgingTax";

export interface BookingTaxReportRow {
  id?: number | string;
  propertyId?: string;
  bookingSource?: string;
  status?: string;
  createdAt?: Date | string | number;
  checkIn?: number | string;
  checkOut?: number | string;
  subtotal?: number | string;
  discountCodeAmount?: number | string | null;
  cleaningFee?: number | string;
  taxAmount?: number | string;
  taxSnapshot?: string | null;
  totalAmount?: number | string;
  paidAmount?: number | string | null;
}

function csvCell(value: unknown): string {
  let text = value === undefined || value === null ? "" : String(value);
  // Spreadsheet formula injection applies even to a quoted CSV field.
  if (/^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

function money(value: unknown): string {
  if (value === undefined || value === null || String(value).trim() === "") return "";
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toFixed(2) : "";
}

function date(value: unknown, full = false): string {
  if (value === undefined || value === null || value === "") return "";
  const parsed = value instanceof Date ? value : new Date(typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value as string | number);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, full ? 24 : 10) : "";
}

/** Reservation-priced taxes, NOT a tax-collected/remitted or refund-adjusted return. */
export function buildBookingTaxCsv(rows: BookingTaxReportRow[]): string {
  const header = [
    "Booking ID", "Property", "Booking source", "Reservation status", "Created UTC", "Check-in", "Check-out",
    "Room subtotal USD", "Nightly discount USD", "Cleaning fee USD", "Tax provenance",
    "Texas taxable base USD", "Texas rate", "Texas state HOT USD",
    "Tyler city taxable base USD", "Tyler city rate", "Tyler city HOT USD",
    "Tyler additional taxable base USD", "Tyler additional rate", "Tyler additional HOT USD",
    "Recorded tax total USD", "Unallocated tax USD", "Reservation total USD", "Recorded receipts USD",
    "Owner unpaid balance USD", "Reporting basis", "Tax override or provider note",
  ];
  const values = rows.map(row => {
    const tax = Number(row.taxAmount ?? 0);
    const snapshot = parseLodgingTaxSnapshot(row.taxSnapshot, tax);
    const standard = snapshot?.source === "calculated";
    const componentFields = ["tx_state_hot", "tyler_city_hot", "tyler_additional_hot"].flatMap(code => {
      const component = standard ? snapshot.components.find(item => item.code === code) : null;
      return component ? [money(component.taxableBase), component.rate ?? "", money(component.amount)] : ["", "", ""];
    });
    const allocated = standard && ["tx_state_hot", "tyler_city_hot", "tyler_additional_hot"].every(code => snapshot.components.some(item => item.code === code));
    const received = row.paidAmount == null ? null : Number(row.paidAmount);
    const total = Number(row.totalAmount);
    const ownerBalance = row.bookingSource === "owner" && received !== null && Number.isFinite(received) && Number.isFinite(total)
      ? money(Math.max(0, total - received)) : "";
    return [
      row.id, row.propertyId, row.bookingSource, row.status, date(row.createdAt, true), date(row.checkIn), date(row.checkOut),
      money(row.subtotal), money(row.discountCodeAmount), money(row.cleaningFee), snapshot?.source ?? "legacy_unallocated",
      ...componentFields, money(tax), allocated ? "" : money(tax), money(row.totalAmount), money(row.paidAmount), ownerBalance,
      "Reservation-priced tax; receipts/refunds/exemptions and filing period require reconciliation",
      snapshot?.note ?? "",
    ];
  });
  return "\uFEFF" + [header, ...values].map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
