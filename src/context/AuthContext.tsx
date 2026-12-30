
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import {
  clearEditableCache,
  loadEditableIds,
} from '../lib/permissions';
import type { Role } from '../lib/types';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  role: Role;
  ownPersonId: string | null;
  editableIds: Set<string>;
  loading: boolean;
  signOut: () => Promise<void>;
  refreshRole: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(
  undefined
);

export function AuthProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<Role>('user');
  const [ownPersonId, setOwnPersonId] = useState<string | null>(null);
  const [editableIds, setEditableIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);

  const requestVersion = useRef(0);

  async function loadUserMeta(
    userId: string,
    version: number
  ): Promise<void> {
    const [roleRes, personRes, editable] = await Promise.all([
      supabase
        .from('user_roles')
        .select('role')
        .eq('user_id', userId)
        .maybeSingle(),

      supabase.rpc('get_my_person_id'),

      loadEditableIds(),
    ]);

    // Ignore responses belonging to an older login/session.
    if (requestVersion.current !== version) return;

    const validRoles: Role[] = [
      'user',
      'admin',
      'super_admin',
    ];

    const returnedRole = roleRes.data?.role as Role | undefined;

    setRole(
      returnedRole && validRoles.includes(returnedRole)
        ? returnedRole
        : 'user'
    );

    setOwnPersonId(
      personRes.error
        ? null
        : (personRes.data as string | null)
    );

    setEditableIds(editable);
  }

  function resetUserMeta(): void {
    clearEditableCache();
    setRole('user');
    setOwnPersonId(null);
    setEditableIds(new Set());
  }

  useEffect(() => {
    let active = true;

    const initialVersion = requestVersion.current;

    // Register the listener before completing the initial session check.
    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, nextSession) => {
        const version = ++requestVersion.current;

        setSession(nextSession);

        if (!nextSession) {
          resetUserMeta();
          setLoading(false);
          return;
        }

        clearEditableCache();

        // Run Supabase queries outside the auth callback.
        window.setTimeout(() => {
          void loadUserMeta(
            nextSession.user.id,
            version
          ).finally(() => {
            if (
              active &&
              requestVersion.current === version
            ) {
              setLoading(false);
            }
          });
        }, 0);
      }
    );

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;

      // A newer auth event has already supplied the session.
      if (requestVersion.current !== initialVersion) return;

      const currentSession = error ? null : data.session;
      const version = ++requestVersion.current;

      setSession(currentSession);

      if (!currentSession) {
        resetUserMeta();
        setLoading(false);
        return;
      }

      void loadUserMeta(
        currentSession.user.id,
        version
      ).finally(() => {
        if (
          active &&
          requestVersion.current === version
        ) {
          setLoading(false);
        }
      });
    });

    return () => {
      active = false;
      requestVersion.current++;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function signOut(): Promise<void> {
    const { error } = await supabase.auth.signOut();

    if (error) throw error;

    clearEditableCache();
  }

  async function refreshRole(): Promise<void> {
    if (!session?.user.id) return;

    const version = ++requestVersion.current;

    await loadUserMeta(session.user.id, version);
  }

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        role,
        ownPersonId,
        editableIds,
        loading,
        signOut,
        refreshRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);

  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }

  return ctx;
}
