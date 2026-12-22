import { db } from 'sdk';
import { sql } from 'sdk/db';

export default async function teacherSpecialties(input, ctx) {
  const rows = await db.all(sql`
    SELECT DISTINCT specialty
    FROM teachers
    ORDER BY specialty ASC
  `);

  return { specialties: rows.map((row) => row.specialty) };
}
