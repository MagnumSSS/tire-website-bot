import { api, db } from 'sdk';
import { sql } from 'sdk/db';

export const WEBAPP_URL = 'https://vibebunker.ru';
export const WIDGET_BUTTON_TEXT = '📅 Расписание';
export const WIDGET_ENABLED = false;

export async function getUserGroup(userId) {
  const row = await db.get(sql`
    SELECT group_name
    FROM user_groups
    WHERE user_id = ${userId}
  `);
  return row ? row.group_name : null;
}

export async function sendMessage(chatId, text, replyMarkup) {
  const payload = { chat_id: chatId, text };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  try {
    await api.sendMessage(payload);
  } catch (error) {
    console.warn('sendMessage failed:', error);
  }
}
