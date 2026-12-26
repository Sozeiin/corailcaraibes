-- La Direction n'est rattachée à aucune base : elle peut créer une demande
-- d'approvisionnement pour n'importe quelle base. Les autres rôles restent
-- limités à leur base de rattachement.
DROP POLICY IF EXISTS "Chef_base can create supply requests" ON public.supply_requests;

CREATE POLICY "Chef_base can create supply requests"
ON public.supply_requests
FOR INSERT
TO authenticated
WITH CHECK (
  requested_by = auth.uid()
  AND (
    public.get_user_role() = 'direction'::public.user_role
    OR (
      public.get_user_role() = ANY (ARRAY['chef_base'::public.user_role, 'administratif'::public.user_role])
      AND base_id = public.get_user_base_id()
    )
  )
);