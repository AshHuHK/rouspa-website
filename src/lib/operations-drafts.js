// Read paths may replace catalogue arrays while an operator still has a draft.
export function preserveSelectedCoupon(selected, coupons) {
  return selected && coupons.some(coupon => coupon.id === selected && (!coupon.status || coupon.status === 'active')) ? selected : '';
}

export function reconcilePosCart(cart, catalog) {
  return cart.map(row => {
    const current = (row.item_type === 'service' ? catalog.services : catalog.products).find(item => item.id === row.id);
    return current ? { ...row, price_cents: current.price_cents, inventory: current.inventory } : row;
  });
}

export function weeklyRosterFields(row) {
  return { working: !!row, start: row?.start_minute ?? 600, end: row?.end_minute ?? 1080 };
}

function sameWeeklyRoster(left, right) {
  return !!left && !!right && left.working === right.working && (!left.working || Number(left.start) === Number(right.start) && Number(left.end) === Number(right.end));
}

export function reconcileWeeklyRoster(previous, draft, incoming, { reset = false, dirty = false } = {}) {
  const preserve = dirty && !reset;
  return {
    draft: preserve ? draft : incoming,
    dirty: preserve && !sameWeeklyRoster(draft, incoming),
    officialChanged: preserve && !!previous && !sameWeeklyRoster(previous, incoming),
  };
}

export function scheduleDayChanged(local, official) {
  return !!local && !!official && (local.is_working !== official.is_working
    || Number(local.start_minute) !== Number(official.start_minute)
    || Number(local.end_minute) !== Number(official.end_minute));
}

export function reconcileStaffSchedule(draft, previousDays, incomingDays, preserveDraft) {
  const previous = Object.fromEntries(previousDays.map(day => [day.business_date, day]));
  return Object.fromEntries(incomingDays.map(day => {
    const local = draft[day.business_date];
    const keep = preserveDraft && scheduleDayChanged(local, previous[day.business_date]);
    return [day.business_date, keep ? { ...day, is_working: local.is_working,
      start_minute: local.start_minute, end_minute: local.end_minute } : { ...day }];
  }));
}

// Validate the whole selection before staging anything. Booking restrictions
// are refreshed from the server and checked again when the month is submitted.
export function applyStaffSchedule(draft, dates, editor) {
  const start = Number(editor.start_minute), end = Number(editor.end_minute);
  if (!dates.length || typeof editor.is_working !== 'boolean'
    || !Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > 2880
    || dates.some(date => !draft[date])) throw new Error('INVALID_SCHEDULE');
  if (!editor.is_working && dates.some(date => draft[date].can_turn_off === false)) throw new Error('EXISTING_BOOKINGS');
  return { ...draft, ...Object.fromEntries(dates.map(date => [date, { ...draft[date],
    is_working: editor.is_working, start_minute: start, end_minute: end }])) };
}

export function requestedShift(row) {
  return { is_working: row.desired_working, start_minute: row.desired_start_minute, end_minute: row.desired_end_minute };
}

export function shiftLabel(day) {
  if (!day) return '未讀取';
  if (!day.is_working) return '整天休班';
  const clock = n => ['','翌日 ','後日 '][Math.floor(n/1440)] + String(Math.floor(n/60)%24).padStart(2,'0') + ':' + String(n%60).padStart(2,'0');
  return '上班 ' + clock(day.start_minute) + '–' + clock(day.end_minute);
}

export function sameShift(a,b) {
  return !!a && !!b && a.is_working === b.is_working && (!a.is_working || !scheduleDayChanged(a,b));
}
