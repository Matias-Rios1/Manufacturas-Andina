/**
 * EscanerQR.js — Identificación de equipos por código QR y búsqueda manual (HU-1).
 */
(function () {
  'use strict';

  const M = window.Mantto;
  const esc = M.ui.esc;
  const util = M.util;

  const REGEX_QR_MANTTO = /^MANTTO:[A-Z0-9][A-Z0-9._-]{0,63}$/i;
  const REGEX_ID_MANUAL = /^[A-Z0-9][A-Z0-9._-]{0,63}$/i;

  const ESTADOS_EQUIPO = {
    operativo: { texto: 'Operativo', clase: 'estado-operativo' },
    operativo_con_observaciones: { texto: 'Operativo con Observaciones', clase: 'estado-observaciones' },
    en_mantenimiento: { texto: 'En mantenimiento', clase: 'estado-mantenimiento' },
    fuera_de_servicio: { texto: 'Fuera de servicio', clase: 'estado-fuera' }
  };

  const CRITICIDADES = {
    alta: { texto: 'Criticidad alta', clase: 'criticidad-alta' },
    media: { texto: 'Criticidad media', clase: 'criticidad-media' },
    baja: { texto: 'Criticidad baja', clase: 'criticidad-baja' }
  };

  const dom = {
    estadoConexion: document.getElementById('estado-conexion'),
    textoConexion: document.getElementById('texto-conexion'),
    contadorCache: document.getElementById('contador-cache'),
    btnVolver: document.getElementById('btn-volver'),
    subtituloFlujo: document.getElementById('subtitulo-flujo'),
    bannerReporte: document.getElementById('banner-reporte'),
    alertaQr: document.getElementById('alerta-qr'),
    alertaTitulo: document.getElementById('alerta-titulo'),
    alertaMensaje: document.getElementById('alerta-mensaje'),
    btnCerrarAlerta: document.getElementById('btn-cerrar-alerta'),
    vistaEscaner: document.getElementById('vista-escaner'),
    scannerPlaceholder: document.getElementById('scanner-placeholder'),
    textoEstadoCamara: document.getElementById('texto-estado-camara'),
    btnToggleCamara: document.getElementById('btn-toggle-camara'),
    inputQrImagen: document.getElementById('input-qr-imagen'),
    cajaManual: document.getElementById('caja-busqueda-manual'),
    formManual: document.getElementById('form-buscar-manual'),
    inputIdManual: document.getElementById('input-id-manual'),
    btnBuscarManual: document.getElementById('btn-buscar-manual'),
    sugerenciasWrap: document.getElementById('sugerencias-wrap'),
    sugerenciasLista: document.getElementById('sugerencias-lista'),
    textoUltimaSync: document.getElementById('texto-ultima-sync'),
    btnSincronizar: document.getElementById('btn-sincronizar-equipos'),
    vistaFicha: document.getElementById('vista-ficha'),
    fichaIdentificador: document.getElementById('ficha-identificador'),
    fichaQr: document.getElementById('ficha-qr'),
    fichaOrigen: document.getElementById('ficha-origen'),
    fichaNombre: document.getElementById('ficha-nombre'),
    fichaEstado: document.getElementById('ficha-estado'),
    fichaCriticidad: document.getElementById('ficha-criticidad'),
    fichaUbicacion: document.getElementById('ficha-ubicacion'),
    fichaMarca: document.getElementById('ficha-marca'),
    fichaModelo: document.getElementById('ficha-modelo'),
    fichaInstalacion: document.getElementById('ficha-instalacion'),
    fichaDescripcionWrap: document.getElementById('ficha-descripcion-wrap'),
    fichaDescripcion: document.getElementById('ficha-descripcion'),
    fichaActualizacion: document.getElementById('ficha-actualizacion'),
    historial: document.getElementById('historial-equipo-movil'),
    btnReportarEquipo: document.getElementById('btn-reportar-equipo'),
    btnEscanearOtro: document.getElementById('btn-escanear-otro'),
    navOrdenes: document.getElementById('nav-ordenes'),
    navOrdenesTexto: document.getElementById('nav-ordenes-texto'),
    navCuenta: document.getElementById('nav-cuenta')
  };

  let perfil = null;
  let lectorQr = null;
  let camaraActiva = false;
  let procesandoBusqueda = false;
  let destinoReporte = false;

  function actualizarEstadoRed() {
    const enLinea = navigator.onLine !== false;
    dom.estadoConexion.classList.toggle('offline', !enLinea);
    dom.textoConexion.textContent = enLinea ? 'En línea' : 'Sin conexión';

    const paquete = M.cache.leer('equipos');
    const cantidad = paquete && Array.isArray(paquete.datos) ? paquete.datos.length : 0;
    dom.contadorCache.textContent = cantidad === 1 ? '1 equipo local' : cantidad + ' equipos locales';

    if (paquete && paquete.sincronizadoEn) {
      dom.textoUltimaSync.textContent = 'Catálogo sincronizado ' + util.hace(paquete.sincronizadoEn);
    } else {
      dom.textoUltimaSync.textContent = enLinea
        ? 'Catálogo pendiente de sincronización'
        : 'Sin catálogo local sincronizado';
    }
    dom.btnSincronizar.hidden = !enLinea;
  }

  async function sincronizarCatalogo(mostrarAviso) {
    if (navigator.onLine === false) {
      actualizarEstadoRed();
      if (mostrarAviso) M.ui.aviso('Sin conexión. Se usarán los equipos guardados localmente.');
      return;
    }

    dom.btnSincronizar.disabled = true;
    dom.textoUltimaSync.textContent = 'Sincronizando catálogo…';
    try {
      const res = await M.datos.sincronizarEquipos();
      actualizarEstadoRed();
      if (mostrarAviso) {
        M.ui.aviso(
          res.offline
            ? 'No se pudo conectar. Se mantienen los datos locales.'
            : 'Catálogo actualizado (' + res.datos.length + ' equipos).'
        );
      }
    } finally {
      dom.btnSincronizar.disabled = false;
    }
  }

  function mostrarAlerta(titulo, mensaje, destacarManual) {
    dom.alertaTitulo.textContent = titulo;
    dom.alertaMensaje.textContent = mensaje;
    dom.alertaQr.hidden = false;
    dom.cajaManual.classList.toggle('destacada', Boolean(destacarManual));

    if (destacarManual) {
      dom.inputIdManual.focus();
      dom.cajaManual.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function ocultarAlerta() {
    dom.alertaQr.hidden = true;
    dom.cajaManual.classList.remove('destacada');
  }

  function asegurarInstanciaLector() {
    if (typeof window.Html5Qrcode !== 'function') return null;
    if (!lectorQr) lectorQr = new window.Html5Qrcode('qr-reader');
    return lectorQr;
  }

  function actualizarBotonCamara() {
    const etiqueta = dom.btnToggleCamara.querySelector('span');
    dom.btnToggleCamara.classList.toggle('activa', camaraActiva);
    if (etiqueta) etiqueta.textContent = camaraActiva ? 'Detener cámara' : 'Activar cámara';
    dom.scannerPlaceholder.hidden = camaraActiva;
  }

  async function iniciarCamara() {
    if (camaraActiva) return;

    const instancia = asegurarInstanciaLector();
    if (!instancia) {
      dom.textoEstadoCamara.textContent = 'El lector QR no está disponible. Usa la búsqueda manual por ID.';
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      dom.textoEstadoCamara.textContent =
        'Este navegador no permite acceso directo a la cámara. Usa «Desde imagen» o búsqueda manual.';
      return;
    }

    dom.btnToggleCamara.disabled = true;
    dom.textoEstadoCamara.textContent = 'Solicitando acceso a la cámara…';
    ocultarAlerta();

    try {
      await instancia.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: function (ancho, alto) {
            const lado = Math.max(170, Math.min(Math.floor(Math.min(ancho, alto) * 0.72), 240));
            return { width: lado, height: lado };
          },
          aspectRatio: 1
        },
        function (textoDecodificado) { alDetectarQr(textoDecodificado); },
        function () {}
      );
      camaraActiva = true;
      actualizarBotonCamara();
    } catch (error) {
      camaraActiva = false;
      actualizarBotonCamara();
      const nombre = String((error && error.name) || '');
      let detalle = 'No se pudo iniciar la cámara. Puedes cargar una imagen del QR o buscar por ID.';
      if (nombre === 'NotAllowedError' || /permission/i.test(String(error))) {
        detalle = 'Permiso de cámara denegado. Habilita el permiso o utiliza la búsqueda manual por ID.';
      } else if (nombre === 'NotFoundError' || /not found|requested device/i.test(String(error))) {
        detalle = 'No se detectó una cámara disponible en este dispositivo. Usa la búsqueda manual por ID.';
      }
      dom.textoEstadoCamara.textContent = detalle;
    } finally {
      dom.btnToggleCamara.disabled = false;
    }
  }

  async function detenerCamara() {
    if (!lectorQr || !camaraActiva) {
      camaraActiva = false;
      actualizarBotonCamara();
      return;
    }
    try {
      await lectorQr.stop();
      lectorQr.clear();
    } catch (_err) {
      // Sin acción
    } finally {
      camaraActiva = false;
      actualizarBotonCamara();
      dom.textoEstadoCamara.textContent =
        'Cámara detenida. Presiona «Activar cámara» para leer una etiqueta MANTTO.';
    }
  }

  async function escanearDesdeArchivo(archivo) {
    if (!archivo) return;
    const instancia = asegurarInstanciaLector();
    if (!instancia) {
      mostrarAlerta('Escaneo de imagen no disponible', 'Ingresa el identificador del equipo manualmente.', true);
      return;
    }

    await detenerCamara();
    ocultarAlerta();
    try {
      const texto = await instancia.scanFile(archivo, true);
      await alDetectarQr(texto);
    } catch (_err) {
      mostrarAlerta(
        'No se detectó un código QR en la imagen',
        'Asegúrate de que la etiqueta MANTTO esté enfocada o ingresa el identificador manualmente.',
        true
      );
    } finally {
      dom.inputQrImagen.value = '';
    }
  }

  async function alDetectarQr(textoBruto) {
    if (procesandoBusqueda) return;
    const limpio = String(textoBruto || '').trim();
    if (navigator.vibrate) navigator.vibrate(60);

    await detenerCamara();

    if (!REGEX_QR_MANTTO.test(limpio)) {
      mostrarAlerta(
        'Código QR inválido',
        'El código leído no corresponde a una etiqueta MANTTO válida (formato esperado: MANTTO:<ID>). Verifica la etiqueta o busca el equipo manualmente.',
        true
      );
      return;
    }

    const identificador = util.extraerIdentificadorQR(limpio);
    dom.inputIdManual.value = identificador;
    await buscarYMostrarEquipo(identificador);
  }

  function pintarSugerencias(consulta) {
    const termino = util.normalizar(consulta);
    if (!termino) {
      dom.sugerenciasWrap.hidden = true;
      dom.sugerenciasLista.innerHTML = '';
      return;
    }

    const paquete = M.cache.leer('equipos');
    const lista = paquete && Array.isArray(paquete.datos) ? paquete.datos : [];
    const coincidencias = lista
      .filter(function (eq) {
        return (
          util.normalizar(eq.identificador).includes(termino) ||
          util.normalizar(eq.nombre).includes(termino) ||
          util.normalizar(eq.ubicacion || eq.area).includes(termino)
        );
      })
      .slice(0, 5);

    if (coincidencias.length === 0) {
      dom.sugerenciasWrap.hidden = true;
      dom.sugerenciasLista.innerHTML = '';
      return;
    }

    dom.sugerenciasLista.innerHTML = coincidencias
      .map(function (eq) {
        const ubicacion = eq.ubicacion || eq.area || 'Sin ubicación';
        return (
          '<li><button type="button" class="sugerencia-item" data-id="' + esc(eq.identificador) + '">' +
          '<div><strong>' + esc(eq.nombre) + '</strong><span>' + esc(ubicacion) + '</span></div>' +
          '<span class="sugerencia-id">' + esc(eq.identificador) + '</span>' +
          '</button></li>'
        );
      })
      .join('');
    dom.sugerenciasWrap.hidden = false;
  }

  async function buscarYMostrarEquipo(codigoBruto) {
    if (procesandoBusqueda) return;
    const identificador = util.extraerIdentificadorQR(codigoBruto);

    if (!identificador || !REGEX_ID_MANUAL.test(identificador)) {
      mostrarAlerta(
        'Identificador inválido',
        'Ingresa un código de equipo válido (letras, números, guiones o puntos), por ejemplo: BOM-01.',
        true
      );
      return;
    }

    procesandoBusqueda = true;
    dom.btnBuscarManual.disabled = true;
    dom.btnBuscarManual.textContent = 'Buscando…';
    ocultarAlerta();

    try {
      const resultado = await M.datos.buscarEquipoPorCodigo(identificador);
      actualizarEstadoRed();

      if (!resultado || !resultado.equipo) {
        const sinRed = navigator.onLine === false;
        mostrarAlerta(
          'Equipo no encontrado',
          sinRed
            ? 'No se encontró «' + identificador + '» en el catálogo sin conexión. Conéctate a la red para sincronizar.'
            : 'No existe ningún equipo activo registrado con el identificador «' + identificador + '».',
          true
        );
        return;
      }

      mostrarFichaEquipo(resultado.equipo, resultado.desdeCache);
    } catch (_err) {
      mostrarAlerta(
        'Error al consultar el equipo',
        'No fue posible completar la búsqueda en este momento. Inténtalo nuevamente.',
        true
      );
    } finally {
      procesandoBusqueda = false;
      dom.btnBuscarManual.disabled = false;
      dom.btnBuscarManual.textContent = 'Buscar';
    }
  }

  function formatearFechaCorta(fechaIso) {
    if (!fechaIso) return 'No registrada';
    const d = new Date(fechaIso);
    if (Number.isNaN(d.getTime())) return 'No registrada';
    return d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function mostrarFichaEquipo(equipo, desdeCache) {
    const estadoInfo = ESTADOS_EQUIPO[equipo.estado] || { texto: equipo.estado || 'Sin estado', clase: 'estado-operativo' };
    const critInfo = CRITICIDADES[String(equipo.criticidad || 'media').toLowerCase()] || { texto: 'Criticidad media', clase: 'criticidad-media' };

    const ubicacionTexto = [equipo.ubicacion, equipo.area]
      .filter(Boolean)
      .filter(function (v, idx, arr) { return arr.indexOf(v) === idx; })
      .join(' · ') || 'No especificada';

    dom.fichaIdentificador.textContent = equipo.identificador;
    dom.fichaQr.textContent = equipo.codigo_qr || ('MANTTO:' + equipo.identificador);
    dom.fichaOrigen.textContent = desdeCache ? 'Datos sin conexión' : 'Datos en línea';
    dom.fichaOrigen.classList.toggle('offline', Boolean(desdeCache));

    dom.fichaNombre.textContent = equipo.nombre || 'Equipo sin nombre';
    dom.fichaEstado.textContent = estadoInfo.texto;
    dom.fichaEstado.className = 'badge-estado ' + estadoInfo.clase;
    dom.fichaCriticidad.textContent = critInfo.texto;
    dom.fichaCriticidad.className = 'badge-criticidad ' + critInfo.clase;

    dom.fichaUbicacion.textContent = ubicacionTexto;
    dom.fichaMarca.textContent = equipo.marca || 'No registrada';
    dom.fichaModelo.textContent = equipo.modelo || 'No registrado';
    dom.fichaInstalacion.textContent = formatearFechaCorta(equipo.fecha_instalacion);

    if (equipo.descripcion && String(equipo.descripcion).trim()) {
      dom.fichaDescripcion.textContent = equipo.descripcion;
      dom.fichaDescripcionWrap.hidden = false;
    } else {
      dom.fichaDescripcionWrap.hidden = true;
    }

    dom.fichaActualizacion.textContent = equipo.actualizado_en
      ? 'Última actualización del registro: ' + util.fechaCorta(equipo.actualizado_en)
      : 'Registro sincronizado en MANTTO';

    const puedeVerHistorial = perfil && ['tecnico', 'supervisor', 'admin', 'jefatura'].includes(perfil.rol);
    dom.historial.hidden = !puedeVerHistorial;
    if (puedeVerHistorial) {
      window.mantto.historialEquipo.cargar(dom.historial, equipo, perfil, true);
    }

    dom.btnReportarEquipo.href =
      '../ReportarFallas/ReportarFallas.html?equipo=' + encodeURIComponent(equipo.identificador);

    dom.vistaEscaner.hidden = true;
    dom.vistaFicha.hidden = false;
    dom.subtituloFlujo.textContent = 'Ficha técnica del equipo identificado';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function volverAlEscaner() {
    dom.vistaFicha.hidden = true;
    dom.vistaEscaner.hidden = false;
    dom.subtituloFlujo.textContent = destinoReporte
      ? 'Identifica el equipo afectado para reportar la falla'
      : 'Apunta al código QR del activo o busca por su ID';
    dom.inputIdManual.value = '';
    dom.sugerenciasWrap.hidden = true;
    ocultarAlerta();
  }

  function conectarEventos() {
    dom.btnVolver.addEventListener('click', async function () {
      await detenerCamara();
      M.irA('inicio');
    });

    dom.btnCerrarAlerta.addEventListener('click', ocultarAlerta);

    dom.btnToggleCamara.addEventListener('click', function () {
      if (camaraActiva) detenerCamara();
      else iniciarCamara();
    });

    dom.inputQrImagen.addEventListener('change', function (evento) {
      const archivo = evento.target.files && evento.target.files[0];
      if (archivo) escanearDesdeArchivo(archivo);
    });

    dom.formManual.addEventListener('submit', function (evento) {
      evento.preventDefault();
      detenerCamara();
      buscarYMostrarEquipo(dom.inputIdManual.value);
    });

    dom.inputIdManual.addEventListener('input', function () {
      pintarSugerencias(dom.inputIdManual.value);
    });

    dom.sugerenciasLista.addEventListener('click', function (evento) {
      const boton = evento.target.closest('.sugerencia-item[data-id]');
      if (!boton) return;
      dom.inputIdManual.value = boton.dataset.id;
      dom.sugerenciasWrap.hidden = true;
      detenerCamara();
      buscarYMostrarEquipo(boton.dataset.id);
    });

    dom.btnSincronizar.addEventListener('click', function () { sincronizarCatalogo(true); });
    dom.btnEscanearOtro.addEventListener('click', volverAlEscaner);

    dom.navCuenta.addEventListener('click', function () {
      detenerCamara().then(function () {
        if (perfil && window.confirm('¿Cerrar la sesión de ' + perfil.nombre + '?')) {
          M.cerrarSesion();
        }
      });
    });

    window.addEventListener('online', function () {
      actualizarEstadoRed();
      sincronizarCatalogo(false);
    });
    window.addEventListener('offline', actualizarEstadoRed);

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && camaraActiva) detenerCamara();
    });
    window.addEventListener('pagehide', function () {
      if (camaraActiva) detenerCamara();
    });
  }

  async function arrancar() {
    perfil = await M.iniciar();
    if (!perfil) return;

    if (perfil.rol === 'produccion') {
      dom.navOrdenesTexto.textContent = 'Avisos';
      dom.navOrdenes.href = '../inicio/inicio.html#seccion-listado';
    }

    const params = new URLSearchParams(window.location.search);
    destinoReporte = params.get('destino') === 'reportar';
    if (destinoReporte) {
      dom.bannerReporte.hidden = false;
      dom.subtituloFlujo.textContent = 'Identifica el equipo afectado para reportar la falla';
    }

    conectarEventos();
    actualizarEstadoRed();

    if (navigator.onLine !== false) {
      await sincronizarCatalogo(false);
    }

    const codigoInicial = params.get('equipo') || params.get('codigo');
    if (codigoInicial) {
      dom.inputIdManual.value = util.extraerIdentificadorQR(codigoInicial);
      await buscarYMostrarEquipo(codigoInicial);
    } else {
      await iniciarCamara();
    }
  }

  document.addEventListener('DOMContentLoaded', arrancar);
})();
