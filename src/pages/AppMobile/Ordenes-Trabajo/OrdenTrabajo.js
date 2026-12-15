/**
 * OrdenTrabajo.js — Listado y detalle de órdenes de trabajo en App Móvil (CA-3-2, CA-3-6).
 *
 * - Sin parámetro ?id: muestra todas las órdenes asignadas al técnico (o activas para supervisor/admin),
 *   con respaldo automático desde caché offline.
 * - Con parámetro ?id=<UUID>: muestra detalle real de la orden, enlace a ficha del equipo,
 *   aviso asociado con evidencia y actualización de estado según permisos RLS.
 */
(function () {
  'use strict';

  const M = window.Mantto;
  const D = window.mantto && window.mantto.datos;
  const esc = M.ui.esc;
  const util = M.util;

  const ETIQUETAS_ESTADO = {
    pendiente: 'Pendiente',
    asignada: 'Asignada',
    en_progreso: 'En progreso',
    en_espera: 'En espera',
    completada: 'Completada',
    cancelada: 'Cancelada'
  };

  const ETIQUETAS_PRIORIDAD = {
    alta: 'Prioridad alta',
    media: 'Prioridad media',
    baja: 'Prioridad baja'
  };

  const ETIQUETAS_ESPECIALIDAD = {
    mecanica: 'Mecánica',
    electrica: 'Eléctrica',
    hidraulica: 'Hidráulica',
    otra: 'General / Otra'
  };

  const dom = {
    btnVolver: document.getElementById('btn-volver'),
    tituloPantalla: document.getElementById('titulo-pantalla'),
    subtituloPantalla: document.getElementById('subtitulo-pantalla'),
    estadoConexion: document.getElementById('estado-conexion'),
    textoConexion: document.getElementById('texto-conexion'),
    vistaLista: document.getElementById('vista-lista'),
    filtrosEstado: document.getElementById('filtros-estado'),
    textoSyncOrdenes: document.getElementById('texto-sync-ordenes'),
    btnRefrescarOrdenes: document.getElementById('btn-refrescar-ordenes'),
    contenedorLista: document.getElementById('contenedor-lista-ordenes'),
    vistaDetalle: document.getElementById('vista-detalle'),
    bannerOrigenDetalle: document.getElementById('banner-origen-detalle'),
    otCodigo: document.getElementById('ot-codigo'),
    otEspecialidad: document.getElementById('ot-especialidad'),
    otBadgeEstado: document.getElementById('ot-badge-estado'),
    otBadgePrioridad: document.getElementById('ot-badge-prioridad'),
    otTitulo: document.getElementById('ot-titulo'),
    otFechas: document.getElementById('ot-fechas'),
    otEquipoNombre: document.getElementById('ot-equipo-nombre'),
    otEquipoUbicacion: document.getElementById('ot-equipo-ubicacion'),
    otLinkFicha: document.getElementById('ot-link-ficha'),
    otTecnicos: document.getElementById('ot-tecnicos'),
    otOrigenAviso: document.getElementById('ot-origen-aviso'),
    otDescripcion: document.getElementById('ot-descripcion'),
    otAlertaSeguridad: document.getElementById('ot-alerta-seguridad'),
    otFotoWrap: document.getElementById('ot-foto-wrap'),
    otFotoImg: document.getElementById('ot-foto-img'),
    panelAccionesEstado: document.getElementById('panel-acciones-estado'),
    contenedorBotonesEstado: document.getElementById('contenedor-botones-estado'),
    textoAyudaEstado: document.getElementById('texto-ayuda-estado'),
    btnCuenta: document.getElementById('btn-cuenta')
  };

  let perfil = null;
  let ordenIdActual = null;
  let ordenActual = null;
  let listaOrdenes = [];
  let filtroActual = 'activas';

  function actualizarRed() {
    const enLinea = navigator.onLine !== false;
    dom.estadoConexion.classList.toggle('offline', !enLinea);
    dom.textoConexion.textContent = enLinea ? 'En línea' : 'Sin conexión';
    if (ordenActual) {
      pintarAccionesEstado(ordenActual);
    }
  }

  /* --------------------------- Carga de Listado --------------------------- */

  async function obtenerOrdenesSegunRol() {
    if (perfil.rol === 'tecnico') {
      return M.datos.listarOrdenes(perfil.id);
    }

    const previo = M.cache.leer('ordenes');
    if (navigator.onLine === false || !M.cliente) {
      return {
        datos: previo && previo.uid === perfil.id ? previo.datos : [],
        offline: true
      };
    }

    try {
      const remotas = await D.listarOrdenes({});
      const peso = { alta: 0, media: 1, baja: 2 };
      const ordenadas = remotas
        .map(function (o) { return Object.assign({}, o, { equipo: o.equipos || o.equipo || {} }); })
        .sort(function (a, b) {
          const pa = peso[a.prioridad] ?? 3;
          const pb = peso[b.prioridad] ?? 3;
          if (pa !== pb) return pa - pb;
          return new Date(a.fecha_limite || a.creada_en).getTime() - new Date(b.fecha_limite || b.creada_en).getTime();
        });
      M.cache.guardar('ordenes', {
        uid: perfil.id,
        datos: ordenadas,
        sincronizadoEn: new Date().toISOString()
      });
      return { datos: ordenadas, offline: false };
    } catch (err) {
      return {
        datos: previo && previo.uid === perfil.id ? previo.datos : [],
        offline: true,
        error: err
      };
    }
  }

  function pintarListaOrdenes() {
    const filtradas = listaOrdenes.filter(function (o) {
      if (filtroActual === 'todas') return true;
      if (filtroActual === 'activas') return o.estado !== 'completada' && o.estado !== 'cancelada';
      return o.estado === filtroActual;
    });

    if (filtradas.length === 0) {
      dom.contenedorLista.innerHTML =
        '<p class="estado-vacio">No hay órdenes de trabajo para el filtro seleccionado.</p>';
      return;
    }

    dom.contenedorLista.innerHTML = filtradas
      .map(function (orden) {
        const eq = orden.equipo || orden.equipos || {};
        const prioridad = orden.prioridad || 'media';
        const estadoTexto = ETIQUETAS_ESTADO[orden.estado] || orden.estado;
        const pie = [
          eq.ubicacion,
          orden.fecha_limite ? 'Límite: ' + util.fechaCorta(orden.fecha_limite) : util.fechaCorta(orden.creada_en)
        ].filter(Boolean).join(' · ');

        return (
          '<a class="ot-card" href="OrdenTrabajo.html?id=' + encodeURIComponent(orden.id) + '">' +
            '<div class="ot-barra ' + esc(prioridad) + '"></div>' +
            '<div class="ot-card-top">' +
              '<span class="ot-card-codigo">' + esc(util.codigoOT(orden)) + ' · ' + esc(String(orden.tipo || '').toUpperCase()) + '</span>' +
              '<span class="badge estado-' + esc(orden.estado) + '">' + esc(estadoTexto) + '</span>' +
            '</div>' +
            '<h2 class="ot-card-titulo">' + esc(orden.titulo || 'Orden de trabajo') + '</h2>' +
            '<p class="ot-card-equipo">' + esc([eq.identificador, eq.nombre].filter(Boolean).join(' — ') || 'Equipo asociado') + '</p>' +
            '<div class="ot-card-pie">' +
              '<span>' + esc(pie) + '</span>' +
              '<span class="badge prioridad-' + esc(prioridad) + '">' + esc(ETIQUETAS_PRIORIDAD[prioridad] || prioridad) + '</span>' +
            '</div>' +
          '</a>'
        );
      })
      .join('');
  }

  async function cargarVistaLista(mostrarMensaje) {
    dom.vistaDetalle.hidden = true;
    dom.vistaLista.hidden = false;
    dom.tituloPantalla.textContent = 'Órdenes de trabajo';
    dom.subtituloPantalla.textContent =
      perfil.rol === 'tecnico' ? 'Asignadas a ' + perfil.nombre : 'Listado general de planta';

    const res = await obtenerOrdenesSegunRol();
    listaOrdenes = res.datos || [];
    pintarListaOrdenes();

    const cache = M.cache.leer('ordenes');
    dom.textoSyncOrdenes.textContent = res.error
      ? 'No se pudo actualizar. Se muestran las órdenes guardadas disponibles.'
      : res.offline
      ? 'Mostrando caché sin conexión' + (cache && cache.sincronizadoEn ? ' (' + util.hace(cache.sincronizadoEn) + ')' : '')
      : 'Actualizado ' + (cache && cache.sincronizadoEn ? util.hace(cache.sincronizadoEn) : 'recién');

    if (res.asignacionesCambiaron) {
      M.ui.aviso('Tus asignaciones de órdenes cambiaron durante la sincronización.');
    } else if (mostrarMensaje) {
      M.ui.aviso(res.offline ? 'Sin conexión. Se muestran las órdenes sincronizadas.' : 'Órdenes actualizadas.');
    }
  }

  /* --------------------------- Carga de Detalle --------------------------- */

  function pintarAccionesEstado(orden) {
    const puedeCambiarEstado = Boolean(
      perfil && (perfil.rol === 'supervisor' || perfil.rol === 'admin' || perfil.rol === 'jefatura')
    );
    const enLinea = navigator.onLine !== false;
    const estado = orden.estado;

    if (!puedeCambiarEstado || estado === 'completada' || estado === 'cancelada') {
      dom.panelAccionesEstado.hidden = true;
      return;
    }

    const botones = [];
    if (estado === 'pendiente' || estado === 'asignada') {
      botones.push({
        estado: 'en_progreso',
        texto: 'Iniciar trabajo',
        clase: 'btn-estado-primario'
      });
    } else if (estado === 'en_progreso') {
      botones.push({
        estado: 'completada',
        texto: 'Marcar como completada',
        clase: 'btn-estado-primario'
      });
      botones.push({
        estado: 'en_espera',
        texto: 'Poner en espera',
        clase: 'btn-estado-secundario'
      });
    } else if (estado === 'en_espera') {
      botones.push({
        estado: 'en_progreso',
        texto: 'Reanudar trabajo',
        clase: 'btn-estado-primario'
      });
    }

    dom.contenedorBotonesEstado.innerHTML = botones
      .map(function (b) {
        return (
          '<button type="button" class="' + b.clase + '" data-nuevo-estado="' + b.estado + '"' +
          (enLinea ? '' : ' disabled') + '>' + esc(b.texto) + '</button>'
        );
      })
      .join('');

    dom.textoAyudaEstado.textContent = enLinea
      ? 'El cambio de estado se registra directamente en MANTTO según los permisos RLS de tu rol.'
      : 'Sin conexión: puedes consultar el detalle completo de la orden; para cambiar el estado se requiere conexión.';

    dom.panelAccionesEstado.hidden = false;
  }

  async function cambiarEstadoOrden(nuevoEstado) {
    if (!ordenActual || navigator.onLine === false) return;

    const botones = dom.contenedorBotonesEstado.querySelectorAll('button');
    botones.forEach(function (b) { b.disabled = true; });

    try {
      const actualizada = await D.actualizarOrden(ordenActual.id, { estado: nuevoEstado });
      ordenActual = Object.assign({}, actualizada, { equipo: actualizada.equipos || actualizada.equipo || {} });
      pintarDetalleOrden(ordenActual, false);
      M.ui.aviso('Estado actualizado a «' + (ETIQUETAS_ESTADO[nuevoEstado] || nuevoEstado) + '».');
      await obtenerOrdenesSegunRol();
    } catch (error) {
      const codigo = String((error && error.code) || '');
      if (
        codigo === '42501' ||
        codigo === 'PGRST116' ||
        /row-level security|permission/i.test(String((error && error.message) || ''))
      ) {
        M.ui.aviso('Tu rol actual solo tiene permiso de lectura sobre el estado de la orden (política RLS).');
      } else {
        M.ui.aviso(D.traducirError(error));
      }
      pintarAccionesEstado(ordenActual);
    }
  }

  async function pintarDetalleOrden(orden, desdeCache) {
    ordenActual = orden;
    const eq = orden.equipo || orden.equipos || {};
    const prioridad = orden.prioridad || 'media';

    dom.vistaLista.hidden = true;
    dom.vistaDetalle.hidden = false;
    dom.tituloPantalla.textContent = util.codigoOT(orden);
    dom.subtituloPantalla.textContent = 'Detalle de orden de trabajo';

    if (desdeCache) {
      dom.bannerOrigenDetalle.textContent = 'Visualizando orden desde caché local (sin conexión).';
      dom.bannerOrigenDetalle.hidden = false;
    } else {
      dom.bannerOrigenDetalle.hidden = true;
    }

    dom.otCodigo.textContent = util.codigoOT(orden) + ' · ' + String(orden.tipo || 'correctiva').toUpperCase();
    dom.otEspecialidad.textContent = ETIQUETAS_ESPECIALIDAD[orden.especialidad_requerida] || orden.especialidad_requerida || 'General';

    dom.otBadgeEstado.textContent = ETIQUETAS_ESTADO[orden.estado] || orden.estado;
    dom.otBadgeEstado.className = 'badge estado-' + orden.estado;

    dom.otBadgePrioridad.textContent = ETIQUETAS_PRIORIDAD[prioridad] || prioridad;
    dom.otBadgePrioridad.className = 'badge prioridad-' + prioridad;

    dom.otTitulo.textContent = orden.titulo || 'Orden de trabajo';

    const textoFechas = [
      orden.creada_en ? 'Creada: ' + util.fechaCorta(orden.creada_en) : '',
      orden.fecha_limite ? 'Límite: ' + util.fechaCorta(orden.fecha_limite) : '',
      orden.completada_en ? 'Completada: ' + util.fechaCorta(orden.completada_en) : ''
    ].filter(Boolean).join(' · ');
    dom.otFechas.textContent = textoFechas || 'Sin fecha límite definida';

    dom.otEquipoNombre.textContent = [eq.identificador, eq.nombre].filter(Boolean).join(' — ') || 'Equipo no especificado';
    dom.otEquipoUbicacion.textContent = eq.ubicacion || M.cfg.PLANTA;

    if (eq.identificador) {
      dom.otLinkFicha.href = window.mantto.sesion.esContextoMovil()
        ? '../EscanerQR/EscanerQR.html?equipo=' + encodeURIComponent(eq.identificador)
        : '../Equipos/Equipos.html?buscar=' + encodeURIComponent(eq.identificador);
      dom.otLinkFicha.hidden = false;
    } else {
      dom.otLinkFicha.hidden = true;
    }

    const tecnicos = Array.isArray(orden.orden_tecnicos)
      ? orden.orden_tecnicos
          .map(function (rel) { return rel && rel.usuarios && rel.usuarios.nombre; })
          .filter(Boolean)
      : [];
    dom.otTecnicos.textContent = tecnicos.length > 0 ? tecnicos.join(', ') : 'Sin técnico asignado';

    const avisoOrigen = orden.avisos || null;
    if (avisoOrigen) {
      const reporto = avisoOrigen.reportado_por && avisoOrigen.reportado_por.nombre
        ? ' por ' + avisoOrigen.reportado_por.nombre
        : '';
      dom.otOrigenAviso.textContent =
        'Originada desde aviso (' + avisoOrigen.tipo_falla + ') reportado ' +
        util.fechaCorta(avisoOrigen.reportado_en) + reporto;
      dom.otOrigenAviso.hidden = false;
    } else {
      dom.otOrigenAviso.hidden = true;
    }

    const descripcionFinal = orden.descripcion || (avisoOrigen && avisoOrigen.descripcion) || 'Sin observaciones adicionales registradas para esta orden.';
    dom.otDescripcion.textContent = descripcionFinal;
    dom.otAlertaSeguridad.hidden = !orden.riesgo_seguridad;

    dom.otFotoWrap.hidden = true;
    if (avisoOrigen && avisoOrigen.foto_path && navigator.onLine !== false) {
      try {
        const urlFirmada = await D.obtenerUrlFotoAviso(avisoOrigen.foto_path);
        if (urlFirmada) {
          dom.otFotoImg.src = urlFirmada;
          dom.otFotoWrap.hidden = false;
        }
      } catch (_err) {
        dom.otFotoWrap.hidden = true;
      }
    }

    pintarAccionesEstado(orden);
    window.dispatchEvent(new CustomEvent('mantto:orden-detalle', {
      detail: { orden: orden, perfil: perfil, desdeCache: desdeCache }
    }));
  }

  async function cargarVistaDetalle(id) {
    const res = await M.datos.obtenerOrden(id, perfil.id);
    if (!res || !res.orden) {
      dom.vistaDetalle.hidden = true;
      dom.vistaLista.hidden = false;
      dom.contenedorLista.innerHTML =
        '<p class="estado-vacio">No se encontró la orden solicitada o no tienes permiso para visualizarla.</p>';
      return;
    }
    await pintarDetalleOrden(res.orden, res.desdeCache);
  }

  /* ----------------------------- Eventos e Inicio ----------------------------- */

  function conectarEventos() {
    dom.btnVolver.addEventListener('click', function () {
      if (ordenIdActual) {
        window.location.href = 'OrdenTrabajo.html';
      } else {
        M.irA('inicio');
      }
    });

    dom.filtrosEstado.addEventListener('click', function (evento) {
      const chip = evento.target.closest('.filtro-chip[data-estado]');
      if (!chip) return;
      filtroActual = chip.dataset.estado;
      dom.filtrosEstado.querySelectorAll('.filtro-chip').forEach(function (c) {
        c.classList.toggle('activo', c === chip);
      });
      pintarListaOrdenes();
    });

    dom.btnRefrescarOrdenes.addEventListener('click', function () {
      cargarVistaLista(true);
    });

    dom.contenedorBotonesEstado.addEventListener('click', function (evento) {
      const btn = evento.target.closest('button[data-nuevo-estado]');
      if (!btn) return;
      cambiarEstadoOrden(btn.dataset.nuevoEstado);
    });

    dom.btnCuenta.addEventListener('click', function () {
      if (perfil && window.confirm('¿Cerrar la sesión de ' + perfil.nombre + '?')) {
        M.cerrarSesion();
      }
    });

    window.addEventListener('online', function () {
      actualizarRed();
      if (ordenIdActual) cargarVistaDetalle(ordenIdActual);
      else cargarVistaLista(false);
    });
    window.addEventListener('offline', actualizarRed);
  }

  async function arrancar() {
    perfil = await M.iniciar({ rolesPermitidos: ['tecnico', 'supervisor'] });
    if (!perfil) return;

    // Según RLS, el rol producción no accede a ordenes_trabajo
    if (perfil.rol === 'produccion') {
      M.ui.aviso('Las órdenes de trabajo solo están disponibles para personal de mantenimiento.');
      M.irA('inicio', null, true);
      return;
    }

    conectarEventos();
    actualizarRed();

    const params = new URLSearchParams(window.location.search);
    ordenIdActual = params.get('id');

    if (ordenIdActual) {
      await cargarVistaDetalle(ordenIdActual);
    } else {
      await cargarVistaLista(false);
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    arrancar().catch(function (error) {
      dom.vistaLista.hidden = false;
      dom.textoSyncOrdenes.textContent = 'No se pudo cargar la información.';
      dom.contenedorLista.textContent = D.traducirError(error);
    });
  });
})();
