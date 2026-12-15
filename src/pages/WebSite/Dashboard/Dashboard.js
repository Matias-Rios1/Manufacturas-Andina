/**
 * Dashboard.js
 * Página «Dashboard» conectada a Supabase.
 *
 * - Indicadores: función resumen_operacion (estado actual de equipos, órdenes y cumplimiento preventivo).
 * - Órdenes abiertas: lista real ordenada por prioridad y vencimiento; cada fila abre el historial de órdenes.
 * - Inventario crítico: artículos de v_inventario bajo el mínimo o agotados.
 * - Códigos QR: cantidad de equipos y etiquetas pendientes de impresión.
 */
(function () {
  'use strict';

  const ui = window.mantto.ui;
  const datos = window.mantto.datos;
  const esc = ui.esc;
  const normalizar = ui.normalizar;

  const ABIERTAS = ['pendiente', 'asignada', 'en_progreso', 'en_espera'];
  const PENDIENTES = ['pendiente', 'asignada', 'en_espera'];
  const PESO_PRIORIDAD = { alta: 0, media: 1, baja: 2 };
  const MAX_FILAS = 8;
  const VERDE = 'background: #E7EDE6; color: #455C4D;';

  let ordenes = [];
  let filtro = 'todas';
  let monitorOrdenes = [];
  let monitorDetenciones = [];
  let monitorSeguimientos = [];
  let monitorConflictos = [];
  let monitorEquipos = [];
  let monitorPlantas = [];
  let monitorUmbrales = [];
  let monitorTecnicos = [];
  let monitorTimer;
  let ordenEditando = null;
  let conflictoEditando = null;

  function $(id) { return document.getElementById(id); }
  function texto(id, valor) { $(id).textContent = valor; }

  /* ------------------------------ Indicadores ------------------------------ */

  function pintarResumen(r) {
    const e = r.equipos;
    const o = r.ordenes;
    const p = r.preventivo;
    const inv = r.inventario;

    texto('k1-valor', ui.numero(e.total ? (e.operativo * 100) / e.total : 0, 1));
    texto('k1-desc', e.operativo + ' de ' + e.total + ' equipos operativos');
    texto('k1-sub', 'Estado al ' + ui.fechaHora(new Date()));

    texto('k2-valor', ui.dos(e.fuera_de_servicio));
    texto('k2-desc', e.en_mantenimiento + ' adicionales en mantenimiento');
    texto('k2-alerta', e.fuera_de_servicio ? 'Requieren atención inmediata' : 'Sin equipos detenidos');

    texto('k3-valor', ui.numero(o.abiertas));
    texto('k3-desc', o.alta + ' de prioridad alta · ' + o.vencidas + ' vencidas');
    texto('k3-sub', o.correctivas + ' correctivas · ' + o.preventivas + ' preventivas');

    const cumplimiento = p.total ? Math.round((p.completadas * 100) / p.total) : null;
    texto('k4-valor', cumplimiento == null ? '—' : cumplimiento);
    texto('k4-desc', p.completadas + ' de ' + p.total + ' completadas del mes · Meta: ' + ui.config.META_CUMPLIMIENTO + '%');
    $('k4-barra').style.width = (cumplimiento || 0) + '%';

    texto('n-abiertas', o.abiertas + (o.abiertas === 1 ? ' abierta' : ' abiertas'));
    texto('t-todas', o.abiertas);
    texto('t-pendientes', o.pendientes);
    texto('t-curso', o.en_curso);
    texto('inv-resumen', inv.bajo_minimo + (inv.bajo_minimo === 1 ? ' repuesto bajo mínimo' : ' repuestos bajo mínimo') + ' · ' + inv.referencias + ' referencias en almacén');
    texto('qr-desc', 'Todos los equipos (' + e.total + ' activos)');
  }

  /* --------------------------- Órdenes de trabajo --------------------------- */

  function estadoBadge(o) {
    if (o.estado === 'en_progreso') return '<span class="status-badge status-progress">En curso</span>';
    if (o.tipo === 'preventiva' && (o.estado === 'pendiente' || o.estado === 'asignada')) {
      return '<span class="status-badge" style="' + VERDE + '">Programada</span>';
    }
    const nombre = { pendiente: 'Pendiente', asignada: 'Asignada', en_espera: 'En espera' }[o.estado] || o.estado;
    return '<span class="status-badge status-pending">' + esc(nombre) + '</span>';
  }

  function prioridadBadge(prioridad) {
    if (prioridad === 'alta') return '<span class="status-badge status-high">Alta</span>';
    if (prioridad === 'media') return '<span class="status-badge status-medium">Media</span>';
    return '<span class="status-badge" style="' + VERDE + '">Baja</span>';
  }

  function vencimiento(o) {
    if (!o.fecha_limite) return '—';
    const limite = new Date(o.fecha_limite);
    const ahora = new Date();
    const hoy = limite.toDateString() === ahora.toDateString();
    const texto = (hoy ? 'Hoy' : ui.fechaCorta(limite)) + ', ' + ui.hora(limite);
    return limite < ahora
      ? '<span style="color: var(--danger); font-weight: 600;">' + esc(texto) + ' (Vencida)</span>'
      : esc(texto);
  }

  function ordenar(lista) {
    return lista.slice().sort(function (a, b) {
      const pa = PESO_PRIORIDAD[a.prioridad];
      const pb = PESO_PRIORIDAD[b.prioridad];
      if (pa !== pb) return pa - pb;
      if (a.fecha_limite && b.fecha_limite) return new Date(a.fecha_limite) - new Date(b.fecha_limite);
      if (a.fecha_limite) return -1;
      if (b.fecha_limite) return 1;
      return new Date(b.creada_en) - new Date(a.creada_en);
    });
  }

  function filtradas() {
    const consulta = normalizar($('d-buscar').value);
    const prioridad = $('d-prioridad').value;
    const tipo = $('d-tipo').value;
    return ordenes.filter(function (o) {
      if (filtro === 'pendientes' && PENDIENTES.indexOf(o.estado) === -1) return false;
      if (filtro === 'en_curso' && o.estado !== 'en_progreso') return false;
      if (prioridad && o.prioridad !== prioridad) return false;
      if (tipo && o.tipo !== tipo) return false;
      if (!consulta) return true;
      const e = o.equipos || {};
      return normalizar([ui.codigoOT(o), o.titulo, e.nombre, e.identificador, e.ubicacion].join(' ')).includes(consulta);
    });
  }

  function filaOrden(o) {
    const e = o.equipos || {};
    const responsables = (o.orden_tecnicos || []).map(function (t) { return t.usuarios && t.usuarios.nombre; }).filter(Boolean);
    return '<tr class="mt-clicable" data-codigo="' + esc(ui.codigoOT(o)) + '" title="Ver ' + esc(ui.codigoOT(o)) + ' en Órdenes de trabajo">' +
      '<td><strong>' + esc(ui.codigoOT(o)) + '</strong><br><span style="color: var(--text-gray); font-size: 11px;">' + (o.tipo === 'preventiva' ? 'Preventiva' : 'Correctiva') + '</span></td>' +
      '<td><strong>' + esc(e.nombre || '—') + '</strong><br><span style="color: var(--text-gray); font-size: 11px;">' + esc(e.ubicacion || '') + '</span></td>' +
      '<td>' + prioridadBadge(o.prioridad) + '</td>' +
      '<td>' + estadoBadge(o) + '</td>' +
      '<td>' + (responsables.length ? esc(responsables.join(', ')) : 'Sin asignar') + '</td>' +
      '<td>' + vencimiento(o) + '</td></tr>';
  }

  function dibujarOrdenes() {
    const lista = ordenar(filtradas());
    const visibles = lista.slice(0, MAX_FILAS);
    $('cuerpo-ordenes').innerHTML = visibles.length
      ? visibles.map(filaOrden).join('')
      : '<tr><td colspan="6" class="mt-vacio">No hay órdenes abiertas con estos filtros.</td></tr>';
    texto('pie-ordenes', lista.length > MAX_FILAS
      ? 'Mostrando las ' + MAX_FILAS + ' más urgentes de ' + lista.length + '. Abre el historial para ver todas.'
      : '');
  }

  function exportarOrdenes() {
    const filas = [['Orden', 'Tipo', 'Equipo', 'Ubicación', 'Prioridad', 'Estado', 'Responsables', 'Vencimiento']];
    ordenar(filtradas()).forEach(function (o) {
      const e = o.equipos || {};
      filas.push([ui.codigoOT(o), o.tipo, e.nombre || '', e.ubicacion || '', o.prioridad, o.estado,
        (o.orden_tecnicos || []).map(function (t) { return t.usuarios && t.usuarios.nombre; }).filter(Boolean).join(', '),
        o.fecha_limite ? ui.fechaHora(o.fecha_limite) : '']);
    });
    ui.descargarCsv('ordenes-abiertas.csv', filas);
  }

  /* --------------------------- Monitoreo HU-6 --------------------------- */

  function duracion(desde) {
    if (!desde) return 'Sin inicio registrado';
    const ms = Date.now() - new Date(desde).getTime();
    if (!Number.isFinite(ms) || ms < 0) return 'Fecha no disponible';
    const minutos = Math.floor(ms / 60000);
    return Math.floor(minutos / 60) + ' h ' + String(minutos % 60).padStart(2, '0') + ' min';
  }

  function intervaloHoras(valor) {
    const partes = String(valor || '').match(/^(?:(\d+) days? )?(\d+):(\d+):(\d+)/);
    if (partes) return Number(partes[1] || 0) * 24 + Number(partes[2]) + Number(partes[3]) / 60;
    const horas = String(valor || '').match(/^(?:(\d+) days? )?(\d+(?:\.\d+)?) hours?$/);
    return horas ? Number(horas[1] || 0) * 24 + Number(horas[2]) : null;
  }

  function excedeDetencion(fila) {
    const umbral = monitorUmbrales.find(function (u) { return u.criticidad === fila.criticidad; });
    const horas = umbral ? intervaloHoras(umbral.detencion_interval) : 4;
    return horas != null && fila.detencion_desde && Date.now() - new Date(fila.detencion_desde).getTime() > horas * 3600000;
  }

  function excedeOrden(fila) {
    if (fila.detencion_desde) return excedeDetencion(fila);
    return ['pendiente', 'asignada'].includes(fila.estado_orden) && ['media', 'baja'].includes(fila.prioridad)
      && Date.now() - new Date(fila.contador_desde).getTime() > 24 * 3600000;
  }

  function filtrosMonitor(fila, esOrden) {
    const planta = $('monitor-planta').value;
    const area = $('monitor-area').value;
    const estado = $('monitor-estado').value;
    const prioridad = $('monitor-prioridad').value;
    const tecnico = $('monitor-tecnico').value;
    if (planta && !equipoEnPlanta(fila.equipo_id, planta)) return false;
    if (area && fila.area !== area) return false;
    const estadoEquipo = esOrden ? fila.estado_equipo : fila.estado;
    if (estado && estadoEquipo !== estado && !(estado === 'detenido' && estadoEquipo === 'fuera_de_servicio')) return false;
    if (prioridad && fila.prioridad !== prioridad) return false;
    if (tecnico && fila.tecnico_id !== tecnico) return false;
    return true;
  }

  function equipoEnPlanta(equipoId, plantaId) {
    const equipo = monitorEquipos.find(function (e) { return e.id === equipoId; });
    return equipo && equipo.planta_id === plantaId;
  }

  function pintarMonitoreo() {
    const detenidos = monitorDetenciones.filter(function (d) { return filtrosMonitor(d, false); })
      .sort(function (a, b) { return Number(excedeDetencion(b)) - Number(excedeDetencion(a)) || new Date(a.detencion_desde) - new Date(b.detencion_desde); });
    $('monitor-detenciones').innerHTML = detenidos.length ? detenidos.map(function (d) {
      const alerta = excedeDetencion(d);
      return '<tr class="' + (alerta ? 'monitor-critico' : '') + '"><td><strong>' + esc(d.identificador || d.nombre || 'Equipo') + '</strong><br>' + esc(d.nombre || '') + ' · ' + esc(d.area || 'Sin área') + '</td>' +
        '<td>' + esc(d.criticidad || '—') + '</td><td>' + esc(d.tecnico_nombre || 'Sin asignar') + '</td><td>' + esc(d.detencion_desde ? ui.fechaHora(d.detencion_desde) : 'Sin inicio registrado') + '</td>' +
        '<td>' + esc(duracion(d.detencion_desde)) + '</td><td>' + (alerta ? 'Excede umbral operativo' : '—') + '</td></tr>';
    }).join('') : '<tr><td colspan="6" class="mt-vacio">No hay equipos detenidos con estos filtros.</td></tr>';

    const activas = monitorOrdenes.filter(function (o) { return filtrosMonitor(o, true); })
      .sort(function (a, b) { return Number(excedeOrden(b)) - Number(excedeOrden(a)) || (PESO_PRIORIDAD[a.prioridad] ?? 3) - (PESO_PRIORIDAD[b.prioridad] ?? 3); });
    $('monitor-ordenes').innerHTML = activas.length ? activas.map(function (o) {
      const alerta = excedeOrden(o);
      const seguimiento = [o.seguimiento_activo ? 'Operativo con Observaciones: seguimiento activo' : '',
        Number(o.conflictos_sync_pendientes) ? o.conflictos_sync_pendientes + ' conflicto(s) de sincronización' : ''].filter(Boolean).join(' · ');
      return '<tr class="' + (alerta ? 'monitor-critico' : '') + '"><td><strong>OT-' + esc(String(o.numero).padStart(4, '0')) + '</strong><br>' + esc(o.equipo_identificador || '') + ' · ' + esc(o.equipo_nombre || '') + ' · ' + esc(o.area || 'Sin área') + '</td>' +
        '<td>' + esc(o.estado_orden.replaceAll('_', ' ')) + '</td><td>' + prioridadBadge(o.prioridad) + '</td><td>' + esc(o.tecnico_nombre || 'Sin asignar') + '</td>' +
        '<td>' + esc(duracion(o.contador_desde)) + '<br><small>Reparación efectiva: ' + esc(o.tiempo_efectivo || '0') + '<br>Detención total: ' + esc(o.tiempo_total_detencion || '0') + '</small></td>' +
        '<td>' + (alerta ? '<strong>Excede umbral operativo</strong><br>' : '') + esc(seguimiento || '—') + '</td>' +
        '<td><button type="button" class="btn btn-outline" data-monitor-orden="' + esc(o.orden_id) + '">Gestionar</button></td></tr>';
    }).join('') : '<tr><td colspan="7" class="mt-vacio">No hay órdenes activas con estos filtros.</td></tr>';

    const seguimientos = monitorSeguimientos.filter(function (s) {
      const e = s.equipos || {};
      return (!$('monitor-planta').value || equipoEnPlanta(s.equipo_id, $('monitor-planta').value))
        && (!$('monitor-area').value || e.area === $('monitor-area').value)
        && (!$('monitor-estado').value || e.estado === $('monitor-estado').value)
        && !$('monitor-prioridad').value && !$('monitor-tecnico').value;
    });
    $('monitor-seguimientos').innerHTML = seguimientos.length ? seguimientos.map(function (s) {
      const e = s.equipos || {};
      return '<tr><td><strong>' + esc(e.identificador || e.nombre || 'Equipo') + '</strong><br>' + esc(e.nombre || '') + ' · ' + esc(e.area || 'Sin área') + '</td><td>' + esc((e.estado || '').replaceAll('_', ' ')) + '</td><td>' + esc(s.observacion || 'Sin detalle') + '</td><td>' + esc(ui.fechaHora(s.creado_en)) + '</td></tr>';
    }).join('') : '<tr><td colspan="4" class="mt-vacio">No hay seguimientos activos con estos filtros.</td></tr>';

    const conflictos = monitorConflictos.filter(function (c) {
      const equipo = c.intervenciones && c.intervenciones.ordenes_trabajo && c.intervenciones.ordenes_trabajo.equipos || {};
      return (!$('monitor-planta').value || equipoEnPlanta(equipo.id, $('monitor-planta').value))
        && (!$('monitor-area').value || equipo.area === $('monitor-area').value);
    });
    $('monitor-conflictos').innerHTML = conflictos.length ? conflictos.map(function (c) {
      const orden = c.intervenciones && c.intervenciones.ordenes_trabajo || {};
      const equipo = orden.equipos || {};
      return '<tr><td>OT-' + esc(String(orden.numero || '').padStart(4, '0')) + '<br>' + esc(equipo.identificador || equipo.nombre || 'Equipo') + '</td>' +
        '<td>' + esc(ui.fechaHora(c.iniciado_en)) + ' — ' + esc(c.finalizado_en ? ui.fechaHora(c.finalizado_en) : 'abierto') + '<br>Turno: ' + esc(c.turno) + '</td>' +
        '<td>' + esc(c.diagnostico || '—') + '<br>' + esc(c.acciones || c.observaciones || '') + '</td>' +
        '<td><button type="button" class="btn btn-outline" data-monitor-conflicto="' + esc(c.id) + '">Resolver</button></td></tr>';
    }).join('') : '<tr><td colspan="4" class="mt-vacio">No hay conflictos pendientes.</td></tr>';
  }

  function pintarFiltrosMonitor() {
    const plantaActual = $('monitor-planta').value;
    $('monitor-planta').innerHTML = '<option value="">Todas</option>' + monitorPlantas.map(function (p) {
      return '<option value="' + esc(p.id) + '">' + esc(p.nombre) + '</option>';
    }).join('');
    $('monitor-planta').value = monitorPlantas.some(function (p) { return p.id === plantaActual; }) ? plantaActual : '';
    const areaActual = $('monitor-area').value;
    const tecnicoActual = $('monitor-tecnico').value;
    const areas = Array.from(new Set(monitorOrdenes.concat(monitorDetenciones).map(function (x) { return x.area; }).filter(Boolean))).sort();
    $('monitor-area').innerHTML = '<option value="">Todas</option>' + areas.map(function (a) { return '<option value="' + esc(a) + '">' + esc(a) + '</option>'; }).join('');
    $('monitor-area').value = areas.includes(areaActual) ? areaActual : '';
    const responsables = Array.from(new Map(monitorOrdenes.concat(monitorDetenciones).filter(function (x) { return x.tecnico_id; })
      .map(function (x) { return [x.tecnico_id, x.tecnico_nombre || 'Técnico']; })).entries()).sort(function (a, b) { return a[1].localeCompare(b[1]); });
    $('monitor-tecnico').innerHTML = '<option value="">Todos</option>' + responsables.map(function (x) { return '<option value="' + esc(x[0]) + '">' + esc(x[1]) + '</option>'; }).join('');
    $('monitor-tecnico').value = responsables.some(function (x) { return x[0] === tecnicoActual; }) ? tecnicoActual : '';
  }

  function pintarUmbrales() {
    $('monitor-umbrales-campos').innerHTML = monitorUmbrales.map(function (u) {
      const horas = intervaloHoras(u.detencion_interval);
      return '<form class="monitor-umbral-form" data-criticidad="' + esc(u.criticidad) + '"><label>Criticidad ' + esc(u.criticidad) +
        ' <input type="number" min="0.25" step="0.25" required value="' + esc(horas) + '"> horas</label> <button type="submit" class="btn btn-outline">Guardar</button></form>';
    }).join('');
  }

  async function cargarMonitoreo() {
    try {
      const r = await Promise.all([datos.listarMonitoreoOrdenes(), datos.listarMonitoreoDetenciones(), datos.listarUmbralesOperativos(), datos.listarSeguimientosActivos(), datos.listarConflictosTramos(), datos.listarEquipos(), datos.listarPlantas()]);
      monitorOrdenes = r[0]; monitorDetenciones = r[1]; monitorUmbrales = r[2]; monitorSeguimientos = r[3]; monitorConflictos = r[4]; monitorEquipos = r[5]; monitorPlantas = r[6];
      pintarFiltrosMonitor(); pintarUmbrales(); pintarMonitoreo();
      texto('monitoreo-actualizado', 'Actualizado: ' + ui.fechaHora(new Date()));
      $('monitor-error').hidden = true;
    } catch (error) {
      $('monitor-error').textContent = 'No se pudo actualizar el monitoreo: ' + ui.mensajeError(error);
      $('monitor-error').hidden = false;
    }
  }

  async function abrirGestion(id) {
    const fila = monitorOrdenes.find(function (o) { return o.orden_id === id; });
    if (!fila) return;
    try {
      ordenEditando = await datos.obtenerOrden(id);
      monitorTecnicos = await datos.listarTecnicos({ especialidad: ordenEditando.especialidad_requerida });
      $('monitor-dialogo-contexto').textContent = 'OT-' + String(fila.numero).padStart(4, '0') + ' · ' + (ordenEditando.especialidad_requerida || '') + ' · ' + fila.estado_orden;
      $('monitor-nuevo-tecnico').innerHTML = '<option value="">Sin cambio de especialista</option>' + monitorTecnicos.map(function (t) {
        return '<option value="' + esc(t.id) + '">' + esc(t.nombre) + '</option>';
      }).join('');
      $('monitor-nuevo-tecnico').value = fila.tecnico_id || '';
      $('monitor-nueva-prioridad').value = fila.prioridad;
      $('monitor-motivo').value = '';
      $('monitor-dialogo-error').hidden = true;
      $('monitor-dialogo').showModal();
    } catch (error) { $('monitor-error').textContent = ui.mensajeError(error); $('monitor-error').hidden = false; }
  }

  async function guardarGestion(evento) {
    evento.preventDefault();
    const nuevo = $('monitor-nuevo-tecnico').value;
    const prioridad = $('monitor-nueva-prioridad').value;
    const motivo = $('monitor-motivo').value.trim();
    const fila = monitorOrdenes.find(function (o) { return ordenEditando && o.orden_id === ordenEditando.id; });
    if (!fila || (!nuevo && nuevo !== (fila.tecnico_id || ''))) return;
    if (nuevo === (fila.tecnico_id || '') && prioridad === fila.prioridad) { $('monitor-dialogo').close(); return; }
    if (!motivo) return;
    $('monitor-guardar').disabled = true;
    try {
      await datos.cambiarResponsablePrioridad(ordenEditando.id, nuevo || null, prioridad, motivo);
      $('monitor-dialogo').close();
      await cargarMonitoreo();
    } catch (error) {
      $('monitor-dialogo-error').textContent = 'No se pudo actualizar la orden: ' + ui.mensajeError(error);
      $('monitor-dialogo-error').hidden = false;
    } finally { $('monitor-guardar').disabled = false; }
  }

  async function guardarUmbral(evento) {
    const form = evento.target.closest('form[data-criticidad]');
    if (!form) return;
    evento.preventDefault();
    const horas = Number(form.querySelector('input').value);
    if (!Number.isFinite(horas) || horas <= 0) return;
    const boton = form.querySelector('button'); boton.disabled = true;
    try {
      const perfil = window.mantto.perfilActual;
      await datos.actualizarUmbralOperativo(form.dataset.criticidad, horas, perfil && perfil.id);
      $('monitor-umbral-error').hidden = true;
      await cargarMonitoreo();
    } catch (error) {
      $('monitor-umbral-error').textContent = 'No se pudo guardar el umbral: ' + ui.mensajeError(error);
      $('monitor-umbral-error').hidden = false;
    } finally { boton.disabled = false; }
  }

  function abrirConflicto(id) {
    conflictoEditando = monitorConflictos.find(function (c) { return c.id === id; });
    if (!conflictoEditando) return;
    const orden = conflictoEditando.intervenciones && conflictoEditando.intervenciones.ordenes_trabajo || {};
    $('monitor-conflicto-contexto').textContent = 'OT-' + String(orden.numero || '').padStart(4, '0') + ' · ' +
      ui.fechaHora(conflictoEditando.iniciado_en) + ' — ' + (conflictoEditando.finalizado_en ? ui.fechaHora(conflictoEditando.finalizado_en) : 'abierto');
    $('monitor-conflicto-accion').value = 'aprobar_integrar';
    $('monitor-conflicto-detalle').value = '';
    $('monitor-conflicto-error').hidden = true;
    $('monitor-dialogo-conflicto').showModal();
  }

  async function guardarConflicto(evento) {
    evento.preventDefault();
    if (!conflictoEditando) return;
    const accion = $('monitor-conflicto-accion').value;
    const detalle = $('monitor-conflicto-detalle').value.trim();
    if (!detalle) return;
    const boton = $('monitor-conflicto-guardar'); boton.disabled = true;
    try {
      await datos.resolverConflictoTramo(conflictoEditando.id, accion, detalle);
      $('monitor-dialogo-conflicto').close();
      conflictoEditando = null;
      await cargarMonitoreo();
    } catch (error) {
      $('monitor-conflicto-error').textContent = 'No se pudo resolver el conflicto: ' + ui.mensajeError(error);
      $('monitor-conflicto-error').hidden = false;
    } finally { boton.disabled = false; }
  }

  /* ----------------------------- Inventario y QR ----------------------------- */

  function pintarInventario(items) {
    const criticos = items.filter(function (i) { return i.estado !== 'disponible'; }).sort(function (a, b) {
      if (a.estado !== b.estado) return a.estado === 'agotado' ? -1 : 1;
      return Number(a.stock_actual) - Number(b.stock_actual);
    }).slice(0, 5);
    $('cuerpo-inventario').innerHTML = criticos.length
      ? criticos.map(function (i) {
        const agotado = i.estado === 'agotado';
        return '<tr class="mt-clicable" data-buscar="' + esc(i.nombre) + '">' +
          '<td><strong>' + esc(i.nombre) + '</strong><br><span style="color: var(--text-gray); font-size: 11px;">' + esc(i.sku + (i.categoria ? ' · ' + i.categoria : '')) + '</span></td>' +
          '<td style="color: var(--' + (agotado ? 'danger' : 'warning') + '); font-weight: bold; font-size: 16px;">' + esc(ui.numero(Number(i.stock_actual), 3)) + '</td>' +
          '<td>' + esc(ui.numero(Number(i.stock_minimo), 3)) + '</td>' +
          '<td><span class="status-badge ' + (agotado ? 'status-high' : 'status-pending') + '">' + (agotado ? 'Agotado' : 'Reponer') + '</span></td></tr>';
      }).join('')
      : '<tr><td colspan="4" class="mt-vacio">Ningún repuesto bajo el mínimo.</td></tr>';
  }

  function pintarQr(equipos) {
    const pendientes = equipos.filter(function (e) { return !e.qr_impreso_en; }).length;
    texto('qr-pendientes', pendientes
      ? pendientes + (pendientes === 1 ? ' etiqueta pendiente de impresión' : ' etiquetas pendientes de impresión')
      : 'Todas las etiquetas están impresas');
  }

  /* --------------------------------- Inicio --------------------------------- */

  ui.iniciar(async function () {
    texto('filtro-planta', ui.config.PLANTA);
    $('filtro-planta').innerHTML = '<option>' + esc(ui.config.PLANTA) + '</option>';
    $('filtro-fecha').innerHTML = '<option>Hoy · ' + esc(ui.fecha(new Date())) + '</option>';

    const r = await Promise.all([
      datos.resumenOperacion(),
      datos.listarOrdenes({ estados: ABIERTAS, limite: 200 }),
      datos.listarInventario(),
      datos.listarEquipos()
    ]);
    ordenes = r[1];
    pintarResumen(r[0]);
    dibujarOrdenes();
    pintarInventario(r[2]);
    pintarQr(r[3]);

    await cargarMonitoreo();
    ['monitor-planta', 'monitor-area', 'monitor-estado', 'monitor-prioridad', 'monitor-tecnico'].forEach(function (id) { $(id).addEventListener('change', pintarMonitoreo); });
    $('monitor-actualizar').addEventListener('click', cargarMonitoreo);
    $('monitor-ordenes').addEventListener('click', function (evento) {
      const boton = evento.target.closest('[data-monitor-orden]');
      if (boton) abrirGestion(boton.dataset.monitorOrden);
    });
    $('monitor-form').addEventListener('submit', guardarGestion);
    $('monitor-cancelar').addEventListener('click', function () { $('monitor-dialogo').close(); });
    $('monitor-umbrales-campos').addEventListener('submit', guardarUmbral);
    $('monitor-conflictos').addEventListener('click', function (evento) {
      const boton = evento.target.closest('[data-monitor-conflicto]');
      if (boton) abrirConflicto(boton.dataset.monitorConflicto);
    });
    $('monitor-form-conflicto').addEventListener('submit', guardarConflicto);
    $('monitor-conflicto-cancelar').addEventListener('click', function () { $('monitor-dialogo-conflicto').close(); });
    monitorTimer = setInterval(function () { cargarMonitoreo(); }, 60000);
    window.addEventListener('pagehide', function () { clearInterval(monitorTimer); });

    document.querySelectorAll('.tab-orden').forEach(function (boton) {
      boton.addEventListener('click', function () {
        filtro = boton.dataset.filtro;
        document.querySelectorAll('.tab-orden').forEach(function (otro) {
          const activo = otro === boton;
          otro.className = 'btn tab-orden' + (activo ? '' : ' btn-outline');
          otro.style.cssText = activo ? 'background: var(--primary-dark); color: white;' : 'border: none; background: var(--bg-light);';
        });
        dibujarOrdenes();
      });
    });
    $('d-buscar').addEventListener('input', dibujarOrdenes);
    $('d-prioridad').addEventListener('change', dibujarOrdenes);
    $('d-tipo').addEventListener('change', dibujarOrdenes);
    $('btn-exportar').addEventListener('click', exportarOrdenes);
    $('btn-nueva').addEventListener('click', function () {
      window.location.href = '../OrdenTrabajo/OrdenTrabajo.html?nueva=1';
    });
    $('btn-gestionar').addEventListener('click', function () { window.location.href = '../Inventario/Inventario.html'; });
    $('btn-qr').addEventListener('click', function () { window.location.href = '../CodigoQR/CodigoQR.html'; });

    $('cuerpo-ordenes').addEventListener('click', function (evento) {
      const fila = evento.target.closest('tr[data-codigo]');
      if (fila) {
        window.location.href = '../OrdenTrabajo/OrdenTrabajo.html?periodo=anio&buscar=' + encodeURIComponent(fila.dataset.codigo);
      }
    });
    $('cuerpo-inventario').addEventListener('click', function (evento) {
      const fila = evento.target.closest('tr[data-buscar]');
      if (fila) window.location.href = '../Inventario/Inventario.html?buscar=' + encodeURIComponent(fila.dataset.buscar);
    });
    ui.conectarBusquedaGlobal(function (t) { $('d-buscar').value = t; dibujarOrdenes(); });
  }, ['supervisor', 'admin'], 'dashboard');
})();
