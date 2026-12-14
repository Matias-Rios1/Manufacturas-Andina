# Interfaces web adaptadas de Figma

La aplicación conserva HTML, CSS, JavaScript y Supabase. No requiere instalar React,
TypeScript, Tailwind ni Vite.

## Adaptación

- ManttoWorkspace.tsx: composición del portal, accesos por rol y consulta de avisos.
- mantto.css: solo los componentes visuales utilizados, en src/shared/operacion-web.css.
- ManttoIcon.tsx: trazos SVG convertidos a JavaScript en src/shared/iconos.js.
- mantto-data.ts y el acceso de demostración de App.tsx: excluidos. La sesión y los
  datos se obtienen mediante los servicios actuales de Supabase.
- vite.config.ts, tsconfig.json, package.json, vite-env.d.ts, main.tsx, index.html,
  index.css y favicon.png de la exportación: no se incorporan. Son infraestructura
  del prototipo o recursos que no corresponden a la aplicación actual.
- Los originales de Descargas se conservan.

## Páginas

- WebSite/PortalOperativo: inicio de Técnico y Producción, con datos reales.
- WebSite/ReportarFallas: formulario y confirmación del aviso en escritorio.
- WebSite/TrabajoTecnico: listado, detalle e intervenciones de las órdenes asignadas.
- WebSite/MisAvisos: listado y detalle de los avisos del usuario, incluidos pendientes
  de envío almacenados en este dispositivo.
- Equipos, Inventario y las páginas de Supervisor/Jefatura conservan sus módulos actuales.

Los formularios web cargan los controladores existentes de AppMobile, sin navegar a
esas páginas. Así mantienen la misma validación, sincronización, turnos y lógica de
consumos. Las hojas de estilo web reutilizan los componentes y cambian la composición.
Al cambiar los IDs requeridos por un controlador, revisar ambas plantillas HTML.

La detección de dispositivo ya no usa el ancho de la ventana. Los enlaces y los
regresos web permanecen en WebSite. El selector de formato sigue siendo exclusivo
de Admin. No se requieren migraciones nuevas para esta integración.

## Revisión manual

Servir el checkout de frontend-base. El checkout principal en setup-db es distinto.
Recargar la página para activar la caché de recursos v3.

1. Técnico en computador: abrir el inicio y estrechar la ventana. La URL debe seguir
   en WebSite. Abrir órdenes, detalle y ficha del equipo, y volver al listado.
2. Abrir una orden asignada y revisar que aparezcan los controles existentes de
   intervención. En una cuenta de prueba, guardar un tramo y revisar la persistencia.
3. Producción: reportar una falla seleccionando equipo, tipo y evidencia opcional.
   Revisar la confirmación y el aviso en Mis avisos; al regresar, mantenerse en web.
4. Confirmar que Técnico y Producción no reciben accesos administrativos y que una
   URL administrativa directa redirige según los permisos existentes.
5. Bodega: recorrer Inventario, Equipos, Reportar falla y Mis avisos. Revisar que el
   menú se acomode a una ventana estrecha y que los enlaces no salten a AppMobile.
6. En teléfono, iniciar sesión con los mismos roles y verificar el acceso móvil
   existente. Admin debe conservar la elección de vista.
7. Tras cargar los recursos con conexión, desconectar y revisar avisos/órdenes en
   caché. Un aviso nuevo debe indicar pendiente de sincronización; reconectar y
   actualizar Mis avisos para confirmar su envío.
8. Supervisor y Jefatura: confirmar que siguen entrando a sus módulos actuales.

Se revisaron sintaxis JavaScript y diferencias Git. No se ejecutaron pruebas
automatizadas ni operaciones de escritura en Supabase para validar esta integración.
