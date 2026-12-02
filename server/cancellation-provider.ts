import { getAccessToken } from "./hostaway-auth";
import { isHostawayReservationCancelled } from "../shared/bookingCancellation";

const base = "https://api.hostaway.com/v1";
function safeId(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id))
    throw new Error("Invalid provider reservation identifier");
  return encodeURIComponent(id);
}

export async function readCancellationReservation(
  id: string
): Promise<Record<string, any>> {
  const token = await getAccessToken();
  const response = await fetch(
    `${base}/reservations/${safeId(id)}?includePayments=1`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!response.ok)
    throw new Error("Unable to verify the original Hostaway reservation.");
  const body = await response.json();
  const row = body.result;
  if (body.status === "fail" || !row || String(row.id) !== id)
    throw new Error("Hostaway returned an unverified reservation.");
  return row;
}

export async function readCancellationCharges(
  id: string
): Promise<Record<string, any>[]> {
  const token = await getAccessToken();
  const rows: Record<string, any>[] = [];
  for (let offset = 0; offset < 2000; offset += 500) {
    const response = await fetch(
      `${base}/guestPayments/charges?reservationId=${safeId(id)}&limit=500&offset=${offset}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "Cache-Control": "no-cache",
        },
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!response.ok)
      throw new Error("Outstanding Hostaway charges could not be verified.");
    const body = await response.json();
    if (body.status === "fail" || !Array.isArray(body.result))
      throw new Error("Hostaway payment history is unavailable.");
    if (body.result.some((row: any) => String(row.reservationId) !== id))
      throw new Error("Hostaway returned charges for a different reservation.");
    rows.push(...body.result);
    if (body.result.length < 500) return rows;
  }
  throw new Error(
    "Hostaway payment history exceeds the safe verification limit."
  );
}

/** Any uncertain transport outcome is recovered by GET before a later cancellation retry. */
export async function cancelRequestedReservation(
  id: string
): Promise<Record<string, any>> {
  const before = await readCancellationReservation(id);
  if (isHostawayReservationCancelled(before)) return before;
  const token = await getAccessToken();
  try {
    await fetch(`${base}/reservations/${safeId(id)}/statuses/cancelled`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ cancelledBy: "guest" }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    /* Readback is authoritative even if the PUT response was lost. */
  }
  const after = await readCancellationReservation(id);
  if (!isHostawayReservationCancelled(after))
    throw new Error(
      "Hostaway has not confirmed cancellation. No refund or cancellation email was started. Retry to check its status."
    );
  return after;
}

export function outstandingCancellationCharges(
  charges: Record<string, any>[]
): string[] {
  const terminal = new Set([
    "cancelled",
    "canceled",
    "holdCancelled",
    "holdReleased",
  ]);
  return charges
    .filter(charge => {
      if (terminal.has(String(charge.status))) return false;
      if (charge.type === "refund")
        return !["paid", "refunded"].includes(String(charge.status));
      if (charge.type === "preAuth") return true;
      if (charge.type === "charge")
        return !["paid"].includes(String(charge.status));
      return true;
    })
    .map(
      charge =>
        `${String(charge.type ?? "Unknown payment")} #${String(charge.id)}: ${String(charge.status ?? "unknown")}`
    );
}
