import { db, fetch as httpFetch, tasks } from 'sdk';
import { sql } from 'sdk/db';
import {
  PAGE_COUNT,
  pageFileName,
  pageUrl,
  parseSchedulePage,
  readScheduleHtml,
} from '../lib/parser.js';
import { markRunError } from '../lib/schedule.js';

async function insertStagingRows(rows) {
  // В Python-версии использовался INSERT OR REPLACE: если группа/день/пара
  // встретились повторно, последняя запись должна заменить предыдущую.
  // Батчим по 50 строк (300 параметров), чтобы не упереться в лимит SQLite.
  const chunkSize = 50;
  for (let start = 0; start < rows.length; start += chunkSize) {
    const chunk = rows.slice(start, start + chunkSize);
    const placeholders = [];
    const params = {};
    for (let index = 0; index < chunk.length; index += 1) {
      const row = chunk[index];
      const offset = index * 6;
      placeholders.push(
        `(:run${offset}, :group${offset}, :pair${offset}, :day${offset}, :subject${offset}, :room${offset})`,
      );
      params[`:run${offset}`] = row.runId;
      params[`:group${offset}`] = row.groupName;
      params[`:pair${offset}`] = row.pairNumber;
      params[`:day${offset}`] = row.dayOfWeek;
      params[`:subject${offset}`] = row.subject ?? null;
      params[`:room${offset}`] = row.room ?? null;
    }
    await db.run(
      'INSERT OR REPLACE INTO schedule_staging ' +
        '(run_id, group_name, pair_number, day_of_week, subject, room) VALUES ' +
        placeholders.join(', '),
      params,
    );
  }
}

export default async function parsePage(input, ctx) {
  const runId = Number(input && input.runId);
  const page = Number(input && input.page);

  if (!Number.isInteger(runId) || runId <= 0 || !Number.isInteger(page) || page < 1 || page > PAGE_COUNT) {
    throw new Error(`parsePage: некорректные параметры runId=${input?.runId} page=${input?.page}`);
  }

  try {
    const response = await httpFetch(pageUrl(page));
    if (!response.ok) {
      throw new Error(`Не удалось скачать страницу ${page}: HTTP ${response.status}`);
    }

    const html = await readScheduleHtml(response);
    const parsed = parseSchedulePage(html);

    for (const groupName of parsed.groups) {
      await db.run(sql`
        INSERT OR REPLACE INTO groups (group_name, file_path)
        VALUES (${groupName}, ${pageFileName(page)})
      `);
    }

    const rows = parsed.rows.map((row) => ({
      runId,
      groupName: row.groupName,
      pairNumber: row.pairNumber,
      dayOfWeek: row.dayOfWeek,
      subject: row.subject,
      room: row.room,
    }));
    await insertStagingRows(rows);

    for (const [subject, roomNumber] of parsed.distanceRaw.entries()) {
      await db.run(sql`
        INSERT OR REPLACE INTO distance_cabinets_raw (subject, room_number)
        VALUES (${subject}, ${roomNumber})
      `);
    }

    console.log(`parsePage: page=${page} groups=${parsed.groups.length} rows=${rows.length}`);

    if (page < PAGE_COUNT) {
      await tasks.enqueue('parsePage', { runId, page: page + 1 }, { delay: 2 });
    } else {
      await tasks.enqueue('finalizeSchedule', { runId });
    }
  } catch (error) {
    // Страница не должна оставлять запуск в статусе running и продолжать цепочку.
    await markRunError(runId, error);
    throw error;
  }
}
