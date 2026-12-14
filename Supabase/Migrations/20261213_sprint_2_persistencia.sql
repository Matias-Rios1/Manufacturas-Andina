-- Sprint 2: persistencia para intervenciones, repuestos y monitoreo.
-- Preparada para el esquema existente de Manufacturas Andina.
-- Aplicar una sola vez desde el SQL Editor tras revisar y aprobar este cambio.

BEGIN;

-- HU-5.1 / HU-4: estado intermedio de disponibilidad del equipo.
ALTER TABLE public.equipos
    DROP CONSTRAINT IF EXISTS equipos_estado_check;

ALTER TABLE public.equipos
    ADD CONSTRAINT equipos_estado_check
    CHECK (estado IN (
        'operativo',
        'operativo_con_observaciones',
        'en_mantenimiento',
        'detenido',
        'fuera_de_servicio',
        'retirado'
    ));

ALTER TABLE public.intervenciones
    ADD COLUMN IF NOT EXISTS estado text NOT NULL DEFAULT 'en_curso',
    ADD COLUMN IF NOT EXISTS diagnostico text,
    ADD COLUMN IF NOT EXISTS estado_equipo_resultante text,
    ADD COLUMN IF NOT EXISTS observacion_pendiente text,
    ADD COLUMN IF NOT EXISTS cerrado_por_id uuid REFERENCES public.usuarios(id) ON DELETE SET NULL;

ALTER TABLE public.avisos
    ADD COLUMN IF NOT EXISTS resumen_resolucion text;

ALTER TABLE public.intervenciones
    DROP CONSTRAINT IF EXISTS intervenciones_estado_check;
ALTER TABLE public.intervenciones
    ADD CONSTRAINT intervenciones_estado_check
    CHECK (estado IN ('en_curso', 'pausada', 'pendiente_relevo', 'completada'));

ALTER TABLE public.intervenciones
    DROP CONSTRAINT IF EXISTS intervenciones_estado_equipo_resultante_check;
ALTER TABLE public.intervenciones
    ADD CONSTRAINT intervenciones_estado_equipo_resultante_check
    CHECK (
        estado_equipo_resultante IS NULL
        OR estado_equipo_resultante IN (
            'operativo', 'operativo_con_observaciones', 'detenido'
        )
    );

ALTER TABLE public.intervenciones
    DROP CONSTRAINT IF EXISTS intervenciones_observacion_obligatoria_check;
ALTER TABLE public.intervenciones
    ADD CONSTRAINT intervenciones_observacion_obligatoria_check
    CHECK (
        estado <> 'completada'
        OR estado_equipo_resultante <> 'operativo_con_observaciones'
        OR NULLIF(btrim(observacion_pendiente), '') IS NOT NULL
    );

ALTER TABLE public.intervenciones
    DROP CONSTRAINT IF EXISTS intervenciones_estado_final_obligatorio_check;
ALTER TABLE public.intervenciones
    ADD CONSTRAINT intervenciones_estado_final_obligatorio_check
    CHECK (estado <> 'completada' OR estado_equipo_resultante IS NOT NULL);

-- Segmentos inmutables por técnico; client_id habilita reintentos offline idempotentes.
CREATE TABLE IF NOT EXISTS public.intervencion_tramos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id uuid NOT NULL UNIQUE,
    intervencion_id uuid NOT NULL REFERENCES public.intervenciones(id) ON DELETE RESTRICT,
    tecnico_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
    turno text NOT NULL CHECK (btrim(turno) <> ''),
    iniciado_en timestamptz NOT NULL,
    finalizado_en timestamptz,
    diagnostico text,
    acciones text,
    observaciones text,
    estado_registro text NOT NULL DEFAULT 'confirmado'
        CHECK (estado_registro IN ('confirmado', 'conflicto_sincronizacion')),
    creado_en timestamptz NOT NULL DEFAULT now(),
    CHECK (finalizado_en IS NULL OR finalizado_en >= iniciado_en)
);

CREATE INDEX IF NOT EXISTS idx_intervencion_tramos_cronologia
    ON public.intervencion_tramos (intervencion_id, iniciado_en, creado_en);
CREATE INDEX IF NOT EXISTS idx_intervencion_tramos_conflictos
    ON public.intervencion_tramos (estado_registro, creado_en)
    WHERE estado_registro = 'conflicto_sincronizacion';

