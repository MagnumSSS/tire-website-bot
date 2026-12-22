import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';

export default async function combinedClasses(input, ctx) {
  const subject = input && input.subject ? String(input.subject) : '';
  const room = input && input.room ? String(input.room) : '';
  const dayWeek = input && input.day_week ? String(input.day_week) : '';
  const pairNum = input && input.pair_num != null && input.pair_num !== '' ? input.pair_num : null;

  if (!subject && !room) {
    throw new EndpointError('Нужно указать хотя бы предмет или кабинет', {
      code: 'BAD_REQUEST',
    });
  }
  if (!dayWeek) {
    throw new EndpointError('Нужно указать day_week', { code: 'BAD_REQUEST' });
  }

  const rows = await db.all(sql`
    SELECT group_name, day_of_week, pair_number, subject, room
    FROM schedule
    WHERE day_of_week = ${dayWeek}
      ${subject ? sql`AND subject LIKE ${`%${subject}%`}` : sql``}
      ${room ? sql`AND room LIKE ${`%${room}%`}` : sql``}
      ${pairNum !== null ? sql`AND pair_number = ${pairNum}` : sql``}
    ORDER BY group_name, day_of_week, pair_number
  `);

  return {
    query: subject || room,
    groups: rows,
  };
}
