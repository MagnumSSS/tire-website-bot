import { db } from 'sdk';
import { sql } from 'sdk/db';

export const WEEK_DAYS = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ'];

// Те же интервалы, что заливались add_time.py.
export const DEFAULT_PAIR_TIMES = [
  { dayType: 'weekday', pairNumber: 1, startTime: '08:30', endTime: '09:15' },
  { dayType: 'weekday', pairNumber: 1, startTime: '09:20', endTime: '10:05' },
  { dayType: 'weekday', pairNumber: 2, startTime: '10:20', endTime: '11:05' },
  { dayType: 'weekday', pairNumber: 2, startTime: '11:10', endTime: '11:55' },
  { dayType: 'weekday', pairNumber: 3, startTime: '12:25', endTime: '13:10' },
  { dayType: 'weekday', pairNumber: 3, startTime: '13:15', endTime: '14:00' },
  { dayType: 'weekday', pairNumber: 4, startTime: '14:30', endTime: '15:15' },
  { dayType: 'weekday', pairNumber: 4, startTime: '15:20', endTime: '16:05' },
  { dayType: 'weekday', pairNumber: 5, startTime: '16:15', endTime: '17:00' },
  { dayType: 'weekday', pairNumber: 5, startTime: '17:05', endTime: '17:50' },
  { dayType: 'weekday', pairNumber: 6, startTime: '18:00', endTime: '18:45' },
  { dayType: 'weekday', pairNumber: 6, startTime: '18:50', endTime: '19:35' },

  { dayType: 'monday', pairNumber: 0, startTime: '08:30', endTime: '09:15' },
  { dayType: 'monday', pairNumber: 1, startTime: '09:20', endTime: '10:05' },
  { dayType: 'monday', pairNumber: 1, startTime: '10:10', endTime: '10:55' },
  { dayType: 'monday', pairNumber: 2, startTime: '11:15', endTime: '12:00' },
  { dayType: 'monday', pairNumber: 2, startTime: '12:05', endTime: '12:50' },
  { dayType: 'monday', pairNumber: 3, startTime: '13:20', endTime: '14:05' },
  { dayType: 'monday', pairNumber: 3, startTime: '14:10', endTime: '14:55' },
  { dayType: 'monday', pairNumber: 4, startTime: '15:15', endTime: '16:00' },
  { dayType: 'monday', pairNumber: 4, startTime: '16:05', endTime: '16:50' },
  { dayType: 'monday', pairNumber: 5, startTime: '17:00', endTime: '17:45' },
  { dayType: 'monday', pairNumber: 5, startTime: '17:50', endTime: '18:35' },
  { dayType: 'monday', pairNumber: 6, startTime: '18:45', endTime: '19:30' },
  { dayType: 'monday', pairNumber: 6, startTime: '19:35', endTime: '20:20' },

  { dayType: 'saturday', pairNumber: 1, startTime: '08:30', endTime: '09:15' },
  { dayType: 'saturday', pairNumber: 1, startTime: '09:20', endTime: '10:05' },
  { dayType: 'saturday', pairNumber: 2, startTime: '10:20', endTime: '11:05' },
  { dayType: 'saturday', pairNumber: 2, startTime: '11:10', endTime: '11:55' },
  { dayType: 'saturday', pairNumber: 3, startTime: '12:05', endTime: '12:50' },
  { dayType: 'saturday', pairNumber: 3, startTime: '12:55', endTime: '13:40' },
  { dayType: 'saturday', pairNumber: 4, startTime: '13:50', endTime: '14:35' },
  { dayType: 'saturday', pairNumber: 4, startTime: '14:40', endTime: '15:25' },
  { dayType: 'saturday', pairNumber: 5, startTime: '15:35', endTime: '16:20' },
  { dayType: 'saturday', pairNumber: 5, startTime: '16:25', endTime: '17:10' },
  { dayType: 'saturday', pairNumber: 6, startTime: '17:20', endTime: '18:05' },
  { dayType: 'saturday', pairNumber: 6, startTime: '18:10', endTime: '18:55' },
];

