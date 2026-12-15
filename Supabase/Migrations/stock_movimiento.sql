-- Sprint 2: aplica al stock los movimientos de entrega y devolución recibida.
-- Requiere validar_movimiento_repuesto(), definida en la migración de conciliación.
-- El código refleja los triggers observados en el proyecto Supabase activo.

BEGIN;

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
        INSERT INTO public.existencias
            (repuesto_id, stock_actual, stock_minimo, actualizado_por)
        VALUES
            (NEW.repuesto_id, NEW.cantidad, 0, auth.uid())
        ON CONFLICT (repuesto_id) DO UPDATE
            SET stock_actual = public.existencias.stock_actual + EXCLUDED.stock_actual,
                actualizado_en = pg_catalog.now(),
                actualizado_por = auth.uid();
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_movimiento_repuesto_validar
    ON public.movimientos_repuestos;
CREATE TRIGGER trg_movimiento_repuesto_validar
    BEFORE INSERT ON public.movimientos_repuestos
    FOR EACH ROW EXECUTE FUNCTION public.validar_movimiento_repuesto();

DROP TRIGGER IF EXISTS trg_movimiento_repuesto_stock
    ON public.movimientos_repuestos;
CREATE TRIGGER trg_movimiento_repuesto_stock
    AFTER INSERT ON public.movimientos_repuestos
    FOR EACH ROW EXECUTE FUNCTION public.aplicar_movimiento_stock_repuesto();

COMMIT;