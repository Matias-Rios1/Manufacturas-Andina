-- ============================================================================
-- datos_prueba.sql
-- Semilla idempotente para Sprint 1 — Manufacturas Andina S.A. (MANTTO / SGMA).
-- Ejecutar en SQL Editor de Supabase DESPUÉS de las migraciones (1 a 15).
-- Contraseña de todos los usuarios de prueba: Mantto2026!
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

BEGIN;

-- 1) Catálogo de especialidades
INSERT INTO public.especialidades (nombre, etiqueta) VALUES
    ('mecanica',   'Mecánica'),
    ('electrica',  'Eléctrica'),
    ('hidraulica', 'Hidráulica'),
    ('otra',       'Otra')
ON CONFLICT (nombre) DO UPDATE
    SET etiqueta = EXCLUDED.etiqueta;

-- 2) Usuarios de prueba en auth.users + auth.identities + public.usuarios
DO $$
DECLARE
    v_clave_hash text := crypt('Mantto2026!', gen_salt('bf'));
    v_usuario record;
    v_uid uuid;
BEGIN
    FOR v_usuario IN
        SELECT * FROM (VALUES
            ('11111111-1111-4111-8111-111111111101'::uuid, 'maria.gonzalez@andina.cl', 'María González', 'supervisor'),
            ('11111111-1111-4111-8111-111111111102'::uuid, 'carlos.mendez@andina.cl',  'Carlos Méndez',  'tecnico'),
            ('11111111-1111-4111-8111-111111111103'::uuid, 'ana.torres@andina.cl',     'Ana Torres',     'tecnico'),
            ('11111111-1111-4111-8111-111111111104'::uuid, 'luis.herrera@andina.cl',   'Luis Herrera',   'tecnico'),
            ('11111111-1111-4111-8111-111111111105'::uuid, 'elena.vargas@andina.cl',   'Elena Vargas',   'produccion')
        ) AS t(id, correo, nombre, rol)
    LOOP
        SELECT id INTO v_uid FROM auth.users WHERE email = v_usuario.correo;

        IF v_uid IS NULL THEN
            v_uid := v_usuario.id;

            INSERT INTO auth.users (
                instance_id,
                id,
                aud,
                role,
                email,
                encrypted_password,
                email_confirmed_at,
                confirmation_token,
                recovery_token,
                email_change_token_new,
                email_change,
                raw_app_meta_data,
                raw_user_meta_data,
                created_at,
                updated_at
            ) VALUES (
                '00000000-0000-0000-0000-000000000000',
                v_uid,
                'authenticated',
                'authenticated',
                v_usuario.correo,
                v_clave_hash,
                now(),
                '',
                '',
                '',
                '',
                '{"provider":"email","providers":["email"]}'::jsonb,
                jsonb_build_object('nombre', v_usuario.nombre, 'rol', v_usuario.rol),
                now(),
                now()
            );

            INSERT INTO auth.identities (
                id,
                user_id,
                provider_id,
                identity_data,
                provider,
                last_sign_in_at,
                created_at,
                updated_at
            ) VALUES (
                gen_random_uuid(),
                v_uid,
                v_uid::text,
                jsonb_build_object('sub', v_uid::text, 'email', v_usuario.correo),
                'email',
                now(),
                now(),
                now()
            )
            ON CONFLICT DO NOTHING;
        END IF;

        INSERT INTO public.usuarios (id, nombre, correo, rol, activo)
        VALUES (v_uid, v_usuario.nombre, v_usuario.correo, v_usuario.rol, true)
        ON CONFLICT (id) DO UPDATE
            SET nombre = EXCLUDED.nombre,
                rol    = EXCLUDED.rol,
                activo = true;
    END LOOP;
END
$$;

-- 3) Especialidades asignadas a los técnicos
INSERT INTO public.usuario_especialidades (usuario_id, especialidad_id)
SELECT u.id, e.id
FROM (VALUES
    ('carlos.mendez@andina.cl', 'mecanica'),
    ('carlos.mendez@andina.cl', 'hidraulica'),
    ('ana.torres@andina.cl',    'electrica'),
    ('ana.torres@andina.cl',    'mecanica'),
    ('luis.herrera@andina.cl',  'hidraulica'),
    ('luis.herrera@andina.cl',  'otra')
) AS asign(correo, esp)
JOIN public.usuarios u       ON u.correo = asign.correo
JOIN public.especialidades e ON e.nombre = asign.esp
ON CONFLICT DO NOTHING;

-- 4) 12 Equipos de Planta Norte (Manufacturas Andina S.A.)
DO $$
DECLARE
    v_sup uuid;
