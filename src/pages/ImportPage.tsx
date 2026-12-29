import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { parseGedcom } from '../gedcom/parser';

export default function ImportPage() {
  const { role } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [existingCount, setExistingCount] = useState<number | null>(null);
  const [forceReplace, setForceReplace] = useState(false);

  useEffect(() => {
    supabase.from('persons').select('*', { count: 'exact', head: true })
      .then(({ count }) => setExistingCount(count ?? 0));
  }, []);

  const preview = useMemo(() => {
    if (!text.trim()) return null;
    try {
      const parsed = parseGedcom(text);
      return {
        persons: parsed.individuals.size,
        families: parsed.families.size,
        data: parsed,
      };
    } catch {
      return null;
    }
  }, [text]);

  if (role !== 'super_admin') {
    return <div className="card">Only super admin can import.</div>;
  }

  async function handleFile(file: File) {
    const content = await file.text();
    setText(content);
    setResult(`📄 Loaded ${file.name} (${content.length.toLocaleString()} chars)`);
  }

  async function handleImport() {
    if (!preview) { alert('Paste GEDCOM text or choose a .ged file first'); return; }
    if (preview.persons === 0) { alert('No persons found in the text. Check that the file is complete.'); return; }
    if (existingCount && existingCount > 0 && !forceReplace) {
      alert(`Database has ${existingCount} persons. Tick "Replace existing data" to wipe family data and re-import.`);
      return;
    }
    if (forceReplace && existingCount && existingCount > 0) {
      if (!confirm(`Replace all family data with ${preview.persons} persons and ${preview.families} families?\nSuper Admin and user accounts will NOT be deleted.`)) return;
    }

    setBusy(true); setResult('');
    try {
      const persons = Array.from(preview.data.individuals.values()).map(p => ({
        temp_id: p.id,
        given_name: p.givenName || 'Unknown',
        surname: p.surname,
        sex: p.sex,
        birth_date: p.birthDate ?? null,
        birth_place: p.birthPlace ?? null,
        death_date: p.deathDate ?? null,
        death_place: p.deathPlace ?? null,
        is_living: !p.deceased,
      }));
      const families = Array.from(preview.data.families.values()).map(f => ({
        temp_id: f.id,
        husband_temp_id: f.husband ?? null,
        wife_temp_id: f.wife ?? null,
        marriage_date: f.marriageDate ?? null,
        marriage_place: f.marriagePlace ?? null,
        marriage_status: f.marriageStatus ?? null,
        children_temp_ids: f.children,
      }));

      const { data, error } = await supabase.rpc('import_gedcom', {
        p_persons: persons,
        p_families: families,
        p_force_replace: forceReplace || (existingCount ?? 0) > 0,
      });
      if (error) throw error;

      setResult(`✅ Imported ${data.persons_imported} persons and ${data.families_imported} families.`);
      setExistingCount(data.persons_imported);
    } catch (e: any) {
      setResult('❌ ' + (e.message ?? 'Import failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="page-title">📥 Import GEDCOM</h1>

      {existingCount !== null && existingCount > 0 && (
        <div className="card" style={{ borderColor: '#f59e0b', background: '#fffbeb' }}>
          <h3>⚠️ Database currently has {existingCount} persons</h3>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input type="checkbox" checked={forceReplace} onChange={e => setForceReplace(e.target.checked)} style={{ width: 'auto' }} />
            Replace existing family data (keeps Super Admin + user logins)
          </label>
        </div>
      )}

      <div className="card">
        <h3>1. Choose .ged file from phone</h3>
        <input
          type="file"
          accept=".ged,.txt,text/plain"
          onChange={e => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
          style={{ width: '100%', padding: 8 }}
        />
      </div>

      <div className="card">
        <h3>2. Or paste GEDCOM text</h3>
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          style={{ width: '100%', minHeight: 220, fontFamily: 'monospace', fontSize: '0.75rem' }}
          placeholder="0 HEAD&#10;1 GEDC..."
        />
      </div>

      {preview && (
        <div className="card" style={{ background: preview.families > 0 ? '#f0fdf4' : '#fef2f2', borderColor: preview.families > 0 ? '#16a34a' : '#dc2626' }}>
          <h3>Preview</h3>
          <div><strong>Persons detected:</strong> {preview.persons}</div>
          <div><strong>Families detected:</strong> {preview.families}</div>
          {preview.persons < 211 && (
            <div style={{ marginTop: 8, color: '#b91c1c' }}>
              ⚠️ Expected ~211 persons. Text may be incomplete/truncated.
            </div>
          )}
          {preview.families === 0 && (
            <div style={{ marginTop: 8, color: '#b91c1c' }}>
              ⚠️ No families found. The file text probably cuts off before `@F0@ FAM`.
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn" onClick={handleImport} disabled={busy || !preview}>
          {busy ? 'Importing...' : 'Import'}
        </button>
        {result && <span style={{ alignSelf: 'center', fontSize: '0.9rem' }}>{result}</span>}
      </div>

      {result.startsWith('✅') && (
        <button className="btn success" style={{ marginTop: 12 }} onClick={() => navigate('/tree')}>
          Go to Tree →
        </button>
      )}
    </div>
  );
}
