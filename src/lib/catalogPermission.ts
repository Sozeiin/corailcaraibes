import { supabase } from '@/integrations/supabase/client';

/** Saves the individual catalog-creation permission; only Direction can write it (enforced in the database). */
export async function saveCatalogCreationPermission(userId: string, granted: boolean, grantedBy?: string) {
  const { error } = await (supabase as any)
    .from('catalog_creation_permissions')
    .upsert({ user_id: userId, granted, granted_by: grantedBy || null }, { onConflict: 'user_id' });
  if (error) throw error;
}

export async function loadCatalogCreationPermission(userId: string) {
  const { data, error } = await (supabase as any)
    .from('catalog_creation_permissions')
    .select('granted')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data?.granted === true;
}
