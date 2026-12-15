/**
 * inicio.js — Pantalla principal de la App Móvil conectada a Supabase y caché Offline-First.
 *
 * - Muestra usuario, rol real, turno, estado de red y cola offline de avisos (DoD-6, DoD-7).
 * - Técnicos y supervisores visualizan órdenes asignadas/activas con acceso a OrdenTrabajo.html (CA-3-6).
 * - Operarios de producción visualizan sus avisos reportados con estado actualizado (CA-2-4).
 */
(function () {
  'use strict';

  const M = window.Mantto;
  const S = window.mantto && window.mantto.sesion;
  const D = window.mantto && window.mantto.datos;
  const esc = M.ui.esc;
  const util = M.util;

  const FLECHA =
    '<svg class="flecha-orden" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="#53666A" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M6.75 3.75L12 9L6.75 14.25"/></svg>';

  const ESTADOS_AVISO = {
    recibido: { texto: 'Recibido', clase: 'badge-gris', barra: 'barra-azul' },
    en_atencion: { texto: 'En atención', clase: 'badge-azul', barra: 'barra-azul' },
    cerrado: { texto: 'Cerrado', clase: 'badge-verde', barra: 'barra-verde' },
    resuelto: { texto: 'Cerrado', clase: 'badge-verde', barra: 'barra-verde' },
    pendiente_envio: { texto: 'Pendiente de sincronización', clase: 'badge-rojo', barra: 'barra-roja' }
  };

  const TIPOS_FALLA = {
    vibracion: 'Vibración',
    fuga: 'Fuga',
    ruido: 'Ruido',
    otra: 'Otra falla'
  };

  const dom = {
    usuarioRol: document.getElementById('usuario-rol'),
    estadoConexion: document.getElementById('estado-conexion'),
    textoConexion: document.getElementById('texto-conexion'),
    saludoUsuario: document.getElementById('saludo-usuario'),
    subtituloTurno: document.getElementById('subtitulo-turno'),
    barraSync: document.getElementById('barra-sync'),
    textoSync: document.getElementById('texto-sync'),
    btnSincronizar: document.getElementById('btn-sincronizar'),
    bannerCola: document.getElementById('banner-cola'),
    textoCola: document.getElementById('texto-cola'),
    btnSyncCola: document.getElementById('btn-sync-cola'),
    kpiValor1: document.getElementById('kpi-valor-1'),
    kpiEtiqueta1: document.getElementById('kpi-etiqueta-1'),
    kpiValor2: document.getElementById('kpi-valor-2'),
    kpiEtiqueta2: document.getElementById('kpi-etiqueta-2'),
    btnEscanear: document.getElementById('btn-escanear'),
    btnReportar: document.getElementById('btn-reportar'),
    tituloListado: document.getElementById('titulo-listado'),
    linkVerTodas: document.getElementById('link-ver-todas'),
    listaTarjetas: document.getElementById('lista-tarjetas'),
    navOrdenes: document.getElementById('nav-ordenes'),
    navOrdenesTexto: document.getElementById('nav-ordenes-texto'),
    btnCuenta: document.getElementById('btn-cuenta'),
    dialogCuenta: document.getElementById('dialog-cuenta'),
    btnCerrarCuenta: document.getElementById('btn-cerrar-cuenta'),
    cuentaNombre: document.getElementById('cuenta-nombre'),
    cuentaCorreo: document.getElementById('cuenta-correo'),
    cuentaRol: document.getElementById('cuenta-rol'),
    cuentaEspecialidades: document.getElementById('cuenta-especialidades'),
    cuentaMetaSync: document.getElementById('cuenta-meta-sync'),
    linkPanelWeb: document.getElementById('link-panel-web'),
    btnModalSync: document.getElementById('btn-modal-sync'),
    btnCerrarSesion: document.getElementById('btn-cerrar-sesion')
  };

  let perfil = null;
  let modoAvisos = false;
  let ordenes = [];
  let avisos = [];
  let expandirAvisos = false;

  function dosDigitos(n) {
    return String(n).padStart(2, '0');
  }

  function pintarCabecera() {
    dom.saludoUsuario.textContent = 'Buen turno, ' + util.primerNombre(perfil.nombre);
    dom.subtituloTurno.textContent = M.cfg.PLANTA + ' · ' + util.turno();
    dom.usuarioRol.textContent = S.etiquetaRol(perfil.rol);

    dom.cuentaNombre.textContent = perfil.nombre || 'Usuario';
    dom.cuentaCorreo.textContent = perfil.correo || '';
    dom.cuentaRol.textContent = S.etiquetaRol(perfil.rol);

    if (Array.isArray(perfil.especialidades) && perfil.especialidades.length > 0) {
      dom.cuentaEspecialidades.textContent =
        'Especialidades: ' +
        perfil.especialidades.map(function (e) { return e.etiqueta || e.nombre; }).join(', ');
      dom.cuentaEspecialidades.hidden = false;
    } else {
      dom.cuentaEspecialidades.hidden = true;
    }

    const puedeVerWeb = perfil.rol === 'admin';
    dom.linkPanelWeb.hidden = !puedeVerWeb;
  }

  function adaptarVistaSegunRol() {
    modoAvisos = perfil.rol === 'produccion';
    if (modoAvisos) {
      dom.tituloListado.textContent = 'Mis avisos reportados';
      dom.navOrdenesTexto.textContent = 'Avisos';
      dom.navOrdenes.href = '#seccion-listado';
      dom.kpiEtiqueta1.textContent = 'Reportados';
      dom.kpiEtiqueta2.textContent = 'En atención';
    } else {
      dom.tituloListado.textContent =
        perfil.rol === 'tecnico' ? 'Tus órdenes asignadas' : 'Órdenes de trabajo activas';
      dom.navOrdenesTexto.textContent = 'Órdenes';
      dom.navOrdenes.href = '../Ordenes-Trabajo/OrdenTrabajo.html';
      dom.kpiEtiqueta1.textContent = 'Activas';
      dom.kpiEtiqueta2.textContent = 'Alta prioridad';
    }
  }

  function pintarEstadoRedYSync() {
    const enLinea = navigator.onLine !== false;
    dom.estadoConexion.classList.toggle('offline', !enLinea);
    dom.textoConexion.textContent = enLinea ? 'En línea' : 'Sin conexión';

    const cacheEquipos = M.cache.leer('equipos');
    const cacheOrdenes = M.cache.leer('ordenes');
    const cacheAvisos = M.cache.leer('avisos');
    const fechas = [
      cacheEquipos && cacheEquipos.sincronizadoEn,
      cacheOrdenes && cacheOrdenes.sincronizadoEn,
      cacheAvisos && cacheAvisos.sincronizadoEn
    ].filter(Boolean).sort();
    const ultima = fechas.length ? fechas[fechas.length - 1] : null;
    const pendientes = M.datos.pendientes();

    dom.textoSync.textContent = enLinea
      ? (ultima ? 'Sincronizado ' + util.hace(ultima) : 'Conectado · listo para sincronizar')
      : ('Sin conexión' + (ultima ? ' · caché de ' + util.hace(ultima) : ' · modo local'));

    dom.barraSync.classList.toggle('offline', !enLinea);
    dom.btnSincronizar.disabled = !enLinea;

    if (pendientes > 0) {
      dom.textoCola.textContent =
        pendientes === 1
          ? 'Tienes 1 aviso guardado en cola local pendiente de envío.'
          : 'Tienes ' + pendientes + ' avisos guardados en cola local pendientes de envío.';
      dom.btnSyncCola.hidden = !enLinea;
      dom.bannerCola.hidden = false;
    } else {
      dom.bannerCola.hidden = true;
    }

    const totalEquipos = cacheEquipos && Array.isArray(cacheEquipos.datos) ? cacheEquipos.datos.length : 0;
    dom.cuentaMetaSync.textContent =
      'Estado: ' + (enLinea ? 'En línea' : 'Sin conexión') +
      ' · Equipos en caché: ' + totalEquipos +
      ' · Avisos en cola: ' + pendientes;
  }

  function pintarIndicadores() {
    if (modoAvisos) {
      const enAtencion = avisos.filter(function (a) { return a.estado === 'en_atencion'; }).length;
      dom.kpiValor1.textContent = dosDigitos(avisos.length);
      dom.kpiValor2.textContent = dosDigitos(enAtencion);
      return;
    }

    const activas = ordenes.filter(function (o) {
      return o.estado !== 'completada' && o.estado !== 'cancelada';
    });
    const urgentes = activas.filter(function (o) { return o.prioridad === 'alta'; });
    dom.kpiValor1.textContent = dosDigitos(activas.length);
    dom.kpiValor2.textContent = dosDigitos(urgentes.length);
  }

  function renderTarjetaOrden(orden) {
    const alta = orden.prioridad === 'alta';
    const equipo = orden.equipo || orden.equipos || {};
    const textoBadge =
      orden.estado === 'en_progreso' ? 'En progreso'
      : orden.estado === 'en_espera' ? 'En espera'
      : orden.estado === 'completada' ? 'Completada'
      : (alta ? 'Alta prioridad' : 'Prioridad ' + (orden.prioridad || 'media'));

    const claseBadge =
      orden.estado === 'completada' ? 'badge-verde'
      : orden.estado === 'en_progreso' ? 'badge-azul'
      : (alta ? 'badge-rojo' : 'badge-verde');

    const claseBarra =
      orden.estado === 'completada' ? 'barra-verde'
      : (alta ? 'barra-roja' : 'barra-azul');

    const metaPie = [
      equipo.identificador,
      equipo.ubicacion,
      orden.fecha_limite ? 'Límite: ' + util.fechaCorta(orden.fecha_limite) : util.fechaCorta(orden.creada_en)
    ].filter(Boolean).join(' · ');

    return (
      '<article class="orden-card" data-orden-id="' + esc(orden.id) + '" tabindex="0" role="link">' +
        '<div class="barra-prioridad ' + claseBarra + '"></div>' +
        '<div class="orden-info-top">' +
          '<span class="codigo-ot">' + esc(util.codigoOT(orden)) + ' · ' + esc(String(orden.tipo || 'correctiva').toUpperCase()) + '</span>' +
          '<span class="badge ' + claseBadge + '">' + esc(textoBadge) + '</span>' +
        '</div>' +
        '<h3 class="orden-titulo">' + esc(orden.titulo || equipo.nombre || 'Orden de trabajo') + '</h3>' +
        (equipo.nombre ? '<p class="orden-subtitulo">' + esc(equipo.nombre) + '</p>' : '') +
        '<div class="orden-info-bottom">' +
          '<span class="ubicacion-tiempo">' + esc(metaPie) + '</span>' +
          FLECHA +
        '</div>' +
      '</article>'
    );
  }

  function renderTarjetaAviso(avisoItem) {
    const est = ESTADOS_AVISO[avisoItem.estado] || { texto: avisoItem.estado || 'Recibido', clase: 'badge-gris', barra: 'barra-azul' };
    const equipo = avisoItem.equipo || avisoItem.equipos || {};
    const tipoTexto = TIPOS_FALLA[avisoItem.tipo_falla] || avisoItem.tipo_falla || 'Falla';
    const metaPie = [
      equipo.identificador,
      equipo.ubicacion,
      util.fechaCorta(avisoItem.reportado_en || avisoItem.creado_en)
    ].filter(Boolean).join(' · ');

    return (
      '<article class="orden-card no-clicable">' +
        '<div class="barra-prioridad ' + est.barra + '"></div>' +
        '<div class="orden-info-top">' +
          '<span class="codigo-ot">AVISO · ' + esc(tipoTexto.toUpperCase()) + '</span>' +
          '<span class="badge ' + est.clase + '">' + esc(est.texto) + '</span>' +
        '</div>' +
        '<h3 class="orden-titulo">' + esc(equipo.nombre || 'Equipo registrado') + '</h3>' +
        (avisoItem.descripcion ? '<p class="orden-subtitulo">' + esc(avisoItem.descripcion) + '</p>' : '') +
        '<div class="orden-info-bottom">' +
          '<span class="ubicacion-tiempo">' + esc(metaPie) + '</span>' +
        '</div>' +
      '</article>'
    );
  }

  function pintarLista() {
    pintarIndicadores();

    if (modoAvisos) {
      dom.linkVerTodas.hidden = avisos.length <= 4;
      dom.linkVerTodas.href = '#seccion-listado';
      dom.linkVerTodas.textContent = expandirAvisos ? 'Ver menos' : 'Ver todos (' + avisos.length + ')';

      const visibles = expandirAvisos ? avisos : avisos.slice(0, 4);
      dom.listaTarjetas.innerHTML = visibles.length
        ? visibles.map(renderTarjetaAviso).join('')
        : '<p class="estado-lista">Aún no has reportado anomalías. Usa «Reportar una falla» o «Escanear equipo» para registrar un aviso.</p>';
      return;
    }

    const activas = ordenes.filter(function (o) {
      return o.estado !== 'completada' && o.estado !== 'cancelada';
    });
    const listaMostrar = activas.length > 0 ? activas : ordenes;
    dom.linkVerTodas.hidden = ordenes.length === 0;
    dom.linkVerTodas.href = '../Ordenes-Trabajo/OrdenTrabajo.html';
    dom.linkVerTodas.textContent = 'Ver todas (' + ordenes.length + ')';

    const visibles = listaMostrar.slice(0, 3);
    dom.listaTarjetas.innerHTML = visibles.length
      ? visibles.map(renderTarjetaOrden).join('')
      : '<p class="estado-lista">No tienes órdenes de trabajo asignadas en este momento.</p>';
  }

  async function cargarOrdenesParaRol() {
    if (perfil.rol === 'tecnico') {
      return M.datos.listarOrdenes(perfil.id);
    }

    // Supervisores / administradores visualizan todas las órdenes activas y se cachean localmente
    const previo = M.cache.leer('ordenes');
    if (navigator.onLine === false || !M.cliente) {
      const locales = previo && previo.uid === perfil.id ? previo.datos : [];
      return { datos: locales, offline: true };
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
      const locales = previo && previo.uid === perfil.id ? previo.datos : [];
      return { datos: locales, offline: true, error: err };
    }
  }

  async function cargarDatos() {
    if (modoAvisos) {
      const res = await M.datos.listarAvisos(perfil.id);
      avisos = res.datos || [];
    } else {
      const res = await cargarOrdenesParaRol();
      ordenes = res.datos || [];
      if (res.asignacionesCambiaron) M.ui.aviso('Tus asignaciones de órdenes cambiaron durante la sincronización.');
    }
    pintarLista();
    pintarEstadoRedYSync();
  }

  async function sincronizarTodo(mostrarMensaje) {
    if (navigator.onLine === false) {
      if (mostrarMensaje) M.ui.aviso('Sin conexión. Se muestran los datos guardados en caché local.');
      pintarEstadoRedYSync();
      return;
    }

    dom.btnSincronizar.disabled = true;
    dom.btnSincronizar.textContent = 'Sincronizando…';
    try {
      await M.cola.sincronizar();
      await M.datos.sincronizarEquipos();
      await cargarDatos();
      if (mostrarMensaje) M.ui.aviso('Datos actualizados correctamente.');
    } finally {
      dom.btnSincronizar.textContent = 'Sincronizar';
      pintarEstadoRedYSync();
    }
  }

  function conectarEventos() {
    dom.btnEscanear.addEventListener('click', function () {
      M.irA('escanear');
    });

    dom.btnReportar.addEventListener('click', function () {
      M.irA('escanear', { destino: 'reportar' });
    });

    dom.btnSincronizar.addEventListener('click', function () {
      sincronizarTodo(true);
    });

    dom.btnSyncCola.addEventListener('click', function () {
      sincronizarTodo(true);
    });

    dom.linkVerTodas.addEventListener('click', function (evento) {
      if (!modoAvisos) return;
      evento.preventDefault();
      expandirAvisos = !expandirAvisos;
      pintarLista();
    });

    function abrirOrdenDesdeTarjeta(evento) {
      const card = evento.target.closest('.orden-card[data-orden-id]');
      if (!card) return;
      M.irA('orden', { id: card.dataset.ordenId });
    }

    dom.listaTarjetas.addEventListener('click', abrirOrdenDesdeTarjeta);
    dom.listaTarjetas.addEventListener('keydown', function (evento) {
      if (evento.key === 'Enter' || evento.key === ' ') {
        abrirOrdenDesdeTarjeta(evento);
      }
    });

    dom.btnCuenta.addEventListener('click', function () {
      pintarEstadoRedYSync();
      if (typeof dom.dialogCuenta.showModal === 'function') {
        dom.dialogCuenta.showModal();
      }
    });

    dom.btnCerrarCuenta.addEventListener('click', function () {
      dom.dialogCuenta.close();
    });

    dom.dialogCuenta.addEventListener('click', function (evento) {
      if (evento.target === dom.dialogCuenta) dom.dialogCuenta.close();
    });

    dom.btnModalSync.addEventListener('click', function () {
      dom.dialogCuenta.close();
      sincronizarTodo(true);
    });

    dom.btnCerrarSesion.addEventListener('click', function () {
      M.cerrarSesion();
    });

    window.addEventListener('online', function () {
      sincronizarTodo(false);
    });

    window.addEventListener('offline', pintarEstadoRedYSync);

    window.addEventListener('mantto:cola', function () {
      pintarEstadoRedYSync();
      if (modoAvisos) cargarDatos();
    });

    setInterval(pintarEstadoRedYSync, 30000);
  }

  async function arrancar() {
    perfil = await M.iniciar();
    if (!perfil) return;

    pintarCabecera();
    adaptarVistaSegunRol();
    conectarEventos();
    pintarEstadoRedYSync();
    await cargarDatos();
  }

  document.addEventListener('DOMContentLoaded', arrancar);
})();
