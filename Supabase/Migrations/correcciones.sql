-- ============================================================================
-- 15_correcciones_sprint1.sql
-- Consolidación idempotente de correcciones estructurales del Sprint 1.
-- Compatible con instalaciones limpias (tras los 14 scripts base) y con
-- instancias Supabase ya desplegadas. No modifica inventario ni RPCs existentes.
-- ============================================================================

BEGIN;

-- 1) Consistencia de roles en public.usuarios y funciones de rol
ALTER TABLE public.usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check;
ALTER TABLE public.usuarios
    ADD CONSTRAINT usuarios_rol_check
    CHECK (rol IN ('admin', 'supervisor', 'tecnico', 'produccion', 'bodega', 'jefatura'));

CREATE OR REPLACE FUNCTION public.rol_actual()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT CASE WHEN u.rol = 'admin' THEN 'supervisor' ELSE u.rol END
    FROM public.usuarios u
    WHERE u.id = (SELECT auth.uid())
      AND u.activo;
$$;

CREATE OR REPLACE FUNCTION public.rol_real()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT u.rol
    FROM public.usuarios u
    WHERE u.id = (SELECT auth.uid())
      AND u.activo;
$$;

-- Trigger único y tolerante a reintentos para creación de perfil desde auth.users
DROP TRIGGER IF EXISTS trg_auth_crear_perfil ON auth.users;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rol text;
BEGIN
    v_rol := COALESCE(NULLIF(NEW.raw_user_meta_data ->> 'rol', ''), 'produccion');
    IF v_rol NOT IN ('admin', 'supervisor', 'tecnico', 'produccion', 'bodega', 'jefatura') THEN
        v_rol := 'produccion';
    END IF;

    INSERT INTO public.usuarios (id, nombre, correo, rol)
    VALUES (
        NEW.id,
        COALESCE(NULLIF(NEW.raw_user_meta_data ->> 'nombre', ''), NEW.email),
        NEW.email,
        v_rol
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 2) Equipos: unificación de columnas, restricción única de criticidad y auditoría (CA-9.1-2, CA-9.1-3, CA-9.2-2, CA-9.2-3)
ALTER TABLE public.equipos
    ADD COLUMN IF NOT EXISTS marca             text,
    ADD COLUMN IF NOT EXISTS modelo            text,
    ADD COLUMN IF NOT EXISTS area              text,
    ADD COLUMN IF NOT EXISTS criticidad        text NOT NULL DEFAULT 'media',
    ADD COLUMN IF NOT EXISTS fecha_instalacion date,
    ADD COLUMN IF NOT EXISTS qr_impreso_en     timestamptz,
    ADD COLUMN IF NOT EXISTS actualizado_por   uuid REFERENCES public.usuarios (id) ON DELETE SET NULL;

ALTER TABLE public.equipos DROP CONSTRAINT IF EXISTS equipos_criticidad_check;
ALTER TABLE public.equipos DROP CONSTRAINT IF EXISTS equipos_criticidad_valida;
ALTER TABLE public.equipos
    ADD CONSTRAINT equipos_criticidad_valida
    CHECK (criticidad IN ('alta', 'media', 'baja'));

CREATE OR REPLACE FUNCTION public.preparar_equipo()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_uid uuid;
BEGIN
    v_uid := (SELECT auth.uid());

    IF TG_OP = 'INSERT' THEN
        IF NEW.identificador IS NULL OR btrim(NEW.identificador) = '' THEN
            RAISE EXCEPTION 'El identificador del equipo es obligatorio.'
                USING ERRCODE = 'check_violation';
        END IF;
        NEW.identificador := upper(btrim(NEW.identificador));
        NEW.codigo_qr := 'MANTTO:' || NEW.identificador;
        NEW.criticidad := lower(COALESCE(NULLIF(btrim(NEW.criticidad), ''), 'media'));
        NEW.actualizado_en := COALESCE(NEW.actualizado_en, now());
        NEW.actualizado_por := COALESCE(v_uid, NEW.actualizado_por);
    ELSE
        IF NEW.identificador IS DISTINCT FROM OLD.identificador
           OR NEW.codigo_qr IS DISTINCT FROM OLD.codigo_qr THEN
            RAISE EXCEPTION 'El identificador y el código QR de un equipo no se pueden modificar.'
                USING ERRCODE = 'check_violation';
        END IF;
        NEW.criticidad := lower(COALESCE(NULLIF(btrim(NEW.criticidad), ''), OLD.criticidad));
        NEW.actualizado_en := now();
        NEW.actualizado_por := COALESCE(v_uid, NEW.actualizado_por, OLD.actualizado_por);
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_equipos_preparar ON public.equipos;
CREATE TRIGGER trg_equipos_preparar
    BEFORE INSERT OR UPDATE ON public.equipos
    FOR EACH ROW EXECUTE FUNCTION public.preparar_equipo();

