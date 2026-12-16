import { supabase } from '@/integrations/supabase/client';

/** Saves the individual catalog-creation permission; only Direction can write it (enforced in the database). */
export async function saveCatalogCreationPermission(userId: string, granted: boolean, grantedBy?: string) {
  const { data, error } = await (supabase as any)
    .from('catalog_creation_permissions')
    .upsert({ user_id: userId, granted, granted_by: grantedBy || null }, { onConflict: 'user_id' })
    .select('granted')
    .single();
  if (error) throw error;
  if (data?.granted !== granted) {
    throw new Error("La permission n'a pas pu être confirmée. Rechargez la page puis réessayez.");
  }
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
