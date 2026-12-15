-- Restringe los turnos guardados en cada tramo a las opciones acordadas.
BEGIN;

ALTER TABLE public.intervencion_tramos
    ADD CONSTRAINT intervencion_tramos_turno_catalogo_check
    CHECK (turno IN ('manana', 'tarde', 'noche'));

COMMENT ON COLUMN public.intervencion_tramos.turno IS
    'Turno inmutable capturado en el tramo: manana, tarde o noche.';

COMMIT;