-- 3) Avisos: agrega prioridad requerida por HU-2 (CA-2-1) y ReportarFallas
ALTER TABLE public.avisos
    ADD COLUMN IF NOT EXISTS prioridad text NOT NULL DEFAULT 'media';

ALTER TABLE public.avisos DROP CONSTRAINT IF EXISTS avisos_prioridad_valida;
ALTER TABLE public.avisos
    ADD CONSTRAINT avisos_prioridad_valida
    CHECK (prioridad IN ('alta', 'media', 'baja'));

COMMENT ON COLUMN public.avisos.prioridad IS
    'Prioridad sugerida al reportar la anomalía: alta, media o baja.';

-- 4) Catálogo de especialidades y validación definitiva de asignaciones (CA-3-3)
ALTER TABLE public.especialidades ADD COLUMN IF NOT EXISTS etiqueta text;

INSERT INTO public.especialidades (nombre, etiqueta) VALUES
    ('mecanica',   'Mecánica'),
    ('electrica',  'Eléctrica'),
    ('hidraulica', 'Hidráulica'),
    ('otra',       'Otra')
ON CONFLICT (nombre) DO UPDATE
    SET etiqueta = COALESCE(public.especialidades.etiqueta, EXCLUDED.etiqueta);

ALTER TABLE public.ordenes_trabajo DROP CONSTRAINT IF EXISTS ordenes_especialidad_valida;
ALTER TABLE public.ordenes_trabajo DROP CONSTRAINT IF EXISTS ordenes_especialidad_fk;
ALTER TABLE public.ordenes_trabajo
    ADD CONSTRAINT ordenes_especialidad_fk
    FOREIGN KEY (especialidad_requerida) REFERENCES public.especialidades (nombre)
    ON UPDATE CASCADE ON DELETE RESTRICT;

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
    SELECT u.rol, u.activo
      INTO v_rol, v_activo
    FROM public.usuarios u
    WHERE u.id = NEW.tecnico_id;

    IF v_rol IS DISTINCT FROM 'tecnico' OR NOT COALESCE(v_activo, false) THEN
        RAISE EXCEPTION 'Solo se puede asignar una orden a técnicos activos.'
            USING ERRCODE = 'check_violation';
    END IF;

    SELECT o.especialidad_requerida
      INTO v_requerida
    FROM public.ordenes_trabajo o
    WHERE o.id = NEW.orden_id;

    IF NOT EXISTS (
        SELECT 1
        FROM public.usuario_especialidades ue
        JOIN public.especialidades e ON e.id = ue.especialidad_id
        WHERE ue.usuario_id = NEW.tecnico_id
          AND e.nombre = v_requerida
    ) THEN
        RAISE EXCEPTION 'El técnico no tiene la especialidad requerida (%).', v_requerida
            USING ERRCODE = 'check_violation';
    END IF;

    NEW.asignado_por_id := COALESCE(NEW.asignado_por_id, (SELECT auth.uid()));
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orden_tecnicos_validar ON public.orden_tecnicos;
CREATE TRIGGER trg_orden_tecnicos_validar
    BEFORE INSERT OR UPDATE ON public.orden_tecnicos
    FOR EACH ROW EXECUTE FUNCTION public.validar_asignacion();

-- 5) Asegurar RLS activa y consistente en tablas del Sprint 1
ALTER TABLE public.usuarios               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipos                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.avisos                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ordenes_trabajo        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orden_tecnicos         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.especialidades         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usuario_especialidades ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS orden_tecnicos_select ON public.orden_tecnicos;
CREATE POLICY orden_tecnicos_select ON public.orden_tecnicos
    FOR SELECT TO authenticated
    USING (
        public.rol_actual() = 'supervisor'
        OR tecnico_id = (SELECT auth.uid())
    );

DROP POLICY IF EXISTS orden_tecnicos_escritura ON public.orden_tecnicos;
CREATE POLICY orden_tecnicos_escritura ON public.orden_tecnicos
    FOR ALL TO authenticated
    USING (public.rol_actual() = 'supervisor')
    WITH CHECK (public.rol_actual() = 'supervisor');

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

COMMIT;