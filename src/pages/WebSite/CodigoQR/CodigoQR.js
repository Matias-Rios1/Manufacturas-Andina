/**
 * CodigoQR.js
 * Página «Códigos QR» conectada a Supabase (HU-9.1 · CA-9.1-3, CA-9.1-4, CA-9.1-5).
 *
 * - Genera un código QR real (ISO/IEC 18004, modo byte, nivel M, zona silenciosa de 4 módulos)
 *   para cada equipo registrado en Supabase, sin dependencias externas.
 * - Soporta filtros por ubicación y estado de impresión, selección por lotes, búsqueda (?buscar=)
 *   y exportación/impresión en formatos A6 y A4 (4 etiquetas por hoja).
 */
(function () {
  'use strict';

  const ui = window.mantto.ui;
  const datos = window.mantto.datos;
  const esc = ui.esc;
  const normalizar = ui.normalizar;

  /* --------------------------- Generador de códigos QR --------------------------- */

  // Por versión: [bloques, bytes de datos por bloque, bytes de corrección por bloque].
  const QR_BLOQUES = {
    1: [1, 16, 10],
    2: [1, 28, 16],
    3: [1, 44, 26],
    4: [2, 32, 18],
    5: [2, 43, 24],
    6: [4, 27, 16]
  };
  const QR_ALINEACION = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34]
  };

  // Aritmética de Galois GF(256) con polinomio primitivo 0x11D.
  const GF_EXP = new Array(512);
  const GF_LOG = new Array(256);
  (function inicializarGalois() {
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) {
        x ^= 0x11D;
      }
    }
    for (let i = 255; i < 512; i += 1) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  })();

  function gfMultiplicar(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function restoReedSolomon(datosBytes, cantidadEc) {
    let generador = [1];
    for (let i = 0; i < cantidadEc; i += 1) {
      const siguiente = new Array(generador.length + 1).fill(0);
      for (let j = 0; j < generador.length; j += 1) {
        siguiente[j] ^= generador[j];
        siguiente[j + 1] ^= gfMultiplicar(generador[j], GF_EXP[i]);
      }
      generador = siguiente;
    }
    const resto = new Array(cantidadEc).fill(0);
    datosBytes.forEach(function (byte) {
      const factor = byte ^ resto.shift();
      resto.push(0);
      for (let i = 0; i < cantidadEc; i += 1) {
        resto[i] ^= gfMultiplicar(generador[i + 1], factor);
      }
    });
    return resto;
  }

  function crearMatrizQR(texto) {
    const bytes = Array.from(new TextEncoder().encode(texto));

    let version = 0;
    for (let v = 1; v <= 6; v += 1) {
      const info = QR_BLOQUES[v];
      if (bytes.length <= info[0] * info[1] - 2) {
        version = v;
        break;
      }
    }
    if (!version) return null;

    const bloques = QR_BLOQUES[version][0];
    const datosPorBloque = QR_BLOQUES[version][1];
    const ecPorBloque = QR_BLOQUES[version][2];
    const totalDatos = bloques * datosPorBloque;

    // 1. Codificación en bits: modo byte (0100), longitud, datos, terminador y relleno.
    const bits = [];
    function agregarBits(valor, largo) {
      for (let i = largo - 1; i >= 0; i -= 1) {
        bits.push((valor >>> i) & 1);
      }
    }
    agregarBits(4, 4);
    agregarBits(bytes.length, 8);
    bytes.forEach(function (byte) { agregarBits(byte, 8); });
    agregarBits(0, Math.min(4, totalDatos * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const codigos = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j += 1) {
        byte = (byte << 1) | bits[i + j];
      }
      codigos.push(byte);
    }
    for (let relleno = 0xEC; codigos.length < totalDatos; relleno ^= 0xEC ^ 0x11) {
      codigos.push(relleno);
    }

    // 2. Bloques Reed-Solomon entrelazados.
    const bloquesDatos = [];
    const bloquesEc = [];
    for (let b = 0; b < bloques; b += 1) {
      const bloqueDatos = codigos.slice(b * datosPorBloque, (b + 1) * datosPorBloque);
      bloquesDatos.push(bloqueDatos);
      bloquesEc.push(restoReedSolomon(bloqueDatos, ecPorBloque));
    }
    const mensaje = [];
    for (let i = 0; i < datosPorBloque; i += 1) {
      bloquesDatos.forEach(function (bloque) { mensaje.push(bloque[i]); });
    }
    for (let i = 0; i < ecPorBloque; i += 1) {
      bloquesEc.forEach(function (bloque) { mensaje.push(bloque[i]); });
    }

    // 3. Patrones funcionales fijos.
    const tamano = 17 + 4 * version;
    const modulos = [];
    const fijo = [];
    for (let y = 0; y < tamano; y += 1) {
      modulos.push(new Array(tamano).fill(false));
      fijo.push(new Array(tamano).fill(false));
    }
    function fijar(x, y, oscuro) {
      modulos[y][x] = oscuro;
      fijo[y][x] = true;
    }
    function dibujarBuscador(cx, cy) {
      for (let dy = -4; dy <= 4; dy += 1) {
        for (let dx = -4; dx <= 4; dx += 1) {
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && x < tamano && y >= 0 && y < tamano) {
            const distancia = Math.max(Math.abs(dx), Math.abs(dy));
            fijar(x, y, distancia !== 2 && distancia !== 4);
          }
        }
      }
    }
    for (let i = 0; i < tamano; i += 1) {
      fijar(6, i, i % 2 === 0);
      fijar(i, 6, i % 2 === 0);
    }
    dibujarBuscador(3, 3);
    dibujarBuscador(tamano - 4, 3);
    dibujarBuscador(3, tamano - 4);

    const posiciones = QR_ALINEACION[version];
    posiciones.forEach(function (py, i) {
      posiciones.forEach(function (px, j) {
        const enEsquina = (i === 0 && j === 0) ||
          (i === 0 && j === posiciones.length - 1) ||
          (i === posiciones.length - 1 && j === 0);
        if (enEsquina) return;
        for (let dy = -2; dy <= 2; dy += 1) {
          for (let dx = -2; dx <= 2; dx += 1) {
            fijar(px + dx, py + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
          }
        }
      });
    });

    function dibujarFormato(mascara) {
      const datosFormato = mascara; // Nivel M: 00
      let resto = datosFormato;
      for (let i = 0; i < 10; i += 1) {
        resto = (resto << 1) ^ ((resto >>> 9) * 0x537);
      }
      const formato = ((datosFormato << 10) | resto) ^ 0x5412;
      function bit(i) { return ((formato >>> i) & 1) !== 0; }
      for (let i = 0; i <= 5; i += 1) fijar(8, i, bit(i));
      fijar(8, 7, bit(6));
      fijar(8, 8, bit(7));
      fijar(7, 8, bit(8));
      for (let i = 9; i < 15; i += 1) fijar(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i += 1) fijar(tamano - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i += 1) fijar(8, tamano - 15 + i, bit(i));
      fijar(8, tamano - 8, true);
    }
    dibujarFormato(0);

    // 4. Colocación de datos en zigzag.
    let indice = 0;
    for (let derecha = tamano - 1; derecha >= 1; derecha -= 2) {
      if (derecha === 6) derecha = 5;
      for (let vertical = 0; vertical < tamano; vertical += 1) {
        for (let j = 0; j < 2; j += 1) {
          const x = derecha - j;
          const haciaArriba = ((derecha + 1) & 2) === 0;
          const y = haciaArriba ? tamano - 1 - vertical : vertical;
          if (!fijo[y][x] && indice < mensaje.length * 8) {
            modulos[y][x] = ((mensaje[indice >>> 3] >>> (7 - (indice & 7))) & 1) !== 0;
            indice += 1;
          }
        }
      }
    }

    // 5. Selección de máscara óptima.
    function invierte(mascara, x, y) {
      switch (mascara) {
        case 0: return (x + y) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (x + y) % 3 === 0;
        case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
        case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
        case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
        default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
      }
    }
    function aplicarMascara(mascara) {
      for (let y = 0; y < tamano; y += 1) {
        for (let x = 0; x < tamano; x += 1) {
          if (!fijo[y][x] && invierte(mascara, x, y)) {
            modulos[y][x] = !modulos[y][x];
          }
        }
      }
    }
    function penalizacion() {
      let total = 0;
      function evaluarLinea(valor) {
        let racha = 1;
        for (let i = 1; i < tamano; i += 1) {
          if (valor(i) === valor(i - 1)) {
            racha += 1;
            if (racha === 5) total += 3;
            else if (racha > 5) total += 1;
          } else {
            racha = 1;
          }
        }
        const patron = [true, false, true, true, true, false, true];
        for (let i = 0; i + 7 <= tamano; i += 1) {
          if (patron.every(function (p, k) { return valor(i + k) === p; })) {
            const claroAntes = i >= 4 && [1, 2, 3, 4].every(function (k) { return !valor(i - k); });
            const claroDespues = i + 11 <= tamano && [7, 8, 9, 10].every(function (k) { return !valor(i + k); });
            if (claroAntes || claroDespues) total += 40;
          }
        }
      }
      for (let y = 0; y < tamano; y += 1) evaluarLinea(function (i) { return modulos[y][i]; });
      for (let x = 0; x < tamano; x += 1) evaluarLinea(function (i) { return modulos[i][x]; });
      for (let y = 0; y < tamano - 1; y += 1) {
        for (let x = 0; x < tamano - 1; x += 1) {
          const c = modulos[y][x];
          if (c === modulos[y][x + 1] && c === modulos[y + 1][x] && c === modulos[y + 1][x + 1]) {
            total += 3;
          }
        }
      }
      let oscuros = 0;
      modulos.forEach(function (fila) {
        fila.forEach(function (m) { if (m) oscuros += 1; });
      });
      const porcentaje = (oscuros * 100) / (tamano * tamano);
      total += Math.floor(Math.abs(porcentaje - 50) / 5) * 10;
      return total;
    }

    let mejorMascara = 0;
    let mejorPuntaje = Infinity;
    for (let m = 0; m < 8; m += 1) {
      aplicarMascara(m);
      dibujarFormato(m);
      const puntaje = penalizacion();
      if (puntaje < mejorPuntaje) {
        mejorPuntaje = puntaje;
        mejorMascara = m;
      }
      aplicarMascara(m);
    }
    aplicarMascara(mejorMascara);
    dibujarFormato(mejorMascara);
    return modulos;
  }

  // SVG vectorial con zona silenciosa de 4 módulos (ISO/IEC 18004) para lectura industrial.
  function svgQR(texto) {
    const matriz = crearMatrizQR(texto);
    if (!matriz) {
      return '<span class="mt-vacio">Código QR no disponible</span>';
    }
    const margen = 4;
    const lado = matriz.length + margen * 2;
    let trazo = '';
    matriz.forEach(function (fila, y) {
      fila.forEach(function (oscuro, x) {
        if (oscuro) {
          trazo += 'M' + (x + margen) + ' ' + (y + margen) + 'h1v1h-1z';
        }
      });
    });
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + lado + ' ' + lado + '" ' +
      'shape-rendering="crispEdges" role="img" aria-label="Código QR de ' + esc(texto) + '">' +
      '<rect width="' + lado + '" height="' + lado + '" fill="#FFFFFF"/>' +
      '<path d="' + trazo + '" fill="#142C32"/></svg>';
  }

  /* --------------------------------- Estado --------------------------------- */

  const TAMANO_PAGINA = 6;
  const FORMATOS = {
    a6: { texto: 'A6 · 105 × 148 mm', porHoja: 1, pagina: '105mm 148mm' },
    a4: { texto: 'A4 · 4 etiquetas A6', porHoja: 4, pagina: 'A4' }
  };
  const AVISO_PDF = 'En el cuadro de impresión elige «Guardar como PDF» y escala al 100 %.';

  let etiquetas = [];
  let filtroImpresion = 'todas';
  let paginaActual = 1;
  let activa = null;
  let ultimaImpresion = [];
  let pendientesConfirmar = [];
  const marcadas = new Set();
  const cacheQR = {};

  const el = {
    selectEquipos: document.getElementById('filtro-equipos'),
    selectFormato: document.getElementById('formato-descarga'),
    grid: document.getElementById('grid-etiquetas'),
    resumen: document.getElementById('resumen-etiquetas'),
    paginacion: document.getElementById('paginacion-etiquetas'),
    vistaPrevia: document.getElementById('area-vista-previa'),
    chipFormato: document.getElementById('chip-formato'),
    textoDescargar: document.getElementById('texto-descargar'),
    btnDescargarTodos: document.getElementById('btn-descargar-todos'),
    btnLimpiarSeleccion: document.getElementById('btn-limpiar-seleccion'),
    btnDescargarPdf: document.getElementById('btn-descargar-pdf'),
    btnImprimir: document.getElementById('btn-imprimir'),
    zonaImpresion: document.getElementById('zona-impresion'),
    estiloPagina: document.getElementById('estilo-pagina'),
    dlgImpresion: document.getElementById('dlg-impresion'),
    dlgImpresionTexto: document.getElementById('dlg-impresion-texto'),
    btnImpresionCancelar: document.getElementById('btn-impresion-cancelar'),
    btnImpresionConfirmar: document.getElementById('btn-impresion-confirmar')
  };

  async function cargarEtiquetas() {
    const filas = await datos.listarEquipos({});
    etiquetas = filas.map(function (f) {
      return {
        uuid: f.id,
        id: f.identificador,
        nombre: f.nombre,
        ubicacion: f.ubicacion || 'Sin ubicación',
        codigoQr: f.codigo_qr || ('MANTTO:' + f.identificador),
        impresa: Boolean(f.qr_impreso_en)
      };
    });
    if (!etiquetaPorId(activa)) {
      activa = etiquetas.length ? etiquetas[0].id : null;
    }
    Array.from(marcadas).forEach(function (id) {
      if (!etiquetaPorId(id)) marcadas.delete(id);
    });
  }

  /* ------------------------------ Renderizado ------------------------------ */

  function qrDe(etiqueta) {
    if (!cacheQR[etiqueta.codigoQr]) {
      cacheQR[etiqueta.codigoQr] = svgQR(etiqueta.codigoQr);
    }
    return cacheQR[etiqueta.codigoQr];
  }

  function etiquetaHtml(etiqueta) {
    return '<div class="etiqueta">' +
      '<div class="etiqueta-cabecera">' +
        '<span class="etiqueta-marca">MANTTO</span>' +
        '<span class="etiqueta-planta">' + esc(ui.config.PLANTA.toUpperCase()) + '</span>' +
      '</div>' +
      '<div class="etiqueta-qr">' + qrDe(etiqueta) + '</div>' +
      '<div class="etiqueta-datos">' +
        '<strong>' + esc(etiqueta.nombre) + '</strong>' +
        '<span>' + esc(etiqueta.id + ' · ' + etiqueta.ubicacion) + '</span>' +
        '<small>Escanea para consultar la ficha del equipo</small>' +
      '</div></div>';
  }

  function etiquetaPorId(id) {
    return etiquetas.find(function (e) { return e.id === id; });
  }

  function etiquetasFiltradas() {
    const ubicacion = el.selectEquipos.value;
    return etiquetas.filter(function (e) {
      return (!ubicacion || e.ubicacion === ubicacion) &&
        (filtroImpresion === 'todas' || !e.impresa);
    });
  }

  function etiquetasADescargar() {
    if (marcadas.size > 0) {
      return etiquetas.filter(function (e) { return marcadas.has(e.id); });
    }
    return etiquetasFiltradas();
  }

  function establecerFiltroImpresion(nuevoFiltro) {
    filtroImpresion = nuevoFiltro;
    document.querySelectorAll('.chip-filtro').forEach(function (chip) {
      const esActivo = chip.dataset.filtro === nuevoFiltro;
      chip.classList.toggle('active', esActivo);
      chip.setAttribute('aria-pressed', esActivo ? 'true' : 'false');
    });
  }

  function cardHtml(etiqueta) {
    const esActiva = etiqueta.id === activa;
    return '<article class="etiqueta-card' + (esActiva ? ' activa' : '') + '" data-id="' + esc(etiqueta.id) + '" tabindex="0"' +
      (esActiva ? ' aria-current="true"' : '') + '>' +
      '<div class="card-superior">' +
        '<label class="card-seleccion">' +
          '<input type="checkbox" data-accion="marcar"' + (marcadas.has(etiqueta.id) ? ' checked' : '') +
          ' aria-label="Marcar la etiqueta de ' + esc(etiqueta.nombre) + '">' +
        '</label>' +
        '<span class="pill-impresion ' + (etiqueta.impresa ? 'impresa">Impresa' : 'pendiente">Pendiente') + '</span>' +
      '</div>' +
      '<div class="qr-mini">' + qrDe(etiqueta) + '</div>' +
      '<h4 class="card-nombre">' + esc(etiqueta.nombre) + '</h4>' +
      '<div class="card-datos"><span>' + esc(etiqueta.id) + '</span><span>' + esc(etiqueta.ubicacion) + '</span></div>' +
      '<div class="card-pie"><strong>MANTTO</strong><span>' + esc(ui.config.PLANTA) + '</span></div>' +
    '</article>';
  }

  function dibujarGrid() {
    const filtradas = etiquetasFiltradas();
    const totalPaginas = Math.max(1, Math.ceil(filtradas.length / TAMANO_PAGINA));
    paginaActual = Math.min(paginaActual, totalPaginas);
    const visibles = filtradas.slice((paginaActual - 1) * TAMANO_PAGINA, paginaActual * TAMANO_PAGINA);

    el.grid.innerHTML = visibles.length
      ? visibles.map(cardHtml).join('')
      : '<p class="sin-etiquetas">' + (etiquetas.length ? 'No hay etiquetas con los filtros aplicados.' : 'Aún no hay equipos registrados.') + '</p>';

    el.resumen.textContent = 'Mostrando ' + visibles.length + ' de ' + filtradas.length + ' etiquetas';
    ui.paginacion(el.paginacion, paginaActual, totalPaginas, function (pagina) {
      paginaActual = pagina;
      dibujarGrid();
    });
    actualizarTextoDescarga();
  }

  function actualizarTextoDescarga() {
    const lista = etiquetasADescargar();
    const cantidad = lista.length;
    if (marcadas.size > 0) {
      el.textoDescargar.textContent = 'Descargar ' + cantidad + (cantidad === 1 ? ' marcada' : ' marcadas');
      el.btnLimpiarSeleccion.hidden = false;
    } else {
      el.textoDescargar.textContent = 'Descargar ' + cantidad + (cantidad === 1 ? ' código' : ' códigos');
      el.btnLimpiarSeleccion.hidden = true;
    }
    el.btnDescargarTodos.disabled = cantidad === 0;
    const sinActiva = !etiquetaPorId(activa);
    el.btnDescargarPdf.disabled = sinActiva;
    el.btnImprimir.disabled = sinActiva;
  }

  function actualizarContadores() {
    const impresas = etiquetas.filter(function (e) { return e.impresa; }).length;
    const pendientes = etiquetas.length - impresas;
    document.getElementById('n-impresas').textContent = impresas;
    document.getElementById('n-pendientes').textContent = pendientes;
    document.getElementById('contador-todas').textContent = etiquetas.length;
    document.getElementById('contador-pendientes').textContent = pendientes;
    document.getElementById('chip-total').textContent = etiquetas.length + (etiquetas.length === 1 ? ' código' : ' códigos');

    const valorPrevio = el.selectEquipos.value;
    const ubicaciones = Array.from(new Set(etiquetas.map(function (e) { return e.ubicacion; }))).sort();
    el.selectEquipos.innerHTML = '<option value="">Todos los equipos (' + etiquetas.length + ')</option>' +
      ubicaciones.map(function (u) {
        const cantidad = etiquetas.filter(function (e) { return e.ubicacion === u; }).length;
        return '<option value="' + esc(u) + '">' + esc(u) + ' (' + cantidad + ')</option>';
      }).join('');
    el.selectEquipos.value = ubicaciones.includes(valorPrevio) ? valorPrevio : '';
  }

  function dibujarVistaPrevia() {
    const etiqueta = etiquetaPorId(activa);
    el.vistaPrevia.innerHTML = etiqueta
      ? etiquetaHtml(etiqueta)
      : '<p class="mt-vacio">No hay equipos registrados.</p>';
    el.chipFormato.textContent = FORMATOS[el.selectFormato.value].texto;
    actualizarTextoDescarga();
  }

  function seleccionarEtiqueta(id) {
    activa = id;
    dibujarVistaPrevia();
    document.querySelectorAll('.etiqueta-card').forEach(function (card) {
      const esActiva = card.dataset.id === id;
      card.classList.toggle('activa', esActiva);
      if (esActiva) {
        card.setAttribute('aria-current', 'true');
      } else {
        card.removeAttribute('aria-current');
      }
    });
  }

  /* -------------------------- Impresión y descarga -------------------------- */

  function imprimirEtiquetas(lista, mensaje) {
    if (!lista.length) return;
    const formato = el.selectFormato.value;
    const porHoja = FORMATOS[formato].porHoja;
    let html = '';
    for (let i = 0; i < lista.length; i += porHoja) {
      html += '<div class="hoja hoja-' + formato + '">' +
        lista.slice(i, i + porHoja).map(etiquetaHtml).join('') +
        '</div>';
    }
    ultimaImpresion = lista;
    el.zonaImpresion.innerHTML = html;
    el.estiloPagina.textContent = '@page { size: ' + FORMATOS[formato].pagina + '; margin: 0; }';
    document.body.classList.add('imprimiendo');
    if (mensaje) ui.aviso(mensaje);
    setTimeout(function () { window.print(); }, 250);
  }

  function terminarImpresion() {
    document.body.classList.remove('imprimiendo');
    el.zonaImpresion.innerHTML = '';
    const lista = ultimaImpresion.filter(function (e) { return !e.impresa; });
    ultimaImpresion = [];
    if (!lista.length) return;

    pendientesConfirmar = lista;
    el.dlgImpresionTexto.textContent = lista.length === 1
      ? '¿Confirmas que se imprimió o guardó la etiqueta de ' + lista[0].id + ' (' + lista[0].nombre + ')? Se marcará como impresa.'
      : '¿Confirmas que se imprimieron o guardaron las ' + lista.length + ' etiquetas pendientes? Se marcarán como impresas.';
    el.dlgImpresion.showModal();
  }

  async function confirmarImpresion() {
    if (!pendientesConfirmar.length) {
      el.dlgImpresion.close();
      return;
    }
    const lista = pendientesConfirmar.slice();
    el.btnImpresionConfirmar.disabled = true;
    try {
      await datos.marcarQrImpreso(lista.map(function (e) { return e.uuid; }));
      pendientesConfirmar = [];
      el.dlgImpresion.close();
      await refrescar();
      ui.aviso(lista.length === 1
        ? 'Etiqueta marcada como impresa.'
        : lista.length + ' etiquetas marcadas como impresas.');
    } catch (error) {
      ui.aviso('No se pudo registrar la impresión: ' + ui.mensajeError(error));
    } finally {
      el.btnImpresionConfirmar.disabled = false;
    }
  }

  /* ------------------------------- Eventos ------------------------------- */

  function conectarEventos() {
    el.grid.addEventListener('click', function (evento) {
      const card = evento.target.closest('.etiqueta-card');
      if (!card) return;
      if (evento.target.closest('.card-seleccion')) {
        if (evento.target.matches('input')) {
          if (evento.target.checked) marcadas.add(card.dataset.id);
          else marcadas.delete(card.dataset.id);
          actualizarTextoDescarga();
        }
        return;
      }
      seleccionarEtiqueta(card.dataset.id);
    });

    el.grid.addEventListener('keydown', function (evento) {
      const card = evento.target.closest('.etiqueta-card');
      if (card && evento.target === card && (evento.key === 'Enter' || evento.key === ' ')) {
        evento.preventDefault();
        seleccionarEtiqueta(card.dataset.id);
      }
    });

    document.querySelectorAll('.chip-filtro').forEach(function (chip) {
      chip.addEventListener('click', function () {
        establecerFiltroImpresion(chip.dataset.filtro);
        paginaActual = 1;
        dibujarGrid();
      });
    });

    el.selectEquipos.addEventListener('change', function () {
      paginaActual = 1;
      dibujarGrid();
    });
    el.selectFormato.addEventListener('change', dibujarVistaPrevia);

    el.btnLimpiarSeleccion.addEventListener('click', function () {
      marcadas.clear();
      dibujarGrid();
    });

    el.btnDescargarTodos.addEventListener('click', function () {
      imprimirEtiquetas(etiquetasADescargar(), AVISO_PDF);
    });
    el.btnDescargarPdf.addEventListener('click', function () {
      const e = etiquetaPorId(activa);
      if (e) imprimirEtiquetas([e], AVISO_PDF);
    });
    el.btnImprimir.addEventListener('click', function () {
      const e = etiquetaPorId(activa);
      if (e) imprimirEtiquetas([e]);
    });

    el.btnImpresionCancelar.addEventListener('click', function () {
      pendientesConfirmar = [];
      el.dlgImpresion.close();
    });
    el.btnImpresionConfirmar.addEventListener('click', confirmarImpresion);
    window.addEventListener('afterprint', terminarImpresion);
  }

  function abrirEtiquetaBuscada(texto) {
    const consulta = normalizar(texto);
    const indice = etiquetas.findIndex(function (e) {
      return normalizar(e.id) === consulta ||
        normalizar(e.codigoQr) === consulta ||
        normalizar(e.nombre).includes(consulta);
    });
    if (indice === -1) {
      ui.aviso('No se encontró una etiqueta para «' + texto + '».');
      return;
    }
    establecerFiltroImpresion('todas');
    el.selectEquipos.value = '';
    paginaActual = Math.floor(indice / TAMANO_PAGINA) + 1;
    activa = etiquetas[indice].id;
  }

  function dibujarTodo() {
    actualizarContadores();
    dibujarGrid();
    dibujarVistaPrevia();
  }

  async function refrescar() {
    await cargarEtiquetas();
    dibujarTodo();
  }

  ui.iniciar(async function () {
    ui.mostrarHoraActual();
    await cargarEtiquetas();
    actualizarContadores();

    const recibida = ui.parametro('buscar');
    if (recibida) abrirEtiquetaBuscada(recibida);

    conectarEventos();
    ui.conectarBusquedaGlobal(function (texto) {
      abrirEtiquetaBuscada(texto);
      dibujarGrid();
      dibujarVistaPrevia();
    });

    dibujarGrid();
    dibujarVistaPrevia();
  }, ['supervisor', 'admin'], 'codigos qr');
})();