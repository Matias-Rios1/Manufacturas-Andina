/**
 * ReportarFallas.js — Reporte de anomalías Offline-First (HU-2).
 *
 * - Exige sesión activa y asociación obligatoria a un equipo (CA-2-3, DoD-6).
 * - Alineado con tabla avisos (tipo_falla, descripcion <= 500, foto_path en bucket avisos-fotos).
 * - Soporta envío sin conexión con fotografía en IndexedDB y sincronización automática (CA-2-2, CA-2-6).
 */
(function () {
  'use strict';

  const M = window.Mantto;
  const esc = M.ui.esc;
  const util = M.util;

  const TIPOS_FALLA_TEXTO = {
    vibracion: 'Vibración',
    fuga: 'Fuga',
    ruido: 'Ruido',
    otra: 'Otra falla'
  };

  const dom = {
    btnVolver: document.getElementById('btn-volver'),
    estadoConexion: document.getElementById('estado-conexion'),
    textoConexion: document.getElementById('texto-conexion'),
    vistaFormulario: document.getElementById('vista-formulario'),
    tarjetaEquipo: document.getElementById('tarjeta-equipo'),
    equipoEtiquetaEstado: document.getElementById('equipo-etiqueta-estado'),
    equipoNombre: document.getElementById('equipo-nombre'),
    equipoUbicacion: document.getElementById('equipo-ubicacion'),
    selectorManualWrap: document.getElementById('selector-manual-wrap'),
    selectEquipo: document.getElementById('select-equipo'),
    alertaForm: document.getElementById('alerta-form'),
    formReporte: document.getElementById('form-reporte'),
    grupoTipoFalla: document.getElementById('grupo-tipo-falla'),
    descripcion: document.getElementById('descripcion'),
    contadorCaracteres: document.getElementById('contador-caracteres'),
    inputFoto: document.getElementById('input-foto'),
    textoBtnFoto: document.getElementById('texto-btn-foto'),
    btnDictar: document.getElementById('btn-dictar'),
    textoBtnDictar: document.getElementById('texto-btn-dictar'),
    fotoPreviewCard: document.getElementById('foto-preview-card'),
    fotoPreviewImg: document.getElementById('foto-preview-img'),
    fotoPreviewNombre: document.getElementById('foto-preview-nombre'),
    btnQuitarFoto: document.getElementById('btn-quitar-foto'),
    btnEnviar: document.getElementById('btn-enviar'),
    notaEnvio: document.getElementById('nota-envio'),
    vistaConfirmacion: document.getElementById('vista-confirmacion'),
    confirmacionIcon: document.getElementById('confirmacion-icon'),
    confirmacionEstado: document.getElementById('confirmacion-estado'),
    confirmacionTitulo: document.getElementById('confirmacion-titulo'),
    confirmacionDetalle: document.getElementById('confirmacion-detalle'),
    resumenEquipo: document.getElementById('resumen-equipo'),
    resumenTipo: document.getElementById('resumen-tipo'),
    resumenHora: document.getElementById('resumen-hora')
  };

  let perfil = null;
  let equipoSeleccionado = null;
  let catalogoEquipos = [];
  let fotoArchivo = null;
  let fotoDataUrl = null;
  let fotoNombre = null;
  let reconocimientoVoz = null;
  let dictando = false;

  function actualizarRed() {
    const enLinea = navigator.onLine !== false;
    dom.estadoConexion.classList.toggle('offline', !enLinea);
    dom.textoConexion.textContent = enLinea ? 'En línea' : 'Sin conexión';

    if (equipoSeleccionado) {
      dom.notaEnvio.textContent = enLinea
        ? 'El aviso se enviará de inmediato a mantenimiento.'
        : 'Sin conexión: el aviso (con foto) se guardará en cola local y se enviará al reconectar.';
    }
  }

  function mostrarAlerta(texto) {
    dom.alertaForm.textContent = texto || '';
    dom.alertaForm.hidden = !texto;
  }

  function fijarEquipo(equipo, origenQr) {
    equipoSeleccionado = equipo || null;

    if (!equipoSeleccionado) {
      dom.tarjetaEquipo.classList.add('sin-equipo');
      dom.equipoEtiquetaEstado.textContent = 'EQUIPO REQUERIDO';
      dom.equipoNombre.textContent = 'Sin equipo seleccionado';
      dom.equipoUbicacion.textContent = 'Escanea un código QR o selecciona un equipo del catálogo.';
      dom.selectorManualWrap.hidden = false;
      dom.btnEnviar.disabled = true;
      dom.notaEnvio.textContent = 'Debes identificar un equipo antes de enviar el reporte.';
      return;
    }

    dom.tarjetaEquipo.classList.remove('sin-equipo');
    dom.equipoEtiquetaEstado.textContent = origenQr ? 'EQUIPO IDENTIFICADO POR QR' : 'EQUIPO SELECCIONADO';
    dom.equipoNombre.textContent = equipoSeleccionado.nombre + ' (' + equipoSeleccionado.identificador + ')';

    const ubicacion = [equipoSeleccionado.ubicacion, equipoSeleccionado.area]
      .filter(Boolean)
      .filter(function (v, idx, arr) { return arr.indexOf(v) === idx; })
      .join(' · ');
    dom.equipoUbicacion.textContent = ubicacion || M.cfg.PLANTA;

    dom.selectorManualWrap.hidden = origenQr;
    dom.btnEnviar.disabled = false;
    mostrarAlerta('');
    actualizarRed();
  }

  function poblarSelectorEquipos() {
    const opciones = ['<option value="">Selecciona un equipo sincronizado…</option>'];
    catalogoEquipos.forEach(function (eq) {
      const seleccionado = equipoSeleccionado && equipoSeleccionado.id === eq.id ? ' selected' : '';
      opciones.push(
        '<option value="' + esc(eq.identificador) + '"' + seleccionado + '>' +
          esc(eq.identificador + ' — ' + eq.nombre) +
        '</option>'
      );
    });
    dom.selectEquipo.innerHTML = opciones.join('');
  }

  function comprimirImagenADataUrl(archivo) {
    return new Promise(function (resolve, reject) {
      const lector = new FileReader();
      lector.onerror = function () { reject(new Error('No se pudo leer la imagen.')); };
      lector.onload = function () {
        const img = new Image();
        img.onerror = function () { resolve(lector.result); };
        img.onload = function () {
          const maxLado = 1280;
          let ancho = img.width;
          let alto = img.height;
          if (ancho > maxLado || alto > maxLado) {
            if (ancho >= alto) {
              alto = Math.round((alto * maxLado) / ancho);
              ancho = maxLado;
            } else {
              ancho = Math.round((ancho * maxLado) / alto);
              alto = maxLado;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = ancho;
          canvas.height = alto;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, ancho, alto);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        };
        img.src = lector.result;
      };
      lector.readAsDataURL(archivo);
    });
  }

  function limpiarFoto() {
    fotoArchivo = null;
    fotoDataUrl = null;
    fotoNombre = null;
    dom.inputFoto.value = '';
    dom.fotoPreviewImg.removeAttribute('src');
    dom.fotoPreviewCard.hidden = true;
    dom.textoBtnFoto.textContent = 'Adjuntar foto';
  }

  function inicializarDictadoSiDisponible() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      dom.btnDictar.hidden = true;
      return;
    }

    dom.btnDictar.hidden = false;
    reconocimientoVoz = new SpeechRec();
    reconocimientoVoz.lang = 'es-CL';
    reconocimientoVoz.interimResults = false;
    reconocimientoVoz.maxAlternatives = 1;

    reconocimientoVoz.onresult = function (evento) {
      const texto = evento.results && evento.results[0] && evento.results[0][0]
        ? evento.results[0][0].transcript
        : '';
      if (!texto) return;
      const actual = dom.descripcion.value.trim();
      const combinado = (actual ? actual + ' ' : '') + texto;
      dom.descripcion.value = combinado.slice(0, 500);
      actualizarContador();
    };

    reconocimientoVoz.onend = function () {
      dictando = false;
      dom.btnDictar.classList.remove('grabando');
      dom.textoBtnDictar.textContent = 'Dictar nota';
    };

    reconocimientoVoz.onerror = function () {
      dictando = false;
      dom.btnDictar.classList.remove('grabando');
      dom.textoBtnDictar.textContent = 'Dictar nota';
      M.ui.aviso('No se pudo capturar el dictado de voz.');
    };

    dom.btnDictar.addEventListener('click', function () {
      if (dictando) {
        reconocimientoVoz.stop();
        return;
      }
      dictando = true;
      dom.btnDictar.classList.add('grabando');
      dom.textoBtnDictar.textContent = 'Escuchando…';
      reconocimientoVoz.start();
    });
  }

  function actualizarContador() {
    dom.contadorCaracteres.textContent = dom.descripcion.value.length + ' / 500';
  }

  function mostrarConfirmacion(resultado, tipoFalla, fechaIso) {
    const offline = Boolean(resultado.offline);

    dom.confirmacionIcon.classList.toggle('offline', offline);
    dom.confirmacionEstado.classList.toggle('offline', offline);
    dom.confirmacionEstado.textContent = offline ? 'Pendiente de sincronización' : 'Estado: Recibido';
    dom.confirmacionTitulo.textContent = offline
      ? 'Reporte guardado en el dispositivo'
      : 'Reporte recibido correctamente';
    dom.confirmacionDetalle.textContent = offline
      ? 'Tu aviso fue almacenado localmente (incluyendo la fotografía si adjuntaste una) y se enviará automáticamente en cuanto recuperes la conexión.'
      : 'El equipo de mantenimiento ya puede visualizar tu aviso y dar seguimiento a la atención.';

    dom.resumenEquipo.textContent = equipoSeleccionado.identificador + ' — ' + equipoSeleccionado.nombre;
    dom.resumenTipo.textContent = TIPOS_FALLA_TEXTO[tipoFalla] || tipoFalla;
    dom.resumenHora.textContent = util.fechaCorta(fechaIso) || 'Recién';

    dom.vistaFormulario.hidden = true;
    dom.vistaConfirmacion.hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function conectarEventos() {
    const cambiarEquipoWeb = document.getElementById('cambiar-equipo-web');
    if (cambiarEquipoWeb) {
      cambiarEquipoWeb.addEventListener('click', function () {
        fijarEquipo(null, false);
        poblarSelectorEquipos();
        dom.selectEquipo.focus();
      });
    }
    const volverInicioWeb = document.getElementById('volver-inicio-web');
    if (volverInicioWeb) {
      volverInicioWeb.addEventListener('click', function () { M.irA('inicio'); });
    }
    dom.btnVolver.addEventListener('click', function () {
      if (!window.mantto.sesion.esContextoMovil()) M.irA('inicio');
      else if (window.history.length > 1) window.history.back();
      else M.irA('inicio');
    });

    dom.grupoTipoFalla.addEventListener('change', function () {
      dom.grupoTipoFalla.querySelectorAll('.option-btn').forEach(function (label) {
        const radio = label.querySelector('input[type="radio"]');
        label.classList.toggle('active', Boolean(radio && radio.checked));
      });
    });

    dom.descripcion.addEventListener('input', actualizarContador);

    dom.selectEquipo.addEventListener('change', function () {
      const codigo = dom.selectEquipo.value;
      const encontrado = catalogoEquipos.find(function (e) { return e.identificador === codigo; }) || null;
      fijarEquipo(encontrado, false);
    });

    dom.inputFoto.addEventListener('change', async function (evento) {
      const archivo = evento.target.files && evento.target.files[0];
      if (!archivo) return;

      try {
        fotoArchivo = archivo;
        fotoNombre = archivo.name || 'evidencia.jpg';
        fotoDataUrl = await comprimirImagenADataUrl(archivo);
        dom.fotoPreviewImg.src = fotoDataUrl;
        dom.fotoPreviewNombre.textContent = fotoNombre;
        dom.fotoPreviewCard.hidden = false;
        dom.textoBtnFoto.textContent = 'Cambiar foto';
      } catch (_err) {
        limpiarFoto();
        M.ui.aviso('No se pudo procesar la fotografía seleccionada.');
      }
    });

    dom.btnQuitarFoto.addEventListener('click', limpiarFoto);

    dom.formReporte.addEventListener('submit', async function (evento) {
      evento.preventDefault();
      mostrarAlerta('');

      if (!equipoSeleccionado || !equipoSeleccionado.id) {
        mostrarAlerta('Debes identificar o seleccionar un equipo antes de enviar el reporte.');
        return;
      }

      const radioTipo = dom.formReporte.querySelector('input[name="tipo_falla"]:checked');
      const tipoFalla = radioTipo ? radioTipo.value : '';
      if (!tipoFalla) {
        mostrarAlerta('Selecciona el tipo de falla detectado.');
        return;
      }

      const descripcion = dom.descripcion.value.trim().slice(0, 500);
      const reportadoEn = new Date().toISOString();

      dom.btnEnviar.disabled = true;
      M.util.etiquetaBoton(dom.btnEnviar, 'Enviando…');

      try {
        const res = await M.datos.enviarAviso({
          equipo_id: equipoSeleccionado.id,
          equipo: {
            id: equipoSeleccionado.id,
            identificador: equipoSeleccionado.identificador,
            nombre: equipoSeleccionado.nombre,
            ubicacion: equipoSeleccionado.ubicacion || equipoSeleccionado.area || ''
          },
          reportado_por_id: perfil.id,
          tipo_falla: tipoFalla,
          descripcion: descripcion,
          fotoArchivo: fotoArchivo,
          fotoDataUrl: fotoDataUrl,
          fotoNombre: fotoNombre,
          reportado_en: reportadoEn
        });

        mostrarConfirmacion(res, tipoFalla, reportadoEn);
      } catch (error) {
        mostrarAlerta(
          window.mantto && window.mantto.datos
            ? window.mantto.datos.traducirError(error)
            : 'No se pudo enviar el reporte. Inténtalo nuevamente.'
        );
        dom.btnEnviar.disabled = false;
        M.util.etiquetaBoton(dom.btnEnviar, 'Enviar reporte');
      }
    });

    window.addEventListener('online', actualizarRed);
    window.addEventListener('offline', actualizarRed);
  }

  async function arrancar() {
    perfil = await M.iniciar();
    if (!perfil) return;

    conectarEventos();
    inicializarDictadoSiDisponible();
    actualizarContador();
    actualizarRed();

    const sync = await M.datos.sincronizarEquipos();
    catalogoEquipos = sync.datos || [];

    const params = new URLSearchParams(window.location.search);
    const codigoParam = params.get('equipo') || params.get('codigo');

    if (codigoParam) {
      const busqueda = await M.datos.buscarEquipoPorCodigo(codigoParam);
      if (busqueda && busqueda.equipo) {
        fijarEquipo(busqueda.equipo, true);
      } else {
        mostrarAlerta('No se encontró el equipo «' + util.extraerIdentificadorQR(codigoParam) + '». Selecciónalo en la lista o escanea nuevamente.');
        fijarEquipo(null, false);
      }
    } else {
      fijarEquipo(null, false);
    }

    poblarSelectorEquipos();
  }

  document.addEventListener('DOMContentLoaded', function () {
    arrancar().catch(function (error) {
      mostrarAlerta(window.mantto.datos.traducirError(error));
    });
  });
})();
