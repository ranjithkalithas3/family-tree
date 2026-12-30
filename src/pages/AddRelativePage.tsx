
import DateInput from '../components/DateInput';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { submitChangeRequest, approveRequest } from '../lib/api';
import type { Person } from '../lib/types';

export default function AddRelativePage() {
  const { id: anchorId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { role } = useAuth();

  const canAddExtendedRelations =
    role === 'admin' || role === 'super_admin';

  const [anchor, setAnchor] = useState<Person | null>(null);
  const [relationship, setRelationship] = useState<
    'spouse' | 'child' | 'parent' | 'sibling'
  >('spouse');

  const [form, setForm] = useState({
    given_name: '',
    surname: '',
    sex: 'U',
    birth_date: '',
    birth_place: '',
    notes: '',
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!anchorId) return;

    supabase
      .from('public_persons')
      .select(
        'id,given_name,surname,sex,birth_date,birth_place,death_date,death_place,is_living,photo_url,given_name_ta,surname_ta'
      )
      .eq('id', anchorId)
      .single()
      .then(({ data, error: loadError }) => {
        if (loadError || !data) {
          setError(loadError?.message || 'Unable to load person');
          return;
        }

        setAnchor(data as unknown as Person);
      });
  }, [anchorId]);

  if (!anchorId) {
    return <div>Invalid person</div>;
  }

  if (!anchor) {
    return (
      <div className="card">
        {error || 'Loading...'}
      </div>
    );
  }

  function set<K extends keyof typeof form>(
    key: K,
    value: string
  ) {
    setForm(current => ({
      ...current,
      [key]: value,
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const anchorPerson = anchor;

    if (!anchorPerson) {
      setError('Unable to load the selected person.');
      return;
    }

    if (
      !canAddExtendedRelations &&
      relationship !== 'spouse' &&
      relationship !== 'child'
    ) {
      setError(
        'Normal users can add only spouses and children. Please link existing parents.'
      );
      return;
    }

    setBusy(true);
    setError('');

    const payload = {
      given_name: form.given_name,
      surname: form.surname,
      sex: form.sex,
      birth_date: form.birth_date || null,
      birth_place: form.birth_place || null,
      notes: form.notes || null,
      relationship: {
        kind: relationship,
        anchor_id: anchorId,
      },
    };

    const { error: submitError } = await submitChangeRequest({
      operation: 'create',
      targetType: 'person',
      targetId: null,
      payload,
      summary: `Add ${relationship} of ${anchorPerson.given_name} ${anchorPerson.surname}: ${form.given_name} ${form.surname}`,
    });

    if (submitError) {
      setError(submitError.message);
      setBusy(false);
      return;
    }

    if (role === 'admin' || role === 'super_admin') {
      const { data: userData } = await supabase.auth.getUser();

      const userId = userData.user?.id;

      if (userId) {
        const { data: latest, error: requestError } =
          await supabase
            .from('change_requests')
            .select('id')
            .eq('requested_by', userId)
            .eq('status', 'pending')
            .order('created_at', { ascending: false })
            .limit(1)
            .single();

        if (requestError) {
          setError(requestError.message);
          setBusy(false);
          return;
        }

        if (latest) {
          const { error: approvalError } =
            await approveRequest(latest.id);

          if (approvalError) {
            setError(approvalError.message);
            setBusy(false);
            return;
          }
        }
      }
    }

    setBusy(false);

    alert(
      role === 'admin' || role === 'super_admin'
        ? 'Added successfully'
        : 'Submitted for admin approval'
    );

    navigate(`/person/${anchorId}`);
  }

  return (
    <div>
      <h1 className="page-title">
        ➕ Add relative of {anchor.given_name} {anchor.surname}
      </h1>

      <form onSubmit={handleSubmit}>
        <div className="card">
          <label>Relationship to {anchor.given_name}</label>

          <select
            value={relationship}
            onChange={e =>
              setRelationship(
                e.target.value as
                  | 'spouse'
                  | 'child'
                  | 'parent'
                  | 'sibling'
              )
            }
          >
            <option value="spouse">Spouse</option>
            <option value="child">Child</option>

            {canAddExtendedRelations && (
              <>
                <option value="parent">Parent</option>
                <option value="sibling">Sibling</option>
              </>
            )}
          </select>

          <label>Given name *</label>
          <input
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={form.given_name}
            onChange={e => set('given_name', e.target.value)}
            required
          />

          <label>Surname</label>
          <input
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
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

          <label>Notes</label>
          <textarea
            value={form.notes}
            onChange={e => set('notes', e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="submit"
            className="btn"
            disabled={busy}
          >
            {busy ? 'Submitting...' : 'Submit'}
          </button>

          <button
            type="button"
            className="btn secondary"
            onClick={() => navigate(-1)}
          >
            Cancel
          </button>
        </div>

        {error && (
          <div className="error-msg">
            {error}
          </div>
        )}
      </form>
    </div>
  );
}
