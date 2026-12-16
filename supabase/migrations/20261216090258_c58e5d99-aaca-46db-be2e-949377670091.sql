CREATE OR REPLACE FUNCTION stock_private.can_create_catalog_article()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    public.has_role(auth.uid(), 'direction'::public.app_role)
    OR public.has_role(auth.uid(), 'super_admin'::public.app_role)
    OR EXISTS (
      SELECT 1
      FROM public.catalog_creation_permissions
      WHERE user_id = auth.uid() AND granted
    )
  );
$$;

DROP POLICY "Read own catalog permission or direction" ON public.catalog_creation_permissions;
DROP POLICY "Direction grants catalog creation" ON public.catalog_creation_permissions;
DROP POLICY "Direction changes catalog creation" ON public.catalog_creation_permissions;
DROP POLICY "Direction revokes catalog creation" ON public.catalog_creation_permissions;

CREATE POLICY "Read own catalog permission or direction"
ON public.catalog_creation_permissions
FOR SELECT
TO authenticated
USING (
  coalesce(((select auth.jwt())->>'is_anonymous')::boolean, false) = false
  AND (
    user_id = (select auth.uid())
    OR (select public.has_role((select auth.uid()), 'direction'::public.app_role))
    OR (select public.has_role((select auth.uid()), 'super_admin'::public.app_role))
  )
);

CREATE POLICY "Direction grants catalog creation"
ON public.catalog_creation_permissions
FOR INSERT
TO authenticated
WITH CHECK (
  coalesce(((select auth.jwt())->>'is_anonymous')::boolean, false) = false
  AND (
    (select public.has_role((select auth.uid()), 'direction'::public.app_role))
    OR (select public.has_role((select auth.uid()), 'super_admin'::public.app_role))
  )
);

CREATE POLICY "Direction changes catalog creation"
ON public.catalog_creation_permissions
FOR UPDATE
TO authenticated
USING (
  coalesce(((select auth.jwt())->>'is_anonymous')::boolean, false) = false
  AND (
    (select public.has_role((select auth.uid()), 'direction'::public.app_role))
    OR (select public.has_role((select auth.uid()), 'super_admin'::public.app_role))
  )
)
WITH CHECK (
  coalesce(((select auth.jwt())->>'is_anonymous')::boolean, false) = false
  AND (
    (select public.has_role((select auth.uid()), 'direction'::public.app_role))
    OR (select public.has_role((select auth.uid()), 'super_admin'::public.app_role))
  )
);

CREATE POLICY "Direction revokes catalog creation"
ON public.catalog_creation_permissions
FOR DELETE
TO authenticated
USING (
  coalesce(((select auth.jwt())->>'is_anonymous')::boolean, false) = false
  AND (
    (select public.has_role((select auth.uid()), 'direction'::public.app_role))
    OR (select public.has_role((select auth.uid()), 'super_admin'::public.app_role))
  )
);