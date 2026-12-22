import { api, db, EndpointError } from 'sdk';
import { sql } from 'sdk/db';

const WEBAPP_URL = 'https://vibebunker.ru';

export default async function registerUser(input, ctx) {
  const user = ctx && ctx.initData && ctx.initData.user;
  const userId = user && Number(user.id);
  if (!Number.isFinite(userId) || userId <= 0) {
    throw new EndpointError('Не удалось определить пользователя Telegram', {
      code: 'UNAUTHORIZED',
    });
  }

  const group = input && typeof input.group === 'string' ? input.group.trim() : '';
  if (!group) {
    throw new EndpointError('Нужно указать group', { code: 'BAD_REQUEST' });
  }

  const old = await db.get(sql`
    SELECT group_name
    FROM user_groups
    WHERE user_id = ${userId}
  `);
  const oldGroup = old ? old.group_name : null;

  await db.run(sql`
    INSERT OR REPLACE INTO user_groups (user_id, group_name, updated_at)
    VALUES (${userId}, ${group}, CURRENT_TIMESTAMP)
  `);

  // В Python-версии сообщение отправлялось только при первой регистрации
  // (old_group is None), чтобы не спамить при каждом заходе на сайт.
  if (oldGroup === null) {
    try {
      await api.sendMessage({
        chat_id: userId,
        text:
          `✅ Группа ${group} сохранена.\n` +
          `Расписание можно открыть на сайте: ${WEBAPP_URL}\n` +
          'Уведомления об изменениях можно отключить на сайте.',
        reply_markup: { remove_keyboard: true },
      });
    } catch (error) {
      console.warn('registerUser notify failed:', error);
    }
  }

  return { ok: true };
}
