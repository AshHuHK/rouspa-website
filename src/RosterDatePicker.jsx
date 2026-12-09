import { useRosterSelection, RosterSelectionTools } from './RosterSelection.jsx';

const minuteLabel = value => `${value >= 1440 ? '翌日 ' : ''}${String(Math.floor(value / 60) % 24).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;

export default function RosterDatePicker({ cells, month, today, lastDate, selected, scheduleFor, onChange, disabled = false }) {
  const selectable = date => date >= today && (!lastDate || date <= lastDate);
  const selection=useRosterSelection({dates:cells.filter(selectable),month,selected,onChange,disabled});
  return <>
    <RosterSelectionTools selection={selection}/>
    <div className="roster-week-labels">{['一', '二', '三', '四', '五', '六', '日'].map(day => <span key={day}>週{day}</span>)}</div>
    <div className="roster-calendar">
      {cells.map(date => {
        const schedule = scheduleFor(date), inMonth = date.startsWith(month), isSelected = selected.includes(date);
        const time = schedule.is_working ? `${minuteLabel(schedule.start_minute)}–${minuteLabel(schedule.end_minute)}` : '休班';
        return <button type="button" key={date} disabled={disabled || !selectable(date)} aria-label={`${date}，${time}`} aria-pressed={isSelected}
          className={`${inMonth ? '' : 'outside'} ${isSelected ? 'selected' : ''} ${schedule.source === 'daily' ? 'override' : ''} ${!schedule.is_working ? 'off' : ''}`}
          {...selection.dateHandlers(date)}>
          <span>{Number(date.slice(-2))}</span><small>{time}</small><em>{schedule.source === 'daily' ? '特別' : schedule.source === 'weekly' ? '每週' : '未排'}</em>
        </button>;
      })}
    </div>
  </>;
}
