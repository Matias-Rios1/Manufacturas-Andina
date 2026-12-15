BEGIN;

-- Jefatura conserva su rol real en public.usuarios, pero usa las mismas
-- políticas RLS que supervisor y admin en las operaciones de la aplicación.
CREATE OR REPLACE FUNCTION public.rol_actual()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN u.rol IN ('admin', 'jefatura') THEN 'supervisor'
    ELSE u.rol
  END
  FROM public.usuarios u
  WHERE u.id = (SELECT auth.uid())
    AND u.activo
$$;

<<<<<<< HEAD
COMMIT;
=======
COMMIT;
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
