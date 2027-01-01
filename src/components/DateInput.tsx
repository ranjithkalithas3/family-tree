const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// shows a calendar, stores the GEDCOM form "12 MAR 1950"
export default function DateInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  // The family-tree database and users are operated in India time. Avoid UTC/device-timezone
  // rollovers that can incorrectly reject today's date or allow tomorrow's date near midnight.
  const indiaParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const indiaDate = Object.fromEntries(indiaParts.map(part => [part.type, part.value]));
  const today = `${indiaDate.year}-${indiaDate.month}-${indiaDate.day}`;
  const m = value.match(/^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/);
  const iso = m ? `${m[3]}-${String(M.indexOf(m[2].toUpperCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
  const isFuture = !!iso && iso > today;
  return (
    <div>
      <input type="date" value={iso} max={today} aria-invalid={isFuture} onChange={e => {
        const selected = e.target.value;
        if (selected && selected > today) return;
        const [y, mo, d] = selected.split('-');
        onChange(selected ? `${+d} ${M[+mo - 1]} ${y}` : '');
      }} />
      {isFuture && <small className="error-msg" role="alert">Birth date cannot be in the future.</small>}
      {value && !iso && <small>Saved value: {value} (pick a date to replace it)</small>}
    </div>
  );
}
