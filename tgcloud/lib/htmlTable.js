// Разбор первой HTML-таблицы в двумерный массив с раскрытием colspan/rowspan.
// Без DOM/pandas: только строки и простая разметка Excel-выгрузки.

function decodeEntities(text) {
  const named = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    laquo: '«',
    raquo: '»',
    mdash: '—',
    ndash: '–',
  };

  return String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return Object.prototype.hasOwnProperty.call(named, lower) ? named[lower] : match;
  });
}

function cellText(html) {
  return decodeEntities(
    String(html)
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<br\b[^>]*>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\u00a0/g, ' '),
  )
    .trim()
    // Та же нормализация пробелов, что делает pandas.read_html:
    // серии переводов строк и серии из 2+ пробельных символов -> один пробел.
    .replace(/[\r\n]+|\s{2,}/g, ' ');
}

function readAttr(attrs, name) {
  const re = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  );
  const match = re.exec(attrs || '');
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}

function positiveInt(value, fallback = 1) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function cleanHtml(html) {
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, ' ');
}

function extractTableHtml(html) {
  const text = cleanHtml(html);
  const startMatch = /<table\b[^>]*>/i.exec(text);
  if (!startMatch) return null;

  const start = startMatch.index;
  const tagRe = /<(\/)?table\b[^>]*>/gi;
  tagRe.lastIndex = start;
  let depth = 0;
  let end = text.length;
  let match;
  while ((match = tagRe.exec(text))) {
    if (match[1] === '/') {
      depth -= 1;
      if (depth === 0) {
        end = tagRe.lastIndex;
        break;
      }
    } else {
      depth += 1;
    }
  }
  return text.slice(start, end);
}

function expandRows(rows) {
  const grid = [];
  const activeSpans = new Map(); // column -> { value, remaining }

  for (const cells of rows) {
    const row = [];
    let col = 0;

    const consumeActive = () => {
      const span = activeSpans.get(col);
      if (!span) return false;
      row[col] = span.value;
      span.remaining -= 1;
      if (span.remaining <= 0) activeSpans.delete(col);
      col += 1;
      return true;
    };

    for (const cell of cells) {
      while (consumeActive()) {
        // Заполняем колонки, занятые rowspan из предыдущих строк.
      }

      const colspan = positiveInt(cell.colspan);
      const rowspan = positiveInt(cell.rowspan);

      for (let dc = 0; dc < colspan; dc += 1) {
        const targetCol = col + dc;
        row[targetCol] = cell.value;
        if (rowspan > 1) {
          activeSpans.set(targetCol, { value: cell.value, remaining: rowspan - 1 });
        }
      }
      col += colspan;
    }

    while (consumeActive()) {
      // Хвостовые ячейки, продолженные rowspan'ом в этой строке.
    }
    grid.push(row);
  }

  let width = 0;
  for (const row of grid) width = Math.max(width, row.length);
  return grid.map((row) => {
    const result = new Array(width);
    for (let i = 0; i < width; i += 1) {
      result[i] = row[i] == null ? '' : row[i];
    }
    return result;
  });
}

export function parseFirstTable(html) {
  const tableHtml = extractTableHtml(html);
  if (!tableHtml) return [];

  const rows = [];
  const tokenRe = /<(\/?)(table|tr|td|th)\b([^>]*)>/gi;
  let tableDepth = 0;
  let currentRow = null;
  let cellStart = 0;
  let cellAttrs = '';
  let inCell = false;
  let match;

  while ((match = tokenRe.exec(tableHtml))) {
    const closing = match[1] === '/';
    const tag = match[2].toLowerCase();
    const attrs = match[3] || '';

    if (tag === 'table') {
      tableDepth += closing ? -1 : 1;
      continue;
    }
    // Содержимое вложенных таблиц (например, логотип в ячейке) не разбираем.
    if (tableDepth !== 1) continue;

    if (tag === 'tr') {
      if (!closing) {
        if (currentRow) rows.push(currentRow);
        currentRow = [];
      } else if (currentRow) {
        rows.push(currentRow);
        currentRow = null;
      }
      continue;
    }

    // td / th
    if (!closing) {
      if (currentRow && !inCell) {
        inCell = true;
        cellStart = tokenRe.lastIndex;
        cellAttrs = attrs;
      }
    } else if (inCell) {
      const content = tableHtml.slice(cellStart, match.index);
      currentRow.push({
        value: cellText(content),
        colspan: readAttr(cellAttrs, 'colspan'),
        rowspan: readAttr(cellAttrs, 'rowspan'),
      });
      inCell = false;
      cellAttrs = '';
    }
  }
  if (currentRow && currentRow.length > 0) rows.push(currentRow);

  const nonEmptyRows = rows.filter((cells) => cells.length > 0);
  return expandRows(nonEmptyRows);
}
