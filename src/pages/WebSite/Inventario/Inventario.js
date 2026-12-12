/**
 * Inventario.js
 * Página «Inventario» conectada a Supabase.
 *
 * - Lee la vista v_inventario (repuestos + existencias) y calcula los indicadores.
 * - Tabla con pestañas (todos, bajo stock, sin stock), filtros y búsqueda (también con ?buscar=...).
 * - Panel lateral: edita un artículo o agrega uno nuevo (repuesto + existencias).
 */
(function () {
  'use strict';

  const ui = window.mantto.ui;
  const datos = window.mantto.datos;
  const esc = ui.esc;
  const normalizar = ui.normalizar;

  const TAMANO_PAGINA = 8;
  const ESTADOS = {
    disponible: { texto: 'Disponible', clase: 'badge-success' },
    reponer: { texto: 'Reponer', clase: 'badge-warning' },
    agotado: { texto: 'Agotado', clase: 'badge-danger' }
  };

  let items = [];
  let tab = 'todos';
  let paginaActual = 1;
  let seleccionado = null;   // repuesto_id abierto en el panel
  let modo = 'editar';       // 'editar' o 'nuevo'

  const el = {
    cuerpo: document.getElementById('cuerpo-inventario'),
    busqueda: document.getElementById('buscar-articulo'),
    categoria: document.getElementById('filtro-categoria'),
    almacen: document.getElementById('filtro-almacen'),
    resumen: document.getElementById('resumen-inventario'),
    paginacion: document.getElementById('paginacion-inventario'),
    panel: document.getElementById('panel-inventario'),
    titulo: document.getElementById('i-titulo'),
    subtitulo: document.getElementById('i-subtitulo'),
    formulario: document.getElementById('form-inventario'),
    nombre: document.getElementById('i-nombre'),
    sku: document.getElementById('i-sku'),
    unidad: document.getElementById('i-unidad'),
    categoriaCampo: document.getElementById('i-categoria'),
    ubicacion: document.getElementById('i-ubicacion'),
    stock: document.getElementById('i-stock'),
    minimo: document.getElementById('i-minimo'),
    costo: document.getElementById('i-costo'),
    alerta: document.getElementById('i-alerta'),
    error: document.getElementById('i-error'),
    ultimo: document.getElementById('i-ultimo'),
    guardar: document.getElementById('i-guardar')
  };

  function num(valor) { return Number(valor) || 0; }
  function texto(id, valor) { document.getElementById(id).textContent = valor; }
  function porId(id) { return items.find(function (i) { return i.repuesto_id === id; }); }
  function distintos(campo) {
    return Array.from(new Set(items.map(function (i) { return i[campo]; }).filter(Boolean))).sort();
  }

  /* ------------------------------ Indicadores ------------------------------ */

  function pintarIndicadores() {
    const bajos = items.filter(function (i) { return i.estado !== 'disponible'; });
    const agotados = items.filter(function (i) { return i.estado === 'agotado'; });
    const valor = items.reduce(function (suma, i) { return suma + num(i.stock_actual) * num(i.costo_unitario); }, 0);
    const fechas = items.map(function (i) { return i.actualizado_en; }).filter(Boolean).sort();

    texto('k1-valor', ui.numero(items.length));
    texto('k1-desc', ui.numero(distintos('categoria').length) + ' categorías');
    texto('k1-sub', 'Catálogo de ' + ui.config.PLANTA);
    texto('k2-valor', ui.dos(bajos.length));
    texto('k3-valor', ui.dos(agotados.length));
    texto('k3-desc', agotados.length ? agotados.slice(0, 2).map(function (i) { return i.nombre; }).join(' · ') : 'Ningún artículo agotado');
    texto('k4-valor', ui.moneda(valor));
    texto('k4-sub', fechas.length ? 'Último cambio · ' + ui.fecha(fechas[fechas.length - 1]) : 'Sin movimientos registrados');

    texto('t-todos', items.length);
    texto('t-bajo', bajos.length);
    texto('t-agotado', agotados.length);
    texto('conteo-articulos', items.length + (items.length === 1 ? ' artículo' : ' artículos'));
    texto('subtitulo-inventario', 'Controla repuestos y niveles de stock de ' + ui.config.PLANTA + '.');
  }

  function llenarFiltros() {
    const categoria = el.categoria.value;
    const almacen = el.almacen.value;
    const categorias = distintos('categoria');
    const almacenes = distintos('ubicacion_almacen');
    el.categoria.innerHTML = '<option value="">Todas las categorías</option>' +
      categorias.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
    el.almacen.innerHTML = '<option value="">Todo el almacén</option>' +
      almacenes.map(function (a) { return '<option>' + esc(a) + '</option>'; }).join('');
    el.categoria.value = categorias.indexOf(categoria) === -1 ? '' : categoria;
    el.almacen.value = almacenes.indexOf(almacen) === -1 ? '' : almacen;
    document.getElementById('lista-categorias').innerHTML = categorias.map(function (c) { return '<option value="' + esc(c) + '"></option>'; }).join('');
    document.getElementById('lista-almacenes').innerHTML = almacenes.map(function (a) { return '<option value="' + esc(a) + '"></option>'; }).join('');
  }

  /* --------------------------------- Tabla --------------------------------- */

  function filtrados() {
    const consulta = normalizar(el.busqueda.value);
    return items.filter(function (i) {
      if (tab === 'bajo' && i.estado === 'disponible') return false;
      if (tab === 'agotado' && i.estado !== 'agotado') return false;
      if (el.categoria.value && i.categoria !== el.categoria.value) return false;
      if (el.almacen.value && i.ubicacion_almacen !== el.almacen.value) return false;
      return !consulta || normalizar([i.nombre, i.sku, i.categoria].join(' ')).includes(consulta);
    });
  }

  function filaHtml(i) {
    const estado = ESTADOS[i.estado] || ESTADOS.disponible;
    const clase = i.estado === 'agotado' ? 'text-danger' : (i.estado === 'reponer' ? 'text-warning' : '');
    return '<tr class="' + (i.repuesto_id === seleccionado ? 'active-row' : '') + '">' +
      '<td><strong>' + esc(i.nombre) + '</strong><br><span class="text-muted">' + esc(i.sku) + '</span></td>' +
      '<td>' + esc(i.categoria || '—') + '</td>' +
      '<td class="' + clase + '"><strong>' + esc(ui.numero(num(i.stock_actual), 3)) + '</strong> <span class="text-muted">' + esc(i.unidad || '') + '</span></td>' +
      '<td>' + esc(ui.numero(num(i.stock_minimo), 3)) + '</td>' +
      '<td>' + esc(i.ubicacion_almacen || '—') + '</td>' +
      '<td><span class="badge ' + estado.clase + '">' + estado.texto + '</span></td>' +
      '<td><button type="button" class="btn-link" data-id="' + esc(i.repuesto_id) + '">Editar</button></td>' +
      '</tr>';
  }

  function dibujarTabla() {
    const lista = filtrados();
    const totalPaginas = Math.max(1, Math.ceil(lista.length / TAMANO_PAGINA));
    paginaActual = Math.min(paginaActual, totalPaginas);
    const pagina = lista.slice((paginaActual - 1) * TAMANO_PAGINA, paginaActual * TAMANO_PAGINA);
    el.cuerpo.innerHTML = pagina.length
      ? pagina.map(filaHtml).join('')
      : '<tr><td colspan="7" class="mt-vacio">' + (items.length ? 'No hay artículos con los filtros aplicados.' : 'Aún no hay repuestos registrados.') + '</td></tr>';
    el.resumen.textContent = 'Mostrando ' + pagina.length + ' de ' + lista.length + ' artículos';
    ui.paginacion(el.paginacion, paginaActual, totalPaginas, function (n) { paginaActual = n; dibujarTabla(); });
  }

  async function recargar() {
    items = await datos.listarInventario();
    pintarIndicadores();
    llenarFiltros();
    dibujarTabla();
  }

  /* ------------------------------ Panel lateral ------------------------------ */

  function mostrarError(mensaje) {
    el.error.textContent = mensaje;
    el.error.hidden = !mensaje;
  }

  function actualizarAlerta() {
    const stock = num(el.stock.value);
    const minimo = num(el.minimo.value);
    if (stock < minimo) {
      el.alerta.innerHTML = '<strong>Stock por debajo del mínimo</strong><br>Faltan ' + esc(ui.numero(minimo - stock, 3)) + ' unidades para alcanzar el mínimo.';
      el.alerta.hidden = false;
    } else {
      el.alerta.hidden = true;
    }
  }

  function abrirPanel(nuevoModo, item) {
    modo = nuevoModo;
    mostrarError('');
    el.panel.hidden = false;
    if (modo === 'editar') {
      seleccionado = item.repuesto_id;
      el.titulo.textContent = 'Editar artículo';
      el.subtitulo.textContent = item.sku + ' · ' + (ESTADOS[item.estado] || ESTADOS.disponible).texto;
      el.nombre.value = item.nombre;
      el.sku.value = item.sku;
      el.sku.readOnly = true;
      el.unidad.value = item.unidad || '';
      el.categoriaCampo.value = item.categoria || '';
      el.ubicacion.value = item.ubicacion_almacen || '';
      el.stock.value = num(item.stock_actual);
      el.minimo.value = num(item.stock_minimo);
      el.costo.value = item.costo_unitario == null ? '' : num(item.costo_unitario);
      el.ultimo.textContent = item.actualizado_en
        ? 'Último cambio · ' + ui.fechaHora(item.actualizado_en) + (item.actualizado_por_nombre ? ' por ' + item.actualizado_por_nombre : '')
        : 'Sin cambios de stock registrados';
      el.guardar.textContent = 'Guardar cambios';
    } else {
      seleccionado = null;
      el.titulo.textContent = 'Agregar artículo';
      el.subtitulo.textContent = 'Registra un repuesto y su stock inicial.';
      el.formulario.reset();
      el.sku.readOnly = false;
      el.unidad.value = 'unidad';
      el.stock.value = 0;
      el.minimo.value = 0;
      el.ultimo.textContent = '';
      el.guardar.textContent = 'Agregar artículo';
    }
    actualizarAlerta();
    dibujarTabla();
    (modo === 'nuevo' ? el.sku : el.nombre).focus();
  }

  function cerrarPanel() {
    seleccionado = null;
    el.panel.hidden = true;
    dibujarTabla();
  }

  async function guardarPanel(evento) {
    evento.preventDefault();
    mostrarError('');
    const nombre = el.nombre.value.trim();
    const sku = el.sku.value.trim().toUpperCase();
    if (!nombre) return mostrarError('Ingresa el nombre del artículo.');
    if (modo === 'nuevo' && !sku) return mostrarError('Ingresa el código del artículo.');
    if (el.stock.value === '' || num(el.stock.value) < 0 || num(el.minimo.value) < 0 || num(el.costo.value) < 0) {
      return mostrarError('Stock, mínimo y costo deben ser números iguales o mayores que cero.');
    }

    const cambios = {
      nombre: nombre,
      unidad: el.unidad.value.trim() || 'unidad',
      categoria: el.categoriaCampo.value.trim() || null,
      costo_unitario: el.costo.value === '' ? null : num(el.costo.value),
      ubicacion_almacen: el.ubicacion.value.trim() || null,
      stock_actual: num(el.stock.value),
      stock_minimo: num(el.minimo.value)
    };

    el.guardar.disabled = true;
    try {
      if (modo === 'nuevo') {
        await datos.crearRepuesto(Object.assign({ sku: sku }, cambios));
        await recargar();
        const creado = items.find(function (i) { return i.sku === sku; });
        if (creado) abrirPanel('editar', creado);
        ui.aviso('Artículo ' + sku + ' agregado.');
      } else {
        await datos.actualizarRepuesto(seleccionado, cambios);
        await recargar();
        abrirPanel('editar', porId(seleccionado));
        ui.aviso('Cambios guardados.');
      }
    } catch (error) {
      mostrarError(error && error.code === '23505'
        ? 'Ya existe un artículo con ese código.'
        : 'No se pudo guardar: ' + ui.mensajeError(error));
    } finally {
      el.guardar.disabled = false;
    }
  }

  function exportar() {
    const filas = [['Código', 'Artículo', 'Categoría', 'Stock', 'Unidad', 'Mínimo', 'Ubicación', 'Costo unitario', 'Estado']];
    filtrados().forEach(function (i) {
      filas.push([i.sku, i.nombre, i.categoria || '', num(i.stock_actual), i.unidad || '', num(i.stock_minimo),
        i.ubicacion_almacen || '', i.costo_unitario == null ? '' : num(i.costo_unitario), (ESTADOS[i.estado] || ESTADOS.disponible).texto]);
    });
    ui.descargarCsv('inventario.csv', filas);
  }

  /* --------------------------------- Inicio --------------------------------- */

  ui.iniciar(async function () {
    await recargar();

    document.querySelectorAll('.filter-tabs .tab').forEach(function (boton) {
      boton.addEventListener('click', function () {
        tab = boton.dataset.tab;
        document.querySelectorAll('.filter-tabs .tab').forEach(function (otro) { otro.classList.toggle('active', otro === boton); });
        paginaActual = 1;
        dibujarTabla();
      });
    });
    [el.busqueda, el.categoria, el.almacen].forEach(function (campo) {
      campo.addEventListener(campo === el.busqueda ? 'input' : 'change', function () { paginaActual = 1; dibujarTabla(); });
    });
    el.cuerpo.addEventListener('click', function (evento) {
      const boton = evento.target.closest('button[data-id]');
      if (boton) abrirPanel('editar', porId(boton.dataset.id));
    });
    el.stock.addEventListener('input', actualizarAlerta);
    el.minimo.addEventListener('input', actualizarAlerta);
    el.formulario.addEventListener('submit', guardarPanel);
    document.getElementById('i-cancelar').addEventListener('click', cerrarPanel);
    document.getElementById('btn-agregar').addEventListener('click', function () { abrirPanel('nuevo'); });
    document.getElementById('btn-exportar').addEventListener('click', exportar);
    ui.conectarBusquedaGlobal(function (t) { el.busqueda.value = t; paginaActual = 1; dibujarTabla(); });

    const recibida = ui.parametro('buscar');
    if (recibida) {
      el.busqueda.value = recibida;
      dibujarTabla();
    }
  }, ['supervisor', 'admin', 'bodega'], 'inventario');
})();