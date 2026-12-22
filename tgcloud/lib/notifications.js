import { db } from 'sdk';
import { sql } from 'sdk/db';

export const DAYS = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ'];

export async function getNotificationEnabled(userId) {
  const row = await db.get(sql`
    SELECT enabled
    FROM notification_settings
    WHERE user_id = ${userId}
  `);
  if (!row) return true;
  return Boolean(row.enabled);
}

export async function setNotificationEnabled(userId, enabled) {
  const value = enabled ? 1 : 0;
  await db.run(sql`
    INSERT INTO notification_settings (user_id, enabled, updated_at)
    VALUES (${userId}, ${value}, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id) DO UPDATE SET
      enabled = excluded.enabled,
      updated_at = CURRENT_TIMESTAMP
  `);
}

async function fetchPairRows(table, groupName, day) {
  let rows;
  if (table === 'schedule_snapshot') {
    rows = await db.all(sql`
      SELECT pair_number, subject, room
      FROM schedule_snapshot
      WHERE group_name = ${groupName} AND day_of_week = ${day}
      ORDER BY pair_number ASC
    `);
  } else {
    rows = await db.all(sql`
      SELECT pair_number, subject, room
      FROM schedule
      WHERE group_name = ${groupName} AND day_of_week = ${day}
      ORDER BY pair_number ASC
    `);
  }

  const map = new Map();
  for (const row of rows) {
    map.set(row.pair_number, {
      subject: row.subject || '',
      room: row.room || '',
    });
  }
  return map;
}

function formatLesson(subject, room) {
  const subjectText = subject || '—';
  const roomText = room || '';
  return roomText ? `${subjectText} (каб. ${roomText})` : subjectText;
}

export function buildDiffLines(oldMap, newMap) {
  const lines = [];
  const pairs = Array.from(new Set([...oldMap.keys(), ...newMap.keys()])).sort((a, b) => a - b);

  for (const pair of pairs) {
    const oldItem = oldMap.get(pair);
    const newItem = newMap.get(pair);

    if (!oldItem && newItem) {
      lines.push(`• ${pair} пара: добавлена ${formatLesson(newItem.subject, newItem.room)}`);
    } else if (oldItem && !newItem) {
      lines.push(`• ${pair} пара: убрана ${formatLesson(oldItem.subject, oldItem.room)}`);
    } else if (oldItem && newItem) {
      const oldSubject = oldItem.subject || '';
      const newSubject = newItem.subject || '';
      const oldRoom = oldItem.room || '';
      const newRoom = newItem.room || '';

      if (oldSubject !== newSubject) {
        let text = `• ${pair} пара: ${oldSubject || '—'} → ${newSubject || '—'}`;
        if (oldRoom !== newRoom) {
          text += ` (каб. ${oldRoom || '—'} → ${newRoom || '—'})`;
        }
        lines.push(text);
      } else if (oldRoom !== newRoom) {
        lines.push(`• ${pair} пара: каб. ${oldRoom || '—'} → ${newRoom || '—'}`);
      }
    }
  }

  return lines;
}

export async function buildGroupMessage(groupName, days) {
  const daySet = days instanceof Set ? days : new Set(days || []);
  const lines = [`🔔 Расписание изменилось · ${groupName}`];

  for (const day of DAYS) {
    if (!daySet.has(day)) continue;

    const oldMap = await fetchPairRows('schedule_snapshot', groupName, day);
    const newMap = await fetchPairRows('schedule', groupName, day);
    const diffLines = buildDiffLines(oldMap, newMap);

    if (diffLines.length > 0) {
      lines.push('');
      lines.push(`${day}:`);
      lines.push(...diffLines);
    }
  }

  if (lines.length === 1) return null;

  lines.push('');
  lines.push('Отключить уведомления можно на сайте.');
  let message = lines.join('\n');
  if (message.length > 3900) {
    message = `${message.slice(0, 3880).trimEnd()}\n…`;
  }
  return message;
}

export async function getGroupRecipients(groupName, afterUserId = 0) {
  const rows = await db.all(sql`
    SELECT ug.user_id
    FROM user_groups ug
    LEFT JOIN notification_settings ns ON ns.user_id = ug.user_id
    WHERE ug.group_name = ${groupName}
      AND COALESCE(ns.enabled, 1) = 1
      AND ug.user_id > ${afterUserId}
    ORDER BY ug.user_id ASC
  `);
  return rows.map((row) => row.user_id);
}
