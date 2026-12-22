import { parseFirstTable } from './htmlTable.js';

export const PAGE_COUNT = 8;
export const DAYS = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ'];

const DAY_OFFSETS = {
  'ПН': 1,
  'ВТ': 7,
  'СР': 13,
  'ЧТ': 19,
  'ПТ': 25,
  'СБ': 31,
};

export function pageUrl(page) {
  const name = page === 2 ? `${page}_screen1.files` : `${page}_screen.files`;
  return `https://ntmm.ru/incoming/R-OO/${name}/sheet001.htm`;
}

export function pageFileName(page) {
  return `raw_schedule${page}.html`;
}

function normalizeSubject(value) {
  return String(value == null ? '' : value).trim();
}

function parsePairNumber(value) {
  const text = String(value == null ? '' : value).trim();
  if (!text) return 0;
  const parsed = Number.parseInt(text, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Разбирает HTML-страницу расписания: возвращает группы, строки расписания
 * и найденные дистанционные кабинеты (>600).
 */
export function parseSchedulePage(html) {
  const matrix = parseFirstTable(html);

  let anchorRow = -1;
  for (let i = 0; i < matrix.length; i += 1) {
    const rowText = matrix[i].join(' ');
    if (rowText.includes('н/п') && rowText.includes('Дисциплина') && rowText.includes('каб')) {
      anchorRow = i;
      break;
    }
  }
  if (anchorRow === -1) {
    throw new Error('Якорь таблицы не найден: структура страницы изменилась');
  }

  const groupsRow = matrix[anchorRow - 1] || [];
  const groups = [];
  const seenGroups = new Set();
  for (let col = 2; col < groupsRow.length; col += 1) {
    const name = String(groupsRow[col] || '').trim();
    if (name && !seenGroups.has(name)) {
      seenGroups.add(name);
      groups.push(name);
    }
  }

  const rowsByKey = new Map();
  const distanceRaw = new Map();

  for (const groupName of groups) {
    const startCol = groupsRow.indexOf(groupName);
    if (startCol === -1) continue;

    for (const day of DAYS) {
      const offset = DAY_OFFSETS[day];
      const startRow = anchorRow + offset;
      let prevRoom = null;
      let prevSubject = null;

      for (let i = startRow; i < startRow + 6; i += 1) {
        const row = matrix[i];
        if (!row) continue;

        const subject = normalizeSubject(row[startCol + 1]);
        if (!subject) continue;

        const pairNumber = parsePairNumber(row[startCol]);
        const rawRoom = normalizeSubject(row[startCol + 2]);
        let room;

        if (!rawRoom) {
          if (prevRoom !== null && prevSubject === subject) {
            room = prevRoom;
          } else {
            room = '...';
          }
        } else {
          room = rawRoom;
          prevRoom = rawRoom;
          prevSubject = subject;
        }

        if (/^\d+$/.test(room) && Number.parseInt(room, 10) > 600) {
          distanceRaw.set(subject, room);
        }

        const key = `${groupName}\u0000${day}\u0000${pairNumber}`;
        rowsByKey.set(key, {
          groupName,
          dayOfWeek: day,
          pairNumber,
          subject,
          room,
        });
      }
    }
  }

  return {
    groups,
    rows: Array.from(rowsByKey.values()),
    distanceRaw,
  };
}

function asciiHead(bytes, length = 4096) {
  let result = '';
  const limit = Math.min(bytes.length, length);
  for (let i = 0; i < limit; i += 1) {
    result += String.fromCharCode(bytes[i]);
  }
  return result;
}

function headerCharset(response) {
  if (!response || !response.headers || typeof response.headers.get !== 'function') {
    return '';
  }
  const contentType = response.headers.get('content-type') || '';
  const match = /charset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType);
  return match ? match[1].toLowerCase() : '';
}

function decodeHtmlBytes(bytes, response) {
  const charset = headerCharset(response);

  // Сервер ntmm.ru сейчас отдаёт UTF-8 (charset в заголовке и meta),
  // но старые/зеркальные выгрузки могут быть в windows-1251 — поддерживаем оба.
  if (charset.includes('1251')) {
    return new TextDecoder('windows-1251').decode(bytes);
  }
  if (charset.includes('utf-8') || charset.includes('utf8')) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  const head = asciiHead(bytes).toLowerCase();
  if (/charset\s*=\s*["']?(windows-1251|cp1251)/.test(head)) {
    return new TextDecoder('windows-1251').decode(bytes);
  }
  if (/charset\s*=\s*["']?utf-?8/.test(head)) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

export async function readScheduleHtml(response) {
  if (response && response.body && typeof response.body[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      chunks.push(bytes);
      total += bytes.byteLength;
    }
    const all = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      all.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return decodeHtmlBytes(all, response);
  }

  if (response && typeof response.text === 'function') {
    return response.text();
  }
  throw new Error('Не удалось прочитать тело HTML-ответа');
}

// Алиас для обратной совместимости с прежним названием.
export const readWindows1251Html = readScheduleHtml;
