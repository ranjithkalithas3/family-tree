
import { ask } from '../lib/dialog';
import DateInput from '../components/DateInput';
import { avatarOf } from '../lib/avatar';
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { canEditPerson } from '../lib/permissions';
import PhotoCrop from '../components/PhotoCrop';
import { submitChangeRequest, updatePersonDirect, uploadPhoto } from '../lib/api';
import type { Person } from '../lib/types';

export default function PersonFormPage() {
  const { id } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const propose = params.get('propose') === '1';
  const navigate = useNavigate();

  const { role, ownPersonId, editableIds, refreshRole } = useAuth();

  const [person, setPerson] = useState<Person | null>(null);
  const [form, setForm] = useState({
    given_name: '',
    surname: '',
    sex: 'U',
    birth_date: '',
    birth_place: '',
    death_date: '',
    death_place: '',
    notes: '',
  });

  const [living, setLiving] = useState(true);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;

    supabase
      .rpc('get_person_edit_data', { p_id: id })
      .then(({ data, error: loadError }) => {
        if (loadError || !data) {
          setError(loadError?.message || 'Unable to load person');
          return;
        }

        const p = data as Person;

        setPerson(p);
        setLiving(p.is_living !== false);

        setForm({
          given_name: p.given_name ?? '',
          surname: p.surname ?? '',
          sex: p.sex ?? 'U',
          birth_date: p.birth_date ?? '',
          birth_place: p.birth_place ?? '',
          death_date: p.death_date ?? '',
          death_place: p.death_place ?? '',
          notes: p.notes ?? '',
        });
      });
  }, [id]);

  if (!id) return <div>Invalid person</div>;

  if (!person) {
    return (
      <div className="card">
        {error || 'Loading...'}
      </div>
    );
  }

  const perm = canEditPerson(
    person.id,
    ownPersonId,
    editableIds,
    role
  );

  const isDirect = perm === 'direct' && !propose;
  const isApproval =
    perm === 'approval' || (perm === 'direct' && propose);

  const isOwnPerson = person.id === ownPersonId;
  const isAdmin = role === 'admin' || role === 'super_admin';

  if (perm === 'none') {
    return (
      <div className="card">
        You don't have permission to edit this person.
      </div>
    );
  }

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm(current => ({
      ...current,
      [key]: value,
    }));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();

    if (!person || busy) return;

    setBusy(true);
    setError('');

    let photo_url = person.photo_url;

    // Only administrators can upload photos directly.
    if (photoFile && isDirect && isAdmin) {
      const { url, error: photoError } = await uploadPhoto(
        person.id,
        photoFile
      );

      if (photoError) {
        setError('Photo upload failed: ' + photoError.message);
        setBusy(false);
        return;
      }

      photo_url = url;
    }

    const payload: Record<string, any> = {
      given_name: form.given_name,
      surname: form.surname,
      sex: form.sex,
      birth_date: form.birth_date || null,
      birth_place: form.birth_place || null,
      is_living: living,
      death_date: living ? null : form.death_date || null,
      death_place: living ? null : form.death_place || null,
    };

    // Only administrators can change photos.
    if (isAdmin && isDirect) {
      payload.photo_url = photo_url;
    }

    // Notes can be changed by administrators or the person's own account.
    if (isAdmin || isOwnPerson) {
      payload.notes = form.notes || null;
    }

    if (isDirect) {
      const { error: saveError } = await updatePersonDirect(
        person.id,
        payload as Partial<Person>
      );

      setBusy(false);

      if (saveError) {
        setError(saveError.message);
        return;
      }

      await refreshRole();
      navigate(`/person/${person.id}`);
      return;
    }

    if (isApproval) {
      const { error: requestError } = await submitChangeRequest({
        operation: 'update',
        targetType: 'person',
        targetId: person.id,
        payload,
        summary: `Update: ${form.given_name} ${form.surname}`,
      });

      setBusy(false);

      if (requestError) {
        setError(requestError.message);
        return;
      }

      alert('Submitted for admin approval');
      navigate(`/person/${person.id}`);
    }
  }

  async function removePhoto() {
    if (!person || !isDirect || !isAdmin || busy) return;

    if (!(await ask('Remove this photo?', '', 'Remove'))) {
      return;
    }

    setBusy(true);

    const { error: removeError } = await updatePersonDirect(
      person.id,
      { photo_url: null }
    );

    setBusy(false);

    if (removeError) {
      alert(removeError.message);
      return;
    }

    setPerson({
      ...person,
      photo_url: null,
    });

    setPhotoFile(null);
  }

  return (
    <div>
      <h1 className="page-title">
        {isDirect ? 'Edit' : 'Propose edit'} — {person.given_name} {person.surname}
      </h1>

      {isApproval && (
        <div
          className="card"
          style={{
            background: '#fef3c7',
            borderColor: '#f59e0b',
          }}
        >
          Your changes will be reviewed by an admin before going live.
        </div>
      )}

      <form onSubmit={handleSave}>
        <div className="card" onInput={() => setError('')}>
          <label>Given name *</label>
          <input
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            style={{ whiteSpace: 'pre' }}
            value={form.given_name}
            onChange={e => set('given_name', e.target.value)}
            required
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

          <label>
            <input
              type="checkbox"
              checked={living}
              onChange={e => setLiving(e.target.checked)}
              style={{
                width: 'auto',
                marginRight: 8,
              }}
            />
            This person is living
          </label>

          {!living && (
            <>
              <label>Death date</label>
              <DateInput
                value={form.death_date}
                onChange={v => set('death_date', v)}
              />

              <label>Death place</label>
              <input
                value={form.death_place}
                onChange={e => set('death_place', e.target.value)}
              />
            </>
          )}

          {(isAdmin || isOwnPerson) && (
            <>
              <label>Notes</label>
              <textarea
                value={form.notes}
                onChange={e => set('notes', e.target.value)}
              />
            </>
          )}

          <label>Photo</label>

          <img
            src={avatarOf(person)}
            alt=""
            className="person-photo"
            style={{ marginBottom: 8 }}
          />

          {isDirect && isAdmin && (
            <>
              <PhotoCrop onChange={setPhotoFile} />

              {person.photo_url && (
                <button
                  type="button"
                  className="btn sm secondary"
                  onClick={removePhoto}
                  disabled={busy}
                >
                  Remove photo
                </button>
              )}
            </>
          )}

          {!isAdmin && (
            <p>
              Photo changes require administrator assistance.
            </p>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="submit"
            className="btn"
            disabled={busy}
          >
            {busy
              ? 'Saving...'
              : isDirect
                ? 'Save'
                : 'Submit for approval'}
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
