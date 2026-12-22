import { api } from 'sdk';
import { WEBAPP_URL } from '../lib/bot.js';

export default async function callbackQuery(cb, ctx) {
  if (!cb || typeof cb !== 'object' || cb.data !== 'send_schedule') return;

  const chatId = cb.message && cb.message.chat && cb.message.chat.id;
  const callbackId = cb.id;

  if (callbackId) {
    try {
      await api.answerCallbackQuery({
        callback_query_id: callbackId,
        text: 'Открой расписание на сайте',
      });
    } catch (error) {
      console.warn('answerCallbackQuery failed:', error);
    }
  }

  if (chatId != null) {
    try {
      await api.sendMessage({
        chat_id: chatId,
        text:
          'Кнопка отправки расписания в чат временно недоступна.\n' +
          `Открой расписание на сайте: ${WEBAPP_URL}`,
        reply_markup: { remove_keyboard: true },
      });
    } catch (error) {
      console.warn('callback sendMessage failed:', error);
    }
  }
}
