-- Registro de impresión de etiquetas QR para la página Códigos QR.
-- Reemplaza los contadores «impresas / pendientes» que antes eran datos de muestra.
-- Ejecutar DESPUÉS de equipos.sql y equipo_atributos.sql.

ALTER TABLE public.equipos
    ADD COLUMN IF NOT EXISTS qr_impreso_en timestamptz;

COMMENT ON COLUMN public.equipos.qr_impreso_en IS
    'Fecha en que se imprimió la etiqueta QR del equipo; NULL si está pendiente de impresión.';
