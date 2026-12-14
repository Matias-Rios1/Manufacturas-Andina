-- Existencias de repuestos para la página Inventario.
-- repuestos es el catálogo; existencias guarda el stock actual, el mínimo y la ubicación en bodega.
-- Ejecutar DESPUÉS de Schema.sql, funciones_auxiliares.sql y seguridad_fila.sql.

BEGIN;

-- 1) Datos de catálogo que necesita la página.
ALTER TABLE public.repuestos
    ADD COLUMN IF NOT EXISTS categoria text,
    ADD COLUMN IF NOT EXISTS costo_unitario numeric(12, 2)
        CHECK (costo_unitario IS NULL OR costo_unitario >= 0);

COMMENT ON COLUMN public.repuestos.categoria IS
    'Agrupación del repuesto, por ejemplo: Rodamientos, Sellos, Transmisión.';
COMMENT ON COLUMN public.repuestos.costo_unitario IS
    'Costo de referencia para valorizar el inventario; el costo real de cada uso queda en intervencion_repuestos.';

-- 2) Existencias: una fila por repuesto.
CREATE TABLE IF NOT EXISTS public.existencias (
    repuesto_id         uuid PRIMARY KEY
                        REFERENCES public.repuestos (id) ON DELETE CASCADE,
    ubicacion_almacen   text,
    stock_actual        numeric(12, 3) NOT NULL DEFAULT 0 CHECK (stock_actual >= 0),
    stock_minimo        numeric(12, 3) NOT NULL DEFAULT 0 CHECK (stock_minimo >= 0),
    actualizado_en      timestamptz NOT NULL DEFAULT now(),
    actualizado_por     uuid REFERENCES public.usuarios (id) ON DELETE SET NULL
);

COMMENT ON TABLE public.existencias IS
    'Stock disponible de cada repuesto, su mínimo de reposición y su ubicación en bodega.';
COMMENT ON COLUMN public.existencias.actualizado_por IS
    'Usuario que hizo el último cambio de stock (manual o por consumo en una intervención).';

CREATE OR REPLACE FUNCTION public.preparar_existencia()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.actualizado_en  := now();
    NEW.actualizado_por := (SELECT auth.uid());
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_existencias_preparar ON public.existencias;
CREATE TRIGGER trg_existencias_preparar
    BEFORE INSERT OR UPDATE ON public.existencias
    FOR EACH ROW EXECUTE FUNCTION public.preparar_existencia();

-- 3) Cada repuesto registrado en una intervención descuenta stock (sin bajar de cero para no
--    bloquear el registro del técnico). Solo reacciona a INSERT: si una fila de
--    intervencion_repuestos se edita o elimina, el stock se corrige a mano desde Inventario.
CREATE OR REPLACE FUNCTION public.descontar_existencia()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    UPDATE public.existencias
    SET stock_actual = GREATEST(stock_actual - NEW.cantidad, 0)
    WHERE repuesto_id = NEW.repuesto_id;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_intervencion_repuestos_descuento ON public.intervencion_repuestos;
CREATE TRIGGER trg_intervencion_repuestos_descuento
    AFTER INSERT ON public.intervencion_repuestos
    FOR EACH ROW EXECUTE FUNCTION public.descontar_existencia();

-- 4) Vista que usa la página. security_invoker hace que respete las políticas RLS de quien consulta.
CREATE OR REPLACE VIEW public.v_inventario
WITH (security_invoker = true) AS
SELECT
    r.id                                    AS repuesto_id,
    r.sku,
    r.nombre,
    r.descripcion,
    r.unidad,
    r.categoria,
    r.costo_unitario,
    e.ubicacion_almacen,
    COALESCE(e.stock_actual, 0)             AS stock_actual,
    COALESCE(e.stock_minimo, 0)             AS stock_minimo,
    CASE
        WHEN COALESCE(e.stock_actual, 0) <= 0 THEN 'agotado'
        WHEN COALESCE(e.stock_actual, 0) < COALESCE(e.stock_minimo, 0) THEN 'reponer'
        ELSE 'disponible'
    END                                     AS estado,
    e.actualizado_en,
    u.nombre                                AS actualizado_por_nombre
FROM public.repuestos r
LEFT JOIN public.existencias e ON e.repuesto_id = r.id
LEFT JOIN public.usuarios u    ON u.id = e.actualizado_por;

-- 5) Seguridad: lectura para cualquier rol activo; escritura del supervisor y de bodega.
ALTER TABLE public.existencias ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS existencias_select ON public.existencias;
CREATE POLICY existencias_select ON public.existencias
    FOR SELECT TO authenticated
    USING (public.rol_actual() IS NOT NULL);

DROP POLICY IF EXISTS existencias_escritura ON public.existencias;
CREATE POLICY existencias_escritura ON public.existencias
    FOR ALL TO authenticated
    USING (public.rol_actual() IN ('supervisor', 'bodega'))
    WITH CHECK (public.rol_actual() IN ('supervisor', 'bodega'));

DROP POLICY IF EXISTS repuestos_escritura ON public.repuestos;
CREATE POLICY repuestos_escritura ON public.repuestos
    FOR ALL TO authenticated
    USING (public.rol_actual() IN ('supervisor', 'bodega'))
    WITH CHECK (public.rol_actual() IN ('supervisor', 'bodega'));

COMMIT;

-- Datos de ejemplo (opcional): descomentar para probar la página con los repuestos del diseño.
-- INSERT INTO public.repuestos (sku, nombre, categoria, unidad, costo_unitario) VALUES
--     ('REP-0034', 'Rodamiento SKF 6205',        'Rodamientos', 'unidad', 8.50),
--     ('REP-0109', 'Correa de transmisión B-42', 'Transmisión', 'unidad', 12.00),
--     ('REP-0142', 'Filtro de aire industrial',  'Filtros',     'unidad', 21.00)
-- ON CONFLICT (sku) DO NOTHING;
--
-- INSERT INTO public.existencias (repuesto_id, ubicacion_almacen, stock_actual, stock_minimo)
-- SELECT r.id, v.almacen, v.stock, v.minimo
-- FROM (VALUES ('REP-0034', 'Almacén A-02', 4, 10),
--              ('REP-0109', 'Almacén B-01', 0, 6),
--              ('REP-0142', 'Almacén A-03', 24, 10)) AS v(sku, almacen, stock, minimo)
-- JOIN public.repuestos r ON r.sku = v.sku
-- ON CONFLICT (repuesto_id) DO NOTHING;
