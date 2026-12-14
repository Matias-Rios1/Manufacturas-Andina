/**
 * Menu.js — Menú lateral único para todas las páginas de src/pages/WebSite/.
 * Muestra usuario y rol reales con botón de cerrar/iniciar sesión (DoD-6).
 */
(function () {
  'use strict';

  const MENU = [
    {
      titulo: 'OPERACIÓN',
      items: [
        { texto: 'Dashboard', carpeta: 'Dashboard', archivo: 'Dashboard.html' },
        { texto: 'Equipos', carpeta: 'Equipos', archivo: 'Equipos.html' },
        { texto: 'Órdenes de trabajo', carpeta: 'OrdenTrabajo', archivo: 'OrdenTrabajo.html' },
        { texto: 'Inventario', carpeta: 'Inventario', archivo: 'Inventario.html' },
        { texto: 'Códigos QR', carpeta: 'CodigoQR', archivo: 'CodigoQR.html' },
        { texto: 'Reportes', carpeta: 'ReportesAnaliticos', archivo: 'ReportesAnaliticos.html' }
      ]
    },
    {
      titulo: 'ADMINISTRACIÓN',
      items: [
        { texto: 'Configuración', carpeta: 'ConfUsers', archivo: 'ConfUsers.html' },
        { texto: 'Centro de ayuda', carpeta: 'CentroAyuda', archivo: 'CentroAyuda.html' }
      ]
    }
  ];

  const MENU_TECNICO = [
    { titulo: 'MI TRABAJO', items: [
      { texto: 'Inicio técnico', href: '../PortalOperativo/PortalOperativo.html' },
      { texto: 'Equipos', carpeta: 'Equipos', archivo: 'Equipos.html' },
      { texto: 'Reportar falla', href: '../ReportarFallas/ReportarFallas.html' },
      { texto: 'Mis avisos', carpeta: 'MisAvisos', archivo: 'MisAvisos.html' },
      { texto: 'Órdenes e intervenciones', href: '../TrabajoTecnico/OrdenTrabajo.html' }
    ] }
  ];

  const MENU_PRODUCCION = [
    { titulo: 'MI TRABAJO', items: [
      { texto: 'Inicio de producción', href: '../PortalOperativo/PortalOperativo.html' },
      { texto: 'Equipos', carpeta: 'Equipos', archivo: 'Equipos.html' },
      { texto: 'Reportar falla', href: '../ReportarFallas/ReportarFallas.html' },
      { texto: 'Mis avisos', carpeta: 'MisAvisos', archivo: 'MisAvisos.html' }
    ] }
  ];

  const MENU_BODEGA = [
    { titulo: 'LOGÍSTICA', items: [
      { texto: 'Inventario', carpeta: 'Inventario', archivo: 'Inventario.html' },
      { texto: 'Equipos', carpeta: 'Equipos', archivo: 'Equipos.html' },
      { texto: 'Reportar falla', href: '../ReportarFallas/ReportarFallas.html' },
      { texto: 'Mis avisos', carpeta: 'MisAvisos', archivo: 'MisAvisos.html' }
    ] }
  ];

  const ETIQUETAS_ROL = {
    admin: 'Administrador',
    supervisor: 'Supervisor',
    tecnico: 'Técnico',
    produccion: 'Producción',
    bodega: 'Bodega',
    jefatura: 'Jefatura'
  };

  const ICONO = '<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="2"/></svg>';

  const ESTILO = `
    .mt-sidebar{width:232px;flex-shrink:0;height:100vh;position:sticky;top:0;overflow-y:auto;
      background:#142C32;color:#fff;display:flex;flex-direction:column;padding:28px 12px 16px;font-family:Inter,system-ui,sans-serif}
    .mt-brand{color:#D5F66A;font-size:28px;font-weight:700;padding-left:12px;line-height:1.1}
    .mt-sub{display:block;color:#C4D0CE;font-size:9px;letter-spacing:1.5px;margin:6px 0 0 12px}
    .mt-title{display:block;font-size:10px;font-weight:600;letter-spacing:1.4px;color:#A9BFBC;padding-left:12px;margin:24px 0 10px}
    .mt-nav{display:flex;flex-direction:column;gap:6px}
    .mt-item{display:flex;align-items:center;gap:10px;padding:11px 10px;border-radius:8px;color:#E5EEEA;font-size:12.5px;font-weight:500;text-decoration:none;white-space:nowrap}
    .mt-item:hover{background:#294349}
    .mt-item.activo{background:#D5F66A;color:#142C32;font-weight:600}
    .mt-sesion{margin-top:auto;background:#294349;border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:8px}
    .mt-sesion-info{display:flex;flex-direction:column;gap:2px}
    .mt-sesion-nombre{font-size:12px;font-weight:600;color:#FFFFFF;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .mt-sesion-rol{font-size:10px;color:#C4D0CE}
    .mt-sesion-btn{width:100%;padding:7px 10px;border:1px solid #48656C;border-radius:6px;background:transparent;color:#D5F66A;font-size:11px;font-weight:600;cursor:pointer;text-align:center;text-decoration:none;display:block}
    .mt-sesion-btn:hover{background:#142C32}
    @media (max-width: 900px) {
      body { flex-direction: column !important; }
      body > .mt-sidebar { width:100%;height:auto;position:static;padding:14px; }
      .mt-sidebar .mt-nav { flex-direction:row;flex-wrap:wrap; }
      .mt-sidebar .mt-title { margin:12px 0 6px; }
      .mt-sidebar .mt-sesion { margin-top:12px; }
    }
  `;

  function escaparHtml(texto) {
    return String(texto || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function carpetaActual() {
    const partes = window.location.pathname.split('/').filter(Boolean);
    return partes.length >= 2 ? partes[partes.length - 2] : '';
  }

  function menuParaPerfil(perfil) {
    if (!perfil) return [];
    if (perfil.rol === 'tecnico') return MENU_TECNICO;
    if (perfil.rol === 'produccion') return MENU_PRODUCCION;
    if (perfil.rol === 'bodega') return MENU_BODEGA;
    return MENU;
  }

  function construirSecciones(perfil) {
    const actual = carpetaActual();
    return menuParaPerfil(perfil).map(function (s) {
      const enlaces = s.items.map(function (it) {
        const activo = it.carpeta === actual || Boolean(it.href && it.href.split('/')[1] === actual);
        const clase = 'mt-item' + (activo ? ' activo' : '');
        const marca = activo ? ' aria-current="page"' : '';
        const href = it.href || ('../' + it.carpeta + '/' + it.archivo);
        return '<a class="' + clase + '" href="' + escaparHtml(href) + '"' + marca + '>' +
          ICONO + '<span>' + escaparHtml(it.texto) + '</span></a>';
      }).join('');
      return '<span class="mt-title">' + escaparHtml(s.titulo) + '</span><nav class="mt-nav">' + enlaces + '</nav>';
    }).join('');
  }

  function rutaLogin() {
    if (window.mantto && window.mantto.sesion && typeof window.mantto.sesion.rutaLogin === 'function') {
      return window.mantto.sesion.rutaLogin();
    }
    return '../Login/login.html';
  }

  function construirMenu() {
    const perfil = window.mantto && window.mantto.perfilActual;

    return '<aside class="mt-sidebar" id="mt-sidebar">' +
      '<div class="mt-brand">MANTTO</div>' +
      '<span class="mt-sub">SUPERVISIÓN INDUSTRIAL</span>' +
      '<div id="mt-menu-secciones">' + construirSecciones(perfil) + '</div>' +
      '<div class="mt-sesion" id="mt-sesion">' +
        '<div class="mt-sesion-info">' +
          '<span class="mt-sesion-nombre">Verificando sesión…</span>' +
          '<span class="mt-sesion-rol">Manufacturas Andina S.A.</span>' +
        '</div>' +
      '</div>' +
      '</aside>';
  }

  function actualizarSesion(perfil) {
    const secciones = document.getElementById('mt-menu-secciones');
    if (secciones) secciones.innerHTML = construirSecciones(perfil);

    const caja = document.getElementById('mt-sesion');
    if (!caja) return;

    if (perfil) {
      const rolLegible = ETIQUETAS_ROL[perfil.rol] || perfil.rol;
      caja.innerHTML =
        '<div class="mt-sesion-info">' +
          '<span class="mt-sesion-nombre">' + escaparHtml(perfil.nombre) + '</span>' +
          '<span class="mt-sesion-rol">' + escaparHtml(rolLegible) + '</span>' +
        '</div>' +
        '<button type="button" class="mt-sesion-btn" id="mt-btn-logout">Cerrar sesión</button>';

      const btn = document.getElementById('mt-btn-logout');
      if (btn) {
        btn.addEventListener('click', function () {
          if (window.mantto && window.mantto.sesion) {
            window.mantto.sesion.cerrarSesion();
          } else if (window.mantto && window.mantto.datos) {
            window.mantto.datos.cerrarSesion();
          } else {
            window.location.href = rutaLogin();
          }
        });
      }

      document.querySelectorAll('.user-name').forEach(function (el) {
        el.textContent = perfil.nombre;
      });
      document.querySelectorAll('.user-role').forEach(function (el) {
        el.textContent = rolLegible;
      });
    } else {
      caja.innerHTML =
        '<div class="mt-sesion-info">' +
          '<span class="mt-sesion-nombre">Sin sesión activa</span>' +
          '<span class="mt-sesion-rol">Acceso restringido</span>' +
        '</div>' +
        '<a class="mt-sesion-btn" href="' + escaparHtml(rutaLogin()) + '">Iniciar sesión</a>';
    }
  }

  function sincronizarEstadoInicial() {
    if (window.mantto && window.mantto.perfilActual) {
      actualizarSesion(window.mantto.perfilActual);
      return;
    }
    if (window.mantto && window.mantto.sesion) {
      const cache = window.mantto.sesion.perfilCacheado();
      if (cache) actualizarSesion(cache);
      window.mantto.sesion.perfilActual({ permitirOffline: false })
        .then(function (perfil) { actualizarSesion(perfil); })
        .catch(function () { actualizarSesion(null); });
      return;
    }
    actualizarSesion(null);
  }

  function montar() {
    if (!document.getElementById('mt-menu-estilo')) {
      const estilo = document.createElement('style');
      estilo.id = 'mt-menu-estilo';
      estilo.textContent = ESTILO + `
        body { display: flex !important; align-items: stretch; min-height: 100vh; margin: 0; }
        body > :not(.mt-sidebar) { flex: 1; min-width: 0; }
      `;
      document.head.appendChild(estilo);
    }

    document.querySelectorAll('body > aside, .sidebar').forEach(function (viejo) {
      if (viejo.id !== 'mt-sidebar') viejo.remove();
    });

    if (!document.getElementById('mt-sidebar')) {
      const contenedor = document.createElement('div');
      contenedor.innerHTML = construirMenu();
      document.body.insertBefore(contenedor.firstElementChild, document.body.firstChild);
    }

    sincronizarEstadoInicial();
  }

  window.addEventListener('mantto:sesion', function (evento) {
    actualizarSesion(evento.detail ? evento.detail.perfil : null);
  });

  window.manttoMenu = {
    montar: montar,
    actualizarSesion: actualizarSesion
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', montar);
  } else {
    montar();
  }
})();
