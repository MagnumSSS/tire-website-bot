import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';

export default async function teachers(input, ctx) {
  const specialty = input && typeof input.specialty === 'string' ? input.specialty : '';
  if (!specialty) {
    throw new EndpointError('Нужно указать specialty', { code: 'BAD_REQUEST' });
  }
  const subject = input && typeof input.subject === 'string' && input.subject
    ? input.subject
    : null;

  const rows = subject
    ? await db.all(sql`
        SELECT specialty, subject, teacher_name, position
        FROM teachers
        WHERE specialty = ${specialty} AND subject = ${subject}
        ORDER BY teacher_name ASC
      `)
    : await db.all(sql`
        SELECT specialty, subject, teacher_name, position
        FROM teachers
        WHERE specialty = ${specialty}
        ORDER BY subject ASC, teacher_name ASC
      `);

  return {
    specialty,
    subject,
    count: rows.length,
    teachers: rows,
  };
}
