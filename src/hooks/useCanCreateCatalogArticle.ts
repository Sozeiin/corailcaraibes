import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

/** Creating catalog articles: Direction, or a user explicitly granted the permission. Enforced in the database. */
export function useCanCreateCatalogArticle() {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['can-create-catalog-article', user?.id],
    enabled: !!user?.id && user?.role !== 'direction',
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc('can_create_catalog_article');
      if (error) throw error;
      return data === true;
    },
  });
  return user?.role === 'direction' || query.data === true;
}
