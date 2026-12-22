import { db } from 'sdk';
import { sql } from 'sdk/db';
import { nowNovosibirskIso } from '../lib/time.js';

export default async function health(input, ctx) {
  return { status: 'ok', timestamp: nowNovosibirskIso() };
}
