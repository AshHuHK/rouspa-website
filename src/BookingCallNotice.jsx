import { STORE, slotLabel } from './lib/public-copy.js';

const phone = STORE.PHONE.replace(/\D/g, '');

export default function BookingCallNotice({ lang, slots = [], expired = false }) {
  const en = lang === 'en';
  return <div className="booking-call-notice" role="status">
    {expired && <p>{en ? 'The selected time is no longer bookable online. Please call or choose a later time.' : '所選時段已停止線上預約，請致電或改選較晚的時段。'}</p>}
    {slots.length > 0 && <strong>{slots.map(slot => slotLabel(slot.time_label, lang)).join(' · ')}</strong>}
    <a href={`tel:${phone}`}>
      <span>{en ? 'For bookings within one hour, call' : '一小時內之預約請致電'}</span>{' '}
      <b>{phone}</b>
    </a>
  </div>;
}
