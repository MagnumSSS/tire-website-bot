// Работа со временем: в БД храним UTC, наружу отдаём Asia/Novosibirsk (UTC+7).

const NOVOSIBIRSK_OFFSET_MS = 7 * 60 * 60 * 1000;

function pad(value) {
  return String(value).padStart(2, '0');
}

function parseValue(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    // Unix seconds (как в ctx.task) или миллисекунды.
    return Math.abs(value) < 1e12 ? value * 1000 : value;
  }

  const raw = String(value).trim();
  if (!raw) return null;

  // SQLite CURRENT_TIMESTAMP: "YYYY-MM-DD HH:MM:SS" — это UTC без суффикса.
  let normalized = raw.replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(normalized)) {
    normalized += 'Z';
  }
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? null : ms;
}

function localParts(ms) {
  const d = new Date(ms + NOVOSIBIRSK_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hours: d.getUTCHours(),
    minutes: d.getUTCMinutes(),
    seconds: d.getUTCSeconds(),
    weekdaySun0: d.getUTCDay(),
    weekdayMon0: (d.getUTCDay() + 6) % 7,
  };
}

/**
 * Форматирует UTC-время из БД в строку Asia/Novosibirsk.
 * mode: 'datetime' -> YYYY-MM-DD HH:MM:SS, 'iso' -> ISO с +07:00, 'time' -> HH:MM
 */
export function formatNovosibirsk(value, mode = 'datetime') {
  const ms = parseValue(value);
  if (ms == null) return null;
  const p = localParts(ms);

  if (mode === 'time') {
    return `${pad(p.hours)}:${pad(p.minutes)}`;
  }
  if (mode === 'iso') {
    return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hours)}:${pad(p.minutes)}:${pad(p.seconds)}+07:00`;
  }
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hours)}:${pad(p.minutes)}:${pad(p.seconds)}`;
}

export function novosibirskParts(nowMs = Date.now()) {
  return localParts(nowMs);
}

export function nowNovosibirskIso(nowMs = Date.now()) {
  return formatNovosibirsk(nowMs, 'iso');
}

export function formatLocalDate(parts) {
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}
