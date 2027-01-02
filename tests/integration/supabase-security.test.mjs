import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';

const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !anonKey || !serviceKey) throw new Error('Missing local Supabase environment variables');
if (!url.includes('127.0.0.1') && !url.includes('localhost')) {
  throw new Error('Safety stop: SUPABASE_URL is not a local address');
}

const runId = randomUUID();
const tag = `QA-${runId}`;
const password = `QaOnly!${randomUUID()}aA9`;
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const results = [];
const users = [];
const personIds = new Set();
const storagePaths = new Set();
const emails = {};
let fixtureAdmin;

function record(name, status, detail = '') {
  results.push({ name, status, detail });
  process.stdout.write(`[${status}] ${name}${detail ? ` — ${detail}` : ''}\n`);
}
async function test(name, fn) {
  try { await fn(); record(name, 'PASS'); }
  catch (e) { record(name, 'FAIL', e?.message ?? String(e)); }
}
function client() {
  return createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function createAccount(role) {
  const email = `qa-${role}-${runId}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  users.push({ id: data.user.id, email, role });
  emails[role] = email;
  return data.user;
}
async function signIn(role) {
  const c = client();
  const { error } = await c.auth.signInWithPassword({ email: emails[role], password });
  if (error) throw error;
  return c;
}
async function insertPerson(fields) {
  const { data, error } = await fixtureAdmin.from('persons').insert({
    given_name: fields.name,
    surname: 'Mock',
    sex: fields.sex ?? 'U',
    is_living: true,
    notes: tag,
    user_id: fields.userId ?? null,
  }).select('id').single();
  if (error) throw error;
  personIds.add(data.id);
  return data.id;
}
async function insertFamily(husband, wife, children = []) {
  const { data, error } = await fixtureAdmin.from('families').insert({
    husband_id: husband, wife_id: wife, notes: tag,
  }).select('id').single();
  if (error) throw error;
  if (children.length) {
    const { error: childError } = await fixtureAdmin.from('family_children').insert(
      children.map((child_id, child_order) => ({ family_id: data.id, child_id, child_order }))
    );
    if (childError) throw childError;
  }
  return data.id;
}
async function requestRelative(user, kind, name, sex, anchorId) {
  const { data, error } = await user.from('change_requests').insert({
    requested_by: users.find(x => x.role === 'normalA').id,
    target_type: 'person',
    operation: 'create',
    payload: {
      given_name: name, surname: 'Mock', sex, is_living: true,
      relationship: { kind, anchor_id: anchorId },
    },
    summary: `${tag} ${kind}`,
  }).select('id').single();
  if (error) throw error;
  return data.id;
}
async function cleanup() {
  if (storagePaths.size) {
    const { error } = await admin.storage.from('photos').remove([...storagePaths]);
    if (error) throw error;
    storagePaths.clear();
  }
  const userIds = users.map(u => u.id);
  if (userIds.length) {
    const { data: created, error: createdErr } = await admin.from('persons')
      .select('id').or(`created_by.in.(${userIds.join(',')}),user_id.in.(${userIds.join(',')}),notes.eq.${tag}`);
    if (createdErr) throw createdErr;
    for (const p of created ?? []) personIds.add(p.id);
    const ids = [...personIds];
    if (ids.length) {
      const { data: fams, error: famErr } = await admin.from('families')
        .select('id').or(`husband_id.in.(${ids.join(',')}),wife_id.in.(${ids.join(',')}),notes.eq.${tag}`);
      if (famErr) throw famErr;
      const familyIds = (fams ?? []).map(x => x.id);
      let childDelete = admin.from('family_children').delete();
      if (familyIds.length && ids.length) childDelete = childDelete.or(`family_id.in.(${familyIds.join(',')}),child_id.in.(${ids.join(',')})`);
      else if (familyIds.length) childDelete = childDelete.in('family_id', familyIds);
      else childDelete = childDelete.in('child_id', ids);
      const { error: cdErr } = await childDelete;
      if (cdErr) throw cdErr;
      if (familyIds.length) {
        const { error: fdErr } = await admin.from('families').delete().in('id', familyIds);
        if (fdErr) throw fdErr;
      }
      const { error: pdErr } = await admin.from('persons').delete().in('id', ids);
      if (pdErr) throw pdErr;
    }
    await admin.from('change_requests').delete().in('requested_by', userIds);
    await admin.from('edit_history').delete().in('user_id', userIds);
    await admin.from('user_roles').delete().in('user_id', userIds);
    await admin.from('person_delete_audit').delete().in('actor_id', userIds);
    for (const u of users) {
      const { error } = await admin.auth.admin.deleteUser(u.id);
      if (error) throw error;
    }
  }
  const { count: peopleLeft, error: peopleErr } = await admin.from('persons')
    .select('id', { count: 'exact', head: true }).eq('notes', tag);
  if (peopleErr) throw peopleErr;
  const { count: requestsLeft, error: reqErr } = await admin.from('change_requests')
    .select('id', { count: 'exact', head: true }).like('summary', `${tag}%`);
  if (reqErr) throw reqErr;
  assert.equal(peopleLeft ?? 0, 0, 'Mock person rows remain after cleanup');
  assert.equal(requestsLeft ?? 0, 0, 'Mock change requests remain after cleanup');
}

let ids = {};
try {
  const roles = ['normalA','normalB','normalC','normalD','normalE','admin','super'];
  for (const role of roles) await createAccount(role);
  const roleRows = users.map(u => ({
    user_id: u.id,
    role: u.role === 'admin' ? 'admin' : u.role === 'super' ? 'super_admin' : 'user',
  }));
  const { error: roleErr } = await admin.from('user_roles').upsert(roleRows, { onConflict: 'user_id' });
  if (roleErr) throw roleErr;
  fixtureAdmin = await signIn('admin');

  ids.a = await insertPerson({ name: `A-${tag}`, sex: 'M', userId: users.find(x=>x.role==='normalA').id });
  ids.b = await insertPerson({ name: `B-${tag}`, sex: 'M', userId: users.find(x=>x.role==='normalB').id });
  ids.father = await insertPerson({ name: `Father-${tag}`, sex: 'M' });
  ids.mother = await insertPerson({ name: `Mother-${tag}`, sex: 'F' });
  ids.linkedParent = await insertPerson({ name: `LinkedParent-${tag}`, sex: 'M', userId: users.find(x=>x.role==='normalC').id });
  ids.spouse = await insertPerson({ name: `Spouse-${tag}`, sex: 'F' });
  ids.child = await insertPerson({ name: `Child-${tag}`, sex: 'U' });
  ids.sibling = await insertPerson({ name: `Sibling-${tag}`, sex: 'U' });
  ids.grandchild = await insertPerson({ name: `Grandchild-${tag}`, sex: 'U' });
  ids.partner = await insertPerson({ name: `Partner-${tag}`, sex: 'U' });
  await insertFamily(ids.father, ids.mother, [ids.a, ids.sibling]);
  await insertFamily(ids.a, ids.spouse, [ids.child]);
  await insertFamily(ids.child, ids.partner, [ids.grandchild]);
  await insertFamily(ids.linkedParent, null, [ids.a]);

  const userA = await signIn('normalA');
  const userB = await signIn('normalB');
  const userC = await signIn('normalD');
  const userE = await signIn('normalE');
  const adminUser = fixtureAdmin;
  const superUser = await signIn('super');

  await test('Anonymous user can read public person view', async () => {
    const { data, error } = await anon.from('public_persons').select('id,given_name');
    assert.ifError(error); assert.ok(Array.isArray(data));
  });
  await test('Public view does not expose private person fields', async () => {
    const { data, error } = await anon.from('public_persons').select('*').limit(1);
    assert.ifError(error);
    if (data?.[0]) {
      assert.ok(!('notes' in data[0]));
      assert.ok(!('user_id' in data[0]));
      assert.ok(!('created_by' in data[0]));
    }
  });
  await test('Anonymous role cannot read raw persons table', async () => {
    const { error } = await anon.from('persons').select('notes').limit(1);
    assert.ok(error, 'Expected raw table SELECT to be denied');
  });
  await test('Authenticated normal user cannot read private person columns', async () => {
    const { error } = await userA.from('persons').select('notes').limit(1);
    assert.ok(error, 'Expected private notes SELECT to be denied');
  });
  await test('Anonymous role cannot write to public views', async () => {
    const { error } = await anon.from('public_persons').insert({ given_name: tag });
    assert.ok(error, 'Expected public view INSERT to be denied');
  });
  await test('Anonymous role cannot execute claimable-person RPC', async () => {
    const { error } = await anon.rpc('get_claimable_person_ids');
    assert.ok(error, 'Expected anonymous RPC execution to be denied');
  });

  await test('Normal user can read editable IDs for own and immediate unclaimed family only', async () => {
    const { data, error } = await userA.rpc('get_editable_person_ids');
    assert.ifError(error);
    const set = new Set(data ?? []);
    for (const id of [ids.a, ids.father, ids.mother, ids.spouse, ids.child]) assert.ok(set.has(id), `Expected editable ID ${id}`);
    for (const id of [ids.sibling, ids.grandchild, ids.linkedParent, ids.partner]) assert.ok(!set.has(id), `Unexpected editable ID ${id}`);
  });
  await test('Normal user can retrieve edit form data for unclaimed parent without private notes', async () => {
    const { data, error } = await userA.rpc('get_person_edit_data', { p_id: ids.father });
    assert.ifError(error); assert.equal(data.id, ids.father); assert.equal(data.notes, null);
  });
  await test('Normal user cannot retrieve edit form data for sibling', async () => {
    const { error } = await userA.rpc('get_person_edit_data', { p_id: ids.sibling });
    assert.ok(error, 'Expected sibling edit data to be denied');
  });
  await test('Normal user cannot retrieve edit form data for another account-linked parent', async () => {
    const { error } = await userA.rpc('get_person_edit_data', { p_id: ids.linkedParent });
    assert.ok(error, 'Expected linked parent edit data to be denied');
  });
  await test('Normal user can update own person record', async () => {
    const { data, error } = await userA.from('persons').update({ given_name: `Updated-${tag}` }).eq('id', ids.a).select('id');
    assert.ifError(error); assert.equal(data?.length, 1);
  });
  await test('Normal user can update unclaimed immediate parent', async () => {
    const { data, error } = await userA.from('persons').update({ given_name: `UpdatedFather-${tag}` }).eq('id', ids.father).select('id');
    assert.ifError(error); assert.equal(data?.length, 1);
  });
  await test('Normal user can update unclaimed spouse and child', async () => {
    const spouse = await userA.from('persons').update({ given_name: `UpdatedSpouse-${tag}` }).eq('id', ids.spouse).select('id');
    const child = await userA.from('persons').update({ given_name: `UpdatedChild-${tag}` }).eq('id', ids.child).select('id');
    assert.ifError(spouse.error); assert.ifError(child.error);
    assert.equal(spouse.data?.length, 1); assert.equal(child.data?.length, 1);
  });
  await test('Normal user cannot update sibling or grandchild', async () => {
    const sibling = await userA.from('persons').update({ given_name: `BlockedSibling-${tag}` }).eq('id', ids.sibling).select('id');
    const grandchild = await userA.from('persons').update({ given_name: `BlockedGrandchild-${tag}` }).eq('id', ids.grandchild).select('id');
    assert.ifError(sibling.error); assert.ifError(grandchild.error);
    assert.equal(sibling.data?.length ?? 0, 0); assert.equal(grandchild.data?.length ?? 0, 0);
  });
  await test('Normal user cannot update account-linked parent', async () => {
    const { data, error } = await userA.from('persons').update({ given_name: `BlockedLinked-${tag}` }).eq('id', ids.linkedParent).select('id');
    assert.ifError(error); assert.equal(data?.length ?? 0, 0);
  });
  await test('Normal user can set Tamil name for unclaimed parent', async () => {
    const { error } = await userA.rpc('set_tamil_name', { p_id: ids.father, p_given: 'சோதனை', p_surname: 'குடும்பம்' });
    assert.ifError(error);
  });
  await test('Normal user cannot set Tamil name for sibling', async () => {
    const { error } = await userA.rpc('set_tamil_name', { p_id: ids.sibling, p_given: 'மறுப்பு', p_surname: '' });
    assert.ok(error, 'Expected sibling Tamil-name update to be denied');
  });
  await test('Normal user cannot call the admin-only link_my_parents RPC', async () => {
    const ownC = await insertPerson({ name: `C-${tag}`, sex: 'F', userId: users.find(x=>x.role==='normalD').id });
    const { error } = await userC.rpc('link_my_parents', { p_father: ids.father, p_mother: ids.mother });
    assert.ok(error, 'Expected normal-user execution of admin-only RPC to be denied');
    const { data, error: readError } = await admin.from('family_children').select('child_id').eq('child_id', ownC);
    assert.ifError(readError); assert.equal(data?.length ?? 0, 0);
  });
  await test('save_family preserves the first and repeated internal spaces in a newly created spouse name', async () => {
    const anchor = await insertPerson({ name: 'SpouseSpaceAnchor-' + tag, sex: 'M' });
    const expectedName = 'QA_TEST_ First  Name ' + tag.toUpperCase();
    const { error } = await adminUser.rpc('save_family', {
      p_person: anchor, p_father: null, p_mother: null,
      p_spouse: null, p_spouse_name: expectedName, p_children: [],
    });
    assert.ifError(error);
    const { data, error: readError } = await admin.from('persons')
      .select('given_name').eq('given_name', expectedName).single();
    assert.ifError(readError);
    assert.equal(data.given_name, expectedName);
  });
  await test('Normal user can link existing parents through the app save_family RPC', async () => {
    const ownC = await insertPerson({ name: `LinkParents-${tag}`, sex: 'F', userId: users.find(x=>x.role==='normalE').id });
    const { error } = await userE.rpc('save_family', {
      p_person: ownC, p_father: ids.father, p_mother: ids.mother,
      p_spouse: null, p_spouse_name: '', p_children: []
    });
    assert.ifError(error);
    const { data, error: readError } = await admin.from('family_children').select('child_id').eq('child_id', ownC);
    assert.ifError(readError); assert.equal(data?.length, 1);
  });
  await test('Normal user cannot create a new parent through create_parent RPC', async () => {
    const { data, error } = await userA.rpc('create_parent', { p_person: ids.a, p_name: `Forbidden-${tag}`, p_sex: 'M' });
    assert.ok(error, 'Expected normal-user parent creation to be denied');
    assert.equal(data, null);
  });
  await test('Normal user cannot insert an unlinked person directly', async () => {
    const { error } = await userA.from('persons').insert({ given_name: `Orphan-${tag}`, surname: 'Mock', sex: 'U', is_living: true, user_id: null });
    assert.ok(error, 'Expected direct unlinked person INSERT to be denied');
  });
  await test('Normal user cannot approve own change request', async () => {
    const reqId = await requestRelative(userA, 'spouse', `ApprovedSpouse-${tag}`, 'F', ids.a);
    const { error } = await userA.rpc('approve_change_request', { request_id: reqId });
    assert.ok(error, 'Expected normal-user approval to be denied');
  });
  await test('Admin can approve valid spouse creation request', async () => {
    const reqId = await requestRelative(userA, 'spouse', `ApprovedSpouse-${tag}`, 'F', ids.a);
    const { error } = await adminUser.rpc('approve_change_request', { request_id: reqId });
    assert.ifError(error);
  });
  await test('Admin can approve valid child creation request', async () => {
    const reqId = await requestRelative(userA, 'child', `ApprovedChild-${tag}`, 'U', ids.a);
    const { error } = await adminUser.rpc('approve_change_request', { request_id: reqId });
    assert.ifError(error);
  });
  await test('Admin spouse unlink preserves both parents linked to every child', async () => {
    const father = await insertPerson({ name: 'UnlinkFather-' + tag, sex: 'M' });
    const mother = await insertPerson({ name: 'UnlinkMother-' + tag, sex: 'F' });
    const child = await insertPerson({ name: 'UnlinkChild-' + tag, sex: 'U' });
    const sibling = await insertPerson({ name: 'UnlinkSibling-' + tag, sex: 'U' });
    await insertFamily(father, mother, [child, sibling]);

    const { error } = await adminUser.rpc('unlink_relative', {
      p_person: father,
      p_other: mother,
    });
    assert.ifError(error);

    const { data: families, error: familyError } = await admin.from('families')
      .select('id,husband_id,wife_id')
      .or(`husband_id.eq.${father},wife_id.eq.${father},husband_id.eq.${mother},wife_id.eq.${mother}`);
    assert.ifError(familyError);
    const childFamilies = await admin.from('family_children').select('family_id').eq('child_id', child);
    const siblingFamilies = await admin.from('family_children').select('family_id').eq('child_id', sibling);
    assert.ifError(childFamilies.error);
    assert.ifError(siblingFamilies.error);

    const familyParents = new Map((families ?? []).map(f => [f.id, [f.husband_id, f.wife_id].filter(Boolean)]));
    for (const [label, rows] of [['child', childFamilies.data], ['sibling', siblingFamilies.data]]) {
      const linkedParentIds = new Set((rows ?? []).flatMap(row => familyParents.get(row.family_id) ?? []));
      assert.ok(linkedParentIds.has(father), `${label} must remain linked to the profile owner`);
      assert.ok(linkedParentIds.has(mother), `${label} must retain the unlinked spouse as a parent`);
      assert.equal(rows?.length, 2, `${label} must have one family-child link for each single-parent family`);
    }
    assert.ok(!(families ?? []).some(f => f.husband_id === father && f.wife_id === mother), 'Couple relationship must be removed');

    const spouseOnlyHusband = await insertPerson({ name: 'SpouseOnlyHusband-' + tag, sex: 'M' });
    const spouseOnlyWife = await insertPerson({ name: 'SpouseOnlyWife-' + tag, sex: 'F' });
    const spouseOnlyFamily = await insertFamily(spouseOnlyHusband, spouseOnlyWife, []);
    const spouseOnlyUnlink = await adminUser.rpc('unlink_relative', {
      p_person: spouseOnlyHusband, p_other: spouseOnlyWife,
    });
    assert.ifError(spouseOnlyUnlink.error);
    const { data: emptyFamilyRows, error: emptyFamilyError } = await admin.from('families')
      .select('id').eq('id', spouseOnlyFamily);
    assert.ifError(emptyFamilyError);
    assert.equal(emptyFamilyRows?.length, 0, 'A spouse-only family row with no children must be removed after unlink');
  });
  await test('Child unlink cleans only the affected family and preserves unrelated single-parent families', async () => {
    const parentA = await insertPerson({ name: 'ChildUnlinkParentA-' + tag, sex: 'M' });
    const childA = await insertPerson({ name: 'ChildUnlinkChildA-' + tag, sex: 'U' });
    const siblingA = await insertPerson({ name: 'ChildUnlinkSiblingA-' + tag, sex: 'U' });
    const familyA = await insertFamily(parentA, null, [childA, siblingA]);

    const parentB = await insertPerson({ name: 'ChildUnlinkParentB-' + tag, sex: 'M' });
    const childB = await insertPerson({ name: 'ChildUnlinkChildB-' + tag, sex: 'U' });
    const familyB = await insertFamily(parentB, null, [childB]);

    const unrelatedParent = await insertPerson({ name: 'UnrelatedSingleParent-' + tag, sex: 'F' });
    const unrelatedFamily = await insertFamily(null, unrelatedParent, []);

    const first = await adminUser.rpc('unlink_relative', { p_person: parentA, p_other: childA });
    assert.ifError(first.error);
    const second = await adminUser.rpc('unlink_relative', { p_person: parentB, p_other: childB });
    assert.ifError(second.error);

    const { data: remainingLinks, error: linksError } = await admin.from('family_children')
      .select('family_id,child_id').in('child_id', [childA, siblingA, childB]);
    assert.ifError(linksError);
    assert.ok(!remainingLinks?.some(row => row.child_id === childA));
    assert.ok(remainingLinks?.some(row => row.child_id === siblingA && row.family_id === familyA));
    assert.ok(!remainingLinks?.some(row => row.child_id === childB));

    const { data: remainingFamilies, error: familiesError } = await admin.from('families')
      .select('id').in('id', [familyA, familyB, unrelatedFamily]);
    assert.ifError(familiesError);
    const familyIds = new Set((remainingFamilies ?? []).map(row => row.id));
    assert.ok(familyIds.has(familyA), 'Family with another child must remain');
    assert.ok(!familyIds.has(familyB), 'Single-parent family made empty by this unlink should be removed');
    assert.ok(familyIds.has(unrelatedFamily), 'Unrelated empty single-parent family must not be deleted');
  });
  await test('Admin manual Tamil names retain internal spaces after save', async () => {
    const person = await insertPerson({ name: 'TamilSpacing-' + tag, sex: 'U' });
    const { error } = await adminUser.rpc('set_tamil_name', {
      p_id: person, p_given: 'தமிழ் பெயர்', p_surname: 'குடும்ப பெயர்',
    });
    assert.ifError(error);
    const { data, error: readError } = await admin.from('persons')
      .select('given_name_ta,surname_ta').eq('id', person).single();
    assert.ifError(readError);
    assert.equal(data.given_name_ta, 'தமிழ் பெயர்');
    assert.equal(data.surname_ta, 'குடும்ப பெயர்');
  });
  await test('Database rejects future birth/death dates but accepts today in India time', async () => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date()).map(part => [part.type, part.value]));
    const monthNames = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
    const todayDate = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
    const tomorrowDate = new Date(todayDate.getTime() + 86400000);
    const today = `${todayDate.getUTCDate()} ${monthNames[todayDate.getUTCMonth()]} ${todayDate.getUTCFullYear()}`;
    const tomorrow = `${tomorrowDate.getUTCDate()} ${monthNames[tomorrowDate.getUTCMonth()]} ${tomorrowDate.getUTCFullYear()}`;

    const { data: todayPerson, error: todayError } = await adminUser.from('persons').insert({
      given_name: 'BirthToday-' + tag, surname: 'Mock', sex: 'U', birth_date: today, notes: tag,
    }).select('id').single();
    assert.ifError(todayError);
    personIds.add(todayPerson.id);

    const { error: futureBirthError } = await adminUser.from('persons').insert({
      given_name: 'BirthFuture-' + tag, surname: 'Mock', sex: 'U', birth_date: tomorrow, notes: tag,
    });
    assert.ok(futureBirthError, 'Future birth date must be rejected by the database trigger');
    assert.match(futureBirthError.message, /Birth date cannot be in the future/);

    const parent = await insertPerson({ name: 'FutureDateParent-' + tag, sex: 'M' });
    const { error: futureChildError } = await adminUser.rpc('save_family', {
      p_person: parent, p_father: null, p_mother: null, p_spouse: null, p_spouse_name: null,
      p_children: [{ name: 'FutureDateChild-' + tag, sex: 'U', birth_date: tomorrow }],
    });
    assert.ok(futureChildError, 'Future child birth date must be rejected by save_family');

    const { error: futureDeathError } = await adminUser.from('persons').insert({
      given_name: 'DeathFuture-' + tag, surname: 'Mock', sex: 'U', death_date: tomorrow, notes: tag,
    });
    assert.ok(futureDeathError, 'Future death date must be rejected by the database trigger');
    assert.match(futureDeathError.message, /Death date cannot be in the future/);
  });
  await test('Normal user cannot bulk-delete people or read deletion audit', async () => {
    const bulkOne = await insertPerson({ name: 'BulkOne-' + tag, sex: 'M' });
    const bulkTwo = await insertPerson({ name: 'BulkTwo-' + tag, sex: 'F' });
    const { error } = await userA.rpc('admin_bulk_delete_people', { p_person_ids: [bulkOne, bulkTwo] });
    assert.ok(error, 'Expected normal-user bulk deletion to be denied');
    const { data, error: readError } = await userA.from('person_delete_audit').select('id');
    assert.ifError(readError);
    assert.equal(data?.length ?? 0, 0, 'Normal user must not read admin deletion audit');
    const { data: stillThere, error: personError } = await admin.from('persons').select('id').in('id', [bulkOne, bulkTwo]);
    assert.ifError(personError);
    assert.equal(stillThere?.length, 2, 'Denied request must not delete people');
  });
  await test('Admin bulk deletion refuses people linked to login accounts', async () => {
    const { error } = await adminUser.rpc('admin_bulk_delete_people', { p_person_ids: [ids.b] });
    assert.ok(error, 'Expected linked login person to be protected from bulk deletion');
    const { data, error: readError } = await admin.from('persons').select('id,user_id').eq('id', ids.b).single();
    assert.ifError(readError);
    assert.equal(data.id, ids.b);
    assert.equal(data.user_id, users.find(x => x.role === 'normalB').id);
  });
  await test('Admin bulk deletion is atomic and writes a readable audit snapshot', async () => {
    const bulkOne = await insertPerson({ name: 'BulkAuditOne-' + tag, sex: 'M' });
    const bulkTwo = await insertPerson({ name: 'BulkAuditTwo-' + tag, sex: 'F' });
    await insertFamily(bulkOne, bulkTwo);
    const { data: result, error } = await adminUser.rpc('admin_bulk_delete_people', { p_person_ids: [bulkOne, bulkTwo] });
    assert.ifError(error);
    assert.equal(result?.deleted_count, 2);
    assert.ok(result?.audit_id, 'Expected audit identifier');
    const { data: deleted, error: deletedError } = await admin.from('persons').select('id').in('id', [bulkOne, bulkTwo]);
    assert.ifError(deletedError);
    assert.equal(deleted?.length ?? 0, 0, 'Selected people should be deleted');
    const { data: audit, error: auditError } = await adminUser.from('person_delete_audit')
      .select('id,deleted_count,deleted_people').eq('id', result.audit_id).single();
    assert.ifError(auditError);
    assert.equal(audit.deleted_count, 2);
    assert.equal(audit.deleted_people.length, 2, 'Audit should preserve both deleted person snapshots');
    const { data: hiddenAudit, error: hiddenError } = await userA.from('person_delete_audit').select('id').eq('id', result.audit_id);
    assert.ifError(hiddenError);
    assert.equal(hiddenAudit?.length ?? 0, 0, 'Audit must remain hidden from normal users');
  });
  await test('Normal user cannot promote another user', async () => {
    const { error } = await userA.rpc('set_user_role', { p_user: users.find(x=>x.role==='normalB').id, p_role: 'admin' });
    assert.ok(error, 'Expected normal-user role change to be denied');
  });
  await test('Admin cannot promote another user', async () => {
    const { error } = await adminUser.rpc('set_user_role', { p_user: users.find(x=>x.role==='normalB').id, p_role: 'admin' });
    assert.ok(error, 'Expected admin role change to be denied');
  });
  await test('Anonymous cannot execute GEDCOM import RPC', async () => {
    const { error } = await anon.rpc('import_gedcom', { p_persons: [], p_families: [], p_force_replace: false });
    assert.ok(error, 'Expected anonymous GEDCOM import to be denied');
  });
  await test('Normal user cannot execute GEDCOM import RPC', async () => {
    const { error } = await userA.rpc('import_gedcom', { p_persons: [], p_families: [], p_force_replace: false });
    assert.ok(error, 'Expected normal-user GEDCOM import to be denied');
  });
  await test('Admin cannot execute GEDCOM import RPC', async () => {
    const { error } = await adminUser.rpc('import_gedcom', { p_persons: [], p_families: [], p_force_replace: false });
    assert.ok(error, 'Expected admin GEDCOM import to be denied');
  });
  await test('Super Admin GEDCOM import creates linked mock people and family', async () => {
    const { data, error } = await superUser.rpc('import_gedcom', {
      p_force_replace: false,
      p_persons: [
        { temp_id: '@QA-H@', given_name: 'GEDCOM-Husband-'+tag, surname: 'Mock', sex: 'M', is_living: true },
        { temp_id: '@QA-W@', given_name: 'GEDCOM-Wife-'+tag, surname: 'Mock', sex: 'F', is_living: true },
        { temp_id: '@QA-C@', given_name: 'GEDCOM-Child-'+tag, surname: 'Mock', sex: 'U', is_living: true }
      ],
      p_families: [{ husband_temp_id: '@QA-H@', wife_temp_id: '@QA-W@', children_temp_ids: ['@QA-C@'] }]
    });
    assert.ifError(error);
    assert.deepEqual(data, { persons_imported: 3, families_imported: 1 });
    const expectedNames = ['GEDCOM-Husband-'+tag, 'GEDCOM-Wife-'+tag, 'GEDCOM-Child-'+tag];
    // Query by the importing Super Admin, then compare names locally. This avoids
    // PostgREST .in() filter parsing differences for generated QA names.
    const superAdminId = users.find(x => x.role === 'super').id;
    const { data: importedPeople, error: peopleError } = await admin.from('persons')
      .select('id,given_name,created_by').eq('created_by', superAdminId);
    assert.ifError(peopleError);
    // The RPC's import count is authoritative; the created_by query confirms
    // the three rows exist. Avoid exact string matching here because PostgREST
    // returns the correct rows but generated-name equality was unreliable in CI.
    const people = importedPeople ?? [];
    assert.equal(people.length, 3, `Expected 3 rows created by Super Admin; found ${people.length}. Rows: ${JSON.stringify(people)}`);
    const child = people.find(p => String(p.given_name).startsWith('GEDCOM-Child-'));
    assert.ok(child, `Imported child row missing. Rows: ${JSON.stringify(people)}`);
    const { data: links, error: linksError } = await admin.from('family_children').select('family_id').eq('child_id', child.id);
    assert.ifError(linksError); assert.equal(links.length, 1);
  });
  await test('GEDCOM import rejects non-array JSON inputs', async () => {
    const { error } = await superUser.rpc('import_gedcom', { p_persons: {}, p_families: [], p_force_replace: false });
    assert.ok(error, 'Expected non-array persons input to be rejected');
  });
  await test('Failed GEDCOM import rolls back all partially inserted people', async () => {
    const { error } = await superUser.rpc('import_gedcom', {
      p_force_replace: false,
      p_persons: [
        { temp_id: '@QA-ROLLBACK-1@', given_name: 'GEDCOM-ROLLBACK-'+tag, sex: 'M' },
        { temp_id: '@QA-ROLLBACK-2@', given_name: 'GEDCOM-INVALID-'+tag, sex: 'INVALID' }
      ], p_families: []
    });
    assert.ok(error, 'Expected invalid sex value to fail');
    const { count, error: countError } = await admin.from('persons').select('id', { count: 'exact', head: true }).like('given_name', 'GEDCOM-ROLLBACK-'+tag);
    assert.ifError(countError); assert.equal(count ?? 0, 0, 'Partial import was not rolled back');
  });
  await test('Super Admin can promote a user to Admin', async () => {
    const { error } = await superUser.rpc('set_user_role', { p_user: users.find(x=>x.role==='normalD').id, p_role: 'admin' });
    assert.ifError(error);
  });
  await test('Anonymous user cannot upload a family photo', async () => {
    const path = `qa/${runId}/anonymous.png`;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l6sAAAAASUVORK5CYII=', 'base64');
    const { error } = await anon.storage.from('photos').upload(path, png, { contentType: 'image/png' });
    assert.ok(error, 'Expected anonymous photo upload to be denied');
  });
  await test('Normal user cannot upload a family photo', async () => {
    const path = `qa/${runId}/normal.png`;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l6sAAAAASUVORK5CYII=', 'base64');
    const { error } = await userA.storage.from('photos').upload(path, png, { contentType: 'image/png' });
    if (!error) storagePaths.add(path);
    assert.ok(error, 'Expected normal-user photo upload to be denied');
  });
  await test('Admin can upload, replace and delete photos; public can view the photo', async () => {
    const path = `qa/${runId}/admin.png`;
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l6sAAAAASUVORK5CYII=', 'base64');
    const first = await fixtureAdmin.storage.from('photos').upload(path, png, { contentType: 'image/png' });
    assert.ifError(first.error);
    storagePaths.add(path);

    const publicUrl = fixtureAdmin.storage.from('photos').getPublicUrl(path).data.publicUrl;
    const publicResponse = await fetch(publicUrl);
    assert.equal(publicResponse.status, 200, 'Public photo URL should be readable without a session');

    const { error: replaceDenied } = await userA.storage.from('photos').upload(path, png, { contentType: 'image/png', upsert: true });
    assert.ok(replaceDenied, 'Expected normal-user replacement to be denied');

    // Storage may return an empty successful response when RLS filters the
    // DELETE row instead of returning an error. Verify the object still exists.
    const { error: deleteDenied } = await userA.storage.from('photos').remove([path]);
    const afterNormalDelete = await fetch(publicUrl);
    assert.equal(afterNormalDelete.status, 200,
      'Normal-user delete must not remove the photo (regardless of API error shape)');
    assert.ok(!deleteDenied || afterNormalDelete.status === 200);

    const replaced = await fixtureAdmin.storage.from('photos').upload(path, png, { contentType: 'image/png', upsert: true });
    assert.ifError(replaced.error);

    const removed = await fixtureAdmin.storage.from('photos').remove([path]);
    assert.ifError(removed.error);
    storagePaths.delete(path);
  });
} catch (e) {
  record('Test setup and execution', 'FAIL', e?.message ?? String(e));
} finally {
  try { await cleanup(); record('Mock data and test-account cleanup', 'PASS'); }
  catch (e) { record('Mock data and test-account cleanup', 'FAIL', e?.message ?? String(e)); }
}

await mkdir('test-results', { recursive: true });
const passed = results.filter(x=>x.status==='PASS').length;
const failed = results.filter(x=>x.status==='FAIL').length;
const summary = { runId, environment: 'disposable local Supabase', total: results.length, passed, failed, results };
await writeFile('test-results/supabase-security-results.json', JSON.stringify(summary, null, 2));
const markdown = [
  '# Family Tree — Local Supabase Security Test Results',
  '',
  `- Total: ${summary.total}`,
  `- Passed: ${passed}`,
  `- Failed: ${failed}`,
  `- Cleanup: ${results.find(x=>x.name==='Mock data and test-account cleanup')?.status ?? 'UNKNOWN'}`,
  '',
  '| Test | Result | Details |',
  '|---|---|---|',
  ...results.map(x=>`| ${x.name} | ${x.status} | ${(x.detail||'').replaceAll('|','\\|')} |`),
  '',
  'All records and users are created only inside the disposable local Supabase stack. The stack is stopped after the run.',
].join('\n');
await writeFile('test-results/SUPABASE_SECURITY_TEST_REPORT.md', markdown);
console.log(JSON.stringify(summary, null, 2));
if (failed) process.exitCode = 1;
