import PhotoCrop from '../components/PhotoCrop';
import { ask, choose } from '../lib/dialog';
import { uploadPhoto, updatePersonDirect } from '../lib/api';
import DateInput from '../components/DateInput';
import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { okToCreate, createPersonDirect, submitChangeRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';

export default function AddPersonPage() {
  const { user, role } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const requestedReturn = (location.state as { from?: unknown } | null)?.from;
  const returnTo = typeof requestedReturn === 'string' && requestedReturn.startsWith('/') && !requestedReturn.startsWith('//') ? requestedReturn : '/home';
  const [form, setForm] = useState({ given_name: '', surname: '', sex: 'U', birth_date: '', birth_place: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const submitLock = useRef(false);
  const [error, setError] = useState('');

  const [photo, setPhoto] = useState<File | null>(null);

  function set<K extends keyof typeof form>(k: K, v: string) { setForm(f => ({ ...f, [k]: v })); }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!user || submitLock.current) return;
    if (!form.given_name.trim()) { setError('Please enter the given name'); return; }

    // Lock before the first asynchronous duplicate lookup. Setting React state
    // alone leaves a small window in which two rapid mobile taps can both pass.
    submitLock.current = true;
    setBusy(true);
    setError('');
    try {
      const allowed = await okToCreate(
        [`${form.given_name} ${form.surname}`],
        id => navigate(`/person/${id}`)
      );
      if (!allowed) return;

      const values = {
        ...form,
        sex: form.sex as 'M' | 'F' | 'U',
        birth_date: form.birth_date || null,
        birth_place: form.birth_place || null,
        notes: form.notes || null,
      };

      if (role === 'admin' || role === 'super_admin') {
        const { data, error } = await createPersonDirect(values);
        if (error || !data) {
          setError(error?.message ?? 'Failed to create person.');
          return;
        }
        if (photo) {
          const up = await uploadPhoto(data.id, photo);
          const saved = up.error ? up : await updatePersonDirect(data.id, { photo_url: up.url });
          if (saved.error) await ask('Person added, but the photo was not saved. You can add it from Edit.', '', 'OK', false);
        }
        const next = await choose(`${form.given_name} has been added. What would you like to do next?`, [
          { label: 'Add family details', value: 'family' },
          { label: 'View profile', value: 'profile' },
        ]);
        if (next === 'family') navigate(`/family/${data.id}`);
        else if (next === 'profile') navigate(`/person/${data.id}`);
        else navigate(-1);
      } else {
        const { error } = await submitChangeRequest({
          operation: 'create',
          targetType: 'person',
          targetId: null,
          payload: values,
          summary: `Add person: ${form.given_name} ${form.surname}`,
        });
        if (error) {
          setError(error.message);
          return;
        }
        alert('Submitted for admin approval');
        navigate('/tree');
      }
    } catch (error: any) {
      setError(error?.message || 'Unable to create person. Please try again.');
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="page-title">➕ Add a person</h1>
      <p style={{ color: '#64748b', marginBottom: 16 }}>Open the person afterwards to add their relatives.</p>
      <form onSubmit={handleCreate}>
        <div className="card" onInput={() => setError('')}>
          <label>Given name *</label>
          <input type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} style={{ whiteSpace: 'pre' }} value={form.given_name} onChange={e => set('given_name', e.target.value)} required />
          <label>Surname</label>
          <input type="text" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} style={{ whiteSpace: 'pre' }} value={form.surname} onChange={e => set('surname', e.target.value)} />
          <label>Sex</label>
          <select value={form.sex} onChange={e => set('sex', e.target.value)}>
            <option value="U">Unknown</option><option value="M">Male</option><option value="F">Female</option>
          </select>
          <label>Birth date</label>
          <DateInput value={form.birth_date} onChange={v => set('birth_date', v)} />
          <label>Birth place</label>
          <input value={form.birth_place} onChange={e => set('birth_place', e.target.value)} />
          <label>Notes</label>
          <textarea value={form.notes} onChange={e => set('notes', e.target.value)} />
        </div>
        {(role === 'admin' || role === 'super_admin') && <><label>Photo (optional)</label><PhotoCrop onChange={setPhoto} /></>}

          <div style={{ display: 'flex', gap: 8 }}>
          <button type="submit" className="btn success" disabled={busy}>{busy ? 'Creating...' : 'Add person'}</button>
          <button type="button" className="btn secondary" onClick={() => navigate(returnTo, { replace: true })}>Cancel</button>
        </div>
        {error && <div className="error-msg">{error}</div>}
      </form>
    </div>
  );
}
