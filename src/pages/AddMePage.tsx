
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { loadAllData, submitChangeRequest, approveRequest, okToCreate } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import PersonSelect, { Data, fullName } from '../components/PersonSelect';
import DateInput from '../components/DateInput';
import { supabase } from '../lib/supabase';

export default function AddMePage() {
  const { user, ownPersonId, role, refreshRole } = useAuth();
  const navigate = useNavigate();

  const [data, setData] = useState<Data | null>(null);
  const [claimableIds, setClaimableIds] = useState<Set<string>>(new Set());
  const [existing, setExisting] = useState('');
  const [isNew, setIsNew] = useState(false);
  const [form, setForm] = useState({
    given_name: '',
    surname: '',
    sex: 'U',
    birth_date: '',
    birth_place: '',
  });
  const [busy, setBusy] = useState(false);
  const submitLock = useRef(false);
  const [error, setError] = useState('');

  const set = (k: keyof typeof form, v: string) =>
    setForm(f => ({ ...f, [k]: v }));

  const isAdmin = role === 'admin' || role === 'super_admin';

  useEffect(() => {
    async function load() {
      try {
        const [tree, claimable] = await Promise.all([
          loadAllData(),
          supabase.rpc('get_claimable_person_ids'),
        ]);

        if (claimable.error) throw claimable.error;

        setData(tree);
        setClaimableIds(
          new Set((claimable.data ?? []).map((id: string) => id))
        );
      } catch (e: any) {
        setError(e.message || 'Unable to load family data');
      }
    }

    load();
  }, []);

  if (ownPersonId) {
    return <div className="card">You are already linked in the tree.</div>;
  }

  if (!data || !user) {
    return <div className="card">{error || 'Loading...'}</div>;
  }

  async function finish() {
    await refreshRole();
    navigate('/link-parents');
  }

  async function submitRequest(params: {
    operation: 'claim' | 'create';
    targetId: string | null;
    payload: Record<string, any>;
    summary: string;
  }) {
    setBusy(true);
    setError('');

    const { data: requestData, error: submitError } = await submitChangeRequest({
      operation: params.operation,
      targetType: 'person',
      targetId: params.targetId,
      payload: params.payload,
      summary: params.summary,
    });

    if (submitError) {
      setError(submitError.message);
      setBusy(false);
      return;
    }

    if (isAdmin) {
      if (!requestData?.id) {
        setError('The request was submitted, but its ID could not be retrieved. Please ask an administrator to review it.');
        setBusy(false);
        return;
      }

      const { error: approvalError } = await approveRequest(requestData.id);

      if (approvalError) {
        setError(approvalError.message);
        setBusy(false);
        return;
      }

      setBusy(false);
      await finish();
      return;
    }

    setBusy(false);
    alert('Your request has been submitted. An admin must approve it before your account is linked.');
    navigate('/');
  }

  async function claim() {
    if (submitLock.current || busy) return;
    const person = data!.persons.find(p => p.id === existing);
    if (!person || !claimableIds.has(existing)) {
      setError('Please select an available person from the list.');
      return;
    }
    if (!confirm(`Request to link your account to ${fullName(person)}?`)) return;

    submitLock.current = true;
    setBusy(true);
    try {
      await submitRequest({
        operation: 'claim', targetId: existing, payload: {},
        summary: `Request to claim ${fullName(person)}`,
      });
    } finally {
      submitLock.current = false;
    }
  }

  async function create() {
    if (submitLock.current || busy) return;
    if (!form.given_name.trim()) {
      setError('Given name is required');
      return;
    }

    // Lock before duplicate lookup so two fast taps cannot create two requests.
    submitLock.current = true;
    setBusy(true);
    setError('');
    try {
      if (!(await okToCreate([`${form.given_name} ${form.surname}`], id => navigate(`/person/${id}`)))) return;
      await submitRequest({
        operation: 'create',
        targetId: null,
        payload: {
          ...form,
          given_name: form.given_name,
          surname: form.surname,
          birth_date: form.birth_date || null,
          birth_place: form.birth_place || null,
          is_living: true,
          link_to_requester: true,
        },
        summary: `Add me to the family tree: ${form.given_name} ${form.surname}`,
      });
    } catch (e: any) {
      setError(e?.message || 'Unable to submit your request. Please try again.');
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="page-title">👤 Add me to the family tree</h1>

      <div className="card">
        <label>Are you already in the tree? Search your name</label>

        <PersonSelect
          data={data}
          value={existing}
          onChange={setExisting}
          filter={p => claimableIds.has(p.id) && p.is_living}
        />

        {existing && (
          <button
            className="btn success"
            disabled={busy}
            onClick={claim}
          >
            {busy ? 'Submitting...' : 'Request to link my account'}
          </button>
        )}

        {!existing && !isNew && (
          <button
            className="btn secondary"
            onClick={() => setIsNew(true)}
          >
            Not found? Create new
          </button>
        )}
      </div>

      {isNew && !existing && (
        <div className="card">
          <label>Given name *</label>
          <input
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            style={{ whiteSpace: 'pre' }}
            value={form.given_name}
            onChange={e => set('given_name', e.target.value)}
          />

          <label>Surname</label>
          <input
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            style={{ whiteSpace: 'pre' }}
            value={form.surname}
            onChange={e => set('surname', e.target.value)}
          />

          <label>Sex</label>
          <select
            value={form.sex}
            onChange={e => set('sex', e.target.value)}
          >
            <option value="U">Unknown</option>
            <option value="M">Male</option>
            <option value="F">Female</option>
          </select>

          <label>Birth date</label>
          <DateInput
            value={form.birth_date}
            onChange={v => set('birth_date', v)}
          />

          <label>Birth place</label>
          <input
            value={form.birth_place}
            onChange={e => set('birth_place', e.target.value)}
          />

          <button
            className="btn success"
            disabled={busy}
            onClick={create}
          >
            {busy ? 'Submitting...' : 'Submit request to add me'}
          </button>
        </div>
      )}

      {error && <div className="error-msg">{error}</div>}
    </div>
  );
}
