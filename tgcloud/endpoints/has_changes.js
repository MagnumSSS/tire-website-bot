import { EndpointError } from 'sdk';
import { hasDayChanges } from '../lib/schedule.js';

export default async function hasChanges(input, ctx) {
  const group = input && typeof input.group === 'string' ? input.group : '';
  const day = input && typeof input.day === 'string' ? input.day : '';
  if (!group || !day) {
    throw new EndpointError('Нужно указать group и day', { code: 'BAD_REQUEST' });
  }

  return { has_changes: await hasDayChanges(group, day) };
}
