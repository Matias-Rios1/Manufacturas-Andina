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
  let perfilActual = null;
  let intervencionesActivas = [];
  let devolucionesPendientes = [];
<<<<<<< HEAD
=======
  let tecnicosReceptores = [];
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f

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

  const flujo = {
    seccion: document.getElementById('seccion-movimientos-repuestos'),
    formEntrega: document.getElementById('form-entrega-repuesto'),
    intervencion: document.getElementById('entrega-intervencion'),
    receptor: document.getElementById('entrega-receptor'),
    repuesto: document.getElementById('entrega-repuesto'),
    cantidad: document.getElementById('entrega-cantidad'),
    stock: document.getElementById('entrega-stock'),
    alerta: document.getElementById('entrega-alerta'),
    error: document.getElementById('entrega-error'),
    boton: document.getElementById('btn-entregar-repuesto'),
    devoluciones: document.getElementById('lista-devoluciones-pendientes')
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

  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    const bytes = window.crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  function mostrarErrorFlujo(mensaje) {
    flujo.error.textContent = mensaje;
    flujo.error.hidden = !mensaje;
  }

  async function cargarFlujos() {
<<<<<<< HEAD
    const autorizado = perfilActual && ['bodega', 'supervisor'].includes(perfilActual.rol);
=======
    const autorizado = perfilActual && ['bodega', 'supervisor', 'jefatura', 'admin'].includes(perfilActual.rol);
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
    flujo.seccion.hidden = !autorizado;
    if (!autorizado) return;
    const resultados = await Promise.all([
      datos.listarIntervencionesActivasRepuestos(),
<<<<<<< HEAD
      datos.listarDevolucionesPendientes()
    ]);
    intervencionesActivas = resultados[0];
    devolucionesPendientes = resultados[1];
=======
      datos.listarDevolucionesPendientes(),
      datos.listarTecnicos()
    ]);
    intervencionesActivas = resultados[0];
    devolucionesPendientes = resultados[1];
    tecnicosReceptores = resultados[2];
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
    pintarFlujos();
  }

  function pintarFlujos() {
    const seleccionPrevia = flujo.intervencion.value;
<<<<<<< HEAD
=======
    const receptorPrevio = flujo.receptor.value;
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
    flujo.intervencion.innerHTML = '<option value="">Selecciona una intervención…</option>' +
      intervencionesActivas.map(function (item) {
        const orden = item.orden || {};
        const equipo = (orden.equipos && orden.equipos.identificador) || orden.equipo_id || '';
        const label = 'OT-' + String(orden.numero || '').padStart(4, '0') + ' · ' + equipo + ' · ' +
          ((item.tecnico && item.tecnico.nombre) || 'Técnico sin nombre');
        return '<option value="' + esc(item.id) + '">' + esc(label) + '</option>';
      }).join('');
    if (intervencionesActivas.some(function (item) { return item.id === seleccionPrevia; })) {
      flujo.intervencion.value = seleccionPrevia;
    }

<<<<<<< HEAD
=======
    flujo.receptor.innerHTML = '<option value="">Selecciona un técnico…</option>' +
      tecnicosReceptores.map(function (tecnico) {
        return '<option value="' + esc(tecnico.id) + '">' + esc(tecnico.nombre) + '</option>';
      }).join('');
    if (tecnicosReceptores.some(function (tecnico) { return tecnico.id === receptorPrevio; })) {
      flujo.receptor.value = receptorPrevio;
    } else {
      sugerirReceptor();
    }

>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
    flujo.repuesto.innerHTML = '<option value="">Selecciona un repuesto…</option>' +
      items.map(function (item) {
        const label = item.sku + ' · ' + item.nombre + ' · disponible: ' + ui.numero(num(item.stock_actual), 3);
        return '<option value="' + esc(item.repuesto_id) + '">' + esc(label) + '</option>';
      }).join('');
    actualizarDetalleEntrega();

    flujo.devoluciones.innerHTML = devolucionesPendientes.length
      ? devolucionesPendientes.map(function (item) {
        const repuesto = porId(item.repuesto_id) || {};
        const label = (repuesto.sku || item.repuesto_id) + ' · ' + (repuesto.nombre || 'Repuesto');
        return '<div class="devolucion-item" data-entrega="' + esc(item.entrega_id) + '" data-intervencion="' + esc(item.intervencion_id) + '" data-repuesto="' + esc(item.repuesto_id) + '" data-costo="' + esc(String(item.costo_unitario)) + '" data-maximo="' + esc(String(item.cantidad_pendiente)) + '">' +
          '<strong>' + esc(label) + '</strong><p>Intervención ' + esc(item.intervencion_id) + ' · Pendiente: ' + esc(ui.numero(num(item.cantidad_pendiente), 3)) + ' ' + esc(repuesto.unidad || '') + '</p>' +
          '<div class="acciones"><input type="number" min="0.001" step="0.001" max="' + esc(String(item.cantidad_pendiente)) + '" placeholder="Cantidad" aria-label="Cantidad recibida o dañada">' +
          '<button type="button" data-conciliar="DEVOLUCION_RECIBIDA">Recibida</button><button type="button" data-conciliar="MERMA">Merma</button></div></div>';
      }).join('')
      : '<p class="devolucion-vacia">No hay devoluciones pendientes de recepción.</p>';
  }

  function actualizarDetalleEntrega() {
<<<<<<< HEAD
    const actual = intervencionesActivas.find(function (item) { return item.id === flujo.intervencion.value; });
    flujo.receptor.textContent = 'Técnico receptor: ' + (actual && actual.tecnico ? actual.tecnico.nombre : '—');
=======
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
    const repuesto = porId(flujo.repuesto.value);
    flujo.stock.textContent = repuesto
      ? 'Stock disponible: ' + ui.numero(num(repuesto.stock_actual), 3) + ' ' + (repuesto.unidad || '') + ' · Costo vigente: ' + ui.moneda(num(repuesto.costo_unitario))
      : 'Stock disponible: —';
    flujo.cantidad.max = repuesto ? String(num(repuesto.stock_actual)) : '';
  }

