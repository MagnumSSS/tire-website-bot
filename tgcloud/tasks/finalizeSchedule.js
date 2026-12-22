import { db, tasks } from 'sdk';
import { applyNewSchedule, markRunError } from '../lib/schedule.js';

export default async function finalizeSchedule(input, ctx) {
  const runId = Number(input && input.runId);
  if (!Number.isInteger(runId) || runId <= 0) {
    throw new Error(`finalizeSchedule: некорректный runId=${input?.runId}`);
  }

  try {
    const changedPairs = await applyNewSchedule(runId);
    console.log(`finalizeSchedule: run=${runId} changedPairs=${changedPairs.length}`);

    if (changedPairs.length > 0) {
      await tasks.enqueue('notifyUsers', { runId, changedPairs });
    }
  } catch (error) {
    await markRunError(runId, error);
    throw error;
  }
}
