import { db, fetch as httpFetch } from 'sdk';
import {
  distanceCabinets,
  notificationSettings,
  pairTimes,
  teachers,
  userGroups,
} from '../schema.js';

function pick(obj, camelKey, snakeKey) {
  if (obj == null) return undefined;
  if (obj[camelKey] !== undefined) return obj[camelKey];
  if (obj[snakeKey] !== undefined) return obj[snakeKey];
  return undefined;
}

function hasDumpKey(dump, camelKey, snakeKey) {
  return Array.isArray(dump[camelKey]) || Array.isArray(dump[snakeKey]);
}

function getDumpArray(dump, camelKey, snakeKey) {
  if (Array.isArray(dump[camelKey])) return dump[camelKey];
  if (Array.isArray(dump[snakeKey])) return dump[snakeKey];
  return [];
}

function currentUtcString() {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

function normalizeEnabled(value) {
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
}

async function resolveDump(input) {
  if (input && typeof input.url === 'string' && input.url.trim()) {
    const response = await httpFetch(input.url.trim());
    if (!response.ok) {
      throw new Error(`importDump: не удалось скачать дамп: HTTP ${response.status}`);
    }
    const data = await response.json();
    if (data && typeof data === 'object' && data.dump && typeof data.dump === 'object') {
      return data.dump;
    }
    return data;
  }
  if (input && input.dump && typeof input.dump === 'object') return input.dump;
  if (input && typeof input === 'object') return input;
  throw new Error('importDump: ожидается JSON-дамп в input.dump, input.url или в самом input');
}

async function insertChunks(table, rows, chunkSize = 100) {
  for (let start = 0; start < rows.length; start += chunkSize) {
    await db.insert(table).values(rows.slice(start, start + chunkSize)).run();
  }
}

export default async function importDump(input, ctx) {
  const dump = await resolveDump(input);
  if (!dump || typeof dump !== 'object') {
    throw new Error('importDump: дамп должен быть JSON-объектом');
  }

  const recognized = [
    hasDumpKey(dump, 'userGroups', 'user_groups'),
    hasDumpKey(dump, 'pairTimes', 'pair_times'),
    hasDumpKey(dump, 'teachers', 'teachers'),
    hasDumpKey(dump, 'distanceCabinets', 'distance_cabinets'),
    hasDumpKey(dump, 'notificationSettings', 'notification_settings'),
  ];
  if (!recognized.some(Boolean)) {
    throw new Error(
      'importDump: в дампе нет ни одной из таблиц user_groups, pair_times, teachers, distance_cabinets, notification_settings',
    );
  }

  const summary = {};

  // Без явной транзакции: на платформе она не документирована, а импорт
  // идёт один раз. Таблицы очищаются и заполняются по очереди.
  if (recognized[0]) {
    const map = new Map();
    for (const item of getDumpArray(dump, 'userGroups', 'user_groups')) {
      const userId = Number(pick(item, 'userId', 'user_id'));
      const groupName = pick(item, 'groupName', 'group_name');
      if (!Number.isFinite(userId) || !groupName) continue;
      map.set(userId, {
        userId,
        groupName: String(groupName),
        updatedAt: String(pick(item, 'updatedAt', 'updated_at') || currentUtcString()),
      });
    }
    const rows = Array.from(map.values());
    await db.delete(userGroups).run();
    await insertChunks(userGroups, rows);
    summary.user_groups = rows.length;
  }

  if (recognized[1]) {
    const map = new Map();
    for (const item of getDumpArray(dump, 'pairTimes', 'pair_times')) {
      const dayType = pick(item, 'dayType', 'day_type');
      const pairNumber = Number(pick(item, 'pairNumber', 'pair_number'));
      const startTime = pick(item, 'startTime', 'start_time');
      const endTime = pick(item, 'endTime', 'end_time');
      if (!dayType || !Number.isFinite(pairNumber) || !startTime || !endTime) continue;
      const row = {
        dayType: String(dayType),
        pairNumber,
        startTime: String(startTime),
        endTime: String(endTime),
      };
      map.set(`${row.dayType}|${row.pairNumber}|${row.startTime}|${row.endTime}`, row);
    }
    const rows = Array.from(map.values());
    await db.delete(pairTimes).run();
    await insertChunks(pairTimes, rows);
    summary.pair_times = rows.length;
  }

  if (recognized[2]) {
    const map = new Map();
    for (const item of getDumpArray(dump, 'teachers', 'teachers')) {
      const specialty = pick(item, 'specialty', 'specialty');
      const subject = pick(item, 'subject', 'subject');
      const teacherName = pick(item, 'teacherName', 'teacher_name');
      if (!specialty || !subject || !teacherName) continue;
      const position = pick(item, 'position', 'position');
      const row = {
        specialty: String(specialty),
        subject: String(subject),
        teacherName: String(teacherName),
        position: position == null ? null : String(position),
      };
      map.set(`${row.specialty}|${row.subject}|${row.teacherName}`, row);
    }
    const rows = Array.from(map.values());
    await db.delete(teachers).run();
    await insertChunks(teachers, rows);
    summary.teachers = rows.length;
  }

  if (recognized[3]) {
    const map = new Map();
    for (const item of getDumpArray(dump, 'distanceCabinets', 'distance_cabinets')) {
      const subject = pick(item, 'subject', 'subject');
      const roomNumber = pick(item, 'roomNumber', 'room_number');
      if (!subject || roomNumber == null) continue;
      map.set(String(subject), {
        subject: String(subject),
        roomNumber: String(roomNumber),
      });
    }
    const rows = Array.from(map.values());
    await db.delete(distanceCabinets).run();
    await insertChunks(distanceCabinets, rows);
    summary.distance_cabinets = rows.length;
  }

  if (recognized[4]) {
    const map = new Map();
    for (const item of getDumpArray(dump, 'notificationSettings', 'notification_settings')) {
      const userId = Number(pick(item, 'userId', 'user_id'));
      if (!Number.isFinite(userId)) continue;
      const enabled = normalizeEnabled(pick(item, 'enabled', 'enabled'));
      const updatedAt = pick(item, 'updatedAt', 'updated_at');
      map.set(userId, {
        userId,
        enabled,
        updatedAt: String(updatedAt || currentUtcString()),
      });
    }
    const rows = Array.from(map.values());
    await db.delete(notificationSettings).run();
    await insertChunks(notificationSettings, rows);
    summary.notification_settings = rows.length;
  }

  console.log('importDump: imported', summary);
  return summary;
}