CREATE TABLE IF NOT EXISTS public.intervencion_tramo_acciones (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id uuid NOT NULL UNIQUE,
    tramo_id uuid NOT NULL REFERENCES public.intervencion_tramos(id) ON DELETE RESTRICT,
    tipo text NOT NULL CHECK (tipo IN ('solicitar_revision', 'nota_complementaria')),
    detalle text,
    actor_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
    creado_en timestamptz NOT NULL DEFAULT now(),
    CHECK (tipo <> 'nota_complementaria' OR NULLIF(btrim(detalle), '') IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_intervencion_tramo_acciones
    ON public.intervencion_tramo_acciones (tramo_id, creado_en);

-- Detención medida entre los cambios de estado observables del activo.
CREATE TABLE IF NOT EXISTS public.detenciones_equipo (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    equipo_id uuid NOT NULL REFERENCES public.equipos(id) ON DELETE RESTRICT,
    aviso_id uuid REFERENCES public.avisos(id) ON DELETE SET NULL,
    orden_id uuid REFERENCES public.ordenes_trabajo(id) ON DELETE SET NULL,
    intervencion_id uuid REFERENCES public.intervenciones(id) ON DELETE SET NULL,
    iniciada_en timestamptz NOT NULL DEFAULT now(),
    finalizada_en timestamptz,
    iniciada_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
    finalizada_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
    CHECK (finalizada_en IS NULL OR finalizada_en >= iniciada_en)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_detenciones_equipo_abierta
    ON public.detenciones_equipo (equipo_id)
    WHERE finalizada_en IS NULL;
CREATE INDEX IF NOT EXISTS idx_detenciones_equipo_cronologia
    ON public.detenciones_equipo (equipo_id, iniciada_en DESC);

-- Seguimiento activo tras cierre con observaciones.
CREATE TABLE IF NOT EXISTS public.seguimientos_equipo (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    equipo_id uuid NOT NULL REFERENCES public.equipos(id) ON DELETE RESTRICT,
    intervencion_origen_id uuid NOT NULL REFERENCES public.intervenciones(id) ON DELETE RESTRICT,
    observacion text NOT NULL CHECK (btrim(observacion) <> ''),
    creado_en timestamptz NOT NULL DEFAULT now(),
    creado_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
    cerrado_en timestamptz,
    cerrado_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
    cierre_detalle text,
    CHECK ((cerrado_en IS NULL) = (cerrado_por IS NULL))
);


CREATE INDEX IF NOT EXISTS idx_seguimientos_equipo_cronologia
    ON public.seguimientos_equipo (equipo_id, creado_en DESC);

-- Umbrales configurables por criticidad. Valores iniciales según la aclaración de negocio.
CREATE TABLE IF NOT EXISTS public.umbrales_operativos (
    criticidad text PRIMARY KEY CHECK (criticidad IN ('alta', 'media', 'baja')),
    detencion_interval interval NOT NULL CHECK (detencion_interval > interval '0'),
    actualizado_en timestamptz NOT NULL DEFAULT now(),
    actualizado_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL
);

INSERT INTO public.umbrales_operativos (criticidad, detencion_interval)
VALUES ('alta', interval '2 hours'),
       ('media', interval '4 hours'),
       ('baja', interval '8 hours')
ON CONFLICT (criticidad) DO NOTHING;

-- HU-6: auditoría obligatoria para reasignación y cambios de prioridad.
CREATE TABLE IF NOT EXISTS public.ordenes_trabajo_auditoria (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    orden_id uuid NOT NULL REFERENCES public.ordenes_trabajo(id) ON DELETE RESTRICT,
    tipo_cambio text NOT NULL CHECK (tipo_cambio IN ('reasignacion', 'prioridad')),
    valor_anterior text,
    valor_nuevo text NOT NULL,
    motivo text NOT NULL CHECK (btrim(motivo) <> ''),
    supervisor_id uuid NOT NULL REFERENCES public.usuarios(id) ON DELETE RESTRICT,
    ocurrido_en timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ordenes_trabajo
    ADD COLUMN IF NOT EXISTS motivo_ultimo_cambio text;

CREATE INDEX IF NOT EXISTS idx_ot_auditoria_orden_fecha
    ON public.ordenes_trabajo_auditoria (orden_id, ocurrido_en DESC);

-- HU-5.2 / HU-8: movimientos con origen explícito. Solo ENTREGA_BODEGA
-- modifica existencias; CONSUMO_TERRENO conserva trazabilidad y costo.
CREATE TABLE IF NOT EXISTS public.movimientos_repuestos (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id uuid NOT NULL UNIQUE,
    intervencion_id uuid NOT NULL REFERENCES public.intervenciones(id) ON DELETE RESTRICT,
    repuesto_id uuid NOT NULL REFERENCES public.repuestos(id) ON DELETE RESTRICT,
    tipo text NOT NULL CHECK (tipo IN (
        'ENTREGA_BODEGA', 'CONSUMO_DESPACHADO', 'CONSUMO_TERRENO',
        'DEVOLUCION_RECIBIDA', 'MERMA'
    )),
    movimiento_origen_id uuid REFERENCES public.movimientos_repuestos(id) ON DELETE RESTRICT,
    cantidad numeric(12, 3) NOT NULL CHECK (cantidad > 0),
    costo_unitario numeric(12, 2) NOT NULL CHECK (costo_unitario >= 0),
    tecnico_receptor_id uuid REFERENCES public.usuarios(id) ON DELETE RESTRICT,
    registrado_por uuid REFERENCES public.usuarios(id) ON DELETE SET NULL,
    registrado_en timestamptz NOT NULL DEFAULT now(),
    CHECK (
        (tipo IN ('ENTREGA_BODEGA', 'CONSUMO_TERRENO') AND movimiento_origen_id IS NULL)
        OR (tipo IN ('CONSUMO_DESPACHADO', 'DEVOLUCION_RECIBIDA', 'MERMA')
            AND movimiento_origen_id IS NOT NULL)
    ),
    CHECK (tipo <> 'ENTREGA_BODEGA' OR tecnico_receptor_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_movimientos_repuestos_intervencion
    ON public.movimientos_repuestos (intervencion_id, registrado_en);
CREATE INDEX IF NOT EXISTS idx_movimientos_repuestos_origen
    ON public.movimientos_repuestos (movimiento_origen_id)
    WHERE movimiento_origen_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.validar_motivo_auditoria_orden()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF (OLD.tecnico_id IS DISTINCT FROM NEW.tecnico_id
        OR OLD.prioridad IS DISTINCT FROM NEW.prioridad)
       AND (COALESCE(public.rol_actual(), '') <> 'supervisor'
            OR NULLIF(pg_catalog.btrim(NEW.motivo_ultimo_cambio), '') IS NULL) THEN
        RAISE EXCEPTION 'La reasignación y el cambio de prioridad requieren supervisor y motivo';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.auditar_cambio_orden()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF OLD.tecnico_id IS DISTINCT FROM NEW.tecnico_id THEN
        INSERT INTO public.ordenes_trabajo_auditoria
            (orden_id, tipo_cambio, valor_anterior, valor_nuevo, motivo, supervisor_id)
        VALUES
            (NEW.id, 'reasignacion', OLD.tecnico_id::text,
             NEW.tecnico_id::text, NEW.motivo_ultimo_cambio, auth.uid());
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
$$;

DROP TRIGGER IF EXISTS trg_orden_auditoria_validar ON public.ordenes_trabajo;
CREATE TRIGGER trg_orden_auditoria_validar
    BEFORE UPDATE ON public.ordenes_trabajo
    FOR EACH ROW EXECUTE FUNCTION public.validar_motivo_auditoria_orden();
DROP TRIGGER IF EXISTS trg_orden_auditoria_registrar ON public.ordenes_trabajo;
CREATE TRIGGER trg_orden_auditoria_registrar
    AFTER UPDATE ON public.ordenes_trabajo
    FOR EACH ROW EXECUTE FUNCTION public.auditar_cambio_orden();

-- Una escritura offline que se solapa con un tramo confirmado se conserva como
-- conflicto, sin modificar el tramo confirmado ni el estado de la intervención.
CREATE OR REPLACE FUNCTION public.clasificar_tramo_sincronizado()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_estado_intervencion text;
    v_finalizado_en timestamptz;
    v_solapado boolean;
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(NEW.intervencion_id::text, 0)
    );

    SELECT i.estado, i.finalizado_en
      INTO v_estado_intervencion, v_finalizado_en
      FROM public.intervenciones AS i
     WHERE i.id = NEW.intervencion_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'La intervención indicada no existe';
    END IF;

    SELECT EXISTS (
        SELECT 1
          FROM public.intervencion_tramos AS t
         WHERE t.intervencion_id = NEW.intervencion_id
           AND t.estado_registro = 'confirmado'
           AND tstzrange(t.iniciado_en, COALESCE(t.finalizado_en, 'infinity'::timestamptz), '[)')
               && tstzrange(NEW.iniciado_en, COALESCE(NEW.finalizado_en, 'infinity'::timestamptz), '[)')
    ) INTO v_solapado;

    IF v_estado_intervencion = 'completada'
       OR v_finalizado_en IS NOT NULL
       OR v_solapado THEN
        NEW.estado_registro := 'conflicto_sincronizacion';
    ELSE
        NEW.estado_registro := 'confirmado';
        UPDATE public.intervenciones
           SET estado = 'en_curso'
         WHERE id = NEW.intervencion_id AND estado = 'pendiente_relevo';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_intervencion_tramo_clasificar
    ON public.intervencion_tramos;
CREATE TRIGGER trg_intervencion_tramo_clasificar
    BEFORE INSERT ON public.intervencion_tramos
    FOR EACH ROW EXECUTE FUNCTION public.clasificar_tramo_sincronizado();

CREATE UNIQUE INDEX IF NOT EXISTS uq_intervencion_tramo_activo
    ON public.intervencion_tramos (intervencion_id)
    WHERE estado_registro = 'confirmado' AND finalizado_en IS NULL;

-- El cambio de estado del equipo abre o cierra el intervalo de detención.
CREATE OR REPLACE FUNCTION public.registrar_cambio_detencion_equipo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_orden_id uuid;
    v_aviso_id uuid;
    v_intervencion_id uuid;
BEGIN
    IF NEW.estado IN ('detenido', 'fuera_de_servicio')
       AND OLD.estado NOT IN ('detenido', 'fuera_de_servicio') THEN
        SELECT o.id, o.aviso_id INTO v_orden_id, v_aviso_id
          FROM public.ordenes_trabajo o
         WHERE o.equipo_id = NEW.id
           AND o.estado NOT IN ('completada', 'cancelada')
         ORDER BY o.creada_en DESC LIMIT 1;
        SELECT i.id INTO v_intervencion_id
          FROM public.intervenciones i
         WHERE i.orden_id = v_orden_id AND i.estado <> 'completada'
         ORDER BY i.iniciado_en DESC LIMIT 1;

        INSERT INTO public.detenciones_equipo
            (equipo_id, aviso_id, orden_id, intervencion_id, iniciada_en, iniciada_por)
        VALUES (NEW.id, v_aviso_id, v_orden_id, v_intervencion_id,
                pg_catalog.now(), auth.uid())
        ON CONFLICT (equipo_id) WHERE finalizada_en IS NULL DO NOTHING;
    ELSIF OLD.estado IN ('detenido', 'fuera_de_servicio')
       AND NEW.estado IN ('operativo', 'operativo_con_observaciones') THEN
        UPDATE public.detenciones_equipo
           SET finalizada_en = pg_catalog.now(),
               finalizada_por = auth.uid()
         WHERE equipo_id = NEW.id AND finalizada_en IS NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_equipos_registrar_detencion ON public.equipos;
CREATE TRIGGER trg_equipos_registrar_detencion
    AFTER UPDATE OF estado ON public.equipos
    FOR EACH ROW WHEN (OLD.estado IS DISTINCT FROM NEW.estado)
    EXECUTE FUNCTION public.registrar_cambio_detencion_equipo();

-- Solo la entrega formal y la recepción física de una devolución mueven stock.
CREATE OR REPLACE FUNCTION public.validar_movimiento_repuesto()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_entrega public.movimientos_repuestos%ROWTYPE;
    v_estado_intervencion text;
    v_costo_catalogo numeric(12, 2);
    v_consumido numeric(12, 3);
    v_reingresado numeric(12, 3);
BEGIN
    SELECT i.estado INTO v_estado_intervencion
      FROM public.intervenciones AS i
     WHERE i.id = NEW.intervencion_id;

    IF NOT FOUND OR v_estado_intervencion = 'completada' THEN
        RAISE EXCEPTION 'No se pueden registrar movimientos en una intervención cerrada';
    END IF;

    SELECT r.costo_unitario INTO v_costo_catalogo
      FROM public.repuestos AS r
     WHERE r.id = NEW.repuesto_id;
    IF NOT FOUND OR v_costo_catalogo IS NULL THEN
        RAISE EXCEPTION 'El repuesto debe tener un costo vigente antes de registrarlo';
    END IF;

    IF NEW.tipo = 'ENTREGA_BODEGA' THEN
        NEW.costo_unitario := v_costo_catalogo;
    END IF;

    IF NEW.tipo IN ('CONSUMO_DESPACHADO', 'DEVOLUCION_RECIBIDA', 'MERMA') THEN
        SELECT m.* INTO v_entrega
          FROM public.movimientos_repuestos AS m
         WHERE m.id = NEW.movimiento_origen_id
         FOR UPDATE;

        IF NOT FOUND
           OR v_entrega.tipo <> 'ENTREGA_BODEGA'
           OR v_entrega.intervencion_id <> NEW.intervencion_id
           OR v_entrega.repuesto_id <> NEW.repuesto_id THEN
            RAISE EXCEPTION 'El movimiento de origen no corresponde a una entrega de esta intervención';
        END IF;
        NEW.costo_unitario := v_entrega.costo_unitario;

        SELECT
            COALESCE(sum(m.cantidad) FILTER (WHERE m.tipo = 'CONSUMO_DESPACHADO'), 0),
            COALESCE(sum(m.cantidad) FILTER (WHERE m.tipo IN ('DEVOLUCION_RECIBIDA', 'MERMA')), 0)
          INTO v_consumido, v_reingresado
          FROM public.movimientos_repuestos AS m
         WHERE m.movimiento_origen_id = v_entrega.id;

        IF NEW.cantidad > v_entrega.cantidad - v_consumido - v_reingresado THEN
            RAISE EXCEPTION 'La cantidad supera el saldo disponible de la entrega';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validar_movimiento_repuesto() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clasificar_tramo_sincronizado() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.registrar_cambio_detencion_equipo() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auditar_cambio_orden() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.aplicar_movimiento_stock_repuesto()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
    v_filas integer;
BEGIN
    IF NEW.tipo = 'ENTREGA_BODEGA' THEN
        UPDATE public.existencias
           SET stock_actual = stock_actual - NEW.cantidad,
               actualizado_en = pg_catalog.now(),
               actualizado_por = auth.uid()
         WHERE repuesto_id = NEW.repuesto_id
           AND stock_actual >= NEW.cantidad;
        GET DIAGNOSTICS v_filas = ROW_COUNT;
        IF v_filas <> 1 THEN
            RAISE EXCEPTION 'No existe saldo suficiente en bodega para el despacho';
        END IF;
    ELSIF NEW.tipo = 'DEVOLUCION_RECIBIDA' THEN
        INSERT INTO public.existencias (repuesto_id, stock_actual, stock_minimo, actualizado_por)
        VALUES (NEW.repuesto_id, NEW.cantidad, 0, auth.uid())
        ON CONFLICT (repuesto_id) DO UPDATE
            SET stock_actual = public.existencias.stock_actual + EXCLUDED.stock_actual,
                actualizado_en = pg_catalog.now(),
                actualizado_por = auth.uid();
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_movimiento_repuesto_validar ON public.movimientos_repuestos;
CREATE TRIGGER trg_movimiento_repuesto_validar
    BEFORE INSERT ON public.movimientos_repuestos
    FOR EACH ROW EXECUTE FUNCTION public.validar_movimiento_repuesto();
DROP TRIGGER IF EXISTS trg_movimiento_repuesto_stock ON public.movimientos_repuestos;
CREATE TRIGGER trg_movimiento_repuesto_stock
    AFTER INSERT ON public.movimientos_repuestos
    FOR EACH ROW EXECUTE FUNCTION public.aplicar_movimiento_stock_repuesto();

-- Cierre atómico del parte técnico y de sus efectos sobre activo, OT y aviso.
CREATE OR REPLACE FUNCTION public.cerrar_intervencion(
    p_intervencion_id uuid,
    p_estado_equipo text,
    p_observacion_pendiente text DEFAULT NULL,
    p_continuara_otro_turno boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_intervencion public.intervenciones%ROWTYPE;
    v_orden public.ordenes_trabajo%ROWTYPE;
    v_actor uuid := auth.uid();
    v_rol text := COALESCE(public.rol_actual(), '');
BEGIN
    IF v_actor IS NULL OR v_rol NOT IN ('tecnico', 'supervisor') THEN
        RAISE EXCEPTION 'Se requiere sesión de técnico asignado o supervisor';
    END IF;
    IF NOT COALESCE(p_continuara_otro_turno, false)
       AND (p_estado_equipo IS NULL OR p_estado_equipo NOT IN
            ('operativo', 'operativo_con_observaciones', 'detenido')) THEN
        RAISE EXCEPTION 'Estado final del equipo no válido';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.intervenciones i
        JOIN public.ordenes_trabajo o ON o.id = i.orden_id
        WHERE i.id = p_intervencion_id
          AND (v_rol = 'supervisor'
               OR o.tecnico_id = v_actor
               OR EXISTS (SELECT 1 FROM public.orden_tecnicos ot
                           WHERE ot.orden_id = o.id AND ot.tecnico_id = v_actor))
    ) THEN
        RAISE EXCEPTION 'El usuario no está asignado a esta intervención';
    END IF;

    SELECT * INTO v_intervencion FROM public.intervenciones
     WHERE id = p_intervencion_id FOR UPDATE;
    IF v_intervencion.estado = 'completada' THEN
        RAISE EXCEPTION 'La intervención ya está cerrada';
    END IF;
    SELECT * INTO v_orden FROM public.ordenes_trabajo
     WHERE id = v_intervencion.orden_id FOR UPDATE;

    UPDATE public.intervencion_tramos
       SET finalizado_en = pg_catalog.now()
     WHERE intervencion_id = p_intervencion_id
       AND estado_registro = 'confirmado'
       AND finalizado_en IS NULL;

    IF p_continuara_otro_turno THEN
        UPDATE public.intervenciones
           SET estado = 'pendiente_relevo'
         WHERE id = p_intervencion_id;
        RETURN;
    END IF;

    IF p_estado_equipo = 'operativo_con_observaciones'
       AND NULLIF(pg_catalog.btrim(p_observacion_pendiente), '') IS NULL THEN
        RAISE EXCEPTION 'La observación técnica es obligatoria para este estado';
    END IF;

    UPDATE public.intervenciones
       SET estado = 'completada',
           estado_equipo_resultante = p_estado_equipo,
           observacion_pendiente = NULLIF(pg_catalog.btrim(p_observacion_pendiente), ''),
           finalizado_en = pg_catalog.now(),
           cerrado_por_id = v_actor
     WHERE id = p_intervencion_id;

    UPDATE public.equipos
       SET estado = p_estado_equipo
     WHERE id = v_orden.equipo_id;

    IF p_estado_equipo = 'operativo_con_observaciones' THEN
        INSERT INTO public.seguimientos_equipo
            (equipo_id, intervencion_origen_id, observacion, creado_por)
        VALUES
            (v_orden.equipo_id, p_intervencion_id,
             pg_catalog.btrim(p_observacion_pendiente), v_actor);

        IF v_orden.aviso_id IS NOT NULL THEN
            UPDATE public.avisos
               SET estado = 'cerrado',
                   resumen_resolucion = 'Retorno a servicio con observación técnica: '
                       || pg_catalog.btrim(p_observacion_pendiente)
             WHERE id = v_orden.aviso_id;
        END IF;
    ELSIF p_estado_equipo = 'operativo' THEN
        UPDATE public.seguimientos_equipo s
           SET cerrado_en = pg_catalog.now(),
               cerrado_por = v_actor,
               cierre_detalle = 'Cerrado tras intervención posterior '
                   || p_intervencion_id::text
         WHERE s.equipo_id = v_orden.equipo_id
           AND s.cerrado_en IS NULL
           AND s.intervencion_origen_id <> p_intervencion_id
           AND EXISTS (
               SELECT 1 FROM public.intervenciones posterior
                WHERE posterior.id = p_intervencion_id
                  AND posterior.creado_en > s.creado_en
           );
    END IF;

    IF p_estado_equipo <> 'detenido' THEN
        UPDATE public.ordenes_trabajo
           SET estado = 'completada'
         WHERE id = v_orden.id AND estado <> 'completada';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.aprobar_retorno_operativo(
    p_seguimiento_id uuid,
    p_nota_inspeccion text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_equipo_id uuid;
    v_actor uuid := auth.uid();
BEGIN
    IF v_actor IS NULL OR COALESCE(public.rol_actual(), '') <> 'supervisor'
       OR NULLIF(pg_catalog.btrim(p_nota_inspeccion), '') IS NULL THEN
        RAISE EXCEPTION 'Se requiere supervisor y nota de inspección';
    END IF;

    SELECT equipo_id INTO v_equipo_id
      FROM public.seguimientos_equipo
     WHERE id = p_seguimiento_id AND cerrado_en IS NULL
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No existe seguimiento activo';
    END IF;

    UPDATE public.equipos
       SET estado = 'operativo'
     WHERE id = v_equipo_id AND estado = 'operativo_con_observaciones';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'El equipo no está en Operativo con Observaciones';
    END IF;

    UPDATE public.seguimientos_equipo
       SET cerrado_en = pg_catalog.now(),
           cerrado_por = v_actor,
           cierre_detalle = 'Inspección de supervisor: '
               || pg_catalog.btrim(p_nota_inspeccion)
     WHERE id = p_seguimiento_id;
END;
$$;

-- Autorización reutilizable para técnicos que reciben formalmente una OT.
CREATE OR REPLACE FUNCTION public.tecnico_asignado_intervencion(p_intervencion_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid() IS NOT NULL AND EXISTS (
        SELECT 1
          FROM public.intervenciones i
          JOIN public.ordenes_trabajo o ON o.id = i.orden_id
         WHERE i.id = p_intervencion_id
           AND (
               o.tecnico_id = auth.uid()
               OR EXISTS (
                   SELECT 1 FROM public.orden_tecnicos ot
                    WHERE ot.orden_id = o.id AND ot.tecnico_id = auth.uid()
               )
           )
    )
$$;

CREATE OR REPLACE FUNCTION public.intervencion_activa_visible(p_intervencion_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.intervenciones i
          JOIN public.ordenes_trabajo o ON o.id = i.orden_id
         WHERE COALESCE(public.rol_actual(), '') IN ('bodega', 'supervisor')
           AND i.id = p_intervencion_id
           AND o.estado IN ('pendiente', 'asignada', 'en_progreso', 'en_espera')
    )
$$;

REVOKE ALL ON FUNCTION public.tecnico_asignado_intervencion(uuid)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tecnico_asignado_intervencion(uuid)
    TO authenticated;
REVOKE ALL ON FUNCTION public.intervencion_activa_visible(uuid)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.intervencion_activa_visible(uuid)
    TO authenticated;

CREATE OR REPLACE FUNCTION public.registrar_accion_conflicto_tramo(
    p_tramo_id uuid,
    p_client_id uuid,
    p_tipo text,
    p_detalle text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_intervencion_id uuid;
    v_id uuid;
    v_actor uuid := auth.uid();
BEGIN
    IF v_actor IS NULL OR COALESCE(public.rol_actual(), '') NOT IN ('tecnico', 'supervisor') THEN
        RAISE EXCEPTION 'Se requiere sesión de técnico o supervisor';
    END IF;
    IF p_tipo NOT IN ('solicitar_revision', 'nota_complementaria')
       OR (p_tipo = 'nota_complementaria'
           AND NULLIF(pg_catalog.btrim(p_detalle), '') IS NULL) THEN
        RAISE EXCEPTION 'Acción o nota de conflicto no válida';
    END IF;

    SELECT t.intervencion_id INTO v_intervencion_id
      FROM public.intervencion_tramos t
     WHERE t.id = p_tramo_id
       AND t.estado_registro = 'conflicto_sincronizacion';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'El tramo indicado no está en conflicto';
    END IF;
    IF public.rol_actual() <> 'supervisor'
       AND NOT public.tecnico_asignado_intervencion(v_intervencion_id) THEN
        RAISE EXCEPTION 'El usuario no está asignado a esta intervención';
    END IF;

    INSERT INTO public.intervencion_tramo_acciones
        (client_id, tramo_id, tipo, detalle, actor_id)
    VALUES
        (p_client_id, p_tramo_id, p_tipo,
         NULLIF(pg_catalog.btrim(p_detalle), ''), v_actor)
    ON CONFLICT (client_id) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
        SELECT id INTO v_id
          FROM public.intervencion_tramo_acciones
         WHERE client_id = p_client_id
           AND tramo_id = p_tramo_id
           AND tipo = p_tipo
           AND detalle IS NOT DISTINCT FROM NULLIF(pg_catalog.btrim(p_detalle), '')
           AND actor_id = v_actor;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'El identificador de cliente ya fue usado para otra acción';
        END IF;
    END IF;
    RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_accion_conflicto_tramo(uuid, uuid, text, text)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_accion_conflicto_tramo(uuid, uuid, text, text)
    TO authenticated;

DROP POLICY IF EXISTS intervenciones_tecnico_asignado_select ON public.intervenciones;
CREATE POLICY intervenciones_tecnico_asignado_select ON public.intervenciones
    FOR SELECT TO authenticated
    USING (public.rol_actual() = 'tecnico');
DROP POLICY IF EXISTS intervenciones_bodega_select ON public.intervenciones;
CREATE POLICY intervenciones_bodega_select ON public.intervenciones
    FOR SELECT TO authenticated
    USING (public.rol_actual() = 'bodega' AND public.intervencion_activa_visible(id));

DROP POLICY IF EXISTS ordenes_historial_tecnico_select ON public.ordenes_trabajo;
CREATE POLICY ordenes_historial_tecnico_select ON public.ordenes_trabajo
    FOR SELECT TO authenticated USING (public.rol_actual() = 'tecnico');
DROP POLICY IF EXISTS ordenes_bodega_select ON public.ordenes_trabajo;
CREATE POLICY ordenes_bodega_select ON public.ordenes_trabajo
    FOR SELECT TO authenticated
    USING (
        public.rol_actual() = 'bodega'
        AND estado IN ('pendiente', 'asignada', 'en_progreso', 'en_espera')
    );

DROP POLICY IF EXISTS avisos_historial_tecnico_select ON public.avisos;
CREATE POLICY avisos_historial_tecnico_select ON public.avisos
    FOR SELECT TO authenticated USING (public.rol_actual() = 'tecnico');
DROP POLICY IF EXISTS intervencion_repuestos_historial_tecnico_select
    ON public.intervencion_repuestos;
CREATE POLICY intervencion_repuestos_historial_tecnico_select
    ON public.intervencion_repuestos FOR SELECT TO authenticated
    USING (public.rol_actual() IN ('tecnico', 'supervisor'));

CREATE OR REPLACE VIEW public.v_devoluciones_pendientes
WITH (security_invoker = true) AS
SELECT
    entrega.id AS entrega_id,
    entrega.intervencion_id,
    entrega.repuesto_id,
    entrega.cantidad AS cantidad_entregada,
    COALESCE(sum(m.cantidad) FILTER (WHERE m.tipo = 'CONSUMO_DESPACHADO'), 0)
        AS cantidad_utilizada,
    COALESCE(sum(m.cantidad) FILTER (WHERE m.tipo IN ('DEVOLUCION_RECIBIDA', 'MERMA')), 0)
        AS cantidad_conciliada,
    entrega.cantidad
      - COALESCE(sum(m.cantidad) FILTER (WHERE m.tipo = 'CONSUMO_DESPACHADO'), 0)
      - COALESCE(sum(m.cantidad) FILTER (WHERE m.tipo IN ('DEVOLUCION_RECIBIDA', 'MERMA')), 0)
        AS cantidad_pendiente,
    entrega.costo_unitario
FROM public.movimientos_repuestos AS entrega
LEFT JOIN public.movimientos_repuestos AS m
       ON m.movimiento_origen_id = entrega.id
WHERE entrega.tipo = 'ENTREGA_BODEGA'
GROUP BY entrega.id;

CREATE OR REPLACE VIEW public.v_monitoreo_ordenes
WITH (security_invoker = true) AS
SELECT
    o.id AS orden_id,
    o.numero,
    o.equipo_id,
    e.identificador AS equipo_identificador,
    e.nombre AS equipo_nombre,
    e.area,
    e.criticidad,
    e.estado AS estado_equipo,
    o.estado AS estado_orden,
    o.prioridad,
    o.tecnico_id,
    u.nombre AS tecnico_nombre,
    CASE
        WHEN o.estado IN ('pendiente', 'asignada') THEN o.creada_en
        WHEN o.estado IN ('en_progreso', 'en_espera') THEN
            LEAST(first_intervention.iniciado_en, first_downtime.iniciada_en)
    END AS contador_desde,
    active_downtime.iniciada_en AS detencion_desde,
    COALESCE(repair_time.tiempo_efectivo, interval '0') AS tiempo_efectivo,
    COALESCE(downtime_time.tiempo_total_detencion, interval '0') AS tiempo_total_detencion,
    COALESCE(active_followup.activo, false) AS seguimiento_activo,
    COALESCE(sync_conflicts.cantidad, 0) AS conflictos_sync_pendientes,
    COALESCE(active_downtime.iniciada_en IS NOT NULL
        AND pg_catalog.now() - active_downtime.iniciada_en > threshold.detencion_interval,
        false)
      OR (o.estado IN ('pendiente', 'asignada')
          AND o.prioridad IN ('media', 'baja')
          AND pg_catalog.now() - o.creada_en > interval '24 hours')
        AS excede_umbral_operativo
FROM public.ordenes_trabajo AS o
JOIN public.equipos AS e ON e.id = o.equipo_id
LEFT JOIN public.usuarios AS u ON u.id = o.tecnico_id
LEFT JOIN public.umbrales_operativos AS threshold ON threshold.criticidad = e.criticidad
LEFT JOIN LATERAL (
    SELECT min(i.iniciado_en) AS iniciado_en
      FROM public.intervenciones i WHERE i.orden_id = o.id
) AS first_intervention ON true
LEFT JOIN LATERAL (
    SELECT min(d.iniciada_en) AS iniciada_en
      FROM public.detenciones_equipo d WHERE d.orden_id = o.id
) AS first_downtime ON true
LEFT JOIN LATERAL (
    SELECT d.iniciada_en FROM public.detenciones_equipo d
     WHERE d.orden_id = o.id AND d.finalizada_en IS NULL
     ORDER BY d.iniciada_en DESC LIMIT 1
) AS active_downtime ON true
LEFT JOIN LATERAL (
    SELECT sum(COALESCE(t.finalizado_en, pg_catalog.now()) - t.iniciado_en)
               FILTER (WHERE t.estado_registro = 'confirmado') AS tiempo_efectivo
      FROM public.intervenciones i
      LEFT JOIN public.intervencion_tramos t ON t.intervencion_id = i.id
     WHERE i.orden_id = o.id
) AS repair_time ON true
LEFT JOIN LATERAL (
    SELECT sum(COALESCE(d.finalizada_en, pg_catalog.now()) - d.iniciada_en)
        AS tiempo_total_detencion
      FROM public.detenciones_equipo d WHERE d.orden_id = o.id
) AS downtime_time ON true
LEFT JOIN LATERAL (
    SELECT true AS activo FROM public.seguimientos_equipo s
     WHERE s.equipo_id = e.id AND s.cerrado_en IS NULL LIMIT 1
) AS active_followup ON true
LEFT JOIN LATERAL (
    SELECT count(*) AS cantidad
      FROM public.intervencion_tramos t
      JOIN public.intervenciones i ON i.id = t.intervencion_id
     WHERE i.orden_id = o.id
       AND t.estado_registro = 'conflicto_sincronizacion'
) AS sync_conflicts ON true;

CREATE OR REPLACE VIEW public.v_historial_equipo
WITH (security_invoker = true) AS
SELECT a.equipo_id, 'aviso'::text AS tipo_evento, a.id AS evento_id,
       a.reportado_en AS fecha_evento, NULL::timestamptz AS fecha_fin,
       a.descripcion AS detalle, a.estado, jsonb_build_object('tipo_falla', a.tipo_falla) AS datos
  FROM public.avisos a
UNION ALL
SELECT o.equipo_id, 'orden_trabajo', o.id, o.creada_en, o.completada_en,
       o.titulo || COALESCE(': ' || o.descripcion, ''), o.estado,
       jsonb_build_object('numero', o.numero, 'prioridad', o.prioridad, 'tipo', o.tipo)
  FROM public.ordenes_trabajo o
UNION ALL
SELECT o.equipo_id, 'intervencion', i.id, i.iniciado_en, i.finalizado_en,
       COALESCE(i.diagnostico, i.descripcion), i.estado,
       jsonb_build_object('orden_id', i.orden_id, 'tecnico_id', i.tecnico_id,
                          'estado_equipo_resultante', i.estado_equipo_resultante,
                          'observacion_pendiente', i.observacion_pendiente)
  FROM public.intervenciones i
  JOIN public.ordenes_trabajo o ON o.id = i.orden_id
UNION ALL
SELECT o.equipo_id, 'tramo_intervencion', t.id, t.iniciado_en, t.finalizado_en,
       COALESCE(t.acciones, t.observaciones, t.diagnostico), t.estado_registro,
       jsonb_build_object('intervencion_id', t.intervencion_id, 'tecnico_id', t.tecnico_id,
                          'turno', t.turno)
  FROM public.intervencion_tramos t
  JOIN public.intervenciones i ON i.id = t.intervencion_id
  JOIN public.ordenes_trabajo o ON o.id = i.orden_id
UNION ALL
SELECT o.equipo_id, 'movimiento_repuesto', m.id, m.registrado_en, NULL::timestamptz,
       r.nombre || ' (' || m.tipo || ')', m.tipo,
       jsonb_build_object('intervencion_id', m.intervencion_id, 'repuesto_id', m.repuesto_id,
                          'cantidad', m.cantidad, 'costo_unitario', m.costo_unitario,
                          'subtotal', m.cantidad * m.costo_unitario,
                          'movimiento_origen_id', m.movimiento_origen_id)
  FROM public.movimientos_repuestos m
  JOIN public.intervenciones i ON i.id = m.intervencion_id
  JOIN public.ordenes_trabajo o ON o.id = i.orden_id
  JOIN public.repuestos r ON r.id = m.repuesto_id
UNION ALL
SELECT s.equipo_id, 'seguimiento_activo', s.id, s.creado_en, NULL::timestamptz,
       s.observacion, 'activo', jsonb_build_object('intervencion_origen_id', s.intervencion_origen_id)
  FROM public.seguimientos_equipo s
 WHERE s.cerrado_en IS NULL
UNION ALL
SELECT d.equipo_id, 'detencion'::text, d.id, d.iniciada_en, d.finalizada_en,
       'Detención de equipo',
       CASE WHEN d.finalizada_en IS NULL THEN 'abierta' ELSE 'cerrada' END,
       jsonb_build_object(
           'orden_id', d.orden_id,
           'aviso_id', d.aviso_id,
           'duracion', COALESCE(d.finalizada_en, pg_catalog.now()) - d.iniciada_en
       )
  FROM public.detenciones_equipo d;

CREATE OR REPLACE VIEW public.v_monitoreo_equipos_detenidos
WITH (security_invoker = true) AS
SELECT
    e.id AS equipo_id,
    e.identificador,
    e.nombre,
    e.area,
    e.criticidad,
    e.estado,
    d.iniciada_en AS detencion_desde,
    pg_catalog.now() - d.iniciada_en AS tiempo_detenido,
    threshold.detencion_interval AS umbral_detencion,
    pg_catalog.now() - d.iniciada_en > threshold.detencion_interval
        AS excede_umbral_operativo,
    o.id AS orden_id,
    o.prioridad,
    o.tecnico_id,
    u.nombre AS tecnico_nombre
FROM public.equipos e
LEFT JOIN public.detenciones_equipo d
       ON d.equipo_id = e.id AND d.finalizada_en IS NULL
LEFT JOIN public.umbrales_operativos threshold
       ON threshold.criticidad = e.criticidad
LEFT JOIN LATERAL (
    SELECT ot.id, ot.prioridad, ot.tecnico_id
      FROM public.ordenes_trabajo ot
     WHERE ot.equipo_id = e.id
       AND ot.estado NOT IN ('completada', 'cancelada')
     ORDER BY ot.creada_en DESC LIMIT 1
) AS o ON true
LEFT JOIN public.usuarios u ON u.id = o.tecnico_id
WHERE e.estado IN ('detenido', 'fuera_de_servicio');

REVOKE ALL ON public.v_devoluciones_pendientes, public.v_monitoreo_ordenes,
    public.v_historial_equipo, public.v_monitoreo_equipos_detenidos FROM anon;
GRANT SELECT ON public.v_devoluciones_pendientes, public.v_monitoreo_ordenes,
    public.v_historial_equipo, public.v_monitoreo_equipos_detenidos
    TO authenticated;

REVOKE ALL ON FUNCTION public.cerrar_intervencion(uuid, text, text, boolean)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cerrar_intervencion(uuid, text, text, boolean)
    TO authenticated;
REVOKE ALL ON FUNCTION public.aprobar_retorno_operativo(uuid, text)
    FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.aprobar_retorno_operativo(uuid, text)
    TO authenticated;

REVOKE UPDATE, DELETE ON public.intervencion_tramos,
    public.movimientos_repuestos, public.ordenes_trabajo_auditoria
    FROM anon, authenticated;

-- La existencia del movimiento es el registro de uso. Se conserva la tabla actual
-- para compatibilidad, pero se desactiva su trigger de descuento duplicado.
DROP TRIGGER IF EXISTS trg_intervencion_repuestos_descuento
    ON public.intervencion_repuestos;

-- RLS: lectura para usuarios autenticados con rol; escritura según responsabilidad.
ALTER TABLE public.intervencion_tramos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.intervencion_tramo_acciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detenciones_equipo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.seguimientos_equipo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.umbrales_operativos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ordenes_trabajo_auditoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movimientos_repuestos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS intervencion_tramo_acciones_select
    ON public.intervencion_tramo_acciones;
CREATE POLICY intervencion_tramo_acciones_select
    ON public.intervencion_tramo_acciones FOR SELECT TO authenticated
    USING (public.rol_actual() IN ('tecnico', 'supervisor'));

DROP POLICY IF EXISTS intervencion_tramos_select ON public.intervencion_tramos;
CREATE POLICY intervencion_tramos_select ON public.intervencion_tramos
    FOR SELECT TO authenticated
    USING (public.rol_actual() IN ('tecnico', 'supervisor'));
DROP POLICY IF EXISTS intervencion_tramos_insert ON public.intervencion_tramos;
CREATE POLICY intervencion_tramos_insert ON public.intervencion_tramos
    FOR INSERT TO authenticated
    WITH CHECK (
        public.rol_actual() = 'tecnico'
        AND tecnico_id = (SELECT auth.uid())
        AND public.tecnico_asignado_intervencion(intervencion_id)
    );

DROP POLICY IF EXISTS detenciones_equipo_select ON public.detenciones_equipo;
CREATE POLICY detenciones_equipo_select ON public.detenciones_equipo
    FOR SELECT TO authenticated USING (public.rol_actual() IN ('tecnico', 'supervisor'));
DROP POLICY IF EXISTS detenciones_equipo_write ON public.detenciones_equipo;

DROP POLICY IF EXISTS seguimientos_equipo_select ON public.seguimientos_equipo;
CREATE POLICY seguimientos_equipo_select ON public.seguimientos_equipo
    FOR SELECT TO authenticated USING (public.rol_actual() IN ('tecnico', 'supervisor'));
DROP POLICY IF EXISTS seguimientos_equipo_write ON public.seguimientos_equipo;

DROP POLICY IF EXISTS umbrales_operativos_select ON public.umbrales_operativos;
CREATE POLICY umbrales_operativos_select ON public.umbrales_operativos
    FOR SELECT TO authenticated USING (public.rol_actual() IS NOT NULL);
DROP POLICY IF EXISTS umbrales_operativos_write ON public.umbrales_operativos;
CREATE POLICY umbrales_operativos_write ON public.umbrales_operativos
    FOR UPDATE TO authenticated
    USING (public.rol_actual() = 'supervisor')
    WITH CHECK (public.rol_actual() = 'supervisor');

DROP POLICY IF EXISTS ordenes_trabajo_auditoria_select ON public.ordenes_trabajo_auditoria;
CREATE POLICY ordenes_trabajo_auditoria_select ON public.ordenes_trabajo_auditoria
    FOR SELECT TO authenticated USING (public.rol_actual() = 'supervisor');
DROP POLICY IF EXISTS ordenes_trabajo_auditoria_insert ON public.ordenes_trabajo_auditoria;

DROP POLICY IF EXISTS movimientos_repuestos_select ON public.movimientos_repuestos;
CREATE POLICY movimientos_repuestos_select ON public.movimientos_repuestos
    FOR SELECT TO authenticated
    USING (public.rol_actual() IN ('tecnico', 'supervisor', 'bodega'));
DROP POLICY IF EXISTS movimientos_repuestos_insert ON public.movimientos_repuestos;
CREATE POLICY movimientos_repuestos_insert ON public.movimientos_repuestos
    FOR INSERT TO authenticated
    WITH CHECK (
        (tipo = 'ENTREGA_BODEGA'
            AND public.rol_actual() IN ('bodega', 'supervisor'))
        OR (tipo IN ('CONSUMO_DESPACHADO', 'CONSUMO_TERRENO')
            AND public.rol_actual() = 'tecnico'
            AND tecnico_receptor_id = (SELECT auth.uid())
            AND public.tecnico_asignado_intervencion(intervencion_id))
        OR (tipo IN ('DEVOLUCION_RECIBIDA', 'MERMA')
            AND public.rol_actual() IN ('bodega', 'supervisor'))
    );

REVOKE ALL ON public.intervencion_tramos, public.intervencion_tramo_acciones,
    public.detenciones_equipo, public.seguimientos_equipo, public.umbrales_operativos,
    public.ordenes_trabajo_auditoria, public.movimientos_repuestos
    FROM anon;
GRANT SELECT, INSERT ON public.intervencion_tramos TO authenticated;
GRANT SELECT ON public.intervencion_tramo_acciones, public.detenciones_equipo,
    public.seguimientos_equipo, public.ordenes_trabajo_auditoria
    TO authenticated;
GRANT SELECT, UPDATE ON public.umbrales_operativos TO authenticated;
GRANT SELECT, INSERT ON public.movimientos_repuestos TO authenticated;

COMMENT ON TABLE public.intervencion_tramos IS
    'Segmentos cronológicos por técnico; client_id permite sincronización idempotente.';
COMMENT ON TABLE public.detenciones_equipo IS
    'Intervalos de indisponibilidad usados por historial y monitoreo operativo.';
COMMENT ON TABLE public.seguimientos_equipo IS
    'Seguimientos activos originados por cierres de intervención con observaciones.';
COMMENT ON TABLE public.movimientos_repuestos IS
    'Trazabilidad de entrega, consumo, devolución y merma por intervención.';

-- Mantiene las métricas existentes y expone disponibilidad observada por separado.
CREATE OR REPLACE FUNCTION public.resumen_operacion()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_resultado jsonb;
BEGIN
    IF COALESCE(public.rol_actual(), '') NOT IN ('supervisor', 'jefatura') THEN
        RAISE EXCEPTION 'No tienes permiso para consultar este resumen.'
            USING ERRCODE = '42501';
    END IF;

    SELECT pg_catalog.jsonb_build_object(
        'equipos', (
            SELECT pg_catalog.jsonb_build_object(
                'total', count(*),
                'operativo', count(*) FILTER (WHERE estado = 'operativo'),
                'disponible', count(*) FILTER (
                    WHERE estado IN ('operativo', 'operativo_con_observaciones')),
                'operativo_con_observaciones', count(*) FILTER (
                    WHERE estado = 'operativo_con_observaciones'),
                'en_mantenimiento', count(*) FILTER (WHERE estado = 'en_mantenimiento'),
                'detenido', count(*) FILTER (
                    WHERE estado IN ('detenido', 'fuera_de_servicio')),
                'fuera_de_servicio', count(*) FILTER (WHERE estado = 'fuera_de_servicio'))
              FROM public.equipos
             WHERE estado <> 'retirado'
        ),
        'ordenes', (
            SELECT pg_catalog.jsonb_build_object(
                'abiertas', count(*),
                'alta', count(*) FILTER (WHERE prioridad = 'alta'),
                'vencidas', count(*) FILTER (WHERE fecha_limite < pg_catalog.now()),
                'correctivas', count(*) FILTER (WHERE tipo = 'correctiva'),
                'preventivas', count(*) FILTER (WHERE tipo = 'preventiva'),
                'pendientes', count(*) FILTER (
                    WHERE estado IN ('pendiente', 'asignada', 'en_espera')),
                'en_curso', count(*) FILTER (WHERE estado = 'en_progreso'))
              FROM public.ordenes_trabajo
             WHERE estado IN ('pendiente', 'asignada', 'en_progreso', 'en_espera')
        ),
        'preventivo', (
            SELECT pg_catalog.jsonb_build_object(
                'total', count(*),
                'completadas', count(*) FILTER (WHERE estado = 'completada'))
              FROM public.ordenes_trabajo
             WHERE tipo = 'preventiva'
               AND estado <> 'cancelada'
               AND creada_en >= pg_catalog.date_trunc('month', pg_catalog.now())
        ),
        'inventario', (
            SELECT pg_catalog.jsonb_build_object(
                'referencias', count(*),
                'bajo_minimo', count(*) FILTER (WHERE estado <> 'disponible'))
              FROM public.v_inventario
        )
    ) INTO v_resultado;

    RETURN v_resultado;
END;
$$;

REVOKE ALL ON FUNCTION public.resumen_operacion() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resumen_operacion() TO authenticated;
COMMIT;
