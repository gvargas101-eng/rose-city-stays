import { eq } from "drizzle-orm";
import { bookings } from "../drizzle/schema";
import { cancellationCompletions } from "../drizzle/cancellation-schema";
import { getDb } from "./db";

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Call under the canonical booking row lock when starting a competing side effect. */
export async function assertNoCancellationOperation(
  db: Database | Transaction,
  bookingId: number
) {
  const [operation] = await db
    .select({ id: cancellationCompletions.id })
    .from(cancellationCompletions)
    .where(eq(cancellationCompletions.bookingId, bookingId))
    .limit(1);
  if (operation)
    throw new Error(
      "A cancellation has been approved for this reservation. Resume its cancellation review instead of collecting payment, changing the stay or capturing its deposit."
    );
}

export async function withActiveBookingLock<T>(
  db: Database,
  bookingId: number,
  work: (tx: Transaction) => Promise<T>
): Promise<T> {
  return db.transaction(async tx => {
    const [booking] = await tx
      .select()
      .from(bookings)
      .where(eq(bookings.id, bookingId))
      .limit(1)
      .for("update");
    if (!booking || !["paid", "confirmed"].includes(booking.status))
      throw new Error("This reservation is not active.");
    await assertNoCancellationOperation(tx, bookingId);
    return work(tx);
  });
}
