import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';

export default async function pairTimes(input, ctx) {
  const dayType = input && typeof input.day_type === 'string' ? input.day_type : '';
  if (!dayType) {
    throw new EndpointError('Нужно указать day_type', { code: 'BAD_REQUEST' });
  }

  let effectiveType = dayType;
  let mondayShifted = true;

  if (dayType === 'monday') {
    const rows = await db.all(sql`
      SELECT group_name, pair_number, subject
      FROM schedule
      WHERE day_of_week = 'ПН'
    `);
    const groupsWithMonday = new Set();
    const groupsWithTalks = new Set();

    for (const row of rows) {
      const group = row.group_name || '';
      if (!/-\s*2/.test(group)) continue;
      groupsWithMonday.add(group);
      if (row.pair_number === 0) {
        const subject = (row.subject || '').toLowerCase();
        if (subject.includes('разговор') && subject.includes('важн')) {
          groupsWithTalks.add(group);
        }
      }
    }

    let mondayWithoutTalks = false;
    if (groupsWithMonday.size > 0) {
      let missing = 0;
      for (const group of groupsWithMonday) {
        if (!groupsWithTalks.has(group)) missing += 1;
      }
      mondayWithoutTalks = missing / groupsWithMonday.size >= 0.9;
    }

    mondayShifted = !mondayWithoutTalks;
    if (!mondayShifted) effectiveType = 'weekday';
  }

  const rows = await db.all(sql`
    SELECT pair_number, start_time, end_time
    FROM pair_times
    WHERE day_type = ${effectiveType}
    ORDER BY pair_number ASC
  `);

  const times = {};
  const seen = new Set();
  for (const row of rows) {
    const key = `${row.pair_number}|${row.start_time}|${row.end_time}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!times[row.pair_number]) times[row.pair_number] = [];
    times[row.pair_number].push({
      start: row.start_time,
      end: row.end_time,
    });
  }

  const result = {
    day_type: dayType,
    effective_day_type: effectiveType,
    times,
  };
  if (dayType === 'monday') result.monday_shifted = mondayShifted;
  return result;
}
