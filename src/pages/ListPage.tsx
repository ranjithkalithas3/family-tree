import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { loadAllData } from '../lib/api';
import { Data, fullName } from '../components/PersonSelect';
import { generationsOf } from '../lib/family';
import type { Person } from '../lib/types';

const nth = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n < 4 ? n : 0]}`;
const link = (p: Person) => <Link to={`/person/${p.id}`}>{fullName(p)}</Link>;

export default function ListPage() {
  const { kind } = useParams<{ kind: string }>();
  const [data, setData] = useState<Data | null>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [q, setQ] = useState(searchParams.get('q') ?? '');
  const [only, setOnly] = useState(0);
  const [connection, setConnection] = useState('all');
  const [showIncomplete, setShowIncomplete] = useState(false);
  const issue = searchParams.get('issue') ?? '';
  useEffect(() => { loadAllData().then(setData); }, []);
  useEffect(() => { setQ(searchParams.get('q') ?? ''); }, [searchParams]);
  if (!data) return <div>Loading...</div>;
  const gen = generationsOf(data);
  const byId = new Map(data.persons.map(p => [p.id, p]));
  const normalize = (value: string) => value.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  const match = (t: string) => normalize(t).replace(/\s/g, '').includes(normalize(q).replace(/\s/g, ''));
  const connectedIds = new Set<string>();
  data.families.forEach(f => { if (f.husband_id) connectedIds.add(f.husband_id); if (f.wife_id) connectedIds.add(f.wife_id); });
  data.familyChildren.forEach(link => connectedIds.add(link.child_id));
  const families = kind === 'families';

  // one row per couple; records with only one side are not listed
  const wives = new Map<string, string[]>();
  data.families.forEach(f => {
    if (!byId.has(f.husband_id ?? '') || !byId.has(f.wife_id ?? '')) return;
    const list = wives.get(f.husband_id!) ?? [];
    if (!list.includes(f.wife_id!)) wives.set(f.husband_id!, [...list, f.wife_id!]);
  });
  const couples = [...wives].sort((a, b) => gen.get(a[0])! - gen.get(b[0])!)
    .flatMap(([h, list]) => list.map((w, i) => ({ husband: byId.get(h)!, wife: byId.get(w)!, order: list.length > 1 ? `${nth(i + 1)} wife` : '' })))
    .filter(c => match(`${fullName(c.husband)} ${fullName(c.wife)}`));
  const people = data.persons.filter(p => {
    const qualityMatch = issue === 'missing-surname' ? !p.surname?.trim()
      : issue === 'unknown-sex' ? !['M', 'F'].includes(p.sex)
      : issue === 'missing-birth-date' ? !p.birth_date
      : issue === 'unconnected' ? !connectedIds.has(p.id)
      : true;
    const explicitlyShowingIncomplete = showIncomplete || !!issue || connection === 'unconnected';
    const completeForDefaultList = ['M', 'F'].includes(p.sex) && gen.has(p.id) && connectedIds.has(p.id);
    return match(fullName(p)) && qualityMatch && (!only || gen.get(p.id)! + 1 === only)
      && (explicitlyShowingIncomplete || completeForDefaultList)
      && (connection === 'all' || (connection === 'connected' ? connectedIds.has(p.id) : !connectedIds.has(p.id)));
  }).sort((a, b) => (gen.get(a.id) ?? 0) - (gen.get(b.id) ?? 0));

  return (
    <div className="card">
      <h2>{families ? `Families (${couples.length})` : `People (${people.length})`}</h2>
      {issue && <p>Data quality filter: <strong>{({ 'missing-surname': 'Missing surname', 'unknown-sex': 'Unknown gender', 'missing-birth-date': 'Missing birth date', unconnected: 'Unconnected people' } as Record<string, string>)[issue] ?? 'Unknown filter'}</strong> · <Link to="/list/people">Clear filter</Link></p>}
      <input placeholder="Search" value={q} onChange={e => { setQ(e.target.value); setSearchParams(e.target.value ? { q: e.target.value } : {}); }} />
      {!families && <label className="incomplete-toggle"><input type="checkbox" checked={showIncomplete} onChange={e => setShowIncomplete(e.target.checked)} /> Show incomplete records (unknown gender, missing generation, or no family links)</label>}
      {!families && <div className="list-filters"><select aria-label="Filter by generation" value={only} onChange={e => setOnly(+e.target.value)}>
        <option value={0}>All generations</option>
        {[...new Set(gen.values())].sort((a, b) => a - b).map(g => <option key={g} value={g + 1}>Generation {g + 1}</option>)}
      </select><select aria-label="Filter connected people" value={connection} onChange={e => setConnection(e.target.value)}><option value="all">All people</option><option value="connected">Connected people</option><option value="unconnected">Unconnected people</option></select></div>}
      {(families ? couples : people).length === 0 && <p className="empty-state">No matching people. Clear the search or adjust the filters.</p>}
      <div style={{ overflowX: 'auto' }}>
        <table className="list-table">
          <thead><tr>{(families ? ['S.No', 'Husband', 'Wife'] : ['S.No', 'Name', 'Gender', 'Gen']).map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {families
              ? couples.map((c, i) => <tr key={c.husband.id + c.wife.id}><td>{i + 1}</td><td>{link(c.husband)}</td>
                  <td>{link(c.wife)}{c.order && <small> ({c.order})</small>}</td></tr>)
              : people.map((p, i) => <tr key={p.id}><td>{i + 1}</td><td>{link(p)}</td>
                  <td>{p.sex === 'M' ? 'Male' : p.sex === 'F' ? 'Female' : '—'}</td><td>{connectedIds.has(p.id) ? (gen.get(p.id)! + 1) : '—'}</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
