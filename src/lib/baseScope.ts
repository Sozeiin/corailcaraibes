// La Direction n'est rattachée à aucune base : elle voit et gère toutes les bases.
// Les autres rôles restent limités à leur base de rattachement.

type ScopedUser = { role?: string | null; baseId?: string | null } | null | undefined;

export const isAllBasesRole = (role?: string | null): boolean => role === 'direction';

/** Vrai dès que l'on sait quelles bases l'utilisateur peut consulter. */
export const isBaseScopeReady = (user: ScopedUser): boolean =>
  !!user && (isAllBasesRole(user.role) || !!user.baseId);

/** Base à filtrer, ou undefined quand l'utilisateur voit toutes les bases. */
export const scopedBaseId = (user: ScopedUser): string | undefined =>
  !user || isAllBasesRole(user.role) ? undefined : user.baseId || undefined;

/**
 * Base à enregistrer sur une nouvelle ligne : celle de l'élément concerné
 * (bateau, article…) en priorité, sinon celle du compte. Jamais de chaîne vide.
 */
export const resolveWriteBaseId = (user: ScopedUser, entityBaseId?: string | null): string | null =>
  entityBaseId || user?.baseId || null;
