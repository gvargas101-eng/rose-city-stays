import fs from "node:fs/promises";
import mysql from "mysql2/promise";

// Shared development/production database: never replay the historical migrations.
const apply = process.argv.includes("--apply");
const sql = await fs.readFile(new URL("../drizzle/0033_lodging_tax_snapshots.sql", import.meta.url), "utf8");
const expected: Record<string, string[]> = {
  bookings: ["taxSnapshot"],
  manual_booking_links: ["taxSnapshot"],
  booking_extensions: ["taxSnapshotBefore", "taxSnapshotAfter"],
  booking_changes: ["taxSnapshotBefore", "taxSnapshotAfter"],
};
const statements = sql.split(/;\s*(?:--> statement-breakpoint\s*)?/).map(value => value.trim()
  .replace(/ ADD `/g, " ADD COLUMN `")
  .replace(/ text$/i, " text NULL")).filter(Boolean);
const reviewed = Object.entries(expected).flatMap(([table, fields]) => fields.map(field => `ALTER TABLE \`${table}\` ADD COLUMN \`${field}\` text NULL`));
if (statements.length !== reviewed.length || statements.some(statement => !reviewed.includes(statement))) {
  throw new Error("Migration must contain exactly the six reviewed nullable text-column additions.");
}
const db = await mysql.createConnection(process.env.DATABASE_URL!);
try {
  let added = 0;
  for (const [table, fields] of Object.entries(expected)) {
    const [columns] = await db.query<mysql.RowDataPacket[]>(`SHOW COLUMNS FROM \`${table}\``);
    for (const field of fields) {
      let column = columns.find(item => item.Field === field);
      if (!column && apply) {
        await db.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${field}\` text NULL`);
        added++;
        const [verified] = await db.query<mysql.RowDataPacket[]>(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [field]);
        column = verified[0];
      }
      if (column && (String(column.Type).toLowerCase() !== "text" || column.Null !== "YES" || column.Default !== null)) {
        throw new Error(`${table}.${field} differs from the reviewed nullable text schema.`);
      }
      console.log(`${table}.${field}: ${column ? "verified nullable text" : "missing; dry-run only"}`);
    }
  }
  const [setting] = await db.query<mysql.RowDataPacket[]>("SELECT `value` FROM `site_settings` WHERE `key` = ? LIMIT 1", ["taxRate"]);
  console.log(`Legacy shared taxRate remains ${setting[0]?.value ?? "unset"}. ${added} columns added; no booking/link amounts or tax settings changed.`);
} finally {
  await db.end();
}
