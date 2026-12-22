import { db, tasks } from 'sdk';
import { sql } from 'sdk/db';
import { clearStaging, ensurePairTimes } from '../lib/schedule.js';

export default async function parseSchedule(input, ctx) {
  await ensurePairTimes();
  await clearStaging();

  const result = await db.run(sql`
    INSERT INTO parser_runs (start_time, status)
    VALUES (CURRENT_TIMESTAMP, 'running')
  `);
  const runId = result.lastInsertRowid;
  console.log(`parseSchedule: created run ${runId}`);

  await tasks.enqueue('parsePage', { runId, page: 1 });
}
