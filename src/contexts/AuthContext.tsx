import React, { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { User as SupabaseUser, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { useIdleTimer } from '@/hooks/useIdleTimer';
import { IdleWarningModal } from '@/components/auth/IdleWarningModal';
import { useFormState } from '@/contexts/FormStateContext';

const DEFAULT_BASE_ID = '550e8400-e29b-41d4-a716-446655440001';

interface User {
  id: string;
  email: string;
  name: string;
  role: 'direction' | 'chef_base' | 'technicien' | 'administratif';
  /** Base de rattachement ; chaîne vide pour la Direction, qui voit toutes les bases. */
  baseId: string;
  timezone: string;
  createdAt: string;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  login: (email: string, password: string) => Promise<boolean>;
  logout: () => void;
  isAuthenticated: boolean;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [showIdleWarning, setShowIdleWarning] = useState(false);
  
  // Récupérer l'état des formulaires ouverts pour désactiver le timer d'inactivité
  const { hasOpenForms } = useFormState();

  useEffect(() => {
    let isSubscribed = true;
    let profileRequestId = 0;
    let currentUserId: string | null = null;
    let hasLoadedProfileOnce = false;

    const loadProfileForSession = async (newSession: Session, silent = false) => {
      const requestId = ++profileRequestId;
      // Ne pas afficher l'écran de chargement pour un simple rafraîchissement de
      // session : cela démonterait la page en cours (filtres/saisies perdus).
      if (!silent) setLoading(true);

      try {
        await fetchUserProfile(newSession);
        hasLoadedProfileOnce = true;
      } catch (err) {
        console.error('Error fetching profile:', err);
      } finally {
        if (isSubscribed && requestId === profileRequestId && !silent) {
          setLoading(false);
        }
      }
    };

    // Set up auth state listener first to catch all events
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, newSession) => {
        console.log('Auth state change:', event, newSession?.user?.id);
        
        if (!isSubscribed) return;

        // Handle session changes synchronously first
        setSession(newSession);
        
        if (newSession?.user) {
          const sameUser = currentUserId === newSession.user.id;
          currentUserId = newSession.user.id;

          // Rafraîchissement de token pour le même utilisateur : rien à recharger
          if (event === 'TOKEN_REFRESHED' && sameUser && hasLoadedProfileOnce) {
            return;
          }

          // Silencieux si un profil est déjà chargé pour ce même utilisateur
          void loadProfileForSession(newSession, sameUser && hasLoadedProfileOnce);
        } else {
          profileRequestId++;
          currentUserId = null;
          hasLoadedProfileOnce = false;
          setUser(null);
          setLoading(false);
        }
      }
    );


    // Get initial session after setting up listener
    const initializeAuth = async () => {
      try {
        const { data: { session: initialSession }, error } = await supabase.auth.getSession();
        
        if (error) {
          console.error('Error getting initial session:', error);
          setLoading(false);
          return;
        }
        
        if (!isSubscribed) return;
        
        if (initialSession) {
          setSession(initialSession);
          const alreadyLoaded = currentUserId === initialSession.user?.id && hasLoadedProfileOnce;
          currentUserId = initialSession.user?.id ?? null;
          if (!alreadyLoaded) {
            await loadProfileForSession(initialSession);
          } else {
            setLoading(false);
          }

        } else {
          setSession(null);
          setUser(null);
          setLoading(false);
        }
      } catch (error) {
        console.error('Error initializing auth:', error);
        if (isSubscribed) {
          setLoading(false);
        }
      }
    };

    initializeAuth();

    return () => {
      isSubscribed = false;
      subscription.unsubscribe();
    };
  }, []);

  const fetchUserProfile = async (session: Session) => {
    try {
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', session.user.id)
        .maybeSingle();
      
      if (error && error.code !== 'PGRST116') {
        console.error('Error fetching profile:', error);
        return;
      }
      
      if (profile) {
        // La Direction voit toutes les bases : elle n'est rattachée à aucune,
        // quelle que soit la valeur encore enregistrée sur son profil.
        const isDirection = profile.role === 'direction';
        const baseId = isDirection ? '' : profile.base_id || DEFAULT_BASE_ID;
        if (!isDirection && !profile.base_id) {
          await supabase
            .from('profiles')
            .update({ base_id: baseId })
            .eq('id', profile.id);
        }

        // Récupère le fuseau de la base de l'utilisateur
        let timezone = 'America/Martinique';
        try {
          if (baseId) {
            const { data: baseRow } = await supabase
              .from('bases')
              .select('timezone')
              .eq('id', baseId)
              .maybeSingle();
            if (baseRow?.timezone) timezone = baseRow.timezone;
          }
        } catch (err) {
          console.warn('Could not fetch base timezone, falling back:', err);
        }

        const userData = {
          id: profile.id,
          email: profile.email,
          name: profile.name,
          role: profile.role,
          baseId,
          timezone,
          createdAt: profile.created_at
        };
        setUser(userData);
      } else {
        await createDefaultProfile(session.user);
      }
    } catch (error) {
      console.error('Error in fetchUserProfile:', error);
    }
  };

  const createDefaultProfile = async (authUser: SupabaseUser) => {
    try {
      const { data: profile, error } = await supabase
        .from('profiles')
        .insert({
          id: authUser.id,
          email: authUser.email,
          name: authUser.email?.split('@')[0] || 'Utilisateur',
          role: 'technicien',
          base_id: DEFAULT_BASE_ID
        })
        .select()
        .maybeSingle();
      
      if (error) {
        console.error('Error creating profile:', error);
        return;
      }
      
      if (profile) {
        const baseId = profile.base_id || DEFAULT_BASE_ID;
        if (!profile.base_id) {
          await supabase
            .from('profiles')
            .update({ base_id: baseId })
            .eq('id', profile.id);
        }
        const userData = {
          id: profile.id,
          email: profile.email,
          name: profile.name,
          role: profile.role,
          baseId,
          timezone: 'America/Martinique',
          createdAt: profile.created_at
        };
        setUser(userData);
      }
    } catch (error) {
      console.error('Error creating default profile:', error);
    }
  };

  const login = async (email: string, password: string): Promise<boolean> => {
    try {
      setLoading(true);
      
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        console.error('Login error:', error);
        return false;
      }

      if (data.session) {
        setSession(data.session);
        await fetchUserProfile(data.session);
        return true;
      }

      return false;
    } catch (error) {
      console.error('Login error:', error);
      return false;
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      // Clear state immediately for better UX
      setUser(null);
      setSession(null);
      setLoading(true);
      setShowIdleWarning(false);
      
      // Sign out from Supabase
      const { error } = await supabase.auth.signOut();
      if (error) {
        console.error('Logout error:', error);
        // Even if logout fails, keep local state cleared
      }
    } catch (error) {
      console.error('Logout error:', error);
      // Even if logout fails, keep local state cleared
    } finally {
      setLoading(false);
    }
  };

  // Idle timer for automatic logout (2 hours - augmenté pour techniciens)
  // NOUVEAU: Le timer est en pause quand un formulaire est ouvert (check-in/check-out)
  const { isWarning, remainingTime, resetTimer } = useIdleTimer({
    timeout: 8 * 60 * 60 * 1000, // 8 heures (journée de travail complète)
    warningTime: 5 * 60 * 1000, // 5 minutes warning (au lieu de 1 minute)
    paused: hasOpenForms, // PAUSE le timer quand un formulaire est ouvert
    onIdle: () => {
      setShowIdleWarning(false);
      logout();
    },
    onWarning: () => {
      if (session && user) {
        setShowIdleWarning(true);
      }
    },
  });

  // Log quand le timer est mis en pause/repris
  useEffect(() => {
    if (hasOpenForms) {
      console.log('🛡️ [AuthContext] Timer d\'inactivité PAUSÉ - formulaire actif');
    } else {
      console.log('🛡️ [AuthContext] Timer d\'inactivité ACTIF');
    }
  }, [hasOpenForms]);

  // Handle staying logged in
  const handleStayLoggedIn = () => {
    setShowIdleWarning(false);
    resetTimer();
  };

  // Handle logout from idle warning
  const handleIdleLogout = () => {
    setShowIdleWarning(false);
    logout();
  };

  const value = {
    user,
    session,
    login,
    logout,
    isAuthenticated: !!session && !!user,
    loading,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
      <IdleWarningModal
        isOpen={showIdleWarning}
        remainingSeconds={remainingTime}
        onStayLoggedIn={handleStayLoggedIn}
        onLogout={handleIdleLogout}
      />
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
