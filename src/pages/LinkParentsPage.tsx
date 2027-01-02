
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { okToCreate, loadAllData, findSpouses, findChildren, normalizePersonName } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import PersonSelect, { Data, fullName } from '../components/PersonSelect';
import DateInput from '../components/DateInput';

const ordinal = (n: number) =>
  `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

const emptyChild = { name: '', sex: 'U', birth_date: '', other: '' };
const emptySpouse = { id: '', name: '', married: '' };

type ChildInput = {
  name: string;
  sex: string;
  birth_date: string;
  other: string;
};

type SpouseInput = {
  id: string;
  name: string;
  married: string;
};

type FamilyCall = {
  spouse: string;
  name: string;
  children: { name: string; sex: string; birth_date: string }[];
  married: string;
};

export default function LinkParentsPage() {
  const { ownPersonId, role } = useAuth();
  const id = useParams<{ id: string }>().id ?? ownPersonId;
  const navigate = useNavigate();

  const [data, setData] = useState<Data | null>(null);
  const [father, setFather] = useState('');
  const [mother, setMother] = useState('');
  const [added, setAdded] = useState<SpouseInput[]>([{ ...emptySpouse }]);
  const [kids, setKids] = useState<ChildInput[]>([{ ...emptyChild }]);
  const [busy, setBusy] = useState(false);
  const saveLock = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    loadAllData()
      .then(setData)
      .catch(e => setError(e.message || 'Unable to load family data.'));
  }, []);

  if (!id) {
    return <div className="card">Add yourself first ("Add me").</div>;
  }

  if (!data) {
    return <div className="card">{error || 'Loading...'}</div>;
  }

  if (
    id !== ownPersonId &&
    role !== 'admin' &&
    role !== 'super_admin'
  ) {
    return <div className="card">View only.</div>;
  }

  const me = data.persons.find(p => p.id === id);

  if (!me) {
    return <div className="card">Person not found.</div>;
  }

  const spouses = findSpouses(id, data.families, data.persons);
  const children = findChildren(
    id,
    data.families,
    data.familyChildren,
    data.persons
  );

  const partner =
    me.sex === 'M' ? 'Wife' :
    me.sex === 'F' ? 'Husband' :
    'Husband / wife';

  const childOtherLabel =
    me.sex === 'M' ? 'Mother' :
    me.sex === 'F' ? 'Father' :
    'Other parent';

  const setKid = (
    index: number,
    field: keyof ChildInput,
    value: string
  ) => {
    setKids(list =>
      list.map((child, i) =>
        i === index ? { ...child, [field]: value } : child
      )
    );
  };

  const setSpouse = (
    index: number,
    field: keyof SpouseInput,
    value: string
  ) => {
    setAdded(list =>
      list.map((spouse, i) =>
        i === index ? { ...spouse, [field]: value } : spouse
      )
    );
  };

  const childFamilyLink = data.familyChildren.find(
    child => child.child_id === id
  );

  const parentFamily = data.families.find(
    family => family.id === childFamilyLink?.family_id
  );

  const hasFather = parentFamily?.husband_id ?? '';
  const hasMother = parentFamily?.wife_id ?? '';

  const nameOf = (personId: string) =>
    fullName(data.persons.find(p => p.id === personId));

  // Block spouse links within two relationship steps (parents, children, siblings,
  // grandparents and grandchildren) before the user reaches the database save.
  const closeRelativeIds = new Set<string>();
  const graph = new Map<string, Set<string>>();
  const connect = (a: string | null, b: string | null) => {
    if (!a || !b) return;
    if (!graph.has(a)) graph.set(a, new Set());
    if (!graph.has(b)) graph.set(b, new Set());
    graph.get(a)!.add(b); graph.get(b)!.add(a);
  };
  data.familyChildren.forEach(link => {
    const family = data.families.find(item => item.id === link.family_id);
    if (family) { connect(family.husband_id, link.child_id); connect(family.wife_id, link.child_id); }
  });
  const relativesQueue: { id: string; depth: number }[] = [{ id, depth: 0 }];
  const visitedRelatives = new Set([id]);
  while (relativesQueue.length) {
    const current = relativesQueue.shift()!;
    if (current.depth >= 2) continue;
    for (const next of graph.get(current.id) ?? []) {
      if (visitedRelatives.has(next)) continue;
      visitedRelatives.add(next); closeRelativeIds.add(next);
      relativesQueue.push({ id: next, depth: current.depth + 1 });
    }
  }

  const partnersOf = (personId: string) =>
    personId
      ? findSpouses(personId, data.families, data.persons)
          .map(item => item.spouse.id)
      : [];

  const fatherChoices = data.persons.filter(person =>
    person.id !== id &&
    person.sex !== 'F' &&
    (!mother || partnersOf(mother).includes(person.id))
  );

  const motherChoices = data.persons.filter(person =>
    person.id !== id &&
    person.sex !== 'M' &&
    (!father || partnersOf(father).includes(person.id))
  );

  const choices = [
    ...spouses.map(item => ({
      key: item.spouse.id,
      id: item.spouse.id,
      name: '',
      label: fullName(item.spouse),
    })),
    ...added
      .map((spouse, index) => ({
        key: spouse.id || `new-${index}`,
        id: spouse.id,
        name: normalizePersonName(spouse.name),
        label: spouse.id
          ? fullName(data.persons.find(p => p.id === spouse.id))
          : normalizePersonName(spouse.name),
        married: spouse.married,
      }))
      .filter(item =>
        (item.id || item.name) &&
        !spouses.some(existing => existing.spouse.id === item.id)
      ),
  ];

  const otherOf = (child: ChildInput) => {
    if (choices.length === 1) return choices[0].key;

    return choices.some(choice => choice.key === child.other)
      ? child.other
      : '';
  };

  async function save() {
    if (busy || saveLock.current) return;

    setError('');

    if (father && father === mother) {
      setError('Father and mother cannot be the same person.');
      return;
    }

    const namedChildren = kids.filter(child => child.name.trim());

    if (
      namedChildren.length &&
      choices.length > 1 &&
      namedChildren.some(child => !otherOf(child))
    ) {
      setError(`Choose the ${childOtherLabel.toLowerCase()} for each child.`);
      return;
    }

    const childrenFor = (key: string) =>
      namedChildren
        .filter(child => otherOf(child) === key)
        .map(({ name, sex, birth_date }) => ({
          name: normalizePersonName(name),
          sex,
          birth_date,
        }));

    const calls: FamilyCall[] = choices
      .map(choice => {
        const addedSpouse = added.find(item =>
          choice.id
            ? item.id === choice.id
            : !item.id && normalizePersonName(item.name) === choice.name
        );

        return {
          spouse: choice.id,
          name: choice.name,
          children: childrenFor(choice.key),
          married: addedSpouse?.married ?? '',
        };
      })
      // Include selected existing spouses as well as typed spouses.
      // Keep a completely blank row out of the save calls.
      .filter(call =>
        !!call.spouse || !!call.name || call.children.length > 0 || !!call.married
      );

    if (!choices.length && namedChildren.length) {
      calls.push({
        spouse: '',
        name: '',
        children: childrenFor(''),
        married: '',
      });
    }

    const parentsAlreadySet = !!hasFather && !!hasMother;
    const parentsChanged =
      (!!father && father !== hasFather) ||
      (!!mother && mother !== hasMother);

    if (parentsChanged && calls.length === 0) {
      calls.push({
        spouse: '',
        name: '',
        children: [],
        married: '',
      });
    }

    if (calls.length === 0) {
      navigate('/tree');
      return;
    }

    const namesToCheck = [
      ...calls.map(call => call.name),
      ...namedChildren.map(child => child.name),
    ].filter(Boolean);

    // Lock before the asynchronous duplicate check so rapid taps cannot
    // launch parallel save_family RPC sequences on mobile.
    saveLock.current = true;
    setBusy(true);
    try {
      if (namesToCheck.length && !(await okToCreate(namesToCheck, personId => navigate(`/person/${personId}`)))) {
        saveLock.current = false;
        setBusy(false);
        return;
      }
    } catch (e: any) {
      setError(e.message || 'Unable to check names.');
      saveLock.current = false;
      setBusy(false);
      return;
    }

    try {
      for (let index = 0; index < calls.length; index++) {
        const call = calls[index];

        const { error: saveError } = await supabase.rpc('save_family', {
          p_person: id,
          // Do not resend unchanged parents when both are already set.
          // This lets spouse/child changes proceed without triggering parent validation.
          p_father: index === 0 && !parentsAlreadySet ? father || hasFather || null : null,
          p_mother: index === 0 && !parentsAlreadySet ? mother || hasMother || null : null,
          p_spouse: call.spouse || null,
          p_spouse_name: call.spouse ? null : normalizePersonName(call.name) || null,
          p_children: call.children,
        });

        if (saveError) {
          throw new Error(
            index > 0
              ? `${saveError.message}. Some entries may already have been saved. Check the person's page before trying again.`
              : saveError.message
          );
        }

        if (call.married) {
          const { error: dateError } = await supabase.rpc(
            'set_marriage_date',
            {
              p_person: id,
              p_spouse: call.spouse || null,
              p_spouse_name: call.spouse ? null : normalizePersonName(call.name),
              p_date: call.married,
            }
          );

          if (dateError) {
            throw new Error(
              'Family saved, but marriage date was not saved: ' +
              dateError.message
            );
          }
        }
      }

      navigate(`/person/${id}`);
    } catch (e: any) {
      setError(e.message || 'Unable to save family details.');
    } finally {
      saveLock.current = false;
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="page-title">
        Family of {fullName(me)}
      </h1>

      <div className="card">
        <h3>Parents (optional)</h3>

        <label>Father</label>

        {hasFather ? (
          <p>{nameOf(hasFather)}</p>
        ) : (
          <PersonSelect
            data={data}
            value={father}
            onChange={setFather}
            filter={person =>
              fatherChoices.some(choice => choice.id === person.id)
            }
          />
        )}

        <label>Mother</label>

        {hasMother ? (
          <p>{nameOf(hasMother)}</p>
        ) : (
          <PersonSelect
            data={data}
            value={mother}
            onChange={setMother}
            filter={person =>
              motherChoices.some(choice => choice.id === person.id)
            }
          />
        )}

        <small>
          Select existing people from the family tree.
          New parent records cannot be created here.
        </small>
      </div>

      <div className="card">
        <h3>{partner} (optional)</h3>

        {spouses.map((item, index) => (
          <p key={item.spouse.id}>
            {ordinal(index + 1)}: {fullName(item.spouse)}
          </p>
        ))}

        {added.map((spouse, index) => (
          <div className="row" key={index}>
            <label>
              {ordinal(spouses.length + index + 1)}{' '}
              {partner.toLowerCase()}: search
            </label>

            <PersonSelect
              data={data}
              value={spouse.id}
              onChange={value => {
                if (value) {
                  const existing = findSpouses(value, data.families, data.persons);
                  if (existing.length) {
                    const candidate = data.persons.find(person => person.id === value);
                    const linkedNames = existing.map(item => fullName(item.spouse)).join(', ');
                    if (!window.confirm(`${fullName(candidate)} is already linked as a spouse to ${linkedNames}. Continue and add another spouse/family?`)) return;
                  }
                }
                setSpouse(index, 'id', value);
              }}
              filterHint="Only people of a different sex are shown. You, close relatives (within two family links), and people already selected are excluded. If a person already has a spouse, you will be asked to confirm."
              filter={person =>
                person.id !== id &&
                !closeRelativeIds.has(person.id) &&
                !spouses.some(existing => existing.spouse.id === person.id) &&
                (me.sex === 'U' || person.sex !== me.sex) &&
                !added.some(
                  (item, otherIndex) =>
                    otherIndex !== index && item.id === person.id
                )
              }
            />

            {!spouse.id && (
              <>
                <label>Not found? Type the name to create</label>
                <input
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  style={{ whiteSpace: 'pre' }}
                  value={spouse.name}
                  onChange={event =>
                    setSpouse(index, 'name', event.target.value)
                  }
                />
              </>
            )}

            <label>Marriage date (optional)</label>
            <DateInput
              value={spouse.married}
              onChange={value =>
                setSpouse(index, 'married', value)
              }
            />
          </div>
        ))}

        <button
          type="button"
          className="btn secondary"
          onClick={() =>
            setAdded(list => [...list, { ...emptySpouse }])
          }
        >
          ➕ Add another {partner.toLowerCase()}
        </button>
      </div>

      <div className="card">
        <h3>Sons and daughters</h3>

        {children.length > 0 && (
          <p>
            Already added: {children.map(fullName).join(', ')}
          </p>
        )}

        {kids.map((child, index) => (
          <div className="row" key={index}>
            <label>
              {ordinal(children.length + index + 1)} child name
            </label>

            <input
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              style={{ whiteSpace: 'pre' }}
              value={child.name}
              onChange={event =>
                setKid(index, 'name', event.target.value)
              }
            />

            <select
              value={child.sex}
              onChange={event =>
                setKid(index, 'sex', event.target.value)
              }
            >
              <option value="U">Select gender</option>
              <option value="M">Son</option>
              <option value="F">Daughter</option>
            </select>

            {choices.length > 0 && (
              <>
                <label>{childOtherLabel}</label>

                <select
                  value={otherOf(child)}
                  onChange={event =>
                    setKid(index, 'other', event.target.value)
                  }
                >
                  {choices.length > 1 && (
                    <option value="">
                      Select {childOtherLabel.toLowerCase()}
                    </option>
                  )}

                  {choices.map(choice => (
                    <option key={choice.key} value={choice.key}>
                      {choice.label}
                    </option>
                  ))}
                </select>
              </>
            )}

            <label>Birth date (optional)</label>

            <DateInput
              value={child.birth_date}
              onChange={value =>
                setKid(index, 'birth_date', value)
              }
            />
          </div>
        ))}

        <button
          type="button"
          className="btn secondary"
          onClick={() =>
            setKids(list => [...list, { ...emptyChild }])
          }
        >
          ➕ Add another child
        </button>
      </div>

      <button
        type="button"
        className="btn success"
        disabled={busy}
        onClick={save}
      >
        {busy ? 'Saving...' : 'Save family'}
      </button>

      {error && <div className="error-msg">{error}</div>}
    </div>
  );
}
