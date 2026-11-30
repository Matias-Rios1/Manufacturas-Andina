-- Funciones para las páginas Dashboard, Órdenes de trabajo y Reportes.
-- Ejecutar DESPUÉS de especialidades_relacion.sql e inventario_existencias.sql.
--
-- Las dos funciones devuelven un JSON con datos ya agregados. Son SECURITY DEFINER para que la
-- jefatura (que no puede leer órdenes fila por fila) consulte los totales, y validan el rol
-- dentro de la función.

BEGIN;

-- 1) Número legible de cada orden (OT-0248) y fecha de cierre automática.
ALTER TABLE public.ordenes_trabajo
    ADD COLUMN IF NOT EXISTS numero bigint GENERATED ALWAYS AS IDENTITY;

CREATE UNIQUE INDEX IF NOT EXISTS idx_ordenes_numero ON public.ordenes_trabajo (numero);

COMMENT ON COLUMN public.ordenes_trabajo.numero IS
    'Correlativo de la orden; se muestra como OT-0001.';

-- completada_en se completa al pasar a «completada» y se limpia si la orden se reabre.
CREATE OR REPLACE FUNCTION public.registrar_completada()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.estado = 'completada' THEN
        NEW.completada_en := COALESCE(NEW.completada_en, now());
    ELSE
        NEW.completada_en := NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_ordenes_completada ON public.ordenes_trabajo;
CREATE TRIGGER trg_ordenes_completada
    BEFORE INSERT OR UPDATE OF estado ON public.ordenes_trabajo
    FOR EACH ROW EXECUTE FUNCTION public.registrar_completada();

-- 2) Resumen del Dashboard (estado actual de la operación).
CREATE OR REPLACE FUNCTION public.resumen_operacion()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_resultado jsonb;
BEGIN
    IF COALESCE(public.rol_actual(), '') NOT IN ('supervisor', 'jefatura') THEN
        RAISE EXCEPTION 'No tienes permiso para consultar este resumen.' USING ERRCODE = '42501';
    END IF;

    SELECT jsonb_build_object(
        'equipos', (
            SELECT jsonb_build_object(
                'total',             count(*),
                'operativo',         count(*) FILTER (WHERE estado = 'operativo'),
                'en_mantenimiento',  count(*) FILTER (WHERE estado = 'en_mantenimiento'),
                'fuera_de_servicio', count(*) FILTER (WHERE estado = 'fuera_de_servicio'))
            FROM equipos
            WHERE estado <> 'retirado'
        ),
        'ordenes', (
            SELECT jsonb_build_object(
                'abiertas',    count(*),
                'alta',        count(*) FILTER (WHERE prioridad = 'alta'),
                'vencidas',    count(*) FILTER (WHERE fecha_limite < now()),
                'correctivas', count(*) FILTER (WHERE tipo = 'correctiva'),
                'preventivas', count(*) FILTER (WHERE tipo = 'preventiva'),
                'pendientes',  count(*) FILTER (WHERE estado IN ('pendiente', 'asignada', 'en_espera')),
                'en_curso',    count(*) FILTER (WHERE estado = 'en_progreso'))
            FROM ordenes_trabajo
            WHERE estado IN ('pendiente', 'asignada', 'en_progreso', 'en_espera')
        ),
        'preventivo', (
            SELECT jsonb_build_object(
                'total',       count(*),
                'completadas', count(*) FILTER (WHERE estado = 'completada'))
            FROM ordenes_trabajo
            WHERE tipo = 'preventiva'
              AND estado <> 'cancelada'
              AND creada_en >= date_trunc('month', now())
        ),
        'inventario', (
            SELECT jsonb_build_object(
                'referencias', count(*),
                'bajo_minimo', count(*) FILTER (WHERE estado <> 'disponible'))
            FROM v_inventario
        )
    ) INTO v_resultado;

    RETURN v_resultado;
END;
$$;

