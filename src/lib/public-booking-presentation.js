import { businessTimeText } from './public-copy.js';

const LEAD_MS = 60 * 60 * 1000;

export function canStartOnline(start, now) {
  return Date.parse(start) >= now + LEAD_MS;
}

export function onlineSlot(slot, now) {
  return slot.available && canStartOnline(slot.starts_at, now);
}

export function phoneSlot(slot, now) {
  const remaining = Date.parse(slot.starts_at) - now;
  // Never advertise an occupied slot. A free slot may cross the cutoff while
  // the page is open, before the next availability response.
  return (slot.available || slot.available_staff_count > 0) && remaining > 0 && remaining < LEAD_MS;
}

export function bookingBoundaries(slots, calendars = []) {
  const boundaries = [];
  for (const slot of slots) {
    if (!slot.available && !(slot.available_staff_count > 0)) continue;
    const start = Date.parse(slot.starts_at);
    boundaries.push(start - LEAD_MS + 1, start);
  }
  for (const calendar of calendars) {
    for (const day of calendar.days) {
      if (day.online_cutoff) boundaries.push(Date.parse(day.online_cutoff) + 1);
      if (day.phone_until) boundaries.push(Date.parse(day.phone_until));
    }
  }
  return boundaries;
}

export function bookingDayClock(minutes, lang = 'zh') {
  return businessTimeText(minutes, lang).replace(/^翌日\s*/, '翌').replace(/^Next day\s*/, '↳');
}

export function bookingDayHours(day, lang = 'zh') {
  if (!Number.isInteger(day?.start_minute) || !Number.isInteger(day?.end_minute)) return '';
  return `${businessTimeText(day.start_minute, lang)}–${businessTimeText(day.end_minute, lang)}`;
}

// A calendar cell's accessible name includes its month and full shift range.
// The compact visual cell is not a separate source of availability truth.
export function bookingDayLabel(date, day, { lang = 'zh', method = 'any' } = {}) {
  const en = lang === 'en';
  const status = { phone: en ? 'Call to enquire' : '請致電', open: en ? 'Available' : '可預約', full: en ? 'Full' : '已滿', past: en ? 'Past date' : '已過日期', off: en ? 'Unavailable' : '休班／不可預約' };
  const label = `${date} · ${status[day?.status] || status.off}`;
  if (day?.status !== 'open') return label;
  if (method === 'staff') {
    const hours = bookingDayHours(day, lang);
    return hours ? `${label} · ${en ? 'Shift hours' : '上班時段'} ${hours}` : label;
  }
  return `${label} · ${Number(day.available_staff) || 0} ${en ? 'available' : '位可約'}`;
}
