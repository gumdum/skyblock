// Real-world days for the daily reward, from the server's clock.
import { dayNumberAt } from '../../../domain/challenges/daily-reward.js';

export function createCalendar({ now = () => Date.now() } = {}) {
  return Object.freeze({ today: () => dayNumberAt(now()) });
}
