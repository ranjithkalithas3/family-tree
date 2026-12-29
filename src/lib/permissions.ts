import { supabase } from './supabase';
import type { EditPermission, Role } from './types';

let cachedEditableIds: Set<string> | null = null;

export async function loadEditableIds(): Promise<Set<string>> {
  // own husband / wife and children (not cached: the family can change at any time)
  const { data, error } = await supabase.rpc('my_family_ids');
  cachedEditableIds = new Set<string>(error ? [] : ((data ?? []) as string[]));
  return cachedEditableIds;
}

export function clearEditableCache() { cachedEditableIds = null; }

export function canEditPerson(
  targetId: string, ownPersonId: string | null,
  editableIds: Set<string>, role: Role
): EditPermission {
  if (role === 'admin' || role === 'super_admin') return 'direct';
  // Regular users may propose changes to their own record and immediate family,
  // but must never update family records directly. Supabase RLS enforces this too.
  if (targetId === ownPersonId || editableIds.has(targetId)) return 'approval';
  return 'none';
}

export function canApprove(role: Role): boolean { return role === 'admin' || role === 'super_admin'; }
export function canManageRoles(role: Role): boolean { return role === 'super_admin'; }
