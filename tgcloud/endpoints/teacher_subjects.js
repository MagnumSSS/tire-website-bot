import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';

export default async function teacherSubjects(input, ctx) {
  const specialty = input && typeof input.specialty === 'string' ? input.specialty : '';
  if (!specialty) {
    throw new EndpointError('Нужно указать specialty', { code: 'BAD_REQUEST' });
  }

  const rows = await db.all(sql`
    SELECT DISTINCT subject
    FROM teachers
    WHERE specialty = ${specialty}
    ORDER BY subject ASC
  `);

  return {
    specialty,
    subjects: rows.map((row) => row.subject),
  };
}
