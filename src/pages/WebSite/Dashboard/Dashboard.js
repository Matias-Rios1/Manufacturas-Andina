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