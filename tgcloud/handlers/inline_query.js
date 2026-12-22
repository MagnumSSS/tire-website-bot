import { api, db } from 'sdk';
import { sql } from 'sdk/db';
import { WEBAPP_URL, getUserGroup } from '../lib/bot.js';
import { novosibirskParts } from '../lib/time.js';

const DAYS_RU = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС'];

function pad(value) {
  return String(value).padStart(2, '0');
}

function civilDate(parts) {
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    weekday: parts.weekdayMon0,
  };
}

function addDays(date, delta) {
  const d = new Date(Date.UTC(date.year, date.month - 1, date.day));
  d.setUTCDate(d.getUTCDate() + delta);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: (d.getUTCDay() + 6) % 7,
  };
}

function formatDate(target) {
  return `${pad(target.day)}.${pad(target.month)}`;
}

function formatDateCompact(target) {
  return `${target.year}${pad(target.month)}${pad(target.day)}`;
}

function resolveTarget(raw, today) {
  const query = (raw || '').trim();

  if (query === '') {
    return { target: today, modeLabel: 'Сегодня' };
  }
  if (query === '>') {
    return { target: addDays(today, 1), modeLabel: 'Завтра' };
  }
  if (query === '<') {
    return { target: addDays(today, -1), modeLabel: 'Вчера' };
  }
  if (/^\d+$/.test(query)) {
    const requested = Number.parseInt(query, 10);
    if (requested >= 1 && requested <= 7) {
      const requestedWeekday = requested - 1;
      const todayWeekday = today.weekday;
      const delta = requestedWeekday >= todayWeekday
        ? requestedWeekday - todayWeekday
        : requestedWeekday - todayWeekday + 7;
      return {
        target: addDays(today, delta),
        modeLabel: DAYS_RU[requestedWeekday],
      };
    }
  }

  return { target: null, modeLabel: null };
}

function dayTypeOf(dayLabel) {
  if (dayLabel === 'ПН') return 'monday';
  if (dayLabel === 'СБ') return 'saturday';
  return 'weekday';
}

function helpResult() {
  return {
    type: 'article',
    id: 'help',
    title: '❓ Как пользоваться',
    description: 'пусто — сегодня · > — завтра · < — вчера · 1..7 — день',
    input_message_content: {
      message_text:
        '📖 <b>Команды инлайн-бота:</b>\n' +
        '• <code>@бот</code> — сегодня\n' +
        '• <code>@бот &gt;</code> — завтра\n' +
        '• <code>@бот &lt;</code> — вчера\n' +
        '• <code>@бот 1..7</code> — день недели (1=ПН, 7=ВС)',
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    },
  };
}

function formatSchedule(group, day, dateStr, lessons, timesByPair) {
  if (lessons.length === 0) {
    return `<b>📅 ${day}, ${dateStr} · ${group}</b>\n\n🎉 Пар нет!`;
  }

  const lines = [`<b>📅 ${day}, ${dateStr} · ${group}</b>\n`];
  for (const lesson of lessons) {
    const pair = lesson.pair;
    const subject = lesson.subject || '—';
    const room = lesson.room || '—';
    const slots = timesByPair.get(pair) || [];
    const timeStr = slots.length > 0
      ? `${slots[0].start}–${slots[slots.length - 1].end}`
      : '—';
    lines.push(`<b>${pair}.</b> ${subject}\n    🕐 ${timeStr}  ·  🚪 ${room}`);
  }
  return lines.join('\n');
}

async function getPairTimes(dayType) {
  const rows = await db.all(sql`
    SELECT pair_number, start_time, end_time
    FROM pair_times
    WHERE day_type = ${dayType}
    ORDER BY pair_number ASC
  `);

  const timesByPair = new Map();
  for (const row of rows) {
    const pair = row.pair_number;
    if (!timesByPair.has(pair)) timesByPair.set(pair, []);
    const slots = timesByPair.get(pair);
    const exists = slots.some(
      (slot) => slot.start === row.start_time && slot.end === row.end_time,
    );
    if (!exists) {
      slots.push({ start: row.start_time, end: row.end_time });
    }
  }
  return timesByPair;
}

async function getLessons(group, day) {
  return db.all(sql`
    SELECT pair_number AS pair, subject, room
    FROM schedule
    WHERE group_name = ${group} AND day_of_week = ${day}
    ORDER BY pair_number ASC
  `);
}

async function answerInline(inlineQueryId, results) {
  try {
    await api.answerInlineQuery({
      inline_query_id: inlineQueryId,
      results,
      cache_time: 10,
      is_personal: true,
    });
  } catch (error) {
    console.warn('answerInlineQuery failed:', error);
  }
}

export default async function inlineQuery(query, ctx) {
  if (!query || typeof query !== 'object') return;

  const inlineQueryId = query.id;
  const userId = query.from && query.from.id;
  if (!inlineQueryId || userId == null) return;

  const raw = typeof query.query === 'string' ? query.query : '';
  const group = await getUserGroup(userId);

  if (!group) {
    await answerInline(inlineQueryId, [
      {
        type: 'article',
        id: 'no_group',
        title: 'Сначала выбери группу',
        description: 'Открой сайт и выбери свою группу',
        input_message_content: {
          message_text:
            `🔗 Открой сайт и выбери свою группу:\n${WEBAPP_URL}`,
          disable_web_page_preview: false,
        },
        reply_markup: {
          inline_keyboard: [[
            { text: 'Открыть сайт', url: WEBAPP_URL },
          ]],
        },
      },
      helpResult(),
    ]);
    return;
  }

  const today = civilDate(novosibirskParts());
  const { target, modeLabel } = resolveTarget(raw, today);
  if (!target) {
    await answerInline(inlineQueryId, [helpResult()]);
    return;
  }

  const dayLabel = DAYS_RU[target.weekday];
  const dateStr = formatDate(target);
  const dayType = dayTypeOf(dayLabel);
  const [timesByPair, lessons] = await Promise.all([
    getPairTimes(dayType),
    getLessons(group, dayLabel),
  ]);
  const text = formatSchedule(group, dayLabel, dateStr, lessons, timesByPair);

  const title = `${modeLabel} · ${dateStr} (${dayLabel})`;
  const description = lessons.length > 0
    ? `${group} · ${lessons.length} пар`
    : `${group} · пар нет`;

  await answerInline(inlineQueryId, [
    {
      type: 'article',
      id: `sched_${userId}_${formatDateCompact(target)}`,
      title,
      description,
      input_message_content: {
        message_text: text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      },
    },
    helpResult(),
  ]);
}
