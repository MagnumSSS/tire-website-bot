import { db, tasks } from 'sdk';
import { sql } from 'sdk/db';
import { applyNewSchedule, markRunError } from '../lib/schedule.js';

export default async function finalizeSchedule(input, ctx) {
  const runId = Number(input && input.runId);
  if (!Number.isInteger(runId) || runId <= 0) {
    throw new Error(`finalizeSchedule: некорректный runId=${input?.runId}`);
  }

  try {
    // На самом первом запуске (schedule ещё пустое, например сразу после переезда
    // на новую БД и импорта user_groups) сравнивать не с чем: не рассылаем
    // уведомления о «добавлении» вообще всех пар.
    const existing = await db.get(sql`SELECT COUNT(*) AS count FROM schedule`);
    const hadSchedule = Number(existing ? existing.count : 0) > 0;

    const changedPairs = await applyNewSchedule(runId);
    console.log(`finalizeSchedule: run=${runId} changedPairs=${changedPairs.length}`);

    if (hadSchedule && changedPairs.length > 0) {
      await tasks.enqueue('notifyUsers', { runId, changedPairs });
    }
  } catch (error) {
    await markRunError(runId, error);
    throw error;
  }
}
