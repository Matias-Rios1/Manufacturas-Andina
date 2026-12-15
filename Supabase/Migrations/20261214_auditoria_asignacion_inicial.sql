-- Registra la primera asignación en la auditoría sin exigir un motivo manual.
-- La tabla de auditoría requiere motivo NOT NULL, por lo que se guarda una etiqueta automática.
-- Aplicar manualmente en Supabase después de 20261214_asignacion_especialistas.sql.

BEGIN;

CREATE OR REPLACE FUNCTION public.auditar_cambio_orden()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_motivo text;
BEGIN
    IF OLD.tecnico_id IS DISTINCT FROM NEW.tecnico_id THEN
        v_motivo := NULLIF(pg_catalog.btrim(NEW.motivo_ultimo_cambio), '');
        IF v_motivo IS NULL
           AND OLD.tecnico_id IS NULL
           AND NEW.tecnico_id IS NOT NULL THEN
            v_motivo := 'Asignación inicial (sin motivo manual)';
        END IF;

        INSERT INTO public.ordenes_trabajo_auditoria
            (orden_id, tipo_cambio, valor_anterior, valor_nuevo, motivo, supervisor_id)
        VALUES
            (NEW.id, 'reasignacion', OLD.tecnico_id::text,
             NEW.tecnico_id::text, v_motivo, auth.uid());
    END IF;

    IF OLD.prioridad IS DISTINCT FROM NEW.prioridad THEN
        INSERT INTO public.ordenes_trabajo_auditoria
            (orden_id, tipo_cambio, valor_anterior, valor_nuevo, motivo, supervisor_id)
        VALUES
            (NEW.id, 'prioridad', OLD.prioridad, NEW.prioridad,
             NEW.motivo_ultimo_cambio, auth.uid());
    END IF;

    RETURN NEW;
END;
$function$;

COMMIT;
