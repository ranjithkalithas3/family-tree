import { useState } from 'react';
import { findParents, findSpouses } from '../lib/api';
import type { Person, Family, FamilyChild } from '../lib/types';

export type Data = { persons: Person[]; families: Family[]; familyChildren: FamilyChild[] };
export const fullName = (p?: Person) => p ? `${p.given_name ?? ''} ${p.surname ?? ''}`.trim() : '';

export default function PersonSelect({ data, value, onChange, filter, filterHint, placeholder = 'Type a name to search' }:
  { data: Data; value: string; onChange: (id: string) => void; filter?: (p: Person) => boolean; filterHint?: string; placeholder?: string }) {
  const [q, setQ] = useState('');
  const selected = data.persons.find(p => p.id === value);
  const hint = (p: Person) => {
    const father = findParents(p.id, data.families, data.familyChildren, data.persons)[0];
    const spouses = findSpouses(p.id, data.families, data.persons).map(item => fullName(item.spouse));
    return [
      p.birth_date,
      father && `child of ${fullName(father)}`,
      spouses.length ? `married to ${spouses.join(', ')}` : 'not currently linked as married',
    ].filter(Boolean).join(' · ');
  };
  if (selected) return (
    <div className="picked"><span>{fullName(selected)} <small>{hint(selected)}</small></span>
      <button type="button" className="btn sm secondary" onClick={() => onChange('')}>Change</button></div>
  );
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  const compact = (value: string) => normalize(value).replace(/\s/g, '');
  const matches = q.trim() ? data.persons
    .filter(p => (!filter || filter(p)) && !/unknown/i.test(p.given_name ?? '') && (normalize(fullName(p)).includes(normalize(q)) || compact(fullName(p)).includes(compact(q))))
    .slice(0, 20) : [];
  return (
    <div>
      {filterHint && <small className="field-hint">{filterHint}</small>}
      <input
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={q}
        onChange={e => setQ(e.currentTarget.value)}
        placeholder={placeholder}
      />
      {matches.map(p => (
        <button type="button" key={p.id} className="option" onClick={() => { onChange(p.id); setQ(''); }}>
          {fullName(p)} <small>{hint(p)}</small></button>
      ))}
      {q.trim() && matches.length === 0 && <div><small>No match found</small></div>}
    </div>
  );
}
