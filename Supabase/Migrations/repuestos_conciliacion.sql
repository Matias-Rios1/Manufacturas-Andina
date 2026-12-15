BEGIN;

-- Una recepción física o merma puede ocurrir después del cierre técnico.
-- El uso y el despacho siguen bloqueados al cerrar la intervención.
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
     WHERE i.id = NEW.intervencion_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'La intervención no existe';
    END IF;
    IF v_estado_intervencion = 'completada'
       AND NEW.tipo NOT IN ('DEVOLUCION_RECIBIDA', 'MERMA') THEN
        RAISE EXCEPTION 'No se pueden registrar usos ni entregas en una intervención cerrada';
    END IF;

    IF NEW.tipo IN ('ENTREGA_BODEGA', 'CONSUMO_TERRENO') THEN
        SELECT r.costo_unitario INTO v_costo_catalogo
          FROM public.repuestos AS r
         WHERE r.id = NEW.repuesto_id;
        IF NOT FOUND OR v_costo_catalogo IS NULL THEN
            RAISE EXCEPTION 'El repuesto debe tener un costo vigente antes de registrarlo';
        END IF;
    END IF;

    IF NEW.tipo = 'ENTREGA_BODEGA' THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.usuarios AS u
            WHERE u.id = NEW.tecnico_receptor_id
              AND u.rol = 'tecnico' AND u.activo
        ) THEN
            RAISE EXCEPTION 'El receptor debe ser un técnico activo';
        END IF;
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

    NEW.registrado_por := auth.uid();
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validar_movimiento_repuesto() FROM PUBLIC, anon, authenticated;

COMMIT;
