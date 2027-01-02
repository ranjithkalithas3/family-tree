
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { toTamil } from '../lib/tamil';
import { useAuth } from '../context/AuthContext';
import { canEditPerson } from '../lib/permissions';
import type { Person } from '../lib/types';

export default function TamilName({ person }: { person: Person }) {
  const {
    session,
    role,
    ownPersonId,
    editableIds,
  } = useAuth();

  const [name, setName] = useState({
    given_name_ta: '',
    surname_ta: '',
  });

  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const canEdit =
    !!session &&
    canEditPerson(
      person.id,
      ownPersonId,
      editableIds,
      role
    ) === 'direct';

  const auto = (value?: string | null) =>
    (value ?? '').replace(/[A-Za-z]+/g, toTamil);

  useEffect(() => {
    let cancelled = false;

    async function loadTamilName() {
      const { data, error } = await supabase
        .from('public_persons')
        .select('given_name_ta,surname_ta')
        .eq('id', person.id)
        .single();

      if (cancelled) return;

      if (error) {
        setMsg('Unable to load Tamil name.');
        return;
      }

      setName({
        given_name_ta:
          data.given_name_ta || auto(person.given_name),
        surname_ta:
          data.surname_ta || auto(person.surname),
      });
    }

    loadTamilName();

    return () => {
      cancelled = true;
    };
  }, [
    person.id,
    person.given_name,
    person.surname,
  ]);

  async function save() {
    if (!canEdit || busy) return;

    setBusy(true);
    setMsg('');

    const { error } = await supabase.rpc(
      'set_tamil_name',
      {
        p_id: person.id,
        p_given: name.given_name_ta.trim(),
        p_surname: name.surname_ta.trim(),
      }
    );

    setBusy(false);

    if (error) {
      setMsg(error.message);
      return;
    }

    window.dispatchEvent(new Event('tamil-names'));
    setMsg('Tamil name saved');
  }

  async function useAutomaticTamil() {
    if (!canEdit || busy) return;
    setBusy(true);
    setMsg('');
    const { error } = await supabase.rpc('set_tamil_name', {
      p_id: person.id,
      p_given: '',
      p_surname: '',
    });
    setBusy(false);
    if (error) { setMsg(error.message); return; }
    setName({
      given_name_ta: auto(person.given_name),
      surname_ta: auto(person.surname),
    });
    window.dispatchEvent(new Event('tamil-names'));
    setMsg('Manual Tamil spelling cleared; automatic spelling is now shown.');
  }

  return (
    <div className="card" data-no-translate>
      <h3>Tamil name / தமிழ் பெயர்</h3>

      <label>Given name / பெயர்</label>

      <input
        value={name.given_name_ta}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        style={{ whiteSpace: 'pre' }}
        readOnly={!canEdit}
        onChange={e =>
          setName(current => ({
            ...current,
            given_name_ta: e.target.value,
          }))
        }
      />

      <label>Surname / குடும்பப் பெயர்</label>

      <input
        value={name.surname_ta}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        style={{ whiteSpace: 'pre' }}
        readOnly={!canEdit}
        onChange={e =>
          setName(current => ({
            ...current,
            surname_ta: e.target.value,
          }))
        }
      />

      {canEdit && (
        <button
          type="button"
          className="btn sm"
          onClick={save}
          disabled={busy}
        >
          {busy ? 'Saving...' : 'Save Tamil name'}
        </button>
      )}

      {canEdit && (
        <button
          type="button"
          className="btn sm secondary"
          onClick={useAutomaticTamil}
          disabled={busy}
        >
          Use automatic spelling
        </button>
      )}

      {msg && <div>{msg}</div>}
    </div>
  );
}
