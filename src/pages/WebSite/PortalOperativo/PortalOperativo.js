/* Espacio de trabajo web con accesos acotados para técnico y producción. */
(function () {
  'use strict';

  const ui = window.mantto.ui;
  const esc = ui.esc;

  const ACCIONES = {
    tecnico: [
      {
        icono: '!',
        titulo: 'Reportar una falla',
        descripcion: 'Registra una anomalía de un equipo.',
        href: '../../AppMobile/ReportarFallas/ReportarFallas.html'
      },
      {
        icono: 'E',
        titulo: 'Consultar equipos',
        descripcion: 'Revisa la ficha y el estado de los equipos.',
        href: '../Equipos/Equipos.html'
      },
      {
        icono: 'OT',
        titulo: 'Órdenes e intervenciones',
        descripcion: 'Consulta tus órdenes asignadas y registra tu trabajo.',
        href: '../../AppMobile/Ordenes-Trabajo/OrdenTrabajo.html'
      }
    ],
    produccion: [
      {
        icono: '!',
        titulo: 'Reportar una falla',
        descripcion: 'Registra una anomalía para que mantenimiento la revise.',
        href: '../../AppMobile/ReportarFallas/ReportarFallas.html'
      },
      {
        icono: 'E',
        titulo: 'Consultar equipos',
        descripcion: 'Revisa la ficha y el estado de los equipos.',
        href: '../Equipos/Equipos.html'
      }
    ]
  };

  function pintar(perfil) {
    const acciones = ACCIONES[perfil.rol] || [];
    document.getElementById('portal-titulo').textContent = perfil.rol === 'tecnico'
      ? 'Espacio del técnico'
      : 'Espacio de producción';
    document.getElementById('portal-descripcion').textContent = perfil.rol === 'tecnico'
      ? 'Accede a tus equipos, reportes y trabajo asignado.'
      : 'Accede a reportes de fallas y consulta de equipos.';
    document.getElementById('portal-usuario').innerHTML =
      '<strong>' + esc(perfil.nombre) + '</strong><br>' + esc(ui.config.PLANTA);
    document.getElementById('portal-acciones').innerHTML = acciones.map(function (accion) {
      return '<a class="portal-card" href="' + esc(accion.href) + '">' +
        '<span class="portal-card-icon" aria-hidden="true">' + esc(accion.icono) + '</span>' +
        '<strong>' + esc(accion.titulo) + '</strong>' +
        '<span>' + esc(accion.descripcion) + '</span>' +
        '</a>';
    }).join('');
  }

  ui.iniciar(pintar, ['tecnico', 'produccion'], 'espacio de trabajo');
})();
