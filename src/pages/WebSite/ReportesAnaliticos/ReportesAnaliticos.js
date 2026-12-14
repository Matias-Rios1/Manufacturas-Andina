/**
 * ReportesAnaliticos.js
 * Página «Reportes analíticos» conectada a Supabase.
 *
 * - Todo el contenido viene de la función reporte_analitico para el período elegido.
 * - «Ver historial» abre el historial de órdenes filtrado por el equipo.
 * - Exportar descarga un CSV con el reporte; Descargar PDF abre el cuadro de impresión.
 */
(function () {
  'use strict';

  const ui = window.mantto.ui;
  const datos = window.mantto.datos;
  const esc = ui.esc;

  const PERIODOS = ui.periodos();
  const TIPOS_FALLA = { vibracion: 'Vibración', fuga: 'Fugas', ruido: 'Ruido', otra: 'Otra falla', sin_clasificar: 'Sin aviso asociado' };
  let reporte = null;
  let avisosPeriodo = [];

  function $(id) { return document.getElementById(id); }
  function texto(id, valor) { $(id).textContent = valor; }
  function periodoActual() {
    return PERIODOS.find(function (p) { return p.id === $('f-periodo').value; }) || PERIODOS[0];
  }

  /* ------------------------------- Indicadores ------------------------------- */

  function pintarIndicadores(r) {
    const d = r.disponibilidad;
    const m = r.mttr;
    const p = r.preventivo;
    const rec = r.recurrentes;
    const meta = ui.config.META_CUMPLIMIENTO;

    texto('r1-valor', ui.porcentaje(d.operativos, d.total, 1));
    texto('r1-detalle', d.operativos + ' de ' + d.total + ' equipos operativos');
    texto('r1-tendencia', 'Estado actual de la planta');

    texto('r2-valor', m.horas == null ? '—' : ui.numero(m.horas, 1) + ' h');
    texto('r2-detalle', 'MTTR · ' + m.casos + (m.casos === 1 ? ' correctiva cerrada' : ' correctivas cerradas'));
    texto('r2-tendencia', ui.variacion(m.horas, m.horas_anterior));

    const cumplimiento = p.total ? Math.round((p.completadas * 100) / p.total) : null;
    texto('r3-valor', cumplimiento == null ? '—' : cumplimiento + ' %');
    texto('r3-detalle', p.completadas + ' de ' + p.total + ' completadas');
    texto('r3-tendencia', cumplimiento == null
      ? 'Sin órdenes preventivas en el período'
      : (cumplimiento >= meta ? 'Meta: ' + meta + ' % · Meta alcanzada' : 'Meta: ' + meta + ' % · Brecha de ' + (meta - cumplimiento) + ' pp'));

    const n = Math.min(3, r.equipos_recurrentes.length);
    const concentran = n === 1 ? '1 equipo concentra ' : n + ' equipos concentran ';
    texto('r4-valor', ui.numero(rec.recurrentes));
    texto('r4-detalle', 'De ' + rec.fallas + ' órdenes correctivas · ' + ui.porcentaje(rec.recurrentes, rec.fallas, 0));
    texto('r4-tendencia', n ? concentran + rec.top3 + ' casos' : 'Sin fallas recurrentes en el período');
  }

  /* --------------------------------- Gráficos --------------------------------- */

  function pintarEspecialidades(lista) {
    const contenedor = $('grafico-especialidad');
    const valores = lista.reduce(function (todos, e) { return todos.concat([e.actual, e.anterior]); }, []).filter(function (v) { return v != null; });
    if (!valores.length) {
      contenedor.innerHTML = '<p class="mt-vacio" style="width:100%">No hay órdenes correctivas cerradas en el período.</p>';
      return;
    }
    const maximo = Math.max.apply(null, valores);
    const alto = function (v) { return v == null ? 0 : Math.max(4, (v / maximo) * 100); };
    contenedor.innerHTML = lista.map(function (e) {
      return '<div class="bar-group">' +
        '<div class="bar bg-dark" style="height:' + alto(e.actual) + '%" title="Período seleccionado: ' + (e.actual == null ? 'sin datos' : esc(ui.numero(e.actual, 1)) + ' h') + '"></div>' +
        '<div class="bar bg-light" style="height:' + alto(e.anterior) + '%" title="Período anterior: ' + (e.anterior == null ? 'sin datos' : esc(ui.numero(e.anterior, 1)) + ' h') + '"></div>' +
        '<span>' + esc(e.especialidad) + '</span></div>';
    }).join('');
  }

  function pintarTipos(lista, recurrentes) {
    texto('sub-tipos', recurrentes + ' casos recurrentes de ' + reporte.recurrentes.fallas + ' órdenes correctivas');
    $('lista-tipos').innerHTML = lista.length
      ? lista.map(function (t, i) {
        const pct = recurrentes ? Math.round((t.casos * 100) / recurrentes) : 0;
        return '<div class="progress-item"><div class="progress-labels"><span>' + esc(TIPOS_FALLA[t.tipo] || t.tipo) + '</span><span>' + t.casos + ' · ' + pct + ' %</span></div>' +
          '<div class="progress-track"><div class="progress-fill' + (i ? ' bg-green' : '') + '" style="width:' + pct + '%"></div></div></div>';
      }).join('')
      : '<p class="mt-vacio">No hay fallas recurrentes en el período.</p>';

    const caja = $('conclusion-tipos');
    caja.hidden = lista.length === 0;
    if (lista.length) {
      const principales = lista.slice(0, 2);
      const suma = principales.reduce(function (s, t) { return s + t.casos; }, 0);
      const nombres = principales.map(function (t) { return TIPOS_FALLA[t.tipo] || t.tipo; }).join(' y ');
      caja.textContent = nombres + (principales.length > 1 ? ' concentran ' : ' concentra ') + suma + ' de ' + recurrentes + ' casos (' + ui.porcentaje(suma, recurrentes, 0) + ').';
    }
  }

  function pintarTecnicos(lista) {
    $('cuerpo-tecnicos').innerHTML = lista.length
      ? lista.map(function (t) {
        return '<tr><td>' + esc(t.nombre) + '</td><td>' + t.completadas + '</td><td>' + (t.mttr == null ? '—' : esc(ui.numero(t.mttr, 1)) + ' h') +
          '</td><td class="text-green">' + (t.dentro_plazo == null ? '—' : esc(ui.numero(t.dentro_plazo)) + ' %') + '</td></tr>';
      }).join('')
      : '<tr><td colspan="4" class="mt-vacio">No hay órdenes completadas en el período.</td></tr>';
  }

  function pintarEquipos(lista, p) {
    const n = Math.min(3, lista.length);
    texto('sub-equipos', n ? (n === 1 ? '1 equipo concentra ' : n + ' equipos concentran ') + reporte.recurrentes.top3 + ' de los ' + reporte.recurrentes.recurrentes + ' casos' : 'Sin equipos con fallas repetidas');
    $('cuerpo-equipos').innerHTML = lista.length
      ? lista.map(function (e) {
        const enlace = '../OrdenTrabajo/OrdenTrabajo.html?periodo=' + encodeURIComponent(p.id) + '&buscar=' + encodeURIComponent(e.nombre);
        return '<tr><td>' + esc(e.nombre) + '</td><td>' + e.casos + '</td><td><a href="' + esc(enlace) + '" class="link">Ver historial</a></td></tr>';
      }).join('')
      : '<tr><td colspan="3" class="mt-vacio">No hay equipos con dos o más fallas en el período.</td></tr>';
  }

  function pintarAvisos(lista) {
    texto('sub-avisos', lista.length + (lista.length === 1
      ? ' aviso enviado durante el período seleccionado'
      : ' avisos enviados durante el período seleccionado'));
    $('cuerpo-avisos').innerHTML = lista.length
      ? lista.map(function (a) {
        const equipo = a.equipos || {};
        const autor = a.reportado_por || {};
        return '<tr><td>' + esc(ui.fechaHora(a.reportado_en)) + '</td>' +
          '<td>' + esc([equipo.identificador, equipo.nombre].filter(Boolean).join(' — ') || 'Equipo sin datos') + '</td>' +
          '<td>' + esc(TIPOS_FALLA[a.tipo_falla] || a.tipo_falla || '—') + '</td>' +
          '<td>' + esc(autor.nombre || 'Sin nombre disponible') + '</td>' +
          '<td class="descripcion-aviso">' + esc(a.descripcion || 'Sin descripción') + '</td>' +
          '<td>' + esc(a.estado || '—') + '</td></tr>';
      }).join('')
      : '<tr><td colspan="6" class="mt-vacio">No hay avisos registrados en este período.</td></tr>';
  }

  /* ----------------------------------- Carga ----------------------------------- */

  async function cargar() {
    const p = periodoActual();
    reporte = await datos.reporteAnalitico(p.desde, p.hasta);
    texto('actualizado', 'Datos actualizados · ' + ui.fechaHora(new Date()) + ' · ' + ui.rangoTexto(p));
    pintarIndicadores(reporte);
    pintarEspecialidades(reporte.por_especialidad);
    pintarTipos(reporte.por_tipo, reporte.recurrentes.recurrentes);
    pintarTecnicos(reporte.por_tecnico);
    pintarEquipos(reporte.equipos_recurrentes, p);
    try {
      avisosPeriodo = await datos.listarAvisos(ui.limitesISO(p));
      pintarAvisos(avisosPeriodo);
    } catch (error) {
      avisosPeriodo = [];
      texto('sub-avisos', 'No se pudieron cargar los avisos.');
      $('cuerpo-avisos').innerHTML = '<tr><td colspan="6" class="mt-vacio">No se pudieron consultar los avisos. Revisa la conexión y vuelve a actualizar.</td></tr>';
    }
  }

  function actualizar() {
    cargar().catch(function (error) { ui.aviso('No se pudo actualizar el reporte: ' + ui.mensajeError(error)); });
  }

  function exportar() {
    if (!reporte) return;
    const p = periodoActual();
    const filas = [
      ['Reporte analítico', ui.config.PLANTA, ui.rangoTexto(p)],
      [],
      ['Disponibilidad', reporte.disponibilidad.operativos + ' de ' + reporte.disponibilidad.total + ' equipos operativos'],
      ['Tiempo medio de resolución (h)', reporte.mttr.horas == null ? '' : reporte.mttr.horas, 'Período anterior (h)', reporte.mttr.horas_anterior == null ? '' : reporte.mttr.horas_anterior],
      ['Mantención preventiva', reporte.preventivo.completadas + ' de ' + reporte.preventivo.total + ' completadas'],
      ['Fallas recurrentes', reporte.recurrentes.recurrentes + ' de ' + reporte.recurrentes.fallas + ' órdenes correctivas'],
      [],
      ['Especialidad', 'MTTR período (h)', 'MTTR anterior (h)']
    ];
    reporte.por_especialidad.forEach(function (e) { filas.push([e.especialidad, e.actual == null ? '' : e.actual, e.anterior == null ? '' : e.anterior]); });
    filas.push([], ['Tipo de falla recurrente', 'Casos']);
    reporte.por_tipo.forEach(function (t) { filas.push([TIPOS_FALLA[t.tipo] || t.tipo, t.casos]); });
    filas.push([], ['Técnico', 'Completadas', 'MTTR (h)', 'Dentro del plazo (%)']);
    reporte.por_tecnico.forEach(function (t) { filas.push([t.nombre, t.completadas, t.mttr == null ? '' : t.mttr, t.dentro_plazo == null ? '' : t.dentro_plazo]); });
    filas.push([], ['Equipo', 'Casos']);
    reporte.equipos_recurrentes.forEach(function (e) { filas.push([e.nombre, e.casos]); });
    filas.push([], ['AVISOS DE FALLA DEL PERÍODO'], ['Fecha', 'Equipo', 'Tipo', 'Reportado por', 'Descripción', 'Estado']);
    avisosPeriodo.forEach(function (a) {
      const equipo = a.equipos || {};
      filas.push([a.reportado_en, [equipo.identificador, equipo.nombre].filter(Boolean).join(' — '),
        TIPOS_FALLA[a.tipo_falla] || a.tipo_falla || '', (a.reportado_por || {}).nombre || '',
        a.descripcion || '', a.estado || '']);
    });
    ui.descargarCsv('reporte-analitico.csv', filas);
  }

  ui.iniciar(async function () {
    $('f-planta').innerHTML = '<option>' + esc(ui.config.PLANTA) + '</option>';
    $('f-periodo').innerHTML = PERIODOS.map(function (p) {
      return '<option value="' + p.id + '">' + esc(p.etiqueta + ' · ' + ui.rangoTexto(p)) + '</option>';
    }).join('');
    $('f-periodo').addEventListener('change', actualizar);
    $('btn-actualizar').addEventListener('click', actualizar);
    $('btn-exportar').addEventListener('click', exportar);
    $('btn-pdf').addEventListener('click', function () { window.print(); });
    ui.conectarBusquedaGlobal();
    await cargar();
  }, ['supervisor', 'admin', 'jefatura'], 'reportes');
})();
