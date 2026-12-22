import { db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';

function isValidRoom(room) {
  if (!room || room === 'с/з' || room === 'ДП/з' || room === 'Отсутствует') return false;
  const match = /^(\d+)/.exec(room);
  if (!match) return false;
  return Number.parseInt(match[1], 10) <= 600;
}

function roomSortKey(room) {
  const match = /^(\d+)/.exec(room);
  return match ? Number.parseInt(match[1], 10) : 9999;
}

export default async function freeRooms(input, ctx) {
  const day = input && typeof input.day === 'string' ? input.day : '';
  const pair = input && input.pair != null ? input.pair : '';
  if (!day || pair === '') {
    throw new EndpointError('Нужно указать day и pair', { code: 'BAD_REQUEST' });
  }

  const allRows = await db.all(sql`
    SELECT DISTINCT room
    FROM schedule
    WHERE room != 'Отсутствует'
  `);
  const allRooms = new Set(allRows.map((row) => row.room));

  const busyRows = await db.all(sql`
    SELECT DISTINCT room
    FROM schedule
    WHERE day_of_week = ${day} AND pair_number = ${pair} AND room != 'Отсутствует'
  `);
  const busyRooms = new Set(busyRows.map((row) => row.room));

  const freeRooms = Array.from(allRooms)
    .filter((room) => !busyRooms.has(room))
    .filter(isValidRoom)
    .sort((a, b) => roomSortKey(a) - roomSortKey(b));

  return {
    day,
    pair: String(input.pair),
    free_rooms: freeRooms,
  };
}
