// Time formatting. Pure, so it is unit tested in node.

import { TIME_ZONE_OFFSET_MINUTES } from '../config.js';

/** "just now", "3 min ago", "2 h ago", "yesterday", "3 days ago". Future timestamps count as just now. */
export function relativeTime(timestamp, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** Whole minutes since a timestamp, never negative. Handy for "age" badges and urgency. */
export const ageMinutes = (timestamp, now = Date.now()) => Math.max(0, Math.floor((now - timestamp) / 60_000));

/** "2:35 PM" in restaurant time (Asia/Manila), independent of the device time zone. */
export function clockTime(timestamp) {
  const shifted = new Date(timestamp + TIME_ZONE_OFFSET_MINUTES * 60_000);
  const h24 = shifted.getUTCHours();
  const minutes = String(shifted.getUTCMinutes()).padStart(2, '0');
  const hour = h24 % 12 || 12;
  return `${hour}:${minutes} ${h24 < 12 ? 'AM' : 'PM'}`;
}
