import { useEffect, useRef, useState } from 'react';

const minuteLabel = value => `${value >= 1440 ? '翌日 ' : ''}${String(Math.floor(value / 60) % 24).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;

// Touch keeps normal page scrolling. Two taps provide the same date range that
// a mouse drag selects, without capturing a finger's vertical scroll gesture.
export default function RosterDatePicker({ cells, month, today, lastDate, selected, scheduleFor, onChange, disabled = false }) {
  const [rangeMode, setRangeMode] = useState(false), [rangeStart, setRangeStart] = useState(null);
  const gesture = useRef(null), pointerType = useRef(null);
  useEffect(() => {
    const stop = () => { gesture.current = null; };
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return () => { window.removeEventListener('pointerup', stop); window.removeEventListener('pointercancel', stop); };
  }, []);

  const selectable = date => !disabled && date >= today && (!lastDate || date <= lastDate);
  const monthDates = cells.filter(date => date.startsWith(month) && selectable(date));
  const isWeekend = date => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
  function update(dates) { onChange([...new Set(dates)].sort()); }
  function range(first, last) { return cells.filter(date => selectable(date) && date >= (first < last ? first : last) && date <= (first > last ? first : last)); }
  function shortcut(dates) { setRangeMode(false); setRangeStart(null); gesture.current = null; update(dates); }
  function select(date) {
    if (!selectable(date)) return;
    if (!rangeMode) { update(selected.includes(date) ? selected.filter(value => value !== date) : [...selected, date]); return; }
    if (!rangeStart) { update([...selected, date]); setRangeStart(date); }
    else { update([...selected, ...range(rangeStart, date)]); setRangeStart(null); setRangeMode(false); }
  }
  const hint = !rangeMode ? '點一下加入，再點一下取消；滑鼠可拖曳批次加入或取消。' : rangeStart ? `起日 ${rangeStart}；請點選迄日。` : '先點選起日，再點選迄日；加入後可繼續逐日取消。';

  return <>
    <div className="roster-selection-tools" role="group" aria-label="排班日期多選">
      <button type="button" disabled={disabled || !monthDates.length} onClick={() => shortcut(monthDates)}>全選本月</button>
      <button type="button" disabled={disabled || !monthDates.length} onClick={() => shortcut(monthDates.filter(date => !isWeekend(date)))}>只選平日</button>
      <button type="button" disabled={disabled || !selected.some(isWeekend)} onClick={() => shortcut(selected.filter(date => !isWeekend(date)))}>取消週六、日</button>
      <button type="button" disabled={disabled || !selected.length} onClick={() => shortcut([])}>清空選取</button>
      <button type="button" disabled={disabled} aria-pressed={rangeMode} onClick={() => { setRangeMode(value => !value); setRangeStart(null); gesture.current = null; }}>{rangeMode ? '退出連續日期' : '選擇連續日期'}</button>
      {rangeMode && <button type="button" disabled={disabled || !rangeStart} onClick={() => setRangeStart(null)}>清除起日</button>}
      <p className="muted" role="status">已選 {selected.length} 日。{hint}按「套用到所選日期」才會儲存。</p>
    </div>
    <div className="roster-week-labels">{['一', '二', '三', '四', '五', '六', '日'].map(day => <span key={day}>週{day}</span>)}</div>
    <div className="roster-calendar">
      {cells.map(date => {
        const schedule = scheduleFor(date), inMonth = date.startsWith(month), isSelected = selected.includes(date);
        const time = schedule.is_working ? `${minuteLabel(schedule.start_minute)}–${minuteLabel(schedule.end_minute)}` : '休班';
        return <button type="button" key={date} disabled={!selectable(date)} aria-label={`${date}，${time}`} aria-pressed={isSelected}
          className={`${inMonth ? '' : 'outside'} ${isSelected ? 'selected' : ''} ${schedule.source === 'daily' ? 'override' : ''} ${!schedule.is_working ? 'off' : ''}`}
          onPointerDown={event => {
            pointerType.current = event.pointerType;
            if (event.pointerType === 'mouse' && event.button === 0 && !rangeMode && selectable(date)) {
              const include = !selected.includes(date);
              gesture.current = { start: date, base: selected, include };
              update(include ? [...selected, date] : selected.filter(value => value !== date));
            }
          }}
          onPointerEnter={event => {
            const current = gesture.current;
            if (event.pointerType === 'mouse' && event.buttons & 1 && current && selectable(date) && !rangeMode) {
              const dates = range(current.start, date);
              update(current.include ? [...current.base, ...dates] : current.base.filter(value => !dates.includes(value)));
            }
          }}
          onClick={event => {
            // Mouse selection already occurred on pointerdown/enter. Keyboard
            // clicks have detail 0; touch clicks arrive after scrolling settles.
            if (rangeMode || event.detail === 0 || pointerType.current !== 'mouse') select(date);
          }}>
          <span>{Number(date.slice(-2))}</span><small>{time}</small><em>{schedule.source === 'daily' ? '特別' : schedule.source === 'weekly' ? '每週' : '未排'}</em>
        </button>;
      })}
    </div>
  </>;
}
