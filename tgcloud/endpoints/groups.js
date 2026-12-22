import { db } from 'sdk';
import { sql } from 'sdk/db';

export default async function groups(input, ctx) {
  const rows = await db.all(sql`
    SELECT group_name
    FROM groups
    ORDER BY group_name ASC
  `);
  return { groups: rows.map((row) => row.group_name) };
}
