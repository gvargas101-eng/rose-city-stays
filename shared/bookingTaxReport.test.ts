import { describe, expect, it } from "vitest";
import { buildBookingTaxCsv } from "./bookingTaxReport";
import { calculateLodgingTax, createCustomTaxSnapshot } from "./lodgingTax";

function cells(csv: string, index = 1) {
  return csv.replace(/^\uFEFF/, "").split("\r\n")[index].slice(1, -1).split('\",\"');
}

describe("booking tax reporting", () => {
  it("exports each recorded component with its base, not an aggregate allocation guess", () => {
    const snapshot = calculateLodgingTax({ nightlySubtotal: 100, cleaningFee: 20 });
    const csv = buildBookingTaxCsv([{ id: 1, propertyId: "alamo-house", taxAmount: snapshot.total, taxSnapshot: JSON.stringify(snapshot), totalAmount: 138 }]);
    expect(cells(csv).slice(11, 20)).toEqual(["120.00", "0.06", "7.20", "120.00", "0.07", "8.40", "120.00", "0.02", "2.40"]);
    expect(cells(csv).slice(20, 23)).toEqual(["18.00", "", "138.00"]);
    expect(csv).toContain("Reservation-priced tax");
  });
  it("leaves jurisdiction fields blank for legacy/custom/provider tax", () => {
    for (const taxSnapshot of [null, JSON.stringify(createCustomTaxSnapshot(9))]) {
      const row = cells(buildBookingTaxCsv([{ taxAmount: "9.00", taxSnapshot }]));
      expect(row.slice(11, 20)).toEqual(Array(9).fill(""));
      expect(row[21]).toBe("9.00");
    }
  });
  it("does not treat a confirmed owner reservation as fully paid", () => {
    const row = cells(buildBookingTaxCsv([{ bookingSource: "owner", status: "confirmed", totalAmount: "115.00", paidAmount: "25.00", taxAmount: 15 }]));
    expect(row[23]).toBe("25.00");
    expect(row[24]).toBe("90.00");
  });
  it("keeps unknown receipts blank rather than inventing collected tax", () => {
    const row = cells(buildBookingTaxCsv([{ status: "confirmed", totalAmount: 115, taxAmount: 15 }]));
    expect(row[23]).toBe("");
    expect(row[24]).toBe("");
  });
  it("escapes spreadsheet formulas, quotes, and guest-controlled text", () => {
    const csv = buildBookingTaxCsv([{ propertyId: '=HYPERLINK("bad")' }]);
    expect(csv).toContain('\"\'=HYPERLINK(\"\"bad\"\")\"');
  });
  it("exports only the supplied records and never private identity/secret fields", () => {
    const csv = buildBookingTaxCsv([{ id: 2, taxAmount: 0, ...{ guestIdUrl: "private-id-document", secret: "secret-value" } }]);
    expect(csv.split("\r\n")).toHaveLength(3);
    expect(csv).not.toMatch(/private-id-document|secret-value/);
  });
});
