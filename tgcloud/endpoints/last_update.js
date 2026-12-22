import { db } from 'sdk';
import { sql } from 'sdk/db';
import { formatNovosibirsk } from '../lib/time.js';

export default async function lastUpdate(input, ctx) {
  const row = await db.get(sql`
    SELECT start_time, end_time
    FROM parser_runs
    WHERE status = 'success'
    ORDER BY id DESC
    LIMIT 1
  `);

  if (!row) {
    return { message: 'Расписание еще не обновлялось' };
  }

  const startLocal = formatNovosibirsk(row.start_time);
  const endLocal = formatNovosibirsk(row.end_time);
  const startTime = formatNovosibirsk(row.start_time, 'time');
  const endTime = formatNovosibirsk(row.end_time, 'time');

  return {
    updated_between: `${startTime} - ${endTime}`,
    start_time: startLocal,
    end_time: endLocal,
  };
}
