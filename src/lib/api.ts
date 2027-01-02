
import { ask, choose } from './dialog';
import { supabase } from './supabase';
import type {
  Person,
  Family,
  FamilyChild,
  ChangeRequest,
  TreeNode,
} from './types';

// Fetch all rows in pages so records are not silently lost.
async function fetchAll<T>(
  table: string,
  columns: string
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];

  const isChildren =
    table === 'family_children' ||
    table === 'public_family_children';

  for (let from = 0; ; from += pageSize) {
    let query = supabase
      .from(table)
      .select(columns)
      .order(isChildren ? 'family_id' : 'id');

    if (isChildren) {
      query = query.order('child_id');
    }

    const { data, error } = await query.range(
      from,
      from + pageSize - 1
    );

    if (error) throw error;

    rows.push(...((data ?? []) as T[]));

    if (!data || data.length < pageSize) {
      return rows;
    }
  }
}

// Load public family-tree information using safe database views.
export async function loadAllData(): Promise<{
  persons: Person[];
  families: Family[];
  familyChildren: FamilyChild[];
}> {
  const [persons, families, familyChildren] = await Promise.all([
    fetchAll<Person>(
      'public_persons',
      'id,given_name,surname,sex,birth_date,birth_place,death_date,death_place,is_living,photo_url,given_name_ta,surname_ta'
    ),

    fetchAll<Family>(
      'public_families',
      'id,husband_id,wife_id,marriage_date,marriage_place,marriage_status,spouse_order,created_at'
    ),

    fetchAll<FamilyChild>(
      'public_family_children',
      'family_id,child_id,child_order,sort_order'
    ),
  ]);

  const chosen = new Map(
    familyChildren.map((c: any) => [
      c.child_id,
      c.sort_order,
    ])
  );

  persons.forEach((p: any) => {
    p.manual_order = chosen.get(p.id) ?? null;
  });

  return {
    persons,
    families: orderFamilies(families),
    familyChildren,
  };
}

// Sort marriages in the order added.
// Dated marriages are arranged oldest first.
function orderFamilies(list: Family[]): Family[] {
  const added = [...list].sort((a: any, b: any) =>
    String(a.created_at).localeCompare(String(b.created_at))
  );

  const key = (f: Family) => {
    const m = f.marriage_date?.toUpperCase().match(
      /(?:(\d{1,2}) )?(?:([A-Z]{3}) )?(\d{4})/
    );

    return m
      ? +m[3] * 10000 +
          ('JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(
            m[2] ?? 'JAN'
          ) / 3 + 1) * 100 +
          +(m[1] ?? 0)
      : null;
  };

  const dated = added
    .filter(f => key(f) !== null)
    .sort((a, b) => key(a)! - key(b)!);

  let i = 0;

  const manual = (f: any) => f.spouse_order ?? 999;

  return added
    .map(f => key(f) === null ? f : dated[i++])
    .sort((a, b) => manual(a) - manual(b));
}

// Display imported placeholder names consistently.
export function displayName(
  p: { given_name: string; surname?: string }
): string {
  const given = (p.given_name ?? '').trim();

  if (/^un+k?nown/i.test(given) || /^unkoown/i.test(given)) {
    return 'Name theriyala';
  }

  return [
    given,
    (p.surname ?? '').trim(),
  ].filter(Boolean).join(' ') || 'Name theriyala';
}

export function findRoots(
  persons: Person[],
  familyChildren: FamilyChild[]
): Person[] {
  const childIds = new Set(
    familyChildren.map(fc => fc.child_id)
  );

  const candidates = persons.filter(
    p => !childIds.has(p.id)
  );

  if (candidates.length === 0) {
    return persons.slice(0, 1);
  }

  candidates.sort((a, b) => {
    const ya = parseInt(
      (a.birth_date ?? '').match(/\d{4}/)?.[0] ?? '9999',
      10
    );

    const yb = parseInt(
      (b.birth_date ?? '').match(/\d{4}/)?.[0] ?? '9999',
      10
    );

    return ya - yb;
  });

  return candidates;
}

