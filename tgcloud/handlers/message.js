import {
  WEBAPP_URL,
  WIDGET_BUTTON_TEXT,
  WIDGET_ENABLED,
  getUserGroup,
  sendMessage,
} from '../lib/bot.js';

async function handleStart(chatId, userId) {
  const group = await getUserGroup(userId);

  if (group) {
    if (WIDGET_ENABLED) {
      await sendMessage(
        chatId,
        `👋 Привет! Твоя группа — ${group}.\n` +
          'Жми кнопку внизу — пришлю расписание.',
        {
          keyboard: [[{ text: WIDGET_BUTTON_TEXT }]],
          resize_keyboard: true,
          is_persistent: true,
        },
      );
    } else {
      await sendMessage(
        chatId,
        `👋 Привет! Твоя группа — ${group}.\n` +
          `Расписание можно открыть на сайте: ${WEBAPP_URL}`,
        { remove_keyboard: true },
      );
    }
    return;
  }

  // Группы ещё нет: inline-кнопка на сайт + reply-кнопка «Проверить группу».
  await sendMessage(
    chatId,
    'Сначала открой сайт — я запомню твою группу.\n' +
      'Как выберешь группу — вернись сюда и нажми 🔄 Проверить группу.',
    {
      inline_keyboard: [[{ text: 'Открыть сайт', web_app: { url: WEBAPP_URL } }]],
    },
  );
  await sendMessage(
    chatId,
    'Когда выберешь группу на сайте — жми кнопку внизу.',
    {
      keyboard: [[{ text: '🔄 Проверить группу' }]],
      resize_keyboard: true,
      is_persistent: true,
    },
  );
}

async function handleCheckGroup(chatId, userId) {
  const group = await getUserGroup(userId);
  if (group) {
    if (WIDGET_ENABLED) {
      await sendMessage(
        chatId,
        `✅ Вижу группу ${group}. Жми кнопку внизу — пришлю расписание.`,
        {
          keyboard: [[{ text: WIDGET_BUTTON_TEXT }]],
          resize_keyboard: true,
          is_persistent: true,
        },
      );
    } else {
      await sendMessage(
        chatId,
        `✅ Вижу группу ${group}.\n` +
          `Расписание можно открыть на сайте: ${WEBAPP_URL}`,
        { remove_keyboard: true },
      );
    }
    return;
  }

  await sendMessage(
    chatId,
    'Пока не вижу группу. Открой сайт, выбери группу — и жми 🔄 снова.',
  );
}

async function handleWidgetDisabled(chatId) {
  await sendMessage(
    chatId,
    'Кнопка отправки расписания в чат временно недоступна.\n' +
      `Открой расписание на сайте: ${WEBAPP_URL}`,
    { remove_keyboard: true },
  );
}

export default async function message(msg, ctx) {
  if (!msg || typeof msg !== 'object') return;

  const text = typeof msg.text === 'string' ? msg.text : '';
  const chatId = msg.chat && msg.chat.id;
  const userId = msg.from && msg.from.id;
  if (chatId == null || userId == null) return;

  if (text === '/start') {
    await handleStart(chatId, userId);
  } else if (text === '🔄 Проверить группу') {
    await handleCheckGroup(chatId, userId);
  } else if (text === WIDGET_BUTTON_TEXT || text === '/widget') {
    // WIDGET_ENABLED = false: виджеты отключены, отвечаем ссылкой на сайт.
    await handleWidgetDisabled(chatId);
  }
}
