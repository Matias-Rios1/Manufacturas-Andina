/**
 * OrdenTrabajo.js
 * Página «Historial de órdenes de trabajo» conectada a Supabase (HU-3 · CA-3-1 a CA-3-5).
 *
 * - Indicadores: provienen de la función reporte_analitico para el período elegido.
 * - Tabla: órdenes del período con filtros por estado, técnico y búsqueda (?buscar=..., ?periodo=...).
 * - Nueva orden: creación desde aviso pendiente o directa, filtrado de técnicos por especialidad
 *   y prioridad alta obligatoria ante riesgo de seguridad o equipo fuera de servicio.
 */
(function () {
  'use strict';

  const ui = window.mantto.ui;
  const datos = window.mantto.datos;
  const esc = ui.esc;
  const normalizar = ui.normalizar;

  const TAMANO_PAGINA = 10;
  const ESTADOS = {
    pendiente: { texto: 'Pendiente', clase: 'pending', resolucion: 'Sin asignar' },
    asignada: { texto: 'Asignada', clase: 'pending', resolucion: 'Sin iniciar' },
    en_progreso: { texto: 'En curso', clase: 'in-progress', resolucion: 'En ejecución' },
    en_espera: { texto: 'En espera', clase: 'pending', resolucion: 'En espera' },
    completada: { texto: 'Completada', clase: 'completed' },
    cancelada: { texto: 'Cancelada', clase: 'completed', resolucion: '—' }
  };

  const PERIODOS = ui.periodos();
  let ordenes = [];
  let visibles = [];
  let paginaActual = 1;
  let perfil = null;
  let catalogos = { equipos: [], tecnicos: [], especialidades: [], avisos: [] };
  let ordenEnAsignacionId = null;

  const el = {
    periodo: document.getElementById('f-periodo'),
    estado: document.getElementById('f-estado'),
    tecnico: document.getElementById('f-tecnico'),
    busqueda: document.getElementById('buscar-orden'),
    cuerpo: document.getElementById('cuerpo-ordenes'),
    conteo: document.getElementById('conteo-resultados'),
    resumen: document.getElementById('resumen-ordenes'),
    paginacion: document.getElementById('paginacion-ordenes'),
    dialogo: document.getElementById('dlg-orden'),
    dialogoAsignacion: document.getElementById('dlg-asignacion')
  };

  function campo(id) { return document.getElementById(id); }
  function texto(id, valor) { document.getElementById(id).textContent = valor; }

  function periodoActual() {
    return PERIODOS.find(function (p) { return p.id === el.periodo.value; }) || PERIODOS[0];
  }

  function estadoVisible(o) {
    if (o.tipo === 'preventiva' && (o.estado === 'pendiente' || o.estado === 'asignada')) {
      return { texto: 'Programada', clase: 'programmed', resolucion: 'Sin iniciar' };
    }
    return ESTADOS[o.estado] || { texto: o.estado, clase: 'pending', resolucion: '—' };
  }

  function tecnicosDe(o) {
    return (o.orden_tecnicos || [])
      .map(function (t) { return t.usuarios && t.usuarios.nombre; })
      .filter(Boolean);
  }

  function tieneEspecialistasAsignados(o) {
    return Boolean(o.tecnico_id) || Boolean(o.orden_tecnicos && o.orden_tecnicos.length);
  }

  /* ------------------------------ Indicadores ------------------------------ */

  function pintarIndicadores(r) {
    const o = r.ordenes;
    const d = r.disponibilidad;
    const m = r.mttr;

    texto('k1-valor', ui.numero(o.total));
    texto('k1-desc', d.operativos + ' de ' + d.total + ' equipos operativos');
    texto('k1-sub', o.abiertas + ' abiertas · ' + o.completadas + ' finalizadas');

    texto('k2-valor', ui.numero(o.completadas));
    texto('k2-desc', ui.porcentaje(o.completadas, o.total, 1) + ' del total del período');
    texto('k2-sub', 'Incluye correctivas y preventivas');

    texto('k3-valor', m.horas == null ? '—' : ui.numero(m.horas, 1) + ' h');
    texto('k3-desc', 'Órdenes correctivas cerradas');
    texto('k3-sub', ui.variacion(m.horas, m.horas_anterior));

    texto('k4-valor', o.con_plazo ? ui.porcentaje(o.dentro_plazo, o.con_plazo, 0) : '—');
    texto('k4-desc', o.dentro_plazo + ' de ' + o.con_plazo + ' órdenes completadas con plazo');
    texto('k4-sub', 'Meta de cumplimiento: ' + ui.config.META_CUMPLIMIENTO + ' %');
  }

  /* --------------------------------- Tabla --------------------------------- */

  function llenarTecnicos() {
    const valor = el.tecnico.value;
    const nombres = Array.from(new Set(
      ordenes.reduce(function (lista, o) { return lista.concat(tecnicosDe(o)); }, [])
    )).sort();
    el.tecnico.innerHTML = '<option value="">Todos los técnicos</option>' +
      nombres.map(function (n) { return '<option value="' + esc(n) + '">' + esc(n) + '</option>'; }).join('');
    el.tecnico.value = nombres.includes(valor) ? valor : '';
  }

  function filtrar() {
    const consulta = normalizar(el.busqueda.value);
    const estado = el.estado.value;
    const tecnico = el.tecnico.value;
    visibles = ordenes.filter(function (o) {
      if (estado && o.estado !== estado) return false;
      if (tecnico && !tecnicosDe(o).includes(tecnico)) return false;
      if (!consulta) return true;
      const e = o.equipos || {};
      return normalizar([
        ui.codigoOT(o), o.titulo, o.tipo, e.nombre, e.identificador, e.ubicacion, tecnicosDe(o).join(' ')
      ].join(' ')).includes(consulta);
    });
    paginaActual = 1;
    dibujarTabla();
  }

  function filaHtml(o) {
    const e = o.equipos || {};
    const estado = estadoVisible(o);
    const tecnicos = tecnicosDe(o);
    const accion = tieneEspecialistasAsignados(o)
      ? '<span class="mt-ayuda">—</span>'
      : '<button type="button" class="btn btn-outline" data-asignar-orden="' + esc(o.id) + '">Asignar</button>';
    const resolucion = o.estado === 'completada' && o.completada_en
      ? ui.duracion((new Date(o.completada_en) - new Date(o.creada_en)) / 3600000)
      : (estado.resolucion || '—');
    return '<tr>' +
      '<td><strong>' + esc(ui.codigoOT(o)) + '</strong><br><small>' + (o.tipo === 'preventiva' ? 'Preventiva' : 'Correctiva') + '</small></td>' +
      '<td><strong>' + esc(e.nombre || '—') + '</strong><br><small>' + esc(e.ubicacion || '') + '</small></td>' +
      '<td>' + (tecnicos.length ? esc(tecnicos.join(', ')) : 'Sin asignar') + '</td>' +
      '<td>' + esc(ui.fechaHora(o.creada_en)) + '</td>' +
      '<td>' + esc(resolucion) + '</td>' +
      '<td><span class="status ' + estado.clase + '">' + esc(estado.texto) + '</span></td>' +
      '<td>' + accion + '</td>' +
      '</tr>';
  }

  function dibujarTabla() {
    const totalPaginas = Math.max(1, Math.ceil(visibles.length / TAMANO_PAGINA));
    paginaActual = Math.min(paginaActual, totalPaginas);
    const pagina = visibles.slice((paginaActual - 1) * TAMANO_PAGINA, paginaActual * TAMANO_PAGINA);
    el.cuerpo.innerHTML = pagina.length
      ? pagina.map(filaHtml).join('')
      : '<tr><td colspan="7" class="mt-vacio">No hay órdenes para los filtros aplicados.</td></tr>';
    el.conteo.textContent = visibles.length + (visibles.length === 1 ? ' resultado' : ' resultados');
    el.resumen.textContent = 'Mostrando ' + pagina.length + ' de ' + visibles.length + ' órdenes';
    ui.paginacion(el.paginacion, paginaActual, totalPaginas, function (n) { paginaActual = n; dibujarTabla(); });
  }

  async function cargar() {
    const p = periodoActual();
    const lim = ui.limitesISO(p);
    const resultados = await Promise.all([
      datos.listarOrdenes({ desde: lim.desde, hasta: lim.hasta }),
      datos.reporteAnalitico(p.desde, p.hasta)
    ]);
    ordenes = resultados[0];
    pintarIndicadores(resultados[1]);
    llenarTecnicos();
    filtrar();
  }

  function exportar() {
    const filas = [['Orden', 'Tipo', 'Equipo', 'Ubicación', 'Técnicos', 'Apertura', 'Estado']];
    visibles.forEach(function (o) {
      const e = o.equipos || {};
      filas.push([
        ui.codigoOT(o),
        o.tipo,
        e.nombre || '',
        e.ubicacion || '',
        tecnicosDe(o).join(', '),
        ui.fechaHora(o.creada_en),
        estadoVisible(o).texto
      ]);
    });
    ui.descargarCsv('ordenes-de-trabajo.csv', filas);
  }

  /* ---------------------------- Nueva orden de trabajo ---------------------------- */

  function mostrarErrorOrden(mensaje) {
    campo('o-error').textContent = mensaje;
    campo('o-error').hidden = !mensaje;
  }

  async function cargarCatalogos() {
    const r = await Promise.all([
      datos.listarEquipos({}),
      datos.listarTecnicos(),
      datos.listarEspecialidades(),
      datos.listarAvisosPendientes()
    ]);
    catalogos = { equipos: r[0], tecnicos: r[1], especialidades: r[2], avisos: r[3] };
    return catalogos;
  }

  function equipoSeleccionado() {
    const id = campo('o-equipo').value;
    return catalogos.equipos.find(function (e) { return e.id === id; }) || null;
  }

  function prioridadForzada() {
    const eq = equipoSeleccionado();
    const detenido = Boolean(eq && eq.estado === 'fuera_de_servicio');
    const riesgo = campo('o-riesgo').checked;
    return { forzada: detenido || riesgo, detenido: detenido, riesgo: riesgo };
  }

  // CA-3-4: fuerza prioridad alta cuando el equipo está fuera de servicio o existe riesgo de seguridad.
  function sincronizarPrioridad() {
    const estado = prioridadForzada();
    const select = campo('o-prioridad');
    const nota = campo('o-prioridad-nota');

    if (estado.forzada) {
      select.value = 'alta';
      select.disabled = true;
      const motivos = [];
      if (estado.detenido) motivos.push('equipo fuera de servicio');
      if (estado.riesgo) motivos.push('riesgo de seguridad');
      nota.textContent = 'Prioridad fijada automáticamente en Alta por ' + motivos.join(' y ') + '.';
      nota.hidden = false;
    } else {
      select.disabled = false;
      nota.textContent = '';
      nota.hidden = true;
    }
  }

  // CA-3-3: solo técnicos activos que poseen la especialidad requerida.
  function dibujarTecnicos() {
    const especialidad = campo('o-especialidad').value;
    const aptos = catalogos.tecnicos.filter(function (t) {
      return (t.usuario_especialidades || []).some(function (x) {
        return x.especialidades && x.especialidades.nombre === especialidad;
      });
    });
    campo('o-tecnicos').innerHTML = aptos.length
      ? aptos.map(function (t) {
        return '<label><input type="checkbox" value="' + esc(t.id) + '"> ' + esc(t.nombre) + '</label>';
      }).join('')
      : '<span class="mt-ayuda">Ningún técnico activo tiene esta especialidad.</span>';
  }

  function etiquetaFalla(tipo) {
    return { vibracion: 'vibración', fuga: 'fuga', ruido: 'ruido', otra: 'otra falla' }[tipo] || tipo;
  }

  async function abrirDialogo() {
    mostrarErrorOrden('');
    try {
      await cargarCatalogos();
    } catch (error) {
      ui.aviso('No se pudieron cargar los datos para crear la orden: ' + ui.mensajeError(error));
      return;
    }
    campo('form-orden').reset();
    campo('o-aviso').innerHTML = '<option value="">Sin aviso: orden directa</option>' +
      catalogos.avisos.map(function (a) {
        const e = a.equipos || {};
        return '<option value="' + esc(a.id) + '">' + esc((e.identificador || '') + ' · ' + etiquetaFalla(a.tipo_falla) + ' · ' + ui.fechaHora(a.reportado_en)) + '</option>';
      }).join('');
    campo('o-equipo').innerHTML = catalogos.equipos.map(function (e) {
      return '<option value="' + esc(e.id) + '">' + esc(e.identificador + ' · ' + e.nombre) + '</option>';
    }).join('');
    campo('o-especialidad').innerHTML = catalogos.especialidades.map(function (e) {
      return '<option value="' + esc(e.nombre) + '">' + esc(e.etiqueta || e.nombre) + '</option>';
    }).join('');
    dibujarTecnicos();
    if (!catalogos.equipos.length) {
      mostrarErrorOrden('No hay equipos registrados: registra uno antes de crear una orden.');
    }
    el.dialogo.showModal();
  }

  function alElegirAviso() {
    const aviso = catalogos.avisos.find(function (a) { return a.id === campo('o-aviso').value; });
    if (!aviso) {
      sincronizarPrioridad();
      return;
    }
    const e = aviso.equipos || {};
    campo('o-equipo').value = aviso.equipo_id;
    campo('o-titulo').value = 'Atender ' + etiquetaFalla(aviso.tipo_falla) + ' en ' + (e.nombre || 'el equipo');
    campo('o-descripcion').value = aviso.descripcion || '';
    campo('o-tipo').value = 'correctiva';
    sincronizarPrioridad();
  }

  async function guardarOrden(evento) {
    evento.preventDefault();
    mostrarErrorOrden('');
    const equipoId = campo('o-equipo').value;
    const especialidad = campo('o-especialidad').value;
    const titulo = campo('o-titulo').value.trim();

    if (!equipoId) return mostrarErrorOrden('Elige el equipo de la orden.');
    if (!especialidad) return mostrarErrorOrden('Selecciona la especialidad requerida.');
    if (!titulo) return mostrarErrorOrden('Ingresa un título para la orden.');

    const estadoPrioridad = prioridadForzada();
    const limite = campo('o-limite').value;
    const boton = campo('o-guardar');
    boton.disabled = true;

    try {
      const orden = await datos.crearOrden({
        equipo_id: equipoId,
        aviso_id: campo('o-aviso').value || null,
        titulo: titulo,
        descripcion: campo('o-descripcion').value.trim() || null,
        tipo: campo('o-tipo').value,
        especialidad_requerida: especialidad,
        prioridad: estadoPrioridad.forzada ? 'alta' : campo('o-prioridad').value,
        riesgo_seguridad: campo('o-riesgo').checked,
        fecha_limite: limite ? new Date(limite).toISOString() : null,
        creado_por_id: perfil.id
      });

      const fallos = [];
      const marcados = Array.from(campo('o-tecnicos').querySelectorAll('input:checked'));
      for (const casilla of marcados) {
        try {
          await datos.asignarTecnico(orden.id, casilla.value);
        } catch (error) {
          fallos.push(ui.mensajeError(error));
        }
      }

      el.dialogo.close();
      await cargar();
      ui.aviso(fallos.length
        ? 'Orden creada, pero hubo problemas al asignar: ' + fallos.join(' ')
        : 'Orden ' + ui.codigoOT(orden) + ' creada' + (marcados.length ? ' y asignada.' : '. Queda pendiente de asignación.'));
    } catch (error) {
      mostrarErrorOrden('No se pudo crear la orden: ' + ui.mensajeError(error));
    } finally {
      boton.disabled = false;
    }
  }

  async function abrirDialogoAsignacion(ordenId) {
    const orden = ordenes.find(function (o) { return o.id === ordenId; });
    if (!orden) {
      ui.aviso('No se encontró la orden. Actualiza la lista e inténtalo otra vez.');
      return;
    }
    if (tieneEspecialistasAsignados(orden)) {
      ui.aviso('Esta orden ya tiene un especialista asignado.');
      return;
    }

    campo('asignacion-error').hidden = true;
    campo('asignacion-error').textContent = '';
    campo('asignacion-guardar').disabled = true;
    campo('asignacion-tecnicos').textContent = 'Cargando especialistas…';
    try {
      await cargarCatalogos();
    } catch (error) {
      ui.aviso('No se pudieron cargar los especialistas: ' + ui.mensajeError(error));
      return;
    }

    const aptos = catalogos.tecnicos.filter(function (t) {
      return (t.usuario_especialidades || []).some(function (x) {
        return x.especialidades && x.especialidades.nombre === orden.especialidad_requerida;
      });
    });
    campo('asignacion-contexto').textContent =
      'OT ' + ui.codigoOT(orden) + ' · ' + (orden.especialidad_requerida || 'sin especialidad indicada') +
      ' · Estado: ' + estadoVisible(orden).texto;
    campo('asignacion-tecnicos').innerHTML = aptos.length
      ? aptos.map(function (t) {
        return '<label><input type="checkbox" value="' + esc(t.id) + '"> ' + esc(t.nombre) + '</label>';
      }).join('')
      : '<span class="mt-ayuda">Ningún especialista activo tiene la especialidad requerida.</span>';
    campo('asignacion-guardar').disabled = aptos.length === 0;
    ordenEnAsignacionId = orden.id;
    el.dialogoAsignacion.showModal();
  }

  async function guardarAsignacion(evento) {
    evento.preventDefault();
    const errorEl = campo('asignacion-error');
    errorEl.textContent = '';
    errorEl.hidden = true;

    const orden = ordenes.find(function (o) { return o.id === ordenEnAsignacionId; });
    if (!orden || tieneEspecialistasAsignados(orden)) {
      errorEl.textContent = 'La orden ya no está disponible para asignación. Actualiza la lista.';
      errorEl.hidden = false;
      return;
    }
    const ids = Array.from(campo('asignacion-tecnicos').querySelectorAll('input:checked'))
      .map(function (input) { return input.value; });
    if (!ids.length) {
      errorEl.textContent = 'Selecciona al menos un especialista.';
      errorEl.hidden = false;
      return;
    }

    const boton = campo('asignacion-guardar');
    boton.disabled = true;
    try {
      await datos.asignarTecnicosOrden(orden.id, ids);
      el.dialogoAsignacion.close();
      try {
        await cargar();
        ui.aviso((ids.length === 1 ? 'Especialista asignado a la OT ' : 'Especialistas asignados a la OT ') + ui.codigoOT(orden) + '.');
      } catch (error) {
        ui.aviso('Especialista asignado, pero no se pudo actualizar la lista: ' + ui.mensajeError(error));
      }
    } catch (error) {
      errorEl.textContent = 'No se pudo asignar el especialista: ' + ui.mensajeError(error);
      errorEl.hidden = false;
    } finally {
      boton.disabled = false;
    }
  }

  /* --------------------------------- Inicio --------------------------------- */

  ui.iniciar(async function (p) {
    perfil = p;
    el.periodo.innerHTML = PERIODOS.map(function (per) {
      return '<option value="' + per.id + '">' + esc(per.etiqueta + ' · ' + ui.rangoTexto(per)) + '</option>';
    }).join('');
    const pedido = ui.parametro('periodo');
    if (pedido && PERIODOS.some(function (per) { return per.id === pedido; })) el.periodo.value = pedido;
    const recibida = ui.parametro('buscar');
    if (recibida) el.busqueda.value = recibida;

    ui.conectarBusquedaGlobal(function (t) { el.busqueda.value = t; filtrar(); });
    el.busqueda.addEventListener('input', filtrar);
    el.estado.addEventListener('change', filtrar);
    el.tecnico.addEventListener('change', filtrar);
    el.periodo.addEventListener('change', function () {
      cargar().catch(function (e) { ui.aviso('No se pudo actualizar: ' + ui.mensajeError(e)); });
    });
    document.getElementById('btn-aplicar').addEventListener('click', function () {
      cargar().catch(function (e) { ui.aviso('No se pudo actualizar: ' + ui.mensajeError(e)); });
    });
    document.getElementById('btn-restablecer').addEventListener('click', function () {
      el.periodo.value = PERIODOS[0].id;
      el.estado.value = '';
      el.tecnico.value = '';
      el.busqueda.value = '';
      cargar().catch(function (e) { ui.aviso('No se pudo actualizar: ' + ui.mensajeError(e)); });
    });
    document.getElementById('btn-exportar').addEventListener('click', exportar);
    document.getElementById('btn-nueva').addEventListener('click', abrirDialogo);
    campo('o-aviso').addEventListener('change', alElegirAviso);
    campo('o-equipo').addEventListener('change', sincronizarPrioridad);
    campo('o-riesgo').addEventListener('change', sincronizarPrioridad);
    campo('o-especialidad').addEventListener('change', dibujarTecnicos);
    campo('o-cancelar').addEventListener('click', function () { el.dialogo.close(); });
    campo('form-orden').addEventListener('submit', guardarOrden);
    campo('form-asignacion').addEventListener('submit', guardarAsignacion);
    campo('asignacion-cancelar').addEventListener('click', function () {
      el.dialogoAsignacion.close();
    });
    el.cuerpo.addEventListener('click', function (evento) {
      const boton = evento.target.closest('[data-asignar-orden]');
      if (boton) abrirDialogoAsignacion(boton.dataset.asignarOrden);
    });

    await cargar();
    if (ui.parametro('nueva')) abrirDialogo();
  }, ['supervisor', 'admin'], 'ordenes de trabajo');
})();
