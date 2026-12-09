DROP POLICY "Direction, chef_base and technicians can manage boat documents" ON public.boat_documents;

CREATE POLICY "Direction, chef_base and technicians can manage boat documents"
ON public.boat_documents
FOR ALL
TO authenticated
USING (
  public.get_user_role() = ANY (ARRAY[
    'direction'::public.user_role,
    'chef_base'::public.user_role,
    'technicien'::public.user_role,
    'administratif'::public.user_role
  ])
  AND (
    public.get_user_role() = 'direction'::public.user_role
    OR EXISTS (
      SELECT 1
      FROM public.boats b
      WHERE b.id = boat_documents.boat_id
        AND b.base_id = public.get_user_base_id()
    )
  )
)
WITH CHECK (
  public.get_user_role() = ANY (ARRAY[
    'direction'::public.user_role,
    'chef_base'::public.user_role,
    'technicien'::public.user_role,
    'administratif'::public.user_role
  ])
  AND (
    public.get_user_role() = 'direction'::public.user_role
    OR EXISTS (
      SELECT 1
      FROM public.boats b
      WHERE b.id = boat_documents.boat_id
        AND b.base_id = public.get_user_base_id()
    )
  )
);

DROP POLICY "Staff can upload boat documents" ON storage.objects;

CREATE POLICY "Staff can upload boat documents"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'boat-documents'
  AND public.get_user_role() = ANY (ARRAY[
    'direction'::public.user_role,
    'chef_base'::public.user_role,
    'technicien'::public.user_role,
    'administratif'::public.user_role
  ])
);