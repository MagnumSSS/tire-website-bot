import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';

function parseSort(input) {
  if (input && typeof input.subject === 'string' && input.subject) {
    return { mode: 'subject', subject: input.subject };
  }
  const sortBy = input && typeof input.sort_by === 'string' && input.sort_by
    ? input.sort_by
    : 'number';
  if (sortBy === 'number' || sortBy === 'subject') {
    return { mode: 'sort', sortBy };
  }
  throw new EndpointError('Нужно указать хотя бы сортировку или сам предмет', {
    code: 'BAD_REQUEST',
  });
}

export default async function distanceRaw(input, ctx) {
  const options = parseSort(input);
  let rows;

  if (options.mode === 'subject') {
    rows = await db.all(sql`
      SELECT subject, room_number
      FROM distance_cabinets_raw
      WHERE subject = ${options.subject}
    `);
  } else if (options.sortBy === 'number') {
    rows = await db.all(sql`
      SELECT subject, room_number
      FROM distance_cabinets_raw
      ORDER BY CAST(room_number AS INTEGER) ASC
    `);
  } else {
    rows = await db.all(sql`
      SELECT subject, room_number
      FROM distance_cabinets_raw
      ORDER BY subject ASC
    `);
  }

  const map = {};
  for (const row of rows) {
    map[row.subject] = row.room_number;
  }

  return { map };
}
