
import MarriageDate from '../components/MarriageDate';
import TamilName from '../components/TamilName';
import { avatarOf } from '../lib/avatar';
import { ask, choose } from '../lib/dialog';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { canEditPerson } from '../lib/permissions';
import {
  loadAllData,
  findParents,
  findSiblings,
  findSpouses,
  findChildren,
  submitChangeRequest,
} from '../lib/api';
import type { Person, Family, FamilyChild } from '../lib/types';

function PersonLink({ p }: { p: Person }) {
  return (
    <Link to={`/person/${p.id}`} className="person-link">
      <span className={p.sex === 'M' ? 'sex-m' : p.sex === 'F' ? 'sex-f' : ''}>
        {p.sex === 'M' ? '♂' : p.sex === 'F' ? '♀' : '·'}
      </span>
      {p.given_name} {p.surname ?? ''}
      {p.birth_date && (
        <span style={{ color: '#94a3b8', fontSize: '0.8rem', marginLeft: 6 }}>
          ({p.birth_date})
        </span>
      )}
    </Link>
  );
}

export default function PersonPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { role, ownPersonId, editableIds, user } = useAuth();

  const [person, setPerson] = useState<Person | null>(null);
  const [data, setData] = useState<{
    persons: Person[];
    families: Family[];
    familyChildren: FamilyChild[];
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!id) {
      setLoading(false);
      setMsg('Invalid person ID');
      return;
    }

    let cancelled = false;

    async function loadPerson() {
      setLoading(true);
      setMsg('');

      try {
        const { data: p, error } = await supabase
          .from('public_persons')
          .select(
            'id,given_name,surname,sex,birth_date,birth_place,death_date,death_place,is_living,photo_url,given_name_ta,surname_ta'
          )
          .eq('id', id!)
          .single();

        if (error) throw error;
        if (!p) throw new Error('Person not found');

        const familyData = await loadAllData();

        if (cancelled) return;

        setPerson(p as unknown as Person);
        setData(familyData);
      } catch (error: any) {
        if (!cancelled) {
          setPerson(null);
          setData(null);
          setMsg(error?.message || 'Unable to load person information');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadPerson();

    return () => {
      cancelled = true;
    };
  }, [id]);

  if (loading) return <div>Loading...</div>;

  if (!person || !data) {
    return (
      <div>
        <div className="card">
          {msg || 'Person not found'}
        </div>
        <button
          type="button"
          className="btn sm secondary"
          onClick={() => navigate('/tree')}
        >
          ← Back to tree
        </button>
      </div>
    );
  }

  const parents = findParents(
    person.id,
    data.families,
    data.familyChildren,
    data.persons
  );

  const siblings = findSiblings(
    person.id,
    data.families,
    data.familyChildren,
    data.persons
  );

  const spouses = findSpouses(
    person.id,
    data.families,
    data.persons
  );

  const children = findChildren(
    person.id,
    data.families,
    data.familyChildren,
    data.persons
  );

  const year = (v?: string | null) =>
    Number(v?.match(/\d{4}/)?.[0]) || null;

  const born = year(person.birth_date);
  const end = person.is_living
    ? new Date().getFullYear()
    : year(person.death_date);

  const age = born && end ? end - born : null;

  const below: Person[][] = [];
  const seen = new Set<string>([person.id]);

  for (let level = children; level.length && below.length < 10;) {
    level.forEach(p => seen.add(p.id));

    level = level
      .flatMap(p =>
        findChildren(
          p.id,
          data.families,
          data.familyChildren,
          data.persons
        )
      )
      .filter(p => !seen.has(p.id));

    if (level.length) below.push(level);
  }

  const perm = canEditPerson(
    person.id,
    ownPersonId,
    editableIds,
    role
  );

  const isAdmin = role === 'admin' || role === 'super_admin';
  const canRemove = !!user && isAdmin;

  async function removeRelative(p: Person, what: string) {
    if (actionLock.current || busy) return;
    actionLock.current = true;
    const label = (x: Person) =>
      `${x.given_name} ${x.surname ?? ''}`.trim();

    // A spouse relationship must be removed without deleting either person.
    // The spouse can still be deleted separately from their own profile.
    if (['wife', 'husband', 'spouse'].includes(what)) {
      actionLock.current = false;
      await unlink(p, what);
      return;
    }

    const descendants = new Map<string, Person>();
    const queue = [p.id];
    while (queue.length) {
      const parentId = queue.shift()!;
      const familyIds = data!.families
        .filter(f => f.husband_id === parentId || f.wife_id === parentId)
        .map(f => f.id);
      for (const link of data!.familyChildren) {
        if (!familyIds.includes(link.family_id) || descendants.has(link.child_id) || link.child_id === p.id) continue;
        const child = data!.persons.find(person => person.id === link.child_id);
        if (!child) continue;
        descendants.set(child.id, child);
        queue.push(child.id);
      }
    }
    const tamil = (() => { try { return localStorage.getItem('lang') === 'ta'; } catch { return false; } })();
    const potentialIds = [p.id, ...Array.from(descendants.keys())];
    const potentialSpouses = new Map<string, Person>();
    potentialIds.forEach(id => findSpouses(id, data!.families, data!.persons).forEach(({ spouse }) => {
      if (!potentialIds.includes(spouse.id)) potentialSpouses.set(spouse.id, spouse);
    }));
    const spousePreview = potentialSpouses.size
      ? (tamil
        ? `\n\nஉறவு இணைப்புகள் நீக்கப்படும்; இந்தத் துணைவர்கள் நபர்களாகத் தொடர்வார்கள்:\n${Array.from(potentialSpouses.values()).map(label).join('\n')}`
        : `\n\nSpouses whose relationship links will also be removed (the people will remain):\n${Array.from(potentialSpouses.values()).map(label).join('\n')}`)
      : '';
    const deletionChoice = descendants.size > 0
      ? await choose(
          tamil
            ? `"${label(p)}" தொடர்பாக எதை நீக்க விரும்புகிறீர்கள்? ${descendants.size + 1} நபர்கள் பட்டியல்:\n${[label(p), ...Array.from(descendants.values()).map(label)].join('\n')}${spousePreview}`
            : `Choose what to delete for "${label(p)}". The preview includes ${descendants.size + 1} people: ${[label(p), ...Array.from(descendants.values()).map(label)].join('\n')}${spousePreview}`,
          [
            { label: tamil ? `கீழ் தலைமுறையுடன் நீக்கு (${descendants.size + 1} பேர்)` : `Delete subtree (${descendants.size + 1} people)`, value: 'subtree' },
            { label: tamil ? 'இந்த நபரை மட்டும் நீக்கு' : 'Delete only this person', value: 'person' },
          ]
        )
      : 'person';
    if (!deletionChoice) { actionLock.current = false; return; }
    const deleteSubtree = deletionChoice === 'subtree';
    const ids = deleteSubtree ? [p.id, ...Array.from(descendants.keys())] : [p.id];
    const actualSpouses = new Map<string, Person>();
    ids.forEach(id => findSpouses(id, data!.families, data!.persons).forEach(({ spouse }) => {
      if (!ids.includes(spouse.id)) actualSpouses.set(spouse.id, spouse);
    }));
    const actualSpousePreview = actualSpouses.size
      ? (tamil
        ? `\n\nதுணைவர் இணைப்புகள் நீக்கப்படும்; இவர்கள் நபர்களாகத் தொடர்வார்கள்: ${Array.from(actualSpouses.values()).map(label).join(', ')}`
        : `\n\nSpouse links also removed; these people remain: ${Array.from(actualSpouses.values()).map(label).join(', ')}`)
      : '';
    const text = deleteSubtree
      ? (tamil ? `${ids.length} நபர்களையும் அவர்களின் வழித்தோன்றல்களையும் நீக்கவா?` : `Delete ${ids.length} people including all descendants?`)
      : (tamil ? `"${label(p)}" மட்டும் நீக்கவா? அவர்களின் வழித்தோன்றல்கள் நபர்களாகத் தொடர்வார்கள்.` : `Delete only "${label(p)}"? Their descendants will remain as people.`);
    const confirmation = tamil
      ? text + actualSpousePreview + '\n\nஉறுதிப்படுத்த DELETE எனத் தட்டச்சு செய்யவும்:'
      : text + actualSpousePreview + '\n\nType DELETE to confirm:';
    if (!(await ask(confirmation, 'DELETE', tamil ? 'நீக்கு' : 'Delete'))) { actionLock.current = false; return; }

    setBusy(true);
    setMsg(tamil ? 'நபர்(கள்) நீக்கப்படுகின்றனர்…' : 'Deleting person(s)…');
    // Keep the progress state visible even when this delete completes quickly.
    await new Promise<void>(resolve => window.requestAnimationFrame(() => window.setTimeout(resolve, 300)));

    const { error } = await supabase
      .from('persons')
      .delete()
      .in('id', ids);

    setBusy(false);
    actionLock.current = false;

    if (error) {
      setMsg(error.message);
      return;
    }

    setData(await loadAllData());
    setMsg(`Deleted: ${label(p)}`);
  }

  const editButton = (p: Person) =>
    !!user &&
    canEditPerson(p.id, ownPersonId, editableIds, role) === 'direct' && (
      <Link
        to={`/person/${p.id}/edit`}
        className="btn sm secondary"
        aria-label={`Edit ${p.given_name} ${p.surname ?? ''}`.trim()}
        title={`Edit ${p.given_name} ${p.surname ?? ''}`.trim()}
      >
        ✏️ Edit {p.given_name}
      </Link>
    );

  async function move(at: number, by: number) {
    const ids = spouses.map(s => s.family.id);

    [ids[at], ids[at + by]] = [
      ids[at + by],
      ids[at],
    ];

    setBusy(true);
    setMsg('');

    const { error } = await supabase.rpc(
      'set_spouse_order',
      {
        p_person: person!.id,
        p_families: ids,
      }
    );

    setBusy(false);

    if (error) {
      setMsg(error.message);
    } else {
      setData(await loadAllData());
    }
  }

  async function moveChild(at: number, by: number) {
    const ids = children.map(c => c.id);

    [ids[at], ids[at + by]] = [
      ids[at + by],
      ids[at],
    ];

    setBusy(true);
    setMsg('');

    const { error } = await supabase.rpc(
      'set_child_order',
      {
        p_person: person!.id,
        p_children: ids,
      }
    );

    setBusy(false);

    if (error) {
      setMsg(error.message);
    } else {
      setData(await loadAllData());
    }
  }

  async function unlink(p: Person, what: string) {
    if (actionLock.current || busy) return;
    actionLock.current = true;
    if (
      !(await ask(
        `Unlink ${what} "${p.given_name} ${p.surname ?? ''}"?\n\nOnly the connection is removed. Both people stay in the tree.`,
        '',
        'Unlink'
      ))
    ) { actionLock.current = false; return; }

    setBusy(true);
    setMsg('');

    const { error } = await supabase.rpc(
      'unlink_relative',
      {
        p_person: person!.id,
        p_other: p.id,
      }
    );

    setBusy(false);
    actionLock.current = false;

    if (error) {
      setMsg(error.message);
    } else {
      setData(await loadAllData());
    }
  }

  const removeButton = (p: Person, what: string) => {
    const isSpouse = ['wife', 'husband', 'spouse'].includes(what);
    return canRemove && (
      <>
        <button
          type="button"
          className="btn sm secondary"
          disabled={busy}
          onClick={() => unlink(p, what)}
        >
          🔗 Unlink {what}
        </button>
        {!isSpouse && (
          <>
            {' '}
            <button
              type="button"
              className="btn danger sm"
              disabled={busy}
              onClick={() => removeRelative(p, what)}
            >
              🗑️ Delete person
            </button>
          </>
        )}
      </>
    );
  };

  async function handleDelete() {
    if (actionLock.current || busy) return;
    actionLock.current = true;
    const label = (p: Person) =>
      `${p.given_name} ${p.surname ?? ''}`.trim();

    // Build the descendant list from family-child links. A visited set protects
    // against malformed cyclic relationships and ensures each person is listed once.
    const descendants = new Map<string, Person>();
    const queue = [person!.id];

    while (queue.length) {
      const parentId = queue.shift()!;
      const familyIds = data!.families
        .filter(f => f.husband_id === parentId || f.wife_id === parentId)
        .map(f => f.id);

      for (const link of data!.familyChildren) {
        if (!familyIds.includes(link.family_id) || descendants.has(link.child_id) || link.child_id === person!.id) continue;
        const child = data!.persons.find(p => p.id === link.child_id);
        if (!child) continue;
        descendants.set(child.id, child);
        queue.push(child.id);
      }
    }

    const tamil = (() => { try { return localStorage.getItem('lang') === 'ta'; } catch { return false; } })();
    const potentialIds = [person!.id, ...Array.from(descendants.keys())];
    const potentialSpouses = new Map<string, Person>();
    potentialIds.forEach(id => findSpouses(id, data!.families, data!.persons).forEach(({ spouse }) => {
      if (!potentialIds.includes(spouse.id)) potentialSpouses.set(spouse.id, spouse);
    }));
    const spousePreview = potentialSpouses.size
      ? (tamil
        ? `\n\nஉறவு இணைப்புகள் நீக்கப்படும்; இந்தத் துணைவர்கள் நபர்களாகத் தொடர்வார்கள்:\n${Array.from(potentialSpouses.values()).map(label).join('\n')}`
        : `\n\nSpouses whose relationship links will also be removed (the people will remain):\n${Array.from(potentialSpouses.values()).map(label).join('\n')}`)
      : '';
    const choicePrompt = tamil
      ? `"${label(person!)}" தொடர்பாக எதை நீக்க விரும்புகிறீர்கள்? ${descendants.size + 1} நபர்கள் பட்டியல்:\n${[label(person!), ...Array.from(descendants.values()).map(label)].join('\n')}${spousePreview}`
      : `Choose what to delete for "${label(person!)}". The preview includes ${descendants.size + 1} people:\n${[label(person!), ...Array.from(descendants.values()).map(label)].join('\n')}${spousePreview}`;
    const deletionChoice = descendants.size > 0
      ? await choose(
          choicePrompt,
          [
            { label: tamil ? `கீழ் தலைமுறையுடன் நீக்கு (${descendants.size + 1} பேர்)` : `Delete subtree (${descendants.size + 1} people)`, value: 'subtree' },
            { label: tamil ? 'இந்த நபரை மட்டும் நீக்கு' : 'Delete only this person', value: 'person' },
          ]
        )
      : 'person';
    if (!deletionChoice) { actionLock.current = false; return; }
    const subtree = deletionChoice === 'subtree';

    const ids = subtree
      ? [person!.id, ...Array.from(descendants.keys())]
      : [person!.id];

    const actualSpouses = new Map<string, Person>();
    ids.forEach(id => findSpouses(id, data!.families, data!.persons).forEach(({ spouse }) => {
      if (!ids.includes(spouse.id)) actualSpouses.set(spouse.id, spouse);
    }));
    const actualSpousePreview = actualSpouses.size
      ? (tamil
        ? `\n\nதுணைவர் இணைப்புகள் நீக்கப்படும்; இவர்கள் நபர்களாகத் தொடர்வார்கள்: ${Array.from(actualSpouses.values()).map(label).join(', ')}`
        : `\n\nSpouse links also removed; these people remain: ${Array.from(actualSpouses.values()).map(label).join(', ')}`)
      : '';
    const preview = subtree
      ? (tamil ? `இந்த நபரையும் ${descendants.size} வழித்தோன்றல்களையும் (${ids.length} பேர்) நீக்கவா?` : `Delete the person and all ${descendants.size} descendants (${ids.length} people)?`)
      : (tamil ? `"${label(person!)}" மட்டும் நீக்கவா? குழந்தைகள் மற்றும் வழித்தோன்றல்கள் நபர்களாகத் தொடர்வார்கள்; இந்த நபரின் உறவு இணைப்புகள் மட்டும் நீக்கப்படும்.` : `Delete only "${label(person!)}"? Any children and descendants will remain as people; only this person's relationships will be removed.`);

    const confirmation = tamil
      ? preview + actualSpousePreview + '\n\nஉறுதிப்படுத்த DELETE எனத் தட்டச்சு செய்யவும்:'
      : preview + actualSpousePreview + '\n\nType DELETE to confirm:';
    if (!(await ask(confirmation, 'DELETE', tamil ? 'நீக்கு' : 'Delete'))) { actionLock.current = false; return; }

    setBusy(true);
    setMsg(tamil ? 'நபர்(கள்) நீக்கப்படுகின்றனர்…' : 'Deleting person(s)…');
    // Let the browser paint the progress state and keep it visible briefly for fast bulk deletes.
    await new Promise<void>(resolve => window.requestAnimationFrame(() => window.setTimeout(resolve, 300)));

    const { error } = await supabase
      .from('persons')
      .delete()
      .in('id', ids);

    setBusy(false);
    actionLock.current = false;

    if (error) {
      setMsg(error.message);
      return;
    }

    navigate('/tree');
  }

  async function handleProposeDelete() {
    if (
      !confirm(
        `Propose deletion of "${person!.given_name} ${person!.surname ?? ''}"?`
      )
    ) return;

    setBusy(true);

    const { error } = await submitChangeRequest({
      operation: 'delete',
      targetType: 'person',
      targetId: person!.id,
      payload: { id: person!.id },
      summary: `Delete person: ${person!.given_name} ${person!.surname ?? ''}`,
    });

    setBusy(false);

    if (error) {
      setMsg(error.message);
      return;
    }

    setMsg('Submitted for admin approval');
  }

  return (
    <div>
      <div className="person-header">
        <img
          src={avatarOf(person)}
          alt=""
          className="person-photo"
        />

        <div>
          <h1>
            {person.given_name} {person.surname ?? ''}
          </h1>

          {(person.sex === 'M' || person.sex === 'F' || !person.is_living) && <div className="sex-tag">
            {person.sex === 'M' ? 'Male' : person.sex === 'F' ? 'Female' : null}
            {!person.is_living && (person.sex === 'M' || person.sex === 'F' ? ' · deceased' : 'Deceased')}
          </div>}
        </div>
      </div>

      {user && (
        <div className="action-row">
          {perm === 'direct' && (
            <>
              <Link
                to={`/person/${person.id}/edit`}
                className="btn"
              >
                ✏️ Edit
              </Link>

              {(isAdmin || person.id === ownPersonId) && (
                <Link
                  to={`/family/${person.id}`}
                  className="btn success"
                >
                  👨‍👩‍👧 Add parents / spouse / children
                </Link>
              )}

              {isAdmin && (
                <button
                  className="btn danger"
                  onClick={handleDelete}
                  disabled={busy}
                >
                  🗑️ Delete
                </button>
              )}
            </>
          )}

          {perm === 'approval' && (
            <>
              <Link
                to={`/person/${person.id}/edit?propose=1`}
                className="btn"
              >
                📝 Propose edit
              </Link>

              <Link
                to={`/person/${person.id}/add-relative`}
                className="btn secondary"
              >
                ➕ Propose add relative
              </Link>

              <button
                className="btn secondary"
                onClick={handleProposeDelete}
                disabled={busy}
              >
                🗑️ Propose delete
              </button>
            </>
          )}

          <Link
            to={`/tree/${person.id}`}
            className="btn secondary"
          >
            🌳 View as tree root
          </Link>
        </div>
      )}

      {!user && (
        <div className="action-row">
          <Link
            to={`/tree/${person.id}`}
            className="btn secondary"
          >
            🌳 View as tree root
          </Link>
        </div>
      )}

      <button
        type="button"
        className="btn sm secondary"
        onClick={() => window.history.back()}
      >
        ← Back
      </button>

      <TamilName person={person} />

      {msg && (
        <div
          className="card"
          style={{
            background: '#dcfce7',
            borderColor: '#16a34a',
          }}
        >
          {msg}
        </div>
      )}

      {(age !== null ||
        person.birth_date ||
        person.birth_place ||
        person.death_date ||
        person.death_place) && (
        <div className="detail-section">
          <h3>Life</h3>

          <div className="detail-grid">
            {age !== null && (
              <>
                <dt>
                  {person.is_living ? 'Age' : 'Age at death'}
                </dt>
                <dd>About {age}</dd>
              </>
            )}

            {person.birth_date && (
              <>
                <dt>Born</dt>
                <dd>{person.birth_date}</dd>
              </>
            )}

            {person.birth_place && (
              <>
                <dt>Birth place</dt>
                <dd>{person.birth_place}</dd>
              </>
            )}

            {person.death_date && (
              <>
                <dt>Died</dt>
                <dd>{person.death_date}</dd>
              </>
            )}

            {person.death_place && (
              <>
                <dt>Death place</dt>
                <dd>{person.death_place}</dd>
              </>
            )}
          </div>
        </div>
      )}

      {user && (isAdmin || person.id === ownPersonId) && parents.length < 2 && (
        <Link
          to={`/family/${person.id}`}
          className="btn success"
        >
          ➕ Add{' '}
          {parents.length === 0
            ? 'father / mother'
            : parents[0].sex === 'M'
            ? 'mother'
            : parents[0].sex === 'F'
            ? 'father'
            : 'other parent'}
        </Link>
      )}

      {parents.length > 0 && (
        <div className="detail-section">
          <h3>Parents</h3>
          {parents.map(p => (
            <PersonLink key={p.id} p={p} />
          ))}
        </div>
      )}

      {siblings.length > 0 && (
        <div className="detail-section">
          <h3>Siblings ({siblings.length})</h3>

          {siblings.map(p => {
            const their = findParents(
              p.id,
              data.families,
              data.familyChildren,
              data.persons
            );
            const myParentIds = new Set(parents.map(parent => parent.id));
            const sharedParents = their.filter(parent => myParentIds.has(parent.id)).length;
            const siblingType = sharedParents >= 2 ? 'Full sibling' : sharedParents === 1 ? 'Half sibling' : 'Sibling';

            return (
              <div key={p.id}>
                <PersonLink p={p} />

                <div
                  style={{
                    fontSize: '0.8rem',
                    color: '#64748b',
                    padding: '0 10px',
                  }}
                >
                  <strong>{siblingType}</strong>{their.length > 0 && ' · '}
                  {their
                    .map(
                      x =>
                        `${x.sex === 'M' ? 'Father' : x.sex === 'F' ? 'Mother' : 'Parent'}: ${x.given_name} ${x.surname ?? ''}`
                    )
                    .join(' · ')}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {spouses.length > 0 && (
        <div className="detail-section">
          <h3>
            Spouse{spouses.length > 1 ? 's' : ''} ({spouses.length})
          </h3>

          {spouses.map(({ spouse, family }, at) => (
            <div key={family.id}>
              <PersonLink p={spouse} />

              {removeButton(
                spouse,
                spouse.sex === 'F'
                  ? 'wife'
                  : spouse.sex === 'M'
                  ? 'husband'
                  : 'spouse'
              )}

              {editButton(spouse)}

              {spouses.length > 1 &&
                !!user &&
                (isAdmin || person.id === ownPersonId) && (
                  <div>
                    <small>Order {at + 1} </small>

                    <button
                      type="button"
                      className="btn sm secondary"
                      disabled={busy || at === 0}
                      onClick={() => move(at, -1)}
                    >
                      ▲ Up
                    </button>{' '}

                    <button
                      type="button"
                      className="btn sm secondary"
                      disabled={busy || at === spouses.length - 1}
                      onClick={() => move(at, 1)}
                    >
                      ▼ Down
                    </button>
                  </div>
                )}

              <MarriageDate
                personId={person.id}
                spouseId={spouse.id}
                value={family.marriage_date}
                canEdit={
                  !!user &&
                  (isAdmin || person.id === ownPersonId)
                }
              />
            </div>
          ))}
        </div>
      )}

      {children.length > 0 && (
        <div className="detail-section">
          <h3>Children ({children.length})</h3>

          {children.map((p, i) => {
            const other =
              spouses.length > 1
                ? findParents(
                    p.id,
                    data.families,
                    data.familyChildren,
                    data.persons
                  ).find(x => x.id !== person.id)
                : undefined;

            return (
              <div key={p.id} className="child-row">
                <small>{i + 1}.</small>{' '}
                <PersonLink p={p} />

                <span className="child-break" />

                {other && (
                  <small>
                    {`${p.sex === 'M' ? 'Son' : p.sex === 'F' ? 'Daughter' : 'Child'} of ${other.given_name} ${other.surname ?? ''}`}
                  </small>
                )}

                {' '}{editButton(p)}

                {children.length > 1 &&
                  !!user &&
                  (isAdmin || person.id === ownPersonId) && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="btn sm secondary"
                        aria-label="Move up"
                        disabled={
                          busy ||
                          i === 0 ||
                          (!!p.birth_date && !!children[i - 1].birth_date)
                        }
                        onClick={() => moveChild(i, -1)}
                      >
                        ▲
                      </button>

                      {' '}
                      <button
                        type="button"
                        className="btn sm secondary"
                        aria-label="Move down"
                        disabled={
                          busy ||
                          i === children.length - 1 ||
                          (!!p.birth_date && !!children[i + 1].birth_date)
                        }
                        onClick={() => moveChild(i, 1)}
                      >
                        ▼
                      </button>
                    </>
                  )}

                {' '}
                {removeButton(
                  p,
                  p.sex === 'M'
                    ? 'son'
                    : p.sex === 'F'
                    ? 'daughter'
                    : 'child'
                )}
              </div>
            );
          })}
        </div>
      )}

      {below.map((list, i) => (
        <div key={i} className="detail-section">
          <h3>
            {'Great-'.repeat(i)}
            {i ? 'grandchildren' : 'Grandchildren'} ({list.length})
          </h3>

          {list.map(p => (
            <div key={p.id}>
              <PersonLink p={p} />

              <div
                style={{
                  fontSize: '0.8rem',
                  color: '#64748b',
                  padding: '0 10px',
                }}
              >
                {findParents(
                  p.id,
                  data.families,
                  data.familyChildren,
                  data.persons
                )
                  .map(
                    x =>
                      `${x.sex === 'M' ? 'Father' : x.sex === 'F' ? 'Mother' : 'Parent'}: ${x.given_name} ${x.surname ?? ''}`
                  )
                  .join(' · ')}
              </div>
            </div>
          ))}
        </div>
      ))}

      {parents.length === 0 &&
        siblings.length === 0 &&
        spouses.length === 0 &&
        children.length === 0 && (
          <div className="card empty-state">
            No family links recorded yet. Add parents, a spouse, or children to connect this person.
          </div>
        )}
    </div>
  );
}
