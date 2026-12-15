/* HU-4: línea de tiempo de la ficha del equipo, sin duplicar registros de origen. */
(function () {
  'use strict';

  const api = window.mantto.datos;
  const cache = window.Mantto && window.Mantto.cache;
  let secuenciaCarga = 0;
  const esc = function (valor) {
    return String(valor == null ? '' : valor).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  const fecha = function (valor) {
    if (!valor) return 'Sin fecha registrada';
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? 'Fecha no válida' : d.toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' });
  };
  const campo = function (nombre, valor) {
    return '<div><dt>' + esc(nombre) + '</dt><dd>' + esc(valor == null || valor === '' ? 'No registrado' : valor) + '</dd></div>';
  };
  const duracion = function (inicio, fin) {
    if (!inicio || !fin) return 'Sin cierre registrado';
    const minutos = Math.max(0, Math.round((new Date(fin) - new Date(inicio)) / 60000));
    return Math.floor(minutos / 60) + ' h ' + minutos % 60 + ' min';
  };
  const moneda = function (valor) {
    return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 2 }).format(valor || 0);
  };
  const fechaLocal = function (valor) {
    const d = new Date(valor);
    if (Number.isNaN(d.getTime())) return '';
    const n = function (v) { return String(v).padStart(2, '0'); };
    return d.getFullYear() + '-' + n(d.getMonth() + 1) + '-' + n(d.getDate());
  };

  function eventos(datos) {
    const ordenes = new Map(datos.ordenes.map(function (o) { return [o.id, o]; }));
    const intervenciones = new Map(datos.intervenciones.map(function (i) { return [i.id, i]; }));
    const categoriaOrden = function (orden) {
      return orden ? (orden.tipo === 'preventiva' ? 'preventiva' : 'correctiva') : 'otro';
    };
    const eventos = [];
    datos.avisos.forEach(function (a) {
      const ordenesAviso = datos.ordenes.filter(function (o) { return o.aviso_id === a.id; });
      const detalles = campo('Reportado por', (a.reportado_por && a.reportado_por.nombre) || a.reportado_por_id) +
        campo('Tipo de falla', a.tipo_falla) + campo('Estado', a.estado) +
        campo('Prioridad', a.prioridad) + campo('Descripción', a.descripcion) +
        campo('Resolución', a.resumen_resolucion) +
        campo('Órdenes vinculadas', ordenesAviso.map(function (o) { return 'OT-' + String(o.numero).padStart(4, '0'); }).join(', '));
      eventos.push({ fecha: a.reportado_en, categoria: 'falla', titulo: 'Falla reportada',
        resumen: a.descripcion || 'Aviso sin descripción', detalle: detalles,
        foto: a.foto_path || null });
    });
    datos.ordenes.forEach(function (o) {
      eventos.push({ fecha: o.creada_en, categoria: o.tipo === 'preventiva' ? 'preventiva' : 'correctiva',
        titulo: 'OT-' + String(o.numero).padStart(4, '0') + ' · ' + (o.tipo === 'preventiva' ? 'Mantención preventiva' : 'Orden correctiva'),
        resumen: o.titulo || o.descripcion || 'Orden sin título',
        detalle: campo('Estado', o.estado) + campo('Técnico', (o.tecnico && o.tecnico.nombre) || o.tecnico_id) +
          campo('Prioridad', o.prioridad) + campo('Descripción', o.descripcion) +
          campo('Fecha de cierre', o.completada_en ? fecha(o.completada_en) : null) });
    });
    datos.intervenciones.forEach(function (i) {
      const orden = ordenes.get(i.orden_id);
      const tramos = datos.tramos.filter(function (t) { return t.intervencion_id === i.id; });
      const movimientos = datos.movimientos.filter(function (m) { return m.intervencion_id === i.id; });
      const confirmados = tramos.filter(function (t) { return t.estado_registro === 'confirmado' && t.finalizado_en; });
      const minutos = confirmados
        .reduce(function (total, t) { return total + Math.max(0, Math.round((new Date(t.finalizado_en) - new Date(t.iniciado_en)) / 60000)); }, 0);
      const consumos = movimientos.filter(function (m) { return m.tipo === 'CONSUMO_DESPACHADO' || m.tipo === 'CONSUMO_TERRENO'; });
      const costoConsumido = consumos.reduce(function (total, m) { return total + Number(m.cantidad) * Number(m.costo_unitario); }, 0);
      eventos.push({ fecha: i.iniciado_en, categoria: categoriaOrden(orden),
        titulo: 'Intervención' + (orden ? ' · OT-' + String(orden.numero).padStart(4, '0') : ' · Orden no visible'),
        resumen: i.descripcion || i.diagnostico || 'Intervención sin descripción',
        detalle: campo('Estado', i.estado) + campo('Técnico inicial', (i.tecnico && i.tecnico.nombre) || i.tecnico_id) +
          campo('Descripción', i.descripcion) +
          campo('Diagnóstico final', i.diagnostico) + campo('Estado final del equipo', i.estado_equipo_resultante) +
          campo('Observación o acción pendiente', i.observacion_pendiente) +
          campo('Tiempo efectivo confirmado', confirmados.length ? Math.floor(minutos / 60) + ' h ' + minutos % 60 + ' min' : 'Sin tramos confirmados') +
          campo('Costo de repuestos consumidos', moneda(costoConsumido)) +
          campo('Fecha de término', i.finalizado_en ? fecha(i.finalizado_en) : null) });
    });
    datos.tramos.forEach(function (t) {
      const intervencion = intervenciones.get(t.intervencion_id);
      const orden = intervencion && ordenes.get(intervencion.orden_id);
      eventos.push({ fecha: t.iniciado_en, categoria: categoriaOrden(orden),
        titulo: 'Tramo técnico' + (orden ? ' · OT-' + String(orden.numero).padStart(4, '0') : ''),
        resumen: t.acciones || t.diagnostico || 'Tramo sin detalle de acciones',
        detalle: campo('Técnico', (t.tecnico && t.tecnico.nombre) || t.tecnico_id) +
          campo('Turno', t.turno) + campo('Estado del registro', t.estado_registro) +
          campo('Duración', duracion(t.iniciado_en, t.finalizado_en)) +
          campo('Diagnóstico', t.diagnostico) + campo('Acciones', t.acciones) +
          campo('Observaciones', t.observaciones) });
    });
    datos.movimientos.forEach(function (m) {
      const intervencion = intervenciones.get(m.intervencion_id);
      const orden = intervencion && ordenes.get(intervencion.orden_id);
      const repuesto = m.repuestos || {};
      eventos.push({ fecha: m.registrado_en, categoria: categoriaOrden(orden),
        titulo: 'Repuesto · ' + (repuesto.nombre || repuesto.sku || m.repuesto_id),
        resumen: m.tipo + ' · ' + m.cantidad + ' ' + (repuesto.unidad || ''),
        detalle: campo('Código', repuesto.sku || m.repuesto_id) + campo('Tipo de movimiento', m.tipo) +
          campo('Cantidad', m.cantidad + ' ' + (repuesto.unidad || '')) +
          campo('Costo unitario registrado', moneda(Number(m.costo_unitario))) +
          campo('Subtotal', moneda(Number(m.cantidad) * Number(m.costo_unitario))) +
          campo('Técnico receptor', m.receptor && m.receptor.nombre) +
          campo('Intervención', m.intervencion_id) });
    });
    datos.detenciones.forEach(function (d) {
      const orden = ordenes.get(d.orden_id);
      eventos.push({ fecha: d.iniciada_en, categoria: orden ? categoriaOrden(orden) : 'falla',
        titulo: 'Detención del equipo' + (orden ? ' · OT-' + String(orden.numero).padStart(4, '0') : ''),
        resumen: duracion(d.iniciada_en, d.finalizada_en),
        detalle: campo('Inicio', fecha(d.iniciada_en)) + campo('Fin', d.finalizada_en ? fecha(d.finalizada_en) : null) +
          campo('Aviso vinculado', d.aviso_id || 'Sin aviso') });
    });
    return eventos.sort(function (a, b) { return new Date(b.fecha || 0) - new Date(a.fecha || 0); });
  }

  function mostrar(caja, datos, desdeCache, estadoEquipo) {
    const lista = eventos(datos);
    const nota = estadoEquipo === 'operativo_con_observaciones'
      ? datos.seguimientos.filter(function (s) { return !s.cerrado_en; }).sort(function (a, b) { return new Date(b.creado_en) - new Date(a.creado_en); })[0]
      : null;
    const ultimaObservacion = estadoEquipo === 'operativo_con_observaciones' && !nota
      ? datos.intervenciones.filter(function (i) { return i.observacion_pendiente; })
        .sort(function (a, b) { return new Date(b.finalizado_en || b.iniciado_en) - new Date(a.finalizado_en || a.iniciado_en); })[0]
      : null;
    caja.innerHTML = '<div class="historial-cabecera"><h3>Historial técnico</h3><p>' +
      (desdeCache ? 'Copia sin conexión' : 'Datos actualizados') + ' · Última sincronización: ' + esc(fecha(datos.sincronizadoEn)) + '</p>' +
      (estadoEquipo === 'operativo_con_observaciones'
        ? '<p class="historial-observacion">Operativo con Observaciones · ' +
          esc(nota ? nota.observacion : (ultimaObservacion ? ultimaObservacion.observacion_pendiente : 'Nota técnica no disponible')) + '</p>'
        : '') +
      '</div><div class="historial-filtros"><label>Tipo<select data-historial-tipo><option value="todos">Todos</option>' +
      '<option value="falla">Falla reportada</option><option value="correctiva">Intervención correctiva</option>' +
      '<option value="preventiva">Mantención preventiva</option></select></label>' +
      '<label>Desde<input type="date" data-historial-desde></label><label>Hasta<input type="date" data-historial-hasta></label></div>' +
      '<p class="historial-conteo" data-historial-conteo></p><div data-historial-lista></div>';
    const pintar = function () {
      const tipo = caja.querySelector('[data-historial-tipo]').value;
      const desde = caja.querySelector('[data-historial-desde]').value;
      const hasta = caja.querySelector('[data-historial-hasta]').value;
      const filtrados = lista.filter(function (item) {
        const dia = fechaLocal(item.fecha);
        return (tipo === 'todos' || tipo === item.categoria) && (!desde || dia >= desde) && (!hasta || dia <= hasta);
      });
      caja.querySelector('[data-historial-conteo]').textContent = filtrados.length + ' registros';
      caja.querySelector('[data-historial-lista]').innerHTML = filtrados.length ? filtrados.map(function (item) {
        return '<details class="historial-evento"><summary><span>' + esc(fecha(item.fecha)) +
          ' · ' + esc(item.titulo) + '</span><small>' + esc(item.resumen) + '</small></summary>' +
          '<dl class="historial-detalle">' + item.detalle + '</dl>' +
          (item.foto ? '<button type="button" data-historial-foto="' + esc(item.foto) + '">Abrir fotografía del aviso</button>' : '') +
          '</details>';
      }).join('') : '<p>No hay registros para los filtros seleccionados.</p>';
    };
    caja.querySelectorAll('.historial-filtros input, .historial-filtros select').forEach(function (el) {
      el.addEventListener('change', pintar);
    });
    caja.onclick = async function (e) {
      const boton = e.target.closest('[data-historial-foto]');
      if (!boton) return;
      if (navigator.onLine === false) return window.alert('La fotografía requiere conexión.');
      try {
        const url = await api.obtenerUrlFotoAviso(boton.dataset.historialFoto);
        if (url) window.open(url, '_blank', 'noopener');
      } catch (_err) { window.alert('No se pudo abrir la fotografía.'); }
    };
    pintar();
  }

  async function cargar(caja, equipo, perfil, permitirOffline) {
    if (!caja || !equipo || !perfil) return;
    const solicitud = ++secuenciaCarga;
    caja.dataset.historialSolicitud = String(solicitud);
    const clave = 'historial_equipo:' + perfil.id + ':' + equipo.id;
    caja.innerHTML = '<p>Cargando historial técnico…</p>';
    let datos = null;
    let desdeCache = false;
    if (navigator.onLine !== false) {
      try {
        datos = await api.listarHistorialEquipo(equipo.id);
        if (permitirOffline && cache) cache.guardar(clave, datos);
      } catch (_err) { /* La copia local puede seguir disponible. */ }
    }
    if (!datos && permitirOffline && cache) {
      datos = cache.leer(clave);
      desdeCache = true;
    }
    if (caja.dataset.historialSolicitud !== String(solicitud)) return;
    if (!datos) {
      caja.innerHTML = '<p>' + (permitirOffline ? 'No hay historial sincronizado para este equipo.' : 'No se pudo consultar el historial técnico.') + '</p>';
      return;
    }
    mostrar(caja, datos, desdeCache, equipo.estado);
  }

  window.mantto.historialEquipo = { cargar: cargar };
})();
