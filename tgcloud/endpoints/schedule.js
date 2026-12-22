import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';

export default async function schedule(input, ctx) {
  const group = input && typeof input.group === 'string' ? input.group : '';
  const day = input && typeof input.day === 'string' ? input.day : '';
  if (!group || !day) {
    throw new EndpointError('Нужно указать group и day', { code: 'BAD_REQUEST' });
  }

  const rows = await db.all(sql`
    SELECT pair_number AS pair, subject, room
    FROM schedule
    WHERE group_name = ${group} AND day_of_week = ${day}
    ORDER BY pair_number ASC
  `);

  if (rows.length === 0) {
    throw new EndpointError(`Расписание для ${group} на ${day} не найдено`, {
      code: 'NOT_FOUND',
    });
  }

  return {
    group,
    day,
    lessons: rows,
  };
}
