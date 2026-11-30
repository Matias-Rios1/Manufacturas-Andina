-- Corrige la relación entre usuarios y especialidades.
--
-- Problema: el disparador validar_asignacion() leía usuarios.especialidades, columna que no existe
-- (las especialidades viven en usuario_especialidades). Además, las tablas especialidades y
-- usuario_especialidades no tenían RLS y quedaban expuestas por la API.
--
-- Ejecutar DESPUÉS de usuarios_y_especialidades.sql, ordenes_de_trabajo.sql y seguridad_fila.sql.

BEGIN;

-- 1) Catálogo: los nombres coinciden con los valores de ordenes_trabajo.especialidad_requerida.
ALTER TABLE public.especialidades ADD COLUMN IF NOT EXISTS etiqueta text;

INSERT INTO public.especialidades (nombre, etiqueta) VALUES
    ('mecanica',   'Mecánica'),
    ('electrica',  'Eléctrica'),
    ('hidraulica', 'Hidráulica'),
    ('otra',       'Otra')
ON CONFLICT (nombre) DO UPDATE
    SET etiqueta = COALESCE(public.especialidades.etiqueta, EXCLUDED.etiqueta);

-- 2) Si alguna base tiene la columna usuarios.especialidades (text[]), se copian sus valores a la
--    tabla relacional. La columna no se elimina; puede borrarse a mano cuando se verifique la copia.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'usuarios' AND column_name = 'especialidades'
    ) THEN
        EXECUTE $q$
            INSERT INTO public.usuario_especialidades (usuario_id, especialidad_id)
            SELECT u.id, e.id
            FROM public.usuarios u
            CROSS JOIN LATERAL unnest(u.especialidades) AS s(nombre)
            JOIN public.especialidades e ON e.nombre = s.nombre
            ON CONFLICT DO NOTHING
        $q$;
    END IF;
END
$$;

-- 3) La especialidad requerida de una orden pasa a referenciar el catálogo (reemplaza al CHECK fijo).
--    Agregar una especialidad nueva ahora es insertar una fila en public.especialidades.
ALTER TABLE public.ordenes_trabajo DROP CONSTRAINT IF EXISTS ordenes_especialidad_valida;
ALTER TABLE public.ordenes_trabajo DROP CONSTRAINT IF EXISTS ordenes_especialidad_fk;
ALTER TABLE public.ordenes_trabajo
    ADD CONSTRAINT ordenes_especialidad_fk
    FOREIGN KEY (especialidad_requerida) REFERENCES public.especialidades (nombre)
    ON UPDATE CASCADE ON DELETE RESTRICT;

-- 4) Validación de la asignación (CA-3-3) usando la tabla relacional.
CREATE OR REPLACE FUNCTION public.validar_asignacion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rol       text;
    v_activo    boolean;
    v_requerida text;
BEGIN
    SELECT u.rol, u.activo INTO v_rol, v_activo
    FROM public.usuarios u WHERE u.id = NEW.tecnico_id;

    IF v_rol IS DISTINCT FROM 'tecnico' OR NOT COALESCE(v_activo, false) THEN
        RAISE EXCEPTION 'Solo se puede asignar una orden a técnicos activos.'
            USING ERRCODE = 'check_violation';
    END IF;

    SELECT o.especialidad_requerida INTO v_requerida
    FROM public.ordenes_trabajo o WHERE o.id = NEW.orden_id;

    IF NOT EXISTS (
        SELECT 1
        FROM public.usuario_especialidades ue
        JOIN public.especialidades e ON e.id = ue.especialidad_id
        WHERE ue.usuario_id = NEW.tecnico_id AND e.nombre = v_requerida
    ) THEN
        RAISE EXCEPTION 'El técnico no tiene la especialidad requerida (%).', v_requerida
            USING ERRCODE = 'check_violation';
    END IF;

    NEW.asignado_por_id := COALESCE(NEW.asignado_por_id, (SELECT auth.uid()));
    RETURN NEW;
END;
$$;

-- 5) Seguridad a nivel de fila: lectura para cualquier rol activo; escritura solo del supervisor.
ALTER TABLE public.especialidades         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usuario_especialidades ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS especialidades_select ON public.especialidades;
CREATE POLICY especialidades_select ON public.especialidades
    FOR SELECT TO authenticated
    USING (public.rol_actual() IS NOT NULL);

DROP POLICY IF EXISTS especialidades_escritura ON public.especialidades;
CREATE POLICY especialidades_escritura ON public.especialidades
    FOR ALL TO authenticated
    USING (public.rol_actual() = 'supervisor')
    WITH CHECK (public.rol_actual() = 'supervisor');

DROP POLICY IF EXISTS usuario_especialidades_select ON public.usuario_especialidades;
CREATE POLICY usuario_especialidades_select ON public.usuario_especialidades
    FOR SELECT TO authenticated
    USING (public.rol_actual() IS NOT NULL);

DROP POLICY IF EXISTS usuario_especialidades_escritura ON public.usuario_especialidades;
CREATE POLICY usuario_especialidades_escritura ON public.usuario_especialidades
    FOR ALL TO authenticated
    USING (public.rol_actual() = 'supervisor')
    WITH CHECK (public.rol_actual() = 'supervisor');

-- 6) Reemplaza todas las especialidades de un usuario en una sola transacción.
--    SECURITY INVOKER (por defecto): las políticas anteriores deciden quién puede usarla.
CREATE OR REPLACE FUNCTION public.definir_especialidades(p_usuario uuid, p_especialidades uuid[])
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    DELETE FROM public.usuario_especialidades WHERE usuario_id = p_usuario;

    INSERT INTO public.usuario_especialidades (usuario_id, especialidad_id)
    SELECT p_usuario, e
    FROM unnest(COALESCE(p_especialidades, '{}'::uuid[])) AS e
    ON CONFLICT DO NOTHING;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.definir_especialidades(uuid, uuid[]) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.definir_especialidades(uuid, uuid[]) TO authenticated;

COMMIT;
