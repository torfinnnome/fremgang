import { db } from '../database';
import { promisify } from 'util';

// Typed promisified helpers
const all = promisify(db.all.bind(db)) as (
  sql: string,
  params?: any[]
) => Promise<{ id: number; timestamp: string }[]>;

const run = (sql: string, params?: any[]) =>
  new Promise<void>((resolve, reject) => {
    db.run(sql, params ?? [], function (err) {
      if (err) reject(err);
      else resolve();
    });
  });

const close = promisify(db.close.bind(db));

// Convert UTC timestamp to local ISO-like with 'T' separator (no timezone suffix),
// so JS Date parses it as local time across all browsers (incl. Safari).
function convertUtcToLocal(utcTimestamp: string): string {
  // Already-migrated local format with space separator: normalize to 'T'
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(utcTimestamp)) {
    return utcTimestamp.replace(' ', 'T');
  }
  const date = new Date(utcTimestamp);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

(async () => {
  try {
    const rows = await all("SELECT id, timestamp FROM events");
    // Migrate UTC timestamps (end with 'Z') and legacy space-separated local timestamps
    const updates = rows.filter((r) => {
      const t = r.timestamp;
      return t.endsWith('Z') || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t);
    });

    if (updates.length === 0) {
      console.log("No UTC timestamps found. Nothing to update.");
      return;
    }

    console.log(`Updating ${updates.length} rows...`);

    // Start a transaction
    await run("BEGIN TRANSACTION");

    for (const row of updates) {
      const localTimestamp = convertUtcToLocal(row.timestamp);
      await run("UPDATE events SET timestamp = ? WHERE id = ?", [localTimestamp, row.id]);
    }

    // Commit when done
    await run("COMMIT");

    console.log(`Updated ${updates.length} timestamps successfully.`);
  } catch (err) {
    console.error("Error during migration:", err);
    try {
      await run("ROLLBACK");
      console.log("Rolled back transaction due to error.");
    } catch (rollbackErr) {
      console.error("Error rolling back transaction:", rollbackErr);
    }
  } finally {
    await close();
    console.log("Database connection closed.");
  }
})();