-- 3) Reporte analítico de un período (la página Reportes y los indicadores de Órdenes de trabajo).
--    El período anterior tiene la misma duración y termina el día antes de p_desde.
CREATE OR REPLACE FUNCTION public.reporte_analitico(p_desde date, p_hasta date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_ini      timestamptz;
    v_fin      timestamptz;
    v_ini_ant  timestamptz;
    v_resultado jsonb;
BEGIN
    IF COALESCE(public.rol_actual(), '') NOT IN ('supervisor', 'jefatura') THEN
        RAISE EXCEPTION 'No tienes permiso para consultar los reportes.' USING ERRCODE = '42501';
    END IF;
    IF p_desde IS NULL OR p_hasta IS NULL OR p_hasta < p_desde THEN
        RAISE EXCEPTION 'El período indicado no es válido.' USING ERRCODE = '22023';
    END IF;

    v_ini     := p_desde::timestamptz;
    v_fin     := (p_hasta + 1)::timestamptz;
    v_ini_ant := (p_desde - (p_hasta - p_desde + 1))::timestamptz;

    WITH completadas AS (
        SELECT o.id, o.tipo, o.especialidad_requerida, o.completada_en, o.fecha_limite,
               (extract(epoch FROM (o.completada_en - o.creada_en)) / 3600.0)::numeric AS horas
        FROM ordenes_trabajo o
        WHERE o.estado = 'completada' AND o.completada_en IS NOT NULL
    ),
    fallas AS (
        SELECT o.id, o.equipo_id, COALESCE(a.tipo_falla, 'sin_clasificar') AS tipo_falla
        FROM ordenes_trabajo o
        LEFT JOIN avisos a ON a.id = o.aviso_id
        WHERE o.tipo = 'correctiva'
          AND o.estado <> 'cancelada'
          AND o.creada_en >= v_ini AND o.creada_en < v_fin
    ),
    por_equipo AS (
        SELECT f.equipo_id, count(*) AS casos
        FROM fallas f
        GROUP BY f.equipo_id
    ),
    recurrentes AS (
        SELECT f.id, f.equipo_id, f.tipo_falla
        FROM fallas f
        JOIN por_equipo pe ON pe.equipo_id = f.equipo_id
        WHERE pe.casos >= 2
    )
    SELECT jsonb_build_object(
        'periodo', jsonb_build_object('desde', p_desde, 'hasta', p_hasta),

        'disponibilidad', (
            SELECT jsonb_build_object(
                'operativos', count(*) FILTER (WHERE estado = 'operativo'),
                'total',      count(*))
            FROM equipos
            WHERE estado <> 'retirado'
        ),

        'ordenes', (
            SELECT jsonb_build_object(
                'total',        count(*),
                'abiertas',     count(*) FILTER (WHERE estado IN ('pendiente', 'asignada', 'en_progreso', 'en_espera')),
                'completadas',  count(*) FILTER (WHERE estado = 'completada'),
                'con_plazo',    count(*) FILTER (WHERE estado = 'completada' AND fecha_limite IS NOT NULL),
                'dentro_plazo', count(*) FILTER (WHERE estado = 'completada' AND fecha_limite IS NOT NULL
                                                   AND completada_en <= fecha_limite))
            FROM ordenes_trabajo
            WHERE creada_en >= v_ini AND creada_en < v_fin
        ),

        'mttr', (
            SELECT jsonb_build_object(
                'horas',          round(avg(c.horas) FILTER (WHERE c.completada_en >= v_ini AND c.completada_en < v_fin), 1),
                'horas_anterior', round(avg(c.horas) FILTER (WHERE c.completada_en >= v_ini_ant AND c.completada_en < v_ini), 1),
                'casos',          count(*) FILTER (WHERE c.completada_en >= v_ini AND c.completada_en < v_fin))
            FROM completadas c
            WHERE c.tipo = 'correctiva'
        ),

        'preventivo', (
            SELECT jsonb_build_object(
                'total',       count(*),
                'completadas', count(*) FILTER (WHERE estado = 'completada'))
            FROM ordenes_trabajo
            WHERE tipo = 'preventiva'
              AND estado <> 'cancelada'
              AND creada_en >= v_ini AND creada_en < v_fin
        ),

        'recurrentes', jsonb_build_object(
            'fallas',      (SELECT count(*) FROM fallas),
            'recurrentes', (SELECT count(*) FROM recurrentes),
            'top3',        (SELECT COALESCE(sum(t.casos), 0)
                            FROM (SELECT pe.casos FROM por_equipo pe WHERE pe.casos >= 2
                                  ORDER BY pe.casos DESC LIMIT 3) t)
        ),

        'por_especialidad', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'especialidad', COALESCE(esp.etiqueta, x.especialidad),
                       'actual',       x.actual,
                       'anterior',     x.anterior)
                   ORDER BY x.especialidad)
            FROM (
                SELECT c.especialidad_requerida AS especialidad,
                       round(avg(c.horas) FILTER (WHERE c.completada_en >= v_ini AND c.completada_en < v_fin), 1) AS actual,
                       round(avg(c.horas) FILTER (WHERE c.completada_en >= v_ini_ant AND c.completada_en < v_ini), 1) AS anterior
                FROM completadas c
                WHERE c.tipo = 'correctiva'
                  AND c.completada_en >= v_ini_ant AND c.completada_en < v_fin
                GROUP BY c.especialidad_requerida
            ) x
            LEFT JOIN especialidades esp ON esp.nombre = x.especialidad
        ), '[]'::jsonb),

        'por_tipo', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('tipo', s.tipo_falla, 'casos', s.casos)
                             ORDER BY s.casos DESC, s.tipo_falla)
            FROM (SELECT rc.tipo_falla, count(*) AS casos FROM recurrentes rc GROUP BY rc.tipo_falla) s
        ), '[]'::jsonb),

        'por_tecnico', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'nombre',       t.nombre,
                       'completadas',  t.completadas,
                       'mttr',         t.mttr,
                       'dentro_plazo', t.dentro)
                   ORDER BY t.completadas DESC, t.nombre)
            FROM (
                SELECT u.nombre,
                       count(*) AS completadas,
                       round(avg(c.horas) FILTER (WHERE c.tipo = 'correctiva'), 1) AS mttr,
                       round(100.0 * count(*) FILTER (WHERE c.fecha_limite IS NOT NULL AND c.completada_en <= c.fecha_limite)
                             / NULLIF(count(*) FILTER (WHERE c.fecha_limite IS NOT NULL), 0), 0) AS dentro
                FROM completadas c
                JOIN orden_tecnicos ot ON ot.orden_id = c.id
                JOIN usuarios u        ON u.id = ot.tecnico_id
                WHERE c.completada_en >= v_ini AND c.completada_en < v_fin
                GROUP BY u.id, u.nombre
            ) t
        ), '[]'::jsonb),

        'equipos_recurrentes', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'identificador', q.identificador,
                       'nombre',        q.nombre,
                       'casos',         q.casos)
                   ORDER BY q.casos DESC, q.identificador)
            FROM (
                SELECT e.identificador, e.nombre, pe.casos
                FROM por_equipo pe
                JOIN equipos e ON e.id = pe.equipo_id
                WHERE pe.casos >= 2
                ORDER BY pe.casos DESC, e.identificador
                LIMIT 5
            ) q
        ), '[]'::jsonb)
    ) INTO v_resultado;

    RETURN v_resultado;
END;
$$;

-- 4) Solo usuarios con sesión pueden ejecutarlas (la validación de rol está dentro de cada función).
REVOKE EXECUTE ON FUNCTION public.resumen_operacion() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.resumen_operacion() TO authenticated;

REVOKE EXECUTE ON FUNCTION public.reporte_analitico(date, date) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.reporte_analitico(date, date) TO authenticated;

COMMIT;
