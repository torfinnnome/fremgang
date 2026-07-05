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

// Convert any legacy timestamp to ISO 8601 UTC (e.g. "2026-07-05T14:30:00.000Z").
// Rows already in ISO 8601 (ending in 'Z' or carrying an offset) are left unchanged.
// Legacy "YYYY-MM-DD HH:mm:ss" (space-separated, local) is parsed as local and
// converted to UTC via toISOString().
function toIso8601Utc(timestamp: string): string | null {
  // Already ISO 8601 with timezone: keep as-is.
  if (/[zZ]$/.test(timestamp) || /[+-]\d{2}:?\d{2}$/.test(timestamp)) {
    return null;
  }
  // Legacy space-separated local: normalize to ISO 8601 UTC.
  const normalized = timestamp.includes(' ') ? timestamp.replace(' ', 'T') : timestamp;
  const date = new Date(normalized);
  if (isNaN(date.getTime())) return null;
  return date.toISOString();
}

(async () => {
  try {
    const rows = await all("SELECT id, timestamp FROM events");
    // Only migrate rows not already in ISO 8601 (i.e. legacy space-separated local).
    const updates: { id: number; timestamp: string }[] = [];
    for (const r of rows) {
      const converted = toIso8601Utc(r.timestamp);
      if (converted) updates.push({ id: r.id, timestamp: converted });
    }

    if (updates.length === 0) {
      console.log("No legacy timestamps found. Nothing to update.");
      return;
    }

    console.log(`Updating ${updates.length} rows to ISO 8601 UTC...`);

    // Start a transaction
    await run("BEGIN TRANSACTION");

    for (const row of updates) {
      await run("UPDATE events SET timestamp = ? WHERE id = ?", [row.timestamp, row.id]);
    }

    // Commit when done
    await run("COMMIT");

    console.log(`Updated ${updates.length} timestamps to ISO 8601 UTC successfully.`);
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

