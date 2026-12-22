import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';
import { getChangedDays } from '../lib/schedule.js';

export default async function scheduleWeek(input, ctx) {
  const group = input && typeof input.group === 'string' ? input.group : '';
  if (!group) {
    throw new EndpointError('Нужно указать group', { code: 'BAD_REQUEST' });
  }

  const rows = await db.all(sql`
    SELECT day_of_week, pair_number AS pair, subject, room
    FROM schedule
    WHERE group_name = ${group}
    ORDER BY pair_number ASC
  `);
  const changedDays = await getChangedDays(group);

  const days = { 'ПН': [], 'ВТ': [], 'СР': [], 'ЧТ': [], 'ПТ': [], 'СБ': [] };
  for (const row of rows) {
    if (!days[row.day_of_week]) continue;
    days[row.day_of_week].push({
      pair: row.pair,
      subject: row.subject,
      room: row.room,
    });
  }

  return {
    group,
    days,
    changed_days: changedDays,
  };
}
