import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';
import { formatNovosibirsk } from '../lib/time.js';

export default async function scheduleSnapshot(input, ctx) {
  const group = input && typeof input.group === 'string' ? input.group : '';
  const day = input && typeof input.day === 'string' ? input.day : '';
  if (!group || !day) {
    throw new EndpointError('Нужно указать group и day', { code: 'BAD_REQUEST' });
  }

  const meta = await db.get(sql`
    SELECT captured_at
    FROM schedule_snapshot_meta
    WHERE group_name = ${group} AND day_of_week = ${day}
  `);
  if (!meta) {
    throw new EndpointError('Снапшот не найден', { code: 'NOT_FOUND' });
  }

  const rows = await db.all(sql`
    SELECT pair_number AS pair, subject, room
    FROM schedule_snapshot
    WHERE group_name = ${group} AND day_of_week = ${day}
    ORDER BY pair_number ASC
  `);

  return {
    group,
    day,
    captured_at: formatNovosibirsk(meta.captured_at),
    lessons: rows,
  };
}