export async function ensurePairTimes() {
  const row = await db.get(sql`SELECT COUNT(*) AS count FROM pair_times`);
  if (row && Number(row.count) > 0) return;

  for (const slot of DEFAULT_PAIR_TIMES) {
    await db.run(sql`
      INSERT OR IGNORE INTO pair_times (day_type, pair_number, start_time, end_time)
      VALUES (${slot.dayType}, ${slot.pairNumber}, ${slot.startTime}, ${slot.endTime})
    `);
  }
}

export async function clearStaging() {
  await db.run(sql`DELETE FROM schedule_staging`);
}

export async function markRunError(runId, error) {
  console.error(`parse run ${runId} failed:`, error);
  if (!runId) return;
  try {
    await db.run(sql`
      UPDATE parser_runs
      SET end_time = CURRENT_TIMESTAMP, status = 'error'
      WHERE id = ${runId}
    `);
  } catch (updateError) {
    console.error('failed to mark parser run as error:', updateError);
  }
}

/**
 * Пары (группа, день), где staging отличается от текущего schedule в любую сторону.
 */
export async function getChangedPairs() {
  const rows = await db.all(sql`
    SELECT group_name, day_of_week FROM (
      SELECT group_name, day_of_week, pair_number, subject, room
      FROM schedule
      EXCEPT
      SELECT group_name, day_of_week, pair_number, subject, room
      FROM schedule_staging
    )
    UNION
    SELECT group_name, day_of_week FROM (
      SELECT group_name, day_of_week, pair_number, subject, room
      FROM schedule_staging
      EXCEPT
      SELECT group_name, day_of_week, pair_number, subject, room
      FROM schedule
    )
    ORDER BY group_name, day_of_week
  `);
  return rows.map((row) => [row.group_name, row.day_of_week]);
}

function pairRowKey(row) {
  return JSON.stringify([
    row.day_of_week,
    row.pair_number,
    row.subject == null ? null : row.subject,
    row.room == null ? null : row.room,
  ]);
}

async function fetchDayRows(table, groupName, day) {
  if (table === 'schedule_snapshot') {
    return db.all(sql`
      SELECT day_of_week, pair_number, subject, room
      FROM schedule_snapshot
      WHERE group_name = ${groupName}
    `);
  }
  return db.all(sql`
    SELECT day_of_week, pair_number, subject, room
    FROM schedule
    WHERE group_name = ${groupName}
  `);
}

/**
 * Дни группы, где есть сохранённый снапшот и текущее расписание отличается от него.
 */
export async function getChangedDays(groupName) {
  const metaRows = await db.all(sql`
    SELECT day_of_week
    FROM schedule_snapshot_meta
    WHERE group_name = ${groupName}
  `);
  const metaDays = new Set(metaRows.map((row) => row.day_of_week));
  if (metaDays.size === 0) return [];

  const currentRows = await fetchDayRows('schedule', groupName);
  const snapshotRows = await fetchDayRows('schedule_snapshot', groupName);
  const currentKeys = new Set(currentRows.map(pairRowKey));
  const snapshotKeys = new Set(snapshotRows.map(pairRowKey));

  const diffDays = new Set();
  for (const key of currentKeys) {
    if (!snapshotKeys.has(key)) diffDays.add(JSON.parse(key)[0]);
  }
  for (const key of snapshotKeys) {
    if (!currentKeys.has(key)) diffDays.add(JSON.parse(key)[0]);
  }

  return WEEK_DAYS.filter((day) => metaDays.has(day) && diffDays.has(day));
}