export function buildTreeFromDb(
  persons: Person[],
  families: Family[],
  familyChildren: FamilyChild[],
  rootId: string
): TreeNode | null {
  const personMap = new Map(
    persons.map(p => [p.id, p])
  );

  const childrenByFamily = new Map<string, FamilyChild[]>();

  familyChildren.forEach(fc => {
    if (!childrenByFamily.has(fc.family_id)) {
      childrenByFamily.set(fc.family_id, []);
    }

    childrenByFamily.get(fc.family_id)!.push(fc);
  });

  const visited = new Set<string>();

  function build(personId: string): TreeNode | null {
    if (visited.has(personId)) return null;

    visited.add(personId);

    const person = personMap.get(personId);

    if (!person) return null;

    const myFams = families.filter(
      f => f.husband_id === personId ||
           f.wife_id === personId
    );

    const node: TreeNode = {
      id: personId,
      person,
      spouses: [],
      children: [],
    };

    const otherOf = (f: Family) =>
      (f.husband_id === personId
        ? f.wife_id
        : f.husband_id) ?? undefined;

    for (const f of [...myFams].sort(
      (a, b) =>
        Number(!!otherOf(a)) - Number(!!otherOf(b))
    )) {
      const otherId = otherOf(f);

      const partner = otherId
        ? personMap.get(otherId)
        : undefined;

      if (
        partner &&
        !node.spouses.some(s => s.id === partner.id)
      ) {
        node.spouses.push(partner);
      }

      const kids = (
        childrenByFamily.get(f.id) ?? []
      )
        .sort((a, b) => a.child_order - b.child_order)
        .map(fc => personMap.get(fc.child_id))
        .filter((p): p is Person => !!p);

      for (const kid of byAge(kids)) {
        const cnode = build(kid.id);

        if (cnode) {
          node.children.push({
            ...cnode,
            otherId,
          });
        }
      }
    }

    return node;
  }

  return build(rootId);
}

export function findParents(
  personId: string,
  families: Family[],
  familyChildren: FamilyChild[],
  persons: Person[]
): Person[] {
  const personMap = new Map(
    persons.map(p => [p.id, p])
  );

  const fams = familyChildren
    .filter(fc => fc.child_id === personId)
    .map(fc => families.find(f => f.id === fc.family_id))
    .filter((f): f is Family => Boolean(f));

  const parents: Person[] = [];

  for (const fam of fams) {
    if (fam.husband_id) {
      const p = personMap.get(fam.husband_id);
      if (p) parents.push(p);
    }

    if (fam.wife_id) {
      const p = personMap.get(fam.wife_id);
      if (p) parents.push(p);
    }
  }

  return parents;
}

// Everyone who shares a father or mother.
export function findSiblings(
  personId: string,
  families: Family[],
  familyChildren: FamilyChild[],
  persons: Person[]
): Person[] {
  const parentIds = findParents(
    personId,
    families,
    familyChildren,
    persons
  ).map(p => p.id);

  const mine = familyChildren
    .filter(c => c.child_id === personId)
    .map(c => c.family_id);

  const famIds = families
    .filter(
      f =>
        mine.includes(f.id) ||
        parentIds.includes(f.husband_id ?? '') ||
        parentIds.includes(f.wife_id ?? '')
    )
    .map(f => f.id);

  const ids = familyChildren
    .filter(
      c =>
        famIds.includes(c.family_id) &&
        c.child_id !== personId
    )
    .sort((a, b) => a.child_order - b.child_order)
    .map(c => c.child_id);

  return byAge(
    Array.from(new Set(ids))
      .map(id => persons.find(p => p.id === id))
      .filter((p): p is Person => !!p)
  );
}

export function findSpouses(
  personId: string,
  families: Family[],
  persons: Person[]
): { spouse: Person; family: Family }[] {
  const personMap = new Map(
    persons.map(p => [p.id, p])
  );

  const result: {
    spouse: Person;
    family: Family;
  }[] = [];

  families.forEach(fam => {
    if (fam.husband_id === personId && fam.wife_id) {
      const sp = personMap.get(fam.wife_id);
      if (sp) result.push({ spouse: sp, family: fam });
    } else if (
      fam.wife_id === personId &&
      fam.husband_id
    ) {
      const sp = personMap.get(fam.husband_id);
      if (sp) result.push({ spouse: sp, family: fam });
    }
  });

  return result;
}

