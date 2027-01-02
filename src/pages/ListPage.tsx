import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { loadAllData } from '../lib/api';
import { Data, fullName } from '../components/PersonSelect';
import { generationsOf } from '../lib/family';
import type { Person } from '../lib/types';
import { useAuth } from '../context/AuthContext';
import { ask } from '../lib/dialog';
import { supabase } from '../lib/supabase';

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
  const { role } = useAuth();
  const isAdmin = role === 'admin' || role === 'super_admin';
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkLock = useRef(false);
  const [bulkMessage, setBulkMessage] = useState('');
  const [auditRows, setAuditRows] = useState<any[]>([]);
  const issue = searchParams.get('issue') ?? '';
  async function reload() { setData(await loadAllData()); }
  useEffect(() => { void reload(); }, []);
  useEffect(() => { if (isAdmin) void supabase.from('person_delete_audit').select('id,deleted_count,created_at,deleted_people').order('created_at', { ascending: false }).limit(10).then(({data}) => setAuditRows(data ?? [])); }, [isAdmin, bulkBusy]);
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
    const explicitlyShowingIncomplete = showIncomplete || !!issue || connection === 'unconnected' || !!q.trim();
    const completeForDefaultList = ['M', 'F'].includes(p.sex) && gen.has(p.id) && connectedIds.has(p.id);
    const unknownName = /^unknown/i.test(p.given_name ?? '') || /^unkoown/i.test(p.given_name ?? '');
    const generationMatches = connection === 'unconnected' || !only || (gen.has(p.id) && gen.get(p.id)! + 1 === only);
    return match(fullName(p)) && qualityMatch && generationMatches
      && (!q.trim() || !unknownName)
      && (explicitlyShowingIncomplete || completeForDefaultList)
      && (connection === 'all' || (connection === 'connected' ? connectedIds.has(p.id) : !connectedIds.has(p.id)));
  }).sort((a, b) => (gen.get(a.id) ?? 0) - (gen.get(b.id) ?? 0));

  const visibleIds = people.map(p => p.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every(id => selectedIds.includes(id));
  const selectedVisibleCount = people.filter(p => selectedIds.includes(p.id)).length;
  async function bulkDelete() {
    const chosen = people.filter(p => selectedIds.includes(p.id));
    if (!chosen.length || bulkBusy || bulkLock.current) return;
    bulkLock.current = true;
    try {
      const preview = chosen.map(fullName).join('\n');
      if (!await ask('Permanently delete ' + chosen.length + ' selected people? Related family links will be removed.\n\n' + preview + '\n\nAn audit snapshot will be retained.\n\nType DELETE to confirm. This cannot be undone from the app.', 'DELETE', 'Delete selected people')) return;
      setBulkBusy(true); setBulkMessage('');
      try {
        // Let React paint the in-progress label before starting even a fast RPC.
        await new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()));
        const { data: result, error } = await supabase.rpc('admin_bulk_delete_people', { p_person_ids: chosen.map(p => p.id) });
        if (error) throw error;
        setBulkMessage('Deleted ' + Number(result?.deleted_count ?? chosen.length) + ' people. An audit record was saved.');
        setSelectedIds([]);
        await reload();
        const { data: rows } = await supabase.from('person_delete_audit').select('id,deleted_count,created_at,deleted_people').order('created_at', { ascending: false }).limit(10);
        setAuditRows(rows ?? []);
      } catch (error) {
        setBulkMessage(error instanceof Error ? error.message : 'Bulk deletion failed. Refresh and try again.');
      } finally { setBulkBusy(false); }
    } finally { bulkLock.current = false; }
  }

  return (
    <div className="card">
      <h2>{families ? `Families (${couples.length})` : `People (${people.length})`}</h2>
      {issue && <p>Data quality filter: <strong>{({ 'missing-surname': 'Missing surname', 'unknown-sex': 'Unknown gender', 'missing-birth-date': 'Missing birth date', unconnected: 'Unconnected people' } as Record<string, string>)[issue] ?? 'Unknown filter'}</strong> · <Link to="/list/people">Clear filter</Link></p>}
      <input placeholder="Search" value={q} onChange={e => { setQ(e.target.value); setSearchParams(e.target.value ? { q: e.target.value } : {}); }} />
      {!families && isAdmin && <section className="bulk-delete-panel" aria-label="Admin bulk delete">
        <label><input type="checkbox" checked={allVisibleSelected} onChange={e => setSelectedIds(e.target.checked ? visibleIds : [])} /> Select all {people.length} visible people</label>
        <button type="button" className="btn danger sm" disabled={bulkBusy || selectedVisibleCount === 0} onClick={bulkDelete}>{bulkBusy ? 'Deleting…' : 'Delete selected (' + selectedVisibleCount + ')'}</button>
        {bulkMessage && <p role="status" className="empty-state">{bulkMessage}</p>}
      </section>}
      {!families && <label className="incomplete-toggle"><input type="checkbox" checked={showIncomplete} onChange={e => setShowIncomplete(e.target.checked)} /> Show incomplete records (unknown gender, missing generation, or no family links)</label>}
      {!families && <div className="list-filters"><select aria-label="Filter by generation" value={only} disabled={connection === 'unconnected'} onChange={e => setOnly(+e.target.value)}>
        <option value={0}>All generations</option>
        {[...new Set(gen.values())].sort((a, b) => a - b).map(g => <option key={g} value={g + 1}>Generation {g + 1}</option>)}
      </select><select aria-label="Filter connected people" value={connection} onChange={e => setConnection(e.target.value)}><option value="all">All people</option><option value="connected">Connected people</option><option value="unconnected">Unconnected people</option></select></div>}
      {!families && connection === 'unconnected' && only > 0 && (
        <div className="card filter-notice" role="status" aria-live="polite" style={{ color: 'var(--text)', fontSize: '0.92rem', fontWeight: 600 }}>
          Generation filter paused while showing unconnected people. Your previous selection will be restored when you switch back.
        </div>
      )}
      {(families ? couples : people).length === 0 && <p className="empty-state">No matching people. Clear the search or adjust the filters.</p>}
      <div style={{ overflowX: 'auto' }}>
        <table className="list-table">
          <thead><tr>{(families ? ['S.No', 'Husband', 'Wife'] : [...(isAdmin ? ['Select'] : []), 'S.No', 'Name', 'Gender', 'Gen']).map(h => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {families
              ? couples.map((c, i) => <tr key={c.husband.id + c.wife.id}><td>{i + 1}</td><td>{link(c.husband)}</td>
                  <td>{link(c.wife)}{c.order && <small> ({c.order})</small>}</td></tr>)
              : people.map((p, i) => <tr key={p.id}>{isAdmin && <td><input type="checkbox" aria-label={'Select ' + fullName(p)} checked={selectedIds.includes(p.id)} onChange={e => setSelectedIds(prev => e.target.checked ? [...prev, p.id] : prev.filter(id => id !== p.id))} /></td>}<td>{i + 1}</td><td>{link(p)}</td>
                  <td>{p.sex === 'M' ? 'Male' : p.sex === 'F' ? 'Female' : '—'}</td><td>{connectedIds.has(p.id) ? (gen.get(p.id)! + 1) : '—'}</td></tr>)}
          </tbody>
        </table>
      </div>
      {isAdmin && auditRows.length > 0 && <section className="card" aria-label="Recent deletion audit">
        <h3>Recent bulk-delete audit</h3>
        {auditRows.map(entry => {
          const names = (entry.deleted_people ?? []).map((person: any) => [person.given_name, person.surname].filter(Boolean).join(' ')).filter(Boolean);
          return <details key={entry.id} className="request-row"><summary>{entry.deleted_count} people · {new Date(entry.created_at).toLocaleString()}</summary><p>{names.join(', ')}</p><small>Audit ID: {entry.id}</small></details>;
        })}
      </section>}
    </div>
  );
}