export async function hasDayChanges(groupName, day) {
  const meta = await db.get(sql`
    SELECT 1 AS found
    FROM schedule_snapshot_meta
    WHERE group_name = ${groupName} AND day_of_week = ${day}
  `);
  if (!meta) return false;

  const currentRows = await db.all(sql`
    SELECT pair_number, subject, room
    FROM schedule
    WHERE group_name = ${groupName} AND day_of_week = ${day}
  `);
  const snapshotRows = await db.all(sql`
    SELECT pair_number, subject, room
    FROM schedule_snapshot
    WHERE group_name = ${groupName} AND day_of_week = ${day}
  `);

  const currentKeys = new Set(
    currentRows.map((row) =>
      JSON.stringify([
        row.pair_number,
        row.subject == null ? null : row.subject,
        row.room == null ? null : row.room,
      ]),
    ),
  );
  const snapshotKeys = new Set(
    snapshotRows.map((row) =>
      JSON.stringify([
        row.pair_number,
        row.subject == null ? null : row.subject,
        row.room == null ? null : row.room,
      ]),
    ),
  );

  if (currentKeys.size !== snapshotKeys.size) return true;
  for (const key of currentKeys) {
    if (!snapshotKeys.has(key)) return true;
  }
  return false;
}

/**
 * Атомарно: сохраняет старую версию изменившихся дней в снапшот,
 * подменяет schedule данными staging и завершает parser_runs.
 */
export async function applyNewSchedule(runId) {
  const stagingCount = await db.get(sql`SELECT COUNT(*) AS count FROM schedule_staging`);
  if (!stagingCount || Number(stagingCount.count) === 0) {
    throw new Error('Новое расписание пустое — текущее оставляем без изменений');
  }

  const changedPairs = await getChangedPairs();

  // Сначала сохраняем старую версию изменившихся дней. Операции идемпотентны:
  // если выполнение прервётся до подмены schedule, следующий запуск повторит их.
  for (const [groupName, dayOfWeek] of changedPairs) {
    const oldRow = await db.get(sql`
      SELECT COUNT(*) AS count
      FROM schedule
      WHERE group_name = ${groupName} AND day_of_week = ${dayOfWeek}
    `);
    const oldCount = Number(oldRow ? oldRow.count : 0);

    const meta = await db.get(sql`
      SELECT 1 AS found
      FROM schedule_snapshot_meta
      WHERE group_name = ${groupName} AND day_of_week = ${dayOfWeek}
    `);

    // День появился впервые — прошлой версии нет, сохранять нечего.
    if (oldCount === 0 && !meta) continue;

    await db.run(sql`
      INSERT OR REPLACE INTO schedule_snapshot (group_name, pair_number, day_of_week, subject, room)
      SELECT group_name, pair_number, day_of_week, subject, room
      FROM schedule
      WHERE group_name = ${groupName} AND day_of_week = ${dayOfWeek}
    `);
    await db.run(sql`
      DELETE FROM schedule_snapshot
      WHERE group_name = ${groupName} AND day_of_week = ${dayOfWeek}
        AND pair_number NOT IN (
          SELECT pair_number
          FROM schedule
          WHERE group_name = ${groupName} AND day_of_week = ${dayOfWeek}
        )
    `);
    await db.run(sql`
      INSERT OR REPLACE INTO schedule_snapshot_meta
        (group_name, day_of_week, captured_at, run_id)
      VALUES (${groupName}, ${dayOfWeek}, CURRENT_TIMESTAMP, ${runId})
    `);
  }

  // Подменяем только изменившиеся/новые строки и затем убираем пары, которых
  // больше нет в новом расписании. Так schedule не бывает пустым даже при сбое.
  await db.run(sql`
    INSERT OR REPLACE INTO schedule (run_id, group_name, pair_number, day_of_week, subject, room)
    SELECT run_id, group_name, pair_number, day_of_week, subject, room
    FROM schedule_staging
  `);
  await db.run(sql`
    DELETE FROM schedule
    WHERE NOT EXISTS (
      SELECT 1
      FROM schedule_staging st
      WHERE st.group_name = schedule.group_name
        AND st.day_of_week = schedule.day_of_week
        AND st.pair_number = schedule.pair_number
    )
  `);
  await db.run(sql`
    UPDATE parser_runs
    SET end_time = CURRENT_TIMESTAMP, status = 'success'
    WHERE id = ${runId}
  `);
  return changedPairs;
}
