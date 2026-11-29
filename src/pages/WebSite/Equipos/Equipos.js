/**
 * Equipos.js
 * Página «Equipos» conectada a Supabase.
 *
 * - Tabla: lista los equipos reales y filtra por estado, ubicación y texto (también con ?buscar=...).
 * - Panel lateral: edita un equipo o registra uno nuevo. La base de datos genera el código QR
 *   y rechaza cambios del identificador (disparador preparar_equipo).
 * - Importar planilla: lee un CSV, muestra filas válidas y con observaciones, y confirma la carga.
 * - Ícono QR de cada fila: abre la etiqueta del equipo en Códigos QR.
 */
(function () {
  'use strict';

  const ui = window.mantto.ui;
  const datos = window.mantto.datos;
  const esc = ui.esc;
  const normalizar = ui.normalizar;

  const ESTADOS = { operativo: 'Operativo', en_mantenimiento: 'En mantenimiento', fuera_de_servicio: 'Fuera de servicio' };
  const CRITICIDAD = { alta: 'Alta', media: 'Media', baja: 'Baja' };
  const TAMANO_PAGINA = 8;
  const ICONO_QR = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" stroke="#142C32"><path d="M11.25 10.5V15.75H15.75V12.75H13.5M2.25 2.25H7.5V7.5H2.25V2.25ZM10.5 2.25H15.75V7.5H10.5V2.25ZM2.25 10.5H7.5V15.75H2.25V10.5Z"/></svg>';

  let equipos = [];
  let filtroEstado = 'todos';
  let paginaActual = 1;
  let seleccionado = null;   // identificador del equipo abierto en el panel
  let modoPanel = 'editar';  // 'editar' o 'nuevo'
  let importacionPendiente = [];

  const el = {
    layout: document.getElementById('equipos-layout'),
    cuerpo: document.getElementById('cuerpo-equipos'),
    busqueda: document.getElementById('buscar-equipo'),
    ubicacion: document.getElementById('filtro-ubicacion'),
    resumen: document.getElementById('resumen-equipos'),
    paginacion: document.getElementById('paginacion-equipos'),
    panel: document.getElementById('panel-equipo'),
    titulo: document.getElementById('panel-titulo'),
    subtitulo: document.getElementById('panel-subtitulo'),
    formulario: document.getElementById('formulario-equipo'),
    chipId: document.getElementById('chip-id'),
    ultimaEdicion: document.getElementById('ultima-edicion'),
    grupoId: document.getElementById('grupo-id'),
    campoId: document.getElementById('campo-id'),
    nombre: document.getElementById('campo-nombre'),
    campoUbicacion: document.getElementById('campo-ubicacion'),
    listaUbicaciones: document.getElementById('lista-ubicaciones'),
    criticidad: document.getElementById('campo-criticidad'),
    marca: document.getElementById('campo-marca'),
    modelo: document.getElementById('campo-modelo'),
    estado: document.getElementById('campo-estado'),
    error: document.getElementById('panel-error'),
    guardar: document.getElementById('guardar-panel'),
    dialogo: document.getElementById('dialogo-importacion'),
    archivo: document.getElementById('archivo-planilla')
  };

  // Navegación del menú lateral: marca la sección activa y navega entre páginas.
  const RUTAS = {
    'dashboard': '../Dashboard/Dashboard.html',
    'equipos': '../Equipos/Equipos.html',
    'ordenes de trabajo': '../OrdenTrabajo/OrdenTrabajo.html',
    'inventario': '../Inventario/Inventario.html',
    'codigos qr': '../CodigoQR/CodigoQR.html',
    'reportes': '../ReportesAnaliticos/ReportesAnaliticos.html',
    'configuracion': '../ConfUsers/ConfUsers.html',
    'centro de ayuda': '../CentroAyuda/CentroAyuda.html'
  };

  function conectarMenuLateral() {
    document.querySelectorAll('.nav-item').forEach(function (enlace) {
      const seccion = ui.normalizar(enlace.textContent.replace(/[^\p{L}\s]/gu, ''));
      if (seccion === 'codigos qr') {
        enlace.classList.add('active');
        enlace.setAttribute('aria-current', 'page');
      }
      enlace.addEventListener('click', function (evento) {
        evento.preventDefault();
        if (RUTAS[seccion] && seccion !== 'codigos qr') window.location.href = RUTAS[seccion];
      });
    });
  }

  /* ------------------------------- Carga de datos ------------------------------- */

  // Convierte una fila de la base de datos al formato que usan la tabla y el panel.
  function adaptar(fila) {
    const editado = fila.actualizado_en && fila.creado_en &&
      new Date(fila.actualizado_en) - new Date(fila.creado_en) > 1000 ? fila.actualizado_en : null;
    return {
      uuid: fila.id,
      id: fila.identificador,
      nombre: fila.nombre,
      ubicacion: fila.ubicacion || 'Sin ubicación',
      marca: fila.marca || '',
      modelo: fila.modelo || '',
      criticidad: fila.criticidad || 'media',
      estado: fila.estado,
      editado: editado
    };
  }

  async function cargarEquipos() {
    equipos = (await datos.listarEquipos()).map(adaptar);
  }

  function conteos() {
    const c = { total: equipos.length, operativo: 0, en_mantenimiento: 0, fuera_de_servicio: 0 };
    equipos.forEach(function (e) { if (c[e.estado] != null) c[e.estado] += 1; });
    return c;
  }

  function buscarEquipo(id) {
    return equipos.find(function (e) { return e.id === id; });
  }

  // Ubicaciones reales: alimentan el filtro y las sugerencias del campo Ubicación.
  function llenarUbicaciones() {
    const lista = Array.from(new Set(equipos.map(function (e) { return e.ubicacion; }))).sort();
    const valor = el.ubicacion.value;
    el.ubicacion.innerHTML = '<option value="">Todas las ubicaciones</option>' +
      lista.map(function (u) { return '<option>' + esc(u) + '</option>'; }).join('');
    el.ubicacion.value = lista.indexOf(valor) === -1 ? '' : valor;
    el.listaUbicaciones.innerHTML = lista.filter(function (u) { return u !== 'Sin ubicación'; })
      .map(function (u) { return '<option value="' + esc(u) + '"></option>'; }).join('');
  }

  async function recargar() {
    await cargarEquipos();
    llenarUbicaciones();
    actualizarIndicadores();
  }

  /* ------------------------------- Indicadores ------------------------------- */

  function actualizarIndicadores() {
    const c = conteos();
    document.querySelector('[data-kpi="total"]').textContent = ui.dos(c.total);
    Object.keys(ESTADOS).forEach(function (estado) {
      document.querySelector('[data-kpi="' + estado + '"]').textContent = ui.dos(c[estado]);
      document.querySelector('[data-kpi-desc="' + estado + '"]').textContent = ui.porcentaje(c[estado], c.total, 1) + ' del total';
      document.querySelector('[data-contador="' + estado + '"]').textContent = c[estado];
    });
    document.querySelector('[data-contador="todos"]').textContent = c.total;
  }

  /* -------------------------------- Tabla -------------------------------- */

  function equiposFiltrados() {
    const consulta = normalizar(el.busqueda.value);
    const ubicacion = el.ubicacion.value;
    return equipos.filter(function (e) {
      if (filtroEstado !== 'todos' && e.estado !== filtroEstado) return false;
      if (ubicacion && e.ubicacion !== ubicacion) return false;
      if (!consulta) return true;
      return normalizar([e.id, e.nombre, e.ubicacion, e.marca, e.modelo].join(' ')).includes(consulta);
    });
  }

  function filaHtml(e) {
    return '<tr class="fila-equipo' + (e.id === seleccionado ? ' seleccionada' : '') + '" data-id="' + esc(e.id) + '" tabindex="0">' +
      '<td><div class="equipo-nombre">' + esc(e.nombre) + '</div><div class="equipo-id">' + esc(e.id) + '</div></td>' +
      '<td>' + esc(e.ubicacion) + '</td>' +
      '<td><div class="marca">' + esc(e.marca || '—') + '</div><div class="modelo">' + esc(e.modelo || '—') + '</div></td>' +
      '<td><span class="pill pill-crit-' + esc(e.criticidad) + '">' + esc(CRITICIDAD[e.criticidad] || e.criticidad) + '</span></td>' +
      '<td><span class="pill pill-estado-' + esc(e.estado) + '">' + esc(ESTADOS[e.estado] || e.estado) + '</span></td>' +
      '<td><button type="button" class="btn-qr" data-accion="qr" aria-label="Ver código QR de ' + esc(e.id) + '" title="Ver código QR">' + ICONO_QR + '</button></td>' +
      '<td><button type="button" class="btn-link" data-accion="editar">Editar</button></td>' +
      '</tr>';
  }

  function dibujarTabla() {
    const filtrados = equiposFiltrados();
    const totalPaginas = Math.max(1, Math.ceil(filtrados.length / TAMANO_PAGINA));
    paginaActual = Math.min(paginaActual, totalPaginas);
    const visibles = filtrados.slice((paginaActual - 1) * TAMANO_PAGINA, paginaActual * TAMANO_PAGINA);

    el.cuerpo.innerHTML = visibles.length
      ? visibles.map(filaHtml).join('')
      : '<tr><td class="estado-vacio" colspan="7">' +
        (equipos.length ? 'No se encontraron equipos con los filtros aplicados.' : 'Aún no hay equipos registrados.') + '</td></tr>';
    el.resumen.textContent = 'Mostrando ' + visibles.length + ' de ' + filtrados.length + ' equipos';
    ui.paginacion(el.paginacion, paginaActual, totalPaginas, function (pagina) {
      paginaActual = pagina;
      dibujarTabla();
    });
  }

  function conectarTabla() {
    el.cuerpo.addEventListener('click', function (evento) {
      const fila = evento.target.closest('.fila-equipo');
      if (!fila) return;
      if (evento.target.closest('[data-accion="qr"]')) {
        window.location.href = '../CodigoQR/CodigoQR.html?buscar=' + encodeURIComponent(fila.dataset.id);
        return;
      }
      abrirPanel('editar', buscarEquipo(fila.dataset.id));
    });
    el.cuerpo.addEventListener('keydown', function (evento) {
      const fila = evento.target.closest('.fila-equipo');
      if (fila && evento.target === fila && evento.key === 'Enter') abrirPanel('editar', buscarEquipo(fila.dataset.id));
    });

    document.querySelectorAll('.status-tabs .tab').forEach(function (pestana) {
      pestana.addEventListener('click', function () {
        filtroEstado = pestana.dataset.estado;
        document.querySelectorAll('.status-tabs .tab').forEach(function (otra) {
          const activa = otra === pestana;
          otra.classList.toggle('active', activa);
          otra.setAttribute('aria-pressed', activa ? 'true' : 'false');
        });
        paginaActual = 1;
        dibujarTabla();
      });
    });

    el.busqueda.addEventListener('input', function () { paginaActual = 1; dibujarTabla(); });
    el.ubicacion.addEventListener('change', function () { paginaActual = 1; dibujarTabla(); });
  }

  /* --------------------------- Panel de edición --------------------------- */

  function mostrarError(mensaje) {
    el.error.textContent = mensaje;
    el.error.hidden = !mensaje;
    el.campoId.removeAttribute('aria-invalid');
    el.nombre.removeAttribute('aria-invalid');
  }

  function siguienteIdentificador() {
    let max = 0;
    equipos.forEach(function (e) {
      const m = /^EQ-(\d+)$/.exec(e.id);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    });
    return 'EQ-' + String(max + 1).padStart(3, '0');
  }

  function llenarFormulario(e) {
    el.nombre.value = e.nombre;
    el.campoUbicacion.value = e.ubicacion === 'Sin ubicación' ? '' : e.ubicacion;
    el.criticidad.value = CRITICIDAD[e.criticidad] || 'Media';
    el.marca.value = e.marca || '';
    el.modelo.value = e.modelo || '';
    el.estado.value = e.estado;
  }

  function abrirPanel(modo, equipo, sinEnfocar) {
    modoPanel = modo;
    mostrarError('');
    el.panel.hidden = false;
    el.layout.classList.remove('sin-panel');

    if (modo === 'editar') {
      seleccionado = equipo.id;
      el.titulo.textContent = 'Editar equipo';
      el.subtitulo.textContent = 'Actualiza la ficha del activo seleccionado.';
      el.chipId.textContent = equipo.id;
      el.chipId.parentElement.hidden = false;
      el.ultimaEdicion.textContent = equipo.editado ? 'Última edición: ' + ui.fechaHora(equipo.editado) : 'Sin ediciones recientes';
      el.grupoId.hidden = true;
      el.guardar.textContent = 'Guardar';
      llenarFormulario(equipo);
    } else {
      seleccionado = null;
      el.titulo.textContent = 'Registrar equipo';
      el.subtitulo.textContent = 'Completa la ficha del activo. Al guardar se genera su código QR.';
      el.chipId.parentElement.hidden = true;
      el.grupoId.hidden = false;
      el.campoId.value = siguienteIdentificador();
      el.guardar.textContent = 'Registrar equipo';
      llenarFormulario({ nombre: '', ubicacion: '', criticidad: 'media', marca: '', modelo: '', estado: 'operativo' });
    }
    dibujarTabla();
    if (!sinEnfocar) (modo === 'nuevo' ? el.campoId : el.nombre).focus();
  }

  function cerrarPanel() {
    seleccionado = null;
    el.panel.hidden = true;
    el.layout.classList.add('sin-panel');
    mostrarError('');
    dibujarTabla();
  }

  async function guardarPanel(evento) {
    evento.preventDefault();
    const nombre = el.nombre.value.trim();
    if (!nombre) {
      mostrarError('Ingresa el nombre del equipo.');
      el.nombre.setAttribute('aria-invalid', 'true');
      el.nombre.focus();
      return;
    }

    const cambios = {
      nombre: nombre,
      ubicacion: el.campoUbicacion.value.trim() || null,
      marca: el.marca.value.trim() || null,
      modelo: el.modelo.value.trim() || null,
      criticidad: el.criticidad.value.toLowerCase(),
      estado: el.estado.value
    };

    el.guardar.disabled = true;
    try {
      if (modoPanel === 'nuevo') {
        const id = el.campoId.value.trim().toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9._-]*$/.test(id)) {
          mostrarError('El identificador solo puede tener letras, números, punto, guion y guion bajo.');
          el.campoId.setAttribute('aria-invalid', 'true');
          el.campoId.focus();
          return;
        }
        await datos.crearEquipo(Object.assign({ identificador: id }, cambios));
        await recargar();
        filtroEstado = 'todos';
        document.querySelectorAll('.status-tabs .tab').forEach(function (pestana) {
          const activa = pestana.dataset.estado === 'todos';
          pestana.classList.toggle('active', activa);
          pestana.setAttribute('aria-pressed', activa ? 'true' : 'false');
        });
        el.busqueda.value = '';
        el.ubicacion.value = '';
        paginaActual = 1;
        abrirPanel('editar', buscarEquipo(id));
        ui.aviso('Equipo ' + id + ' registrado. Su código QR ya está disponible en Códigos QR.');
        return;
      }

      const equipo = buscarEquipo(seleccionado);
      await datos.actualizarEquipo(equipo.uuid, cambios);
      await recargar();
      abrirPanel('editar', buscarEquipo(equipo.id));
      ui.aviso('Cambios guardados en ' + equipo.id + '. El identificador y el código QR no cambian.');
    } catch (error) {
      mostrarError(error && error.code === '23505'
        ? 'Ese identificador ya está registrado. Usa uno distinto.'
        : 'No se pudo guardar: ' + ui.mensajeError(error));
    } finally {
      el.guardar.disabled = false;
    }
  }

  function conectarPanel() {
    document.getElementById('btn-registrar').addEventListener('click', function () { abrirPanel('nuevo'); });
    document.getElementById('cerrar-panel').addEventListener('click', cerrarPanel);
    document.getElementById('cancelar-panel').addEventListener('click', function () {
      if (modoPanel === 'editar' && seleccionado) {
        abrirPanel('editar', buscarEquipo(seleccionado));
      } else {
        cerrarPanel();
      }
    });
    el.formulario.addEventListener('submit', guardarPanel);
    el.panel.addEventListener('keydown', function (evento) {
      if (evento.key === 'Escape') cerrarPanel();
    });
  }

  /* ------------------------- Importación de planillas ------------------------- */

  // Lee un CSV separado por comas o punto y coma (admite comillas).
  function leerCsv(texto) {
    const limpio = texto.replace(/^\uFEFF/, '');
    const primeraLinea = limpio.split(/\r?\n/, 1)[0];
    const delimitador = (primeraLinea.match(/;/g) || []).length > (primeraLinea.match(/,/g) || []).length ? ';' : ',';
    const filas = [];
    let fila = [];
    let celda = '';
    let entreComillas = false;
    for (let i = 0; i < limpio.length; i += 1) {
      const c = limpio[i];
      if (entreComillas) {
        if (c === '"' && limpio[i + 1] === '"') {
          celda += '"';
          i += 1;
        } else if (c === '"') {
          entreComillas = false;
        } else {
          celda += c;
        }
      } else if (c === '"') {
        entreComillas = true;
      } else if (c === delimitador) {
        fila.push(celda);
        celda = '';
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && limpio[i + 1] === '\n') i += 1;
        fila.push(celda);
        filas.push(fila);
        fila = [];
        celda = '';
      } else {
        celda += c;
      }
    }
    if (celda !== '' || fila.length) {
      fila.push(celda);
      filas.push(fila);
    }
    return filas.filter(function (f) { return f.some(function (c) { return c.trim() !== ''; }); });
  }

  const COLUMNAS = {
    identificador: 'id', id: 'id', nombre: 'nombre', ubicacion: 'ubicacion', area: 'ubicacion',
    marca: 'marca', modelo: 'modelo', criticidad: 'criticidad', estado: 'estado'
  };

  function estadoDesdeTexto(texto) {
    const valor = normalizar(texto);
    if (!valor || valor === 'operativo') return 'operativo';
    if (valor === 'en mantenimiento' || valor === 'mantenimiento') return 'en_mantenimiento';
    if (valor === 'fuera de servicio') return 'fuera_de_servicio';
    return null;
  }

  function criticidadDesdeTexto(texto) {
    const valor = normalizar(texto);
    if (!valor) return 'media';
    return { alta: 'alta', media: 'media', baja: 'baja' }[valor] || null;
  }

  // Separa las filas válidas de las que tienen observaciones. Las válidas quedan listas para insertar.
  function analizarPlanilla(filas) {
    const columnas = filas[0].map(function (titulo) { return COLUMNAS[normalizar(titulo)] || null; });
    if (columnas.indexOf('id') === -1 || columnas.indexOf('nombre') === -1) return null;

    const validas = [];
    const observaciones = [];
    const idsEnArchivo = new Set();
    filas.slice(1).forEach(function (celdas, indice) {
      const dato = {};
      columnas.forEach(function (columna, posicion) {
        if (columna) dato[columna] = (celdas[posicion] || '').trim();
      });
      const id = (dato.id || '').toUpperCase();
      const problemas = [];
      if (!id) {
        problemas.push('falta el identificador');
      } else if (buscarEquipo(id) || idsEnArchivo.has(id)) {
        problemas.push('el identificador ' + id + ' está duplicado');
      }
      if (!dato.nombre) problemas.push('falta el nombre');
      const estado = estadoDesdeTexto(dato.estado || '');
      const criticidad = criticidadDesdeTexto(dato.criticidad || '');
      if (!estado) problemas.push('el estado «' + dato.estado + '» no es válido');
      if (!criticidad) problemas.push('la criticidad «' + dato.criticidad + '» no es válida');
      if (problemas.length) {
        observaciones.push('Fila ' + (indice + 2) + ': ' + problemas.join(', ') + '.');
        return;
      }
      idsEnArchivo.add(id);
      validas.push({
        identificador: id, nombre: dato.nombre, ubicacion: dato.ubicacion || null,
        marca: dato.marca || null, modelo: dato.modelo || null, criticidad: criticidad, estado: estado
      });
    });
    return { validas: validas, observaciones: observaciones, total: filas.length - 1 };
  }

  function mostrarResumenImportacion(resultado) {
    const lista = document.getElementById('observaciones-importacion');
    const confirmar = document.getElementById('confirmar-importacion');
    document.getElementById('resumen-importacion').textContent =
      'Se leyeron ' + resultado.total + ' filas: ' + resultado.validas.length + ' válidas y ' +
      resultado.observaciones.length + ' con observaciones.';
    lista.innerHTML = resultado.observaciones.slice(0, 6).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
      (resultado.observaciones.length > 6 ? '<li>y ' + (resultado.observaciones.length - 6) + ' observaciones más.</li>' : '');
    confirmar.hidden = resultado.validas.length === 0;
    confirmar.textContent = 'Importar ' + resultado.validas.length + (resultado.validas.length === 1 ? ' fila válida' : ' filas válidas');
    importacionPendiente = resultado.validas;
    el.dialogo.showModal();
  }

  async function confirmarImportacion() {
    const filas = importacionPendiente;
    const boton = document.getElementById('confirmar-importacion');
    boton.disabled = true;
    try {
      await datos.crearEquiposLote(filas);
      importacionPendiente = [];
      el.dialogo.close();
      await recargar();
      dibujarTabla();
      ui.aviso(filas.length + (filas.length === 1 ? ' equipo importado' : ' equipos importados') + ' con su identificador y su código QR.');
    } catch (error) {
      ui.aviso(error && error.code === '23505'
        ? 'No se importó: algún identificador ya existe (por ejemplo, el de un equipo retirado).'
        : 'No se pudo importar: ' + ui.mensajeError(error));
    } finally {
      boton.disabled = false;
    }
  }

  function conectarImportacion() {
    document.getElementById('btn-importar').addEventListener('click', function () {
      el.archivo.value = '';
      el.archivo.click();
    });
    el.archivo.addEventListener('change', function () {
      const archivo = el.archivo.files[0];
      if (!archivo) return;
      if (!/\.csv$/i.test(archivo.name)) {
        ui.aviso('Guarda la planilla como CSV (Archivo › Guardar como › CSV) para importarla.');
        return;
      }
      const lector = new FileReader();
      lector.addEventListener('load', function () {
        const filas = leerCsv(String(lector.result));
        const resultado = filas.length > 1 ? analizarPlanilla(filas) : null;
        if (!resultado) {
          ui.aviso('La planilla necesita una fila de títulos con las columnas identificador y nombre, y al menos un equipo.');
          return;
        }
        mostrarResumenImportacion(resultado);
      });
      lector.readAsText(archivo);
    });
    document.getElementById('cancelar-importacion').addEventListener('click', function () {
      importacionPendiente = [];
      el.dialogo.close();
    });
    document.getElementById('confirmar-importacion').addEventListener('click', confirmarImportacion);
  }

  /* --------------------------------- Inicio --------------------------------- */

  ui.iniciar(async function () {
    conectarMenuLateral();
    ui.mostrarHoraActual();
    ui.conectarBusquedaGlobal(function (texto) {
      el.busqueda.value = texto;
      paginaActual = 1;
      dibujarTabla();
      el.busqueda.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });

    await recargar();
    conectarTabla();
    conectarPanel();
    conectarImportacion();

    const recibida = ui.parametro('buscar');
    if (recibida) el.busqueda.value = recibida;
    dibujarTabla();

    const inicial = equiposFiltrados()[0];
    if (inicial) abrirPanel('editar', inicial, true);
  }, ['supervisor', 'admin'], 'equipos');
})();