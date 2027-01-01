const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// shows a calendar, stores the GEDCOM form "12 MAR 1950"
export default function DateInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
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