BEGIN
    SELECT id INTO v_sup FROM public.usuarios WHERE correo = 'maria.gonzalez@andina.cl';

    INSERT INTO public.equipos (
        identificador, codigo_qr, nombre, descripcion, ubicacion, area,
        marca, modelo, criticidad, estado, fecha_instalacion, qr_impreso_en, actualizado_por
    ) VALUES
        ('EQ-001', 'MANTTO:EQ-001', 'Prensa hidráulica P-01',      'Prensa principal de conformado metálico',   'Línea 01',       'Conformado',   'Schuler',     'HP-250',      'alta',  'operativo',         '2021-03-15', now() - interval '30 days', v_sup),
        ('EQ-002', 'MANTTO:EQ-002', 'Cinta transportadora T-02',   'Transporte de piezas entre estaciones',     'Línea 01',       'Logística',    'FlexLink',    'X85-300',     'media', 'operativo',         '2021-06-10', now() - interval '30 days', v_sup),
        ('EQ-003', 'MANTTO:EQ-003', 'Horno de secado H-03',        'Horno industrial con control PID',          'Área de secado', 'Tratamiento',  'Nabertherm',  'N-500/H',     'alta',  'operativo',         '2020-11-20', now() - interval '25 days', v_sup),
        ('EQ-004', 'MANTTO:EQ-004', 'Bomba centrífuga B-04',       'Circulación de refrigerante circuito norte','Línea 02',       'Refrigeración','Grundfos',    'NB 50-200',   'alta',  'operativo',         '2022-01-12', now() - interval '20 days', v_sup),
        ('EQ-005', 'MANTTO:EQ-005', 'Reductor helicoidal R-05',    'Accionamiento principal de mezclador',      'Línea 02',       'Proceso',      'SEW-Eurodrive','R77 DRE132', 'media', 'operativo',         '2022-04-05', now() - interval '15 days', v_sup),
        ('EQ-006', 'MANTTO:EQ-006', 'Envasadora automática E-06',  'Línea de sellado y empaque final',          'Empaque',        'Despacho',     'Bosch',       'SVE 2520',    'alta',  'operativo',         '2022-08-19', NULL,                       v_sup),
        ('EQ-007', 'MANTTO:EQ-007', 'Ventilador extractor V-07',   'Extracción de vapores de secado',           'Área de secado', 'Ventilación',  'Soler&Palau', 'CBT-120',     'baja',  'operativo',         '2021-09-01', now() - interval '10 days', v_sup),
        ('EQ-008', 'MANTTO:EQ-008', 'Motor eléctrico M-08',        'Motor trifásico 15 kW transmisión L1',      'Línea 01',       'Potencia',     'Siemens',     '1LE1 15 kW',  'alta',  'fuera_de_servicio', '2020-05-14', now() - interval '18 days', v_sup),
        ('EQ-009', 'MANTTO:EQ-009', 'Bomba de vacío B-09',         'Sistema de sujeción neumática L3',          'Línea 03',       'Ensamble',     'Busch',       'R5 RA 0160',  'media', 'operativo',         '2023-02-22', NULL,                       v_sup),
        ('EQ-010', 'MANTTO:EQ-010', 'Tablero de control TC-10',    'PLC y variadores de frecuencia L3',         'Línea 03',       'Control',      'Schneider',   'Modicon M340','alta',  'operativo',         '2023-05-11', NULL,                       v_sup),
        ('EQ-011', 'MANTTO:EQ-011', 'Etiquetadora rotativa ET-11', 'Aplicación de etiquetas industriales',      'Empaque',        'Despacho',     'Krones',      'Autocol 720', 'baja',  'operativo',         '2023-07-03', NULL,                       v_sup),
        ('EQ-012', 'MANTTO:EQ-012', 'Compresor de tornillo C-12',  'Suministro principal de aire comprimido',   'Sala de aire',   'Servicios',    'Atlas Copco', 'GA 37 VSD',   'alta',  'en_mantenimiento',  '2021-02-28', NULL,                       v_sup)
    ON CONFLICT (identificador) DO NOTHING;
END
$$;

-- 5) 3 Avisos de anomalía (2 pendientes 'recibido' + 1 'en_atencion' ligado a OT)
DO $$
DECLARE
    v_elena  uuid;
    v_carlos uuid;
    v_eq004  uuid;
    v_eq006  uuid;
    v_eq009  uuid;
BEGIN
    SELECT id INTO v_elena  FROM public.usuarios WHERE correo = 'elena.vargas@andina.cl';
    SELECT id INTO v_carlos FROM public.usuarios WHERE correo = 'carlos.mendez@andina.cl';
    SELECT id INTO v_eq004  FROM public.equipos  WHERE identificador = 'EQ-004';
    SELECT id INTO v_eq006  FROM public.equipos  WHERE identificador = 'EQ-006';
    SELECT id INTO v_eq009  FROM public.equipos  WHERE identificador = 'EQ-009';

    INSERT INTO public.avisos (id, equipo_id, reportado_por_id, tipo_falla, prioridad, descripcion, estado, reportado_en)
    VALUES
        ('22222222-2222-4222-8222-222222222201', v_eq004, v_elena,  'vibracion', 'alta',  'Vibración inusual en la bomba al arrancar el turno.', 'recibido', now() - interval '3 hours'),
        ('22222222-2222-4222-8222-222222222202', v_eq006, v_elena,  'ruido',     'media', 'Golpeteo intermitente en mordaza de sellado.',        'recibido', now() - interval '90 minutes'),
        ('22222222-2222-4222-8222-222222222203', v_eq009, v_carlos, 'fuga',      'alta',  'Pequeña fuga de aceite en sello lateral derecho.',    'recibido', now() - interval '45 minutes')
    ON CONFLICT (id) DO NOTHING;
