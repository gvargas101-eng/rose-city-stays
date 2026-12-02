import fs from "node:fs/promises";
import mysql from "mysql2/promise";

// Legacy production schema has previously reviewed, directly applied migrations.
// Do not replay historical CREATE TABLE statements against the shared database.
const sql = await fs.readFile(
  new URL("../drizzle/0032_careful_hydra.sql", import.meta.url),
  "utf8"
);
if (
  !/^CREATE TABLE `cancellation_completions`\s*\(/.test(sql.trim()) ||
  /\b(DROP|ALTER|DELETE|UPDATE|INSERT)\b/i.test(sql)
) {
  throw new Error(
    "Expected only the reviewed additive cancellation ledger CREATE TABLE."
  );
}
const expected = [
  ...sql.matchAll(/^\s*`([^`]+)`\s+(?:int|bigint|varchar|text)/gm),
].map(match => match[1]);
const db = await mysql.createConnection(process.env.DATABASE_URL!);
try {
  const [tables] = await db.query<mysql.RowDataPacket[]>("SHOW TABLES LIKE ?", [
    "cancellation_completions",
  ]);
  if (!tables.length) await db.query(sql);
  const [columns] = await db.query<mysql.RowDataPacket[]>(
    "SHOW COLUMNS FROM `cancellation_completions`"
  );
  const actual = new Set(columns.map(row => String(row.Field)));
  if (
    actual.size !== expected.length ||
    expected.some(name => !actual.has(name))
  )
    throw new Error(
      "Cancellation ledger columns do not match the reviewed schema."
    );
  const [indexes] = await db.query<mysql.RowDataPacket[]>(
    "SHOW INDEX FROM `cancellation_completions`"
  );
  for (const name of ["bookingId", "requestId"]) {
    if (
      !indexes.some(
        row => row.Column_name === name && Number(row.Non_unique) === 0
      )
    )
      throw new Error(`Missing unique ${name} guard`);
  }
  const [count] = await db.query<mysql.RowDataPacket[]>(
    "SELECT COUNT(*) AS total FROM `cancellation_completions`"
  );
  console.log(
    `Cancellation ledger verified: ${expected.length} columns, unique booking/request guards, ${count[0].total} operation records. No bookings or provider records modified.`
  );
} finally {
  await db.end();
}
