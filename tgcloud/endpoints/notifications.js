import { EndpointError } from 'sdk';
import {
  getNotificationEnabled,
  setNotificationEnabled,
} from '../lib/notifications.js';

function parseEnabled(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes') return true;
    if (lower === 'false' || lower === '0' || lower === 'no') return false;
  }
  return null;
}

export default async function notifications(input, ctx) {
  const user = ctx && ctx.initData && ctx.initData.user;
  const userId = user && Number(user.id);
  if (!Number.isFinite(userId) || userId <= 0) {
    throw new EndpointError('Не удалось определить пользователя Telegram', {
      code: 'UNAUTHORIZED',
    });
  }

  const hasEnabled = input && Object.prototype.hasOwnProperty.call(input, 'enabled') && input.enabled != null;
  if (!hasEnabled) {
    const enabled = await getNotificationEnabled(userId);
    return { enabled };
  }

  const enabled = parseEnabled(input.enabled);
  if (enabled === null) {
    throw new EndpointError('Некорректное значение enabled', { code: 'BAD_REQUEST' });
  }
  await setNotificationEnabled(userId, enabled);
  return { ok: true, enabled };
}