export function findChildren(
  personId: string,
  families: Family[],
  familyChildren: FamilyChild[],
  persons: Person[]
): Person[] {
  const personMap = new Map(
    persons.map(p => [p.id, p])
  );

  const myFamIds = families
    .filter(
      f =>
        f.husband_id === personId ||
        f.wife_id === personId
    )
    .map(f => f.id);

  const ids = familyChildren
    .filter(fc => myFamIds.includes(fc.family_id))
    .sort((a, b) => a.child_order - b.child_order)
    .map(fc => fc.child_id);

  return byAge(
    Array.from(new Set(ids))
      .map(id => personMap.get(id))
      .filter((p): p is Person => Boolean(p))
  );
}

// Parse supported GEDCOM dates for immediate client-side validation.
// Database triggers remain the authoritative validation layer.
function comparablePersonDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const input = value.trim().toUpperCase();
  let year = 0, month = 1, day = 1;
  let match = input.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  } else {
    match = input.match(/^(?:(\d{1,2})\s+)?(?:(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+)?(\d{4})$/);
    if (!match) return null;
    day = Number(match[1] ?? 1);
    year = Number(match[3]);
    month = match[2]
      ? ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'].indexOf(match[2]) + 1
      : 1;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
}

function validatePersonDatePayload(payload: Record<string, any>): string | null {
  // Keep API validation aligned with the India-local date shown by DateInput.
  // Device UTC settings must not make an otherwise valid birthday appear to be tomorrow.
  const indiaParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const indiaDate = Object.fromEntries(indiaParts.map(part => [part.type, part.value]));
  const todayKey = `${indiaDate.year}-${indiaDate.month}-${indiaDate.day}`;
  const birth = comparablePersonDate(payload.birth_date);
  const death = comparablePersonDate(payload.death_date);
  if (birth && birth > todayKey) return 'Birth date cannot be in the future.';
  if (death && death > todayKey) return 'Death date cannot be in the future.';
  if (birth && death && death < birth) return 'Death date cannot be before birth date.';
  return null;
}

// Normalize only when submitting; never mutate controlled input while the user types.
export function normalizePersonName(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
}

// In-flight request guard shared by all forms to stop duplicate taps.
const activeChangeRequestKeys = new Set<string>();

// Submit a change request instead of directly changing data.
export async function submitChangeRequest(params: {
  operation: 'create' | 'update' | 'delete' | 'claim';
  targetType: 'person' | 'family' | 'relationship';
  targetId: string | null;
  payload: Record<string, any>;
  summary: string;
}): Promise<{ data: { id: string } | null; error: any }> {
  const normalizedPayload = { ...params.payload,
    ...(params.payload.given_name !== undefined ? { given_name: normalizePersonName(params.payload.given_name) } : {}),
    ...(params.payload.surname !== undefined ? { surname: normalizePersonName(params.payload.surname) } : {}),
  };
  const dateValidationError = validatePersonDatePayload(normalizedPayload);
  if (dateValidationError) {
    return { data: null, error: new Error(dateValidationError) };
  }

  const { data: userData } = await supabase.auth.getUser();

  if (!userData.user) {
    return { data: null, error: new Error('Not signed in') };
  }

  // Prevent rapid repeat taps from creating duplicate pending requests while the
  // first insert is still in flight (common on mobile when the UI has not rerendered).
  const requestKey = JSON.stringify([
    userData.user.id, params.operation, params.targetType, params.targetId, normalizedPayload,
  ]);
  if (activeChangeRequestKeys.has(requestKey)) {
    return { data: null, error: new Error('This request is already being submitted. Please wait.') };
  }

  activeChangeRequestKeys.add(requestKey);
  try {
    const { data, error } = await supabase
      .from('change_requests')
      .insert({
        requested_by: userData.user.id,
        target_type: params.targetType,
        target_id: params.targetId,
        operation: params.operation,
        payload: normalizedPayload,
        summary: params.summary,
      })
      .select('id')
      .single();

    return {
      data: data ? { id: data.id } : null,
      error,
    };
  } finally {
    activeChangeRequestKeys.delete(requestKey);
  }
}

export async function approveRequest(
  id: string
): Promise<{ error: any }> {
  const { error } = await supabase.rpc(
    'approve_change_request',
    { request_id: id }
  );

  return { error };
}

export async function declineRequest(
  id: string,
  reason: string
): Promise<{ error: any }> {
  const { error } = await supabase.rpc(
    'decline_change_request',
    {
      request_id: id,
      reason,
    }
  );

  return { error };
}

export async function getPendingRequests(): Promise<ChangeRequest[]> {
  const { data, error } = await supabase
    .from('change_requests')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  if (error) return [];

  return (data ?? []) as ChangeRequest[];
}

export async function getMyRequests(
  userId: string
): Promise<ChangeRequest[]> {
  const { data, error } = await supabase
    .from('change_requests')
    .select('*')
    .eq('requested_by', userId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return [];

  return (data ?? []) as ChangeRequest[];
}

// Direct write helpers.
// Database RLS and RPC permissions must enforce admin-only access.
export async function deletePersonDirect(
  id: string
): Promise<{ error: any }> {
  return {
    error: (
      await supabase.from('persons').delete().eq('id', id)
    ).error,
  };
}

// Route person updates through the secure database RPC.
export async function updatePersonDirect(
  id: string,
  changes: Partial<Person>
): Promise<{ error: any }> {
  const normalizedChanges = { ...changes,
    ...(changes.given_name !== undefined ? { given_name: normalizePersonName(changes.given_name) } : {}),
    ...(changes.surname !== undefined ? { surname: normalizePersonName(changes.surname) } : {}),
  };
  const dateValidationError = validatePersonDatePayload(normalizedChanges as Record<string, any>);
  if (dateValidationError) return { error: new Error(dateValidationError) };

  const { error } = await supabase.rpc('update_person_details', {
    p_id: id,
    p_changes: normalizedChanges,
  });

  return { error };
}

export async function createPersonDirect(
  person: Partial<Person>
): Promise<{ data: Pick<Person, 'id'> | null; error: any }> {
  const normalizedPerson = { ...person,
    ...(person.given_name !== undefined ? { given_name: normalizePersonName(person.given_name) } : {}),
    ...(person.surname !== undefined ? { surname: normalizePersonName(person.surname) } : {}),
  };
  const dateValidationError = validatePersonDatePayload(normalizedPerson as Record<string, any>);
  if (dateValidationError) return { data: null, error: new Error(dateValidationError) };

  // Admins have INSERT permission but intentionally do not have SELECT on
  // the underlying persons table. Avoid .select() and its SELECT privilege.
  const id = crypto.randomUUID();
  const { error } = await supabase
    .from('persons')
    .insert({ ...normalizedPerson, id });

  return {
    data: error ? null : { id },
    error,
  };
}
export async function uploadPhoto(
  personId: string,
  file: File
): Promise<{ url: string | null; error: any }> {
  const ext = file.name.split('.').pop() ?? 'jpg';
  const fileName = `${personId}-${Date.now()}.${ext}`;

  const { error } = await supabase.storage
    .from('photos')
    .upload(fileName, file, { upsert: true });

  if (error) {
    return { url: null, error };
  }

  const { data } = supabase.storage
    .from('photos')
    .getPublicUrl(fileName);

  return {
    url: data.publicUrl,
    error: null,
  };
}

// Keep manual order; arrange dated children by age.
export function byAge(list: Person[]): Person[] {
  const rank = (p: any) => p.manual_order ?? 999;

  list = [...list].sort(
    (a, b) => rank(a) - rank(b)
  );

  const key = (p: Person) => {
    const m = p.birth_date?.toUpperCase().match(
      /(?:(\d{1,2}) )?(?:([A-Z]{3}) )?(\d{4})/
    );

    return m
      ? +m[3] * 10000 +
          ('JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC'.indexOf(
            m[2] ?? 'JAN'
          ) / 3 + 1) * 100 +
          +(m[1] ?? 0)
      : null;
  };

  const dated = list
    .filter(p => key(p) !== null)
    .sort((a, b) => key(a)! - key(b)!);

  let i = 0;

  return list.map(p =>
    key(p) === null ? p : dated[i++]
  );
}

// View one level above the selected person.
export function buildFamilyView(
  persons: Person[],
  families: Family[],
  familyChildren: FamilyChild[],
  personId: string
): TreeNode | null {
  const parents = findParents(
    personId,
    families,
    familyChildren,
    persons
  );

  const mother = parents.find(p => p.sex === 'F');
  const head = parents.find(p => p !== mother) ?? mother;

  if (!head) {
    return buildTreeFromDb(
      persons,
      families,
      familyChildren,
      personId
    );
  }

  const tree = buildTreeFromDb(
    persons,
    families,
    familyChildren,
    head.id
  );

  if (!tree || !mother || mother.id === head.id) {
    return tree;
  }

  const hers = buildTreeFromDb(
    persons,
    families,
    familyChildren,
    mother.id
  )!;

  for (const child of hers.children) {
    if (tree.children.some(c => c.id === child.id)) {
      continue;
    }

    const partner = hers.spouses.find(
      p => p.id === child.otherId
    );

    const otherId = partner?.id ?? mother.id;

    if (!tree.spouses.some(p => p.id === otherId)) {
      const add: Person = partner ?? mother;

      tree.spouses.push(add);

      if (add !== mother) {
        tree.notes = {
          ...tree.notes,
          [add.id]: `${add.sex === 'F' ? 'wife' : 'husband'} of ${mother.given_name}`,
        };
      }
    }

    tree.children.push({
      ...child,
      otherId,
    });
  }

  return tree;
}

// Check for duplicate names using the public view.
export async function okToCreate(
  names: string[],
  onView?: (id: string) => void
): Promise<boolean> {
  const { data, error } = await supabase
    .from('public_persons')
    .select('id,given_name,surname,birth_date');

  if (error) throw error;

  // Keep word boundaries: removing all spaces caused unrelated names
  // such as "TEST PERSON 1" and "TESTPERSON1" to collide.
  const norm = (t: string) =>
    t.normalize('NFKC').toLocaleLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  const targets = names.map(norm).filter(Boolean);
  // Spacing/punctuation variants should raise a possible-duplicate warning; users can still choose Add anyway.
  const compact = (value: string) => value.replace(/\s+/g, '');

  const found = (data ?? []).filter((p: any) => {
    const full = norm(`${p.given_name ?? ''} ${p.surname ?? ''}`);
    const given = norm(p.given_name ?? '');
    return targets.some(target =>
      target === full || compact(target) === compact(full) || (!target.includes(' ') && target === given)
    );
  });

  if (!found.length) return true;
  if (onView) {
    const first = found[0] as { id: string; given_name: string; surname: string | null; birth_date: string | null };
    const choice = await choose(
      `A person with a matching name already exists (possibly differing only by spacing or punctuation):\n${found.slice(0, 5).map((p: any) =>
        `- ${p.given_name} ${p.surname ?? ''} ${p.birth_date ?? ''}`
      ).join('\n')}\n\nView the existing record, or add another person anyway?`,
      [
        { label: 'View existing', value: 'view' },
        { label: 'Add anyway', value: 'add' },
      ]
    );
    if (choice === 'view') { onView(first.id); return false; }
    return choice === 'add';
  }
  return ask(
    `A person with a matching name already exists (possibly differing only by spacing or punctuation):\n${found.slice(0, 5).map((p: any) =>
      `- ${p.given_name} ${p.surname ?? ''} ${p.birth_date ?? ''}`
    ).join('\n')}\n\nCreate anyway?`,
    '',
    'Create anyway'
  );
}