END
$$;

-- 6) 3 Órdenes de trabajo y asignaciones válidas en orden_tecnicos
DO $$
DECLARE
    v_maria  uuid;
    v_carlos uuid;
    v_ana    uuid;
    v_luis   uuid;
    v_eq004  uuid;
    v_eq008  uuid;
    v_eq012  uuid;
BEGIN
    SELECT id INTO v_maria  FROM public.usuarios WHERE correo = 'maria.gonzalez@andina.cl';
    SELECT id INTO v_carlos FROM public.usuarios WHERE correo = 'carlos.mendez@andina.cl';
    SELECT id INTO v_ana    FROM public.usuarios WHERE correo = 'ana.torres@andina.cl';
    SELECT id INTO v_luis   FROM public.usuarios WHERE correo = 'luis.herrera@andina.cl';
    SELECT id INTO v_eq004  FROM public.equipos  WHERE identificador = 'EQ-004';
    SELECT id INTO v_eq008  FROM public.equipos  WHERE identificador = 'EQ-008';
    SELECT id INTO v_eq012  FROM public.equipos  WHERE identificador = 'EQ-012';

    -- OT 1: Correctiva originada desde el aviso 1 (EQ-004, especialidad mecánica) -> pasa el aviso a 'en_atencion'
    INSERT INTO public.ordenes_trabajo (
        id, equipo_id, aviso_id, creado_por_id, titulo, descripcion,
        tipo, especialidad_requerida, prioridad, riesgo_seguridad, estado, fecha_limite
    ) VALUES (
        '33333333-3333-4333-8333-333333333301',
        v_eq004,
        '22222222-2222-4222-8222-222222222201',
        v_maria,
        'Revisar vibración en bomba B-04',
        'Inspeccionar acoplamiento, alineación y estado de rodamientos SKF.',
        'correctiva',
        'mecanica',
        'alta',
        false,
        'pendiente',
        now() + interval '4 hours'
    ) ON CONFLICT (id) DO NOTHING;

    -- OT 2: Correctiva directa sobre equipo detenido EQ-008 (prioridad forzada a 'alta' por trigger)
    INSERT INTO public.ordenes_trabajo (
        id, equipo_id, aviso_id, creado_por_id, titulo, descripcion,
        tipo, especialidad_requerida, prioridad, riesgo_seguridad, estado, fecha_limite
    ) VALUES (
        '33333333-3333-4333-8333-333333333302',
        v_eq008,
        NULL,
        v_maria,
        'Diagnóstico de falla eléctrica motor M-08',
        'Verificar aislamiento de bobinado, contactor principal y relé térmico. Aplicar bloqueo LOTO.',
        'correctiva',
        'electrica',
        'media',
        true,
        'en_progreso',
        now() + interval '2 hours'
    ) ON CONFLICT (id) DO NOTHING;

    -- OT 3: Preventiva directa en compresor C-12 (especialidad hidráulica)
    INSERT INTO public.ordenes_trabajo (
        id, equipo_id, aviso_id, creado_por_id, titulo, descripcion,
        tipo, especialidad_requerida, prioridad, riesgo_seguridad, estado, fecha_limite
    ) VALUES (
        '33333333-3333-4333-8333-333333333303',
        v_eq012,
        NULL,
        v_maria,
        'Mantenimiento preventivo compresor C-12',
        'Cambio de filtro separador, revisión de válvulas de presión y nivel de lubricante.',
        'preventiva',
        'hidraulica',
        'media',
        false,
        'pendiente',
        now() + interval '1 day'
    ) ON CONFLICT (id) DO NOTHING;

    -- Asignaciones de técnicos respetando especialidades (CA-3-3)
    INSERT INTO public.orden_tecnicos (orden_id, tecnico_id, asignado_por_id) VALUES
        ('33333333-3333-4333-8333-333333333301', v_carlos, v_maria),
        ('33333333-3333-4333-8333-333333333302', v_ana,    v_maria),
        ('33333333-3333-4333-8333-333333333303', v_luis,   v_maria),
        ('33333333-3333-4333-8333-333333333303', v_carlos, v_maria)
    ON CONFLICT (orden_id, tecnico_id) DO NOTHING;
END
$$;

COMMIT;