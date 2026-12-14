-- Corrige la validación de especialidad y la primera asignación de especialistas.
-- Aplicar manualmente en Supabase. Esta migración no se ejecuta desde la aplicación.

BEGIN;

-- La fuente vigente de especialidades es usuario_especialidades + especialidades.
-- No validar contra usuarios.especialidades, que es una columna heredada.
CREATE OR REPLACE FUNCTION public.validar_asignacion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_rol text;
    v_activo boolean;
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
$function$;

-- La primera asignación (tecnico_id NULL -> técnico) se registra sin motivo.
-- Cambiar un técnico ya asignado o cambiar prioridad conserva la exigencia de motivo.
CREATE OR REPLACE FUNCTION public.validar_motivo_auditoria_orden()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
    v_cambio_tecnico boolean;
    v_cambio_prioridad boolean;
    v_requiere_motivo boolean;
BEGIN
    v_cambio_tecnico := OLD.tecnico_id IS DISTINCT FROM NEW.tecnico_id;
    v_cambio_prioridad := OLD.prioridad IS DISTINCT FROM NEW.prioridad;

    IF NOT (v_cambio_tecnico OR v_cambio_prioridad) THEN
        RETURN NEW;
    END IF;

    IF COALESCE(public.rol_actual(), '') <> 'supervisor' THEN
        RAISE EXCEPTION 'Solo un supervisor puede cambiar el responsable o la prioridad.';
    END IF;

    v_requiere_motivo := (v_cambio_tecnico AND OLD.tecnico_id IS NOT NULL)
        OR v_cambio_prioridad;

    IF v_requiere_motivo
       AND NULLIF(pg_catalog.btrim(NEW.motivo_ultimo_cambio), '') IS NULL THEN
        RAISE EXCEPTION 'La reasignación y el cambio de prioridad requieren supervisor y motivo';
    END IF;

    RETURN NEW;
END;
$function$;

COMMIT;
