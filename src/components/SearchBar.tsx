import { avatarOf } from '../lib/avatar';
import { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import type { Person } from '../lib/types';

function isUnknown(p: Person): boolean {
  return /^unknown/i.test(p.given_name) || /^unkoown/i.test(p.given_name);
}

export default function SearchBar() {
  const [q, setQ] = useState('');
  const [persons, setPersons] = useState<Person[]>([]);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  useEffect(() => { setQ(''); setOpen(false); }, [pathname]);
  // reload on every page change and each time the box is opened, so new people are found
  useEffect(() => {
    let active = true;
    setLoaded(false);
    supabase.from('public_persons').select('id,given_name,surname,sex,birth_date,is_living,photo_url')
      .then(({ data }) => {
        if (!active) return;
        setPersons((data ?? []) as Person[]);
        setLoaded(true);
      });
    return () => { active = false; };
  }, [pathname, open]);
  const allResults = useMemo(() => {
    const normalize = (value: string) => value.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
    const query = normalize(q);
    if (!query) return [];
    const compactQuery = query.replace(/\s/g, '');
    return persons.filter(p => !isUnknown(p)).map(p => {
      const name = normalize(`${p.given_name ?? ''} ${p.surname ?? ''}`);
      const compactName = name.replace(/\s/g, '');
      let score = -1;
      if (name === query || compactName === compactQuery) score = 100;
      else if (name.startsWith(query) || compactName.startsWith(compactQuery)) score = 80;
      else if (name.includes(query) || compactName.includes(compactQuery)) score = 60;
      else if (name.split(' ').some(w => w.startsWith(query))) score = 40;
      return { p, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || `${a.p.given_name} ${a.p.surname}`.localeCompare(`${b.p.given_name} ${b.p.surname}`));
  }, [q, persons]);
  const results = allResults.slice(0, 12).map(item => item.p);
  const handleSelect = (id: string) => { navigate(`/person/${id}`); setQ(''); setOpen(false); };
  return (
    <div className="header-search">
      <input type="search" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
        placeholder="Search by name…" value={q}
        onChange={e => { setQ(e.currentTarget.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && q.trim() && loaded && results.length === 0 && (
        <div className="search-results search-empty">No results found</div>
      )}
      {open && results.length > 0 && (
        <ul className="search-results">
          {results.map(p => (
            <li key={p.id}>
              <button onMouseDown={e => e.preventDefault()} onClick={() => handleSelect(p.id)}>
                <span className={p.sex === 'M' ? 'sex-m' : p.sex === 'F' ? 'sex-f' : ''}>
                  {p.sex === 'M' ? '♂' : p.sex === 'F' ? '♀' : '·'}
                </span>
                <img src={avatarOf(p)} alt="" width={28} height={28} style={{ borderRadius: '50%', objectFit: 'cover' }} />
                <span style={{ flex: 1 }}>{p.given_name} {p.surname}</span>
                {p.birth_date && <span style={{ color: '#94a3b8', fontSize: '0.8rem' }}>{p.birth_date.match(/\d{4}/)?.[0]}</span>}
              </button>
            </li>
          ))}
          {allResults.length > 12 && (
            <li>
              <button type="button" className="search-view-all" onMouseDown={e => e.preventDefault()}
                onClick={() => { navigate(`/list/people?q=${encodeURIComponent(q.trim())}`); setOpen(false); }}>
                View all {allResults.length} results (showing 12)
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