<<<<<<< HEAD
=======
  function sugerirReceptor() {
    const actual = intervencionesActivas.find(function (item) { return item.id === flujo.intervencion.value; });
    flujo.receptor.value = actual && tecnicosReceptores.some(function (tecnico) { return tecnico.id === actual.tecnico_id; })
      ? actual.tecnico_id : '';
  }

>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
  async function registrarEntrega(evento) {
    evento.preventDefault();
    mostrarErrorFlujo('');
    flujo.alerta.hidden = true;
    const intervencion = intervencionesActivas.find(function (item) { return item.id === flujo.intervencion.value; });
<<<<<<< HEAD
    const repuesto = porId(flujo.repuesto.value);
    const cantidad = Number(flujo.cantidad.value);
    if (!intervencion || !repuesto || !Number.isFinite(cantidad) || cantidad <= 0) {
      return mostrarErrorFlujo('Selecciona una intervención, un repuesto y una cantidad mayor que cero.');
=======
    const receptor = tecnicosReceptores.find(function (item) { return item.id === flujo.receptor.value; });
    const repuesto = porId(flujo.repuesto.value);
    const cantidad = Number(flujo.cantidad.value);
    if (!intervencion || !receptor || !repuesto || !Number.isFinite(cantidad) || cantidad <= 0) {
      return mostrarErrorFlujo('Selecciona una intervención, un técnico receptor, un repuesto y una cantidad mayor que cero.');
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
    }
    if (repuesto.costo_unitario == null) return mostrarErrorFlujo('El repuesto no tiene costo unitario vigente.');
    if (cantidad > num(repuesto.stock_actual)) return mostrarErrorFlujo('La cantidad supera el stock disponible en bodega.');

    flujo.boton.disabled = true;
    try {
      const movimiento = await datos.registrarMovimientoRepuesto({
        client_id: uuid(),
        intervencion_id: intervencion.id,
        repuesto_id: repuesto.repuesto_id,
        tipo: 'ENTREGA_BODEGA',
        movimiento_origen_id: null,
        cantidad: cantidad,
        costo_unitario: num(repuesto.costo_unitario),
<<<<<<< HEAD
        tecnico_receptor_id: intervencion.tecnico_id,
=======
        tecnico_receptor_id: receptor.id,
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
        registrado_por: perfilActual.id
      });
      let resumenActualizado = true;
      try {
        await recargar();
        await cargarFlujos();
      } catch (_error) {
        resumenActualizado = false;
        ui.aviso('La entrega quedó registrada, pero no se pudo actualizar el resumen. Recarga la página para ver el saldo actual.');
      }
      flujo.formEntrega.reset();
      actualizarDetalleEntrega();
      const actualizado = porId(repuesto.repuesto_id);
      const marcaTiempo = movimiento.registrado_en ? ' · ' + ui.fechaHora(movimiento.registrado_en) : '';
      if (resumenActualizado && actualizado && num(actualizado.stock_actual) <= num(actualizado.stock_minimo)) {
        flujo.alerta.textContent = 'Entrega registrada' + marcaTiempo + '. El saldo quedó igual o bajo el stock mínimo (' + ui.numero(num(actualizado.stock_actual), 3) + ').';
        flujo.alerta.hidden = false;
      } else if (resumenActualizado && actualizado) {
        ui.aviso('Entrega registrada y asociada a la intervención' + marcaTiempo + '.');
      }
    } catch (error) {
      mostrarErrorFlujo('No se registró la entrega: ' + ui.mensajeError(error));
    } finally {
      flujo.boton.disabled = false;
    }
  }

  async function conciliarDevolucion(boton) {
    const fila = boton.closest('[data-entrega]');
    const entrada = fila.querySelector('input');
    const cantidad = Number(entrada.value);
    const maximo = Number(fila.dataset.maximo);
    if (!Number.isFinite(cantidad) || cantidad <= 0 || cantidad > maximo) {
      return ui.aviso('Ingresa una cantidad mayor que cero y no superior al saldo pendiente.');
    }
    boton.disabled = true;
    try {
      await datos.registrarMovimientoRepuesto({
        client_id: uuid(),
        intervencion_id: fila.dataset.intervencion,
        repuesto_id: fila.dataset.repuesto,
        tipo: boton.dataset.conciliar,
        movimiento_origen_id: fila.dataset.entrega,
        cantidad: cantidad,
        costo_unitario: Number(fila.dataset.costo),
        tecnico_receptor_id: null,
        registrado_por: perfilActual.id
      });
      try {
        await recargar();
        await cargarFlujos();
        ui.aviso(boton.dataset.conciliar === 'MERMA' ? 'Merma registrada.' : 'Devolución recibida y stock actualizado.');
      } catch (_error) {
        ui.aviso(boton.dataset.conciliar === 'MERMA'
          ? 'Merma registrada; recarga la página para actualizar el resumen.'
          : 'Devolución recibida; recarga la página para ver el stock actualizado.');
      }
    } catch (error) {
      ui.aviso('No se pudo conciliar el movimiento: ' + ui.mensajeError(error));
    } finally {
      boton.disabled = false;
    }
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

  ui.iniciar(async function (perfil) {
    perfilActual = perfil;
    await recargar();
    await cargarFlujos();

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
    flujo.formEntrega.addEventListener('submit', registrarEntrega);
<<<<<<< HEAD
    flujo.intervencion.addEventListener('change', actualizarDetalleEntrega);
=======
    flujo.intervencion.addEventListener('change', function () {
      sugerirReceptor();
      actualizarDetalleEntrega();
    });
>>>>>>> 79f89cb02c37728ea73d65ef8cefbefbf488167f
    flujo.repuesto.addEventListener('change', actualizarDetalleEntrega);
    flujo.devoluciones.addEventListener('click', function (evento) {
      const boton = evento.target.closest('button[data-conciliar]');
      if (boton) conciliarDevolucion(boton);
    });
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
