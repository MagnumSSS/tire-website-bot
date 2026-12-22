import { api, tasks } from 'sdk';
import { buildGroupMessage, getGroupRecipients } from '../lib/notifications.js';

const BATCH_SIZE = 25;

function normalizeChangedPairs(input) {
  const raw = Array.isArray(input && input.changedPairs) ? input.changedPairs : [];
  const pairs = [];
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 2) {
      pairs.push([String(item[0]), String(item[1])]);
    } else if (item && typeof item === 'object') {
      const group = item.group_name ?? item.groupName;
      const day = item.day_of_week ?? item.dayOfWeek;
      if (group && day) pairs.push([String(group), String(day)]);
    }
  }
  return pairs;
}

function groupChangedPairs(pairs) {
  const map = new Map();
  for (const [groupName, day] of pairs) {
    if (!map.has(groupName)) map.set(groupName, new Set());
    map.get(groupName).add(day);
  }
  return Array.from(map.entries()).map(([groupName, days]) => ({ groupName, days }));
}

export default async function notifyUsers(input, ctx) {
  const pairs = normalizeChangedPairs(input);
  const groups = groupChangedPairs(pairs);
  if (groups.length === 0) return;

  let groupIndex = Number.isInteger(input && input.groupIndex) ? input.groupIndex : 0;
  let afterUserId = Number.isFinite(Number(input && input.afterUserId))
    ? Number(input.afterUserId)
    : 0;
  if (groupIndex < 0) groupIndex = 0;
  if (afterUserId < 0) afterUserId = 0;

  let sent = 0;

  while (groupIndex < groups.length) {
    const { groupName, days } = groups[groupIndex];
    const message = await buildGroupMessage(groupName, days);
    if (!message) {
      groupIndex += 1;
      afterUserId = 0;
      continue;
    }

    const recipients = await getGroupRecipients(groupName, afterUserId);
    if (recipients.length === 0) {
      groupIndex += 1;
      afterUserId = 0;
      continue;
    }

    for (const userId of recipients) {
      try {
        await api.sendMessage({ chat_id: userId, text: message });
        sent += 1;
        afterUserId = userId;
      } catch (error) {
        if (error && error.code === 429) {
          const retryAfterRaw = error.parameters && error.parameters.retry_after;
          const retryAfter = Number(retryAfterRaw);
          const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.ceil(retryAfter) : 1;
          console.warn(`notifyUsers: 429 for user=${userId}, retry after ${delay}s`);
          await tasks.enqueue(
            'notifyUsers',
            { changedPairs: pairs, groupIndex, afterUserId },
            { delay },
          );
          return;
        }

        // Заблокировавшие бота / недоступные чаты не должны ломать всю рассылку.
        console.warn(`notifyUsers: sendMessage failed user=${userId}:`, error);
        afterUserId = userId;
        continue;
      }

      if (sent >= BATCH_SIZE) {
        await tasks.enqueue('notifyUsers', {
          changedPairs: pairs,
          groupIndex,
          afterUserId,
        });
        return;
      }
    }

    groupIndex += 1;
    afterUserId = 0;
  }

  if (sent > 0) {
    console.log(`notifyUsers: sent ${sent} messages`);
  }
}
