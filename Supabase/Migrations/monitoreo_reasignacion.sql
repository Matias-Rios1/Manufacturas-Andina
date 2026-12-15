-- HU-6: cambio atómico de responsable y prioridad desde el monitoreo.
-- Ejecutar manualmente en Supabase después de revisar el frontend.
BEGIN;
CREATE OR REPLACE FUNCTION public.gestionar_orden_monitoreo(
    p_orden_id uuid,
    p_tecnico_id uuid,
    p_prioridad text,
    p_motivo text
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_orden public.ordenes_trabajo%ROWTYPE;
BEGIN
    IF public.rol_actual() IS DISTINCT FROM 'supervisor' THEN
        RAISE EXCEPTION 'Solo un supervisor puede gestionar la orden';
    END IF;
    IF NULLIF(pg_catalog.btrim(p_motivo), '') IS NULL THEN
        RAISE EXCEPTION 'Debe indicar el motivo del cambio';
    END IF;
    IF p_prioridad IS NULL OR p_prioridad NOT IN ('alta', 'media', 'baja') THEN
        RAISE EXCEPTION 'Prioridad no válida';
    END IF;

    SELECT * INTO v_orden FROM public.ordenes_trabajo
     WHERE id = p_orden_id FOR UPDATE;
    IF NOT FOUND OR v_orden.estado NOT IN ('pendiente', 'asignada', 'en_progreso', 'en_espera') THEN
        RAISE EXCEPTION 'La orden no está activa';
    END IF;

    IF p_tecnico_id IS NOT NULL AND p_tecnico_id IS DISTINCT FROM v_orden.tecnico_id THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.usuarios u
            JOIN public.usuario_especialidades ue ON ue.usuario_id = u.id
            JOIN public.especialidades e ON e.id = ue.especialidad_id
            WHERE u.id = p_tecnico_id AND u.rol = 'tecnico' AND u.activo
              AND e.nombre = v_orden.especialidad_requerida
        ) THEN
            RAISE EXCEPTION 'El técnico no está activo o no tiene la especialidad requerida';
        END IF;
    END IF;

    UPDATE public.ordenes_trabajo
       SET tecnico_id = COALESCE(p_tecnico_id, v_orden.tecnico_id),
           prioridad = p_prioridad,
           motivo_ultimo_cambio = pg_catalog.btrim(p_motivo)
     WHERE id = p_orden_id;

    IF p_tecnico_id IS NOT NULL AND p_tecnico_id IS DISTINCT FROM v_orden.tecnico_id THEN
        INSERT INTO public.orden_tecnicos (orden_id, tecnico_id)
        VALUES (p_orden_id, p_tecnico_id)
        ON CONFLICT (orden_id, tecnico_id) DO NOTHING;
        IF v_orden.tecnico_id IS NOT NULL THEN
            DELETE FROM public.orden_tecnicos
             WHERE orden_id = p_orden_id AND tecnico_id = v_orden.tecnico_id;
        END IF;
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.gestionar_orden_monitoreo(uuid, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gestionar_orden_monitoreo(uuid, uuid, text, text) TO authenticated;

-- Los tramos descartados o convertidos en nota quedan conservados para auditoría,
-- pero no aportan tiempo efectivo ni permanecen como conflictos pendientes.
ALTER TABLE public.intervencion_tramos
    DROP CONSTRAINT IF EXISTS intervencion_tramos_estado_registro_check;
ALTER TABLE public.intervencion_tramos
    ADD CONSTRAINT intervencion_tramos_estado_registro_check
    CHECK (estado_registro IN ('confirmado', 'conflicto_sincronizacion', 'convertido_nota', 'rechazado'));

ALTER TABLE public.intervencion_tramo_acciones
    DROP CONSTRAINT IF EXISTS intervencion_tramo_acciones_tipo_check;
ALTER TABLE public.intervencion_tramo_acciones
    ADD CONSTRAINT intervencion_tramo_acciones_tipo_check
    CHECK (tipo IN ('solicitar_revision', 'nota_complementaria', 'aprobar_integrar', 'convertir_nota', 'rechazar'));

CREATE OR REPLACE FUNCTION public.resolver_conflicto_tramo(
    p_tramo_id uuid,
    p_tipo text,
    p_detalle text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_tramo public.intervencion_tramos%ROWTYPE;
BEGIN
    IF public.rol_actual() IS DISTINCT FROM 'supervisor' THEN
        RAISE EXCEPTION 'Solo un supervisor puede resolver conflictos';
    END IF;
    IF p_tipo IS NULL OR p_tipo NOT IN ('aprobar_integrar', 'convertir_nota', 'rechazar')
       OR NULLIF(pg_catalog.btrim(p_detalle), '') IS NULL THEN
        RAISE EXCEPTION 'Acción o motivo no válido';
    END IF;

    SELECT * INTO v_tramo FROM public.intervencion_tramos
     WHERE id = p_tramo_id FOR UPDATE;
    IF NOT FOUND OR v_tramo.estado_registro <> 'conflicto_sincronizacion' THEN
        RAISE EXCEPTION 'El tramo no tiene un conflicto pendiente';
    END IF;

    INSERT INTO public.intervencion_tramo_acciones
        (client_id, tramo_id, tipo, detalle, actor_id)
    VALUES (pg_catalog.gen_random_uuid(), p_tramo_id, p_tipo, pg_catalog.btrim(p_detalle), auth.uid());

    UPDATE public.intervencion_tramos
       SET estado_registro = CASE p_tipo
           WHEN 'aprobar_integrar' THEN 'confirmado'
           WHEN 'convertir_nota' THEN 'convertido_nota'
           ELSE 'rechazado' END
     WHERE id = p_tramo_id;
END;
$$;

REVOKE ALL ON FUNCTION public.resolver_conflicto_tramo(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolver_conflicto_tramo(uuid, text, text) TO authenticated;

COMMIT;
