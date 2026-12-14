/* Intervenciones y tramos de trabajo para el detalle móvil de una OT. */
(function () {
  'use strict';

  const M = window.Mantto;
  const db = M && M.cliente;
  const cola = M && M.colaIntervenciones;
  const panel = document.getElementById('panel-intervencion');
  const contenido = document.getElementById('contenido-intervencion');
  const TURNOS = [
    { codigo: 'manana', etiqueta: 'Turno Mañana' },
    { codigo: 'tarde', etiqueta: 'Turno Tarde' },
    { codigo: 'noche', etiqueta: 'Turno Noche' }
  ];

  let contexto = null;
  let carga = 0;
  let intervaloReloj = null;

  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, function (byte) { return byte.toString(16).padStart(2, '0'); }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  function claveCache(ordenId) {
    return 'mantto_intervenciones:' + ordenId;
  }

  function leerCache(ordenId) {
    try { return JSON.parse(localStorage.getItem(claveCache(ordenId)) || '[]'); }
    catch (_err) { return []; }
  }

  function guardarCache(ordenId, intervenciones) {
    try { localStorage.setItem(claveCache(ordenId), JSON.stringify(intervenciones)); }
    catch (_err) { /* La cola IndexedDB conserva las operaciones pendientes. */ }
  }

  function etiquetaTurno(codigo) {
    const turno = TURNOS.find(function (item) { return item.codigo === codigo; });
    return turno ? turno.etiqueta : codigo;
  }

  function sugerirTurno(fecha) {
    const hora = new Date(fecha).getHours();
    if (hora >= 6 && hora < 14) return 'manana';
    if (hora >= 14 && hora < 22) return 'tarde';
    return 'noche';
  }

  function fechaLegible(valor) {
    if (!valor) return 'En curso';
    return new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(valor));
  }

  function minutosEntre(inicio, fin) {
    return Math.max(0, Math.round((new Date(fin).getTime() - new Date(inicio).getTime()) / 60000));
  }

  function asignado(orden, perfil) {
    if (perfil.rol !== 'tecnico') return false;
    if (orden.tecnico_id === perfil.id) return true;
    return Array.isArray(orden.orden_tecnicos) && orden.orden_tecnicos.some(function (rel) {
      return rel && rel.tecnico_id === perfil.id;
    });
  }

  async function listarDelServidor(ordenId) {
    const { data: intervenciones, error } = await db.from('intervenciones')
      .select('id, orden_id, tecnico_id, descripcion, iniciado_en, finalizado_en, creado_en, estado, diagnostico, estado_equipo_resultante, observacion_pendiente')
      .eq('orden_id', ordenId)
      .order('iniciado_en', { ascending: true });
    if (error) throw error;

    const ids = (intervenciones || []).map(function (item) { return item.id; });
    if (!ids.length) return [];
    const { data: tramos, error: errTramos } = await db.from('intervencion_tramos')
      .select('id, client_id, intervencion_id, tecnico_id, turno, iniciado_en, finalizado_en, diagnostico, acciones, observaciones, estado_registro, creado_en')
      .in('intervencion_id', ids)
      .order('iniciado_en', { ascending: true });
    if (errTramos) throw errTramos;

    const tramoIds = (tramos || []).map(function (item) { return item.id; });
    let acciones = [];
    if (tramoIds.length) {
      const { data, error: errAcciones } = await db.from('intervencion_tramo_acciones')
        .select('id, tramo_id, tipo, detalle, actor_id, creado_en')
        .in('tramo_id', tramoIds)
        .order('creado_en', { ascending: true });
      if (errAcciones) throw errAcciones;
      acciones = data || [];
    }

    (intervenciones || []).forEach(function (item) {
      item.intervencion_tramos = (tramos || []).filter(function (tramo) {
        return tramo.intervencion_id === item.id;
      });
      item.intervencion_tramos.forEach(function (tramo) {
        tramo.acciones_conflicto = acciones.filter(function (accion) { return accion.tramo_id === tramo.id; });
      });
    });
    return intervenciones || [];
  }

  async function listarIntervenciones(ordenId) {
    if (navigator.onLine !== false && db) {
      try {
        const resultado = await listarDelServidor(ordenId);
        guardarCache(ordenId, resultado);
        return resultado;
      } catch (_err) {
        return leerCache(ordenId);
      }
    }
    return leerCache(ordenId);
  }

  async function obtenerColaOrden(ordenId) {
    const eventos = await cola.listar();
    return eventos.filter(function (evento) { return evento.orden_id === ordenId; });
  }

  async function upsertIntervencion(payload) {
    const { data, error } = await db.from('intervenciones').insert(payload).select('*').single();
    if (!error) return data;
    if (error.code === '23505') {
      const { data: existente, error: errExistente } = await db.from('intervenciones')
        .select('*').eq('id', payload.id).maybeSingle();
      if (!errExistente && existente) return existente;
    }
    throw error;
  }

  async function registrarTramo(payload) {
    const { data, error } = await db.from('intervencion_tramos').insert(payload).select('*').single();
    if (!error) return data;
    if (error.code === '23505') {
      const { data: existente, error: errExistente } = await db.from('intervencion_tramos')
        .select('*').eq('client_id', payload.client_id).maybeSingle();
      if (!errExistente && existente) return existente;
    }
    throw error;
  }

  async function ejecutarTransicion(evento) {
    if (!evento.transicion) return;
    if (evento.transicion === 'relevo') {
      const { error } = await db.rpc('cerrar_intervencion', {
        p_intervencion_id: evento.intervencion_id,
        p_estado_equipo: null,
        p_observacion_pendiente: null,
        p_continuara_otro_turno: true
      });
      if (error) throw error;
      return;
    }

    const { error } = await db.rpc('cerrar_intervencion', {
      p_intervencion_id: evento.intervencion_id,
      p_estado_equipo: evento.estado_equipo,
      p_observacion_pendiente: evento.observacion_pendiente || null,
      p_continuara_otro_turno: false
    });
    if (error && !/ya est[aá] cerrada/i.test(String(error.message || ''))) throw error;
  }

  async function liberarSubcola(intervencionId, excluirSecuencia) {
    const eventos = await cola.listar();
    for (const evento of eventos) {
      if (evento.intervencion_id !== intervencionId || evento.secuencia === excluirSecuencia) continue;
      if (evento.estado_local === 'retenido_conflicto') {
        evento.estado_local = 'pendiente';
        await cola.actualizar(evento);
      }
    }
  }

  async function procesarCola() {
    if (navigator.onLine === false || !db || !cola || procesando) return;
    procesando = true;
    const bloqueadas = new Set();
    try {
      const eventos = await cola.listar();
      for (const evento of eventos) {
        if (evento.estado_local === 'conflicto' || evento.estado_local === 'revision') {
          bloqueadas.add(evento.intervencion_id);
          continue;
        }
        if (evento.estado_local === 'en_curso_local') continue;
        if (bloqueadas.has(evento.intervencion_id) && evento.tipo !== 'accion_conflicto') {
          if (evento.estado_local !== 'retenido_conflicto') {
            evento.estado_local = 'retenido_conflicto';
            await cola.actualizar(evento);
          }
          continue;
        }

        try {
          if (evento.tipo === 'crear_intervencion') {
            await upsertIntervencion(evento.payload);
          } else if (evento.tipo === 'registrar_tramo') {
            const tramo = await registrarTramo(evento.payload);
            if (tramo.estado_registro === 'conflicto_sincronizacion') {
              evento.estado_local = 'conflicto';
              evento.tramo_id = tramo.id;
              evento.tramo_servidor = {
                turno: tramo.turno,
                iniciado_en: tramo.iniciado_en,
                finalizado_en: tramo.finalizado_en,
                diagnostico: tramo.diagnostico,
                acciones: tramo.acciones,
                observaciones: tramo.observaciones
              };
              evento.error_local = 'Tramo retenido para resolución.';
              await cola.actualizar(evento);
              bloqueadas.add(evento.intervencion_id);
              continue;
            }
            await ejecutarTransicion(evento);
          } else if (evento.tipo === 'accion_conflicto') {
            const { error } = await db.rpc('registrar_accion_conflicto_tramo', {
              p_tramo_id: evento.tramo_id,
              p_client_id: evento.client_id,
              p_tipo: evento.accion,
              p_detalle: evento.detalle || null
            });
            if (error) throw error;
            if (evento.accion === 'nota_complementaria') {
              await cola.eliminar(evento.conflicto_secuencia);
              await liberarSubcola(evento.intervencion_id, evento.secuencia);
              bloqueadas.delete(evento.intervencion_id);
            } else {
              const padre = eventos.find(function (item) { return item.secuencia === evento.conflicto_secuencia; });
              if (padre) {
                padre.estado_local = 'revision';
                await cola.actualizar(padre);
              }
              bloqueadas.add(evento.intervencion_id);
            }
          }
          await cola.eliminar(evento.secuencia);
        } catch (error) {
          evento.estado_local = 'pendiente';
          evento.error_local = String(error && error.message || error);
          await cola.actualizar(evento);
          bloqueadas.add(evento.intervencion_id);
        }
      }
    } finally {
      procesando = false;
      if (contexto) pintar(contexto);
    }
  }

  let procesando = false;

  function opcionesTurno(fechaInicio) {
    const sugerido = sugerirTurno(fechaInicio);
    return TURNOS.map(function (turno) {
      return '<option value="' + turno.codigo + '"' + (turno.codigo === sugerido ? ' selected' : '') + '>' + turno.etiqueta + '</option>';
    }).join('');
  }

  function formularioInicio(orden, colaOrden, intervenciones) {
    const transicionesLocales = colaOrden.filter(function (item) { return item.tipo === 'registrar_tramo'; });
    const ultimaTransicionLocal = transicionesLocales.length
      ? transicionesLocales[transicionesLocales.length - 1]
      : null;
    const cierreLocalPendiente = ultimaTransicionLocal && ultimaTransicionLocal.transicion === 'completar';
    const relevoLocal = ultimaTransicionLocal && ultimaTransicionLocal.transicion === 'relevo' &&
      ultimaTransicionLocal.estado_local !== 'conflicto' && ultimaTransicionLocal.estado_local !== 'revision'
      ? ultimaTransicionLocal
      : null;
    const relevo = cierreLocalPendiente ? null : intervenciones.find(function (item) { return item.estado === 'pendiente_relevo'; });
    const hayConflicto = colaOrden.some(function (item) {
      return item.estado_local === 'conflicto' || item.estado_local === 'revision';
    });
    const actuales = colaOrden.filter(function (item) { return item.tipo === 'tramo_local' && item.estado_local === 'en_curso_local'; });
    if (actuales.length || hayConflicto || cierreLocalPendiente) return '';
    const idRelevo = relevo ? relevo.id : (relevoLocal && relevoLocal.intervencion_id);
    if (idRelevo) {
      return '<form class="intervencion-form" data-form="continuar" data-intervencion="' + idRelevo + '">' +
        '<label>Turno<select name="turno">' + opcionesTurno(new Date()) + '</select></label>' +
        '<button class="intervencion-btn" type="submit">Continuar intervención de otro turno</button></form>';
    }
    if (intervenciones.some(function (item) { return item.estado === 'en_curso'; })) {
      return '<p>Hay una intervención en curso sin tramo local disponible en este dispositivo. No se iniciará otra para esta orden.</p>';
    }
    if (orden.estado === 'completada' || orden.estado === 'cancelada') return '';
    return '<form class="intervencion-form" data-form="inicio">' +
      '<label>Descripción de la intervención<textarea name="descripcion" required maxlength="2000"></textarea></label>' +
      '<label>Turno<select name="turno">' + opcionesTurno(new Date()) + '</select></label>' +
      '<button class="intervencion-btn" type="submit">Iniciar intervención</button>' +
      '</form>';
  }

  function formularioCierre(evento) {
    const inicio = evento.payload.iniciado_en;
    return '<form class="intervencion-form" data-form="cierre" data-secuencia="' + evento.secuencia + '">' +
      '<p class="intervencion-meta">Tramo iniciado: ' + fechaLegible(inicio) + ' · ' + etiquetaTurno(evento.payload.turno) + '</p>' +
      '<label>Diagnóstico<textarea name="diagnostico" maxlength="2000"></textarea></label>' +
      '<label>Acciones realizadas<textarea name="acciones" maxlength="2000"></textarea></label>' +
      '<label>Observaciones<textarea name="observaciones" maxlength="2000"></textarea></label>' +
      '<label>Resultado de la intervención<select name="transicion"><option value="relevo">Continuará otro turno</option><option value="completar">Cerrar intervención</option></select></label>' +
      '<div data-cierre-final hidden><label>Estado resultante del equipo<select name="estado_equipo"><option value="operativo">Operativo</option><option value="operativo_con_observaciones">Operativo con Observaciones</option><option value="detenido">Detenido</option></select></label>' +
      '<label>Observación técnica / acción pendiente<textarea name="observacion_pendiente" maxlength="2000"></textarea></label></div>' +
      '<button class="intervencion-btn" type="submit">Guardar tramo</button>' +
      '<p class="intervencion-meta">La hora de cierre se capturará al guardar el tramo.</p></form>';
  }

  function htmlTramo(tramo) {
    const conflicto = tramo.estado_registro === 'conflicto_sincronizacion';
    return '<div class="tramo-item' + (conflicto ? ' intervencion-conflicto' : '') + '">' +
      '<strong>' + etiquetaTurno(tramo.turno) + '</strong> · ' + fechaLegible(tramo.iniciado_en) + ' — ' + fechaLegible(tramo.finalizado_en) +
      '<div>' + M.ui.esc(tramo.diagnostico || '') + '</div><div>' + M.ui.esc(tramo.acciones || '') + '</div>' +
      (tramo.observaciones ? '<div>Observaciones: ' + M.ui.esc(tramo.observaciones) + '</div>' : '') +
      (tramo.acciones_conflicto || []).map(function (accion) {
        return '<div class="intervencion-meta">' + M.ui.esc(accion.tipo === 'nota_complementaria' ? 'Nota técnica complementaria' : 'Enviado a revisión') +
          (accion.detalle ? ': ' + M.ui.esc(accion.detalle) : '') + ' · ' + fechaLegible(accion.creado_en) + '</div>';
      }).join('') +
      (conflicto ? '<strong>Conflicto de sincronización</strong>' : '') + '</div>';
  }

  async function pintar(datos) {
    contexto = datos;
    const idCarga = ++carga;
    const orden = datos.orden;
    if (!panel || !datos.perfil || !asignado(orden, datos.perfil)) {
      if (panel) panel.hidden = true;
      return;
    }
    panel.hidden = false;
    const [intervenciones, colaOrden] = await Promise.all([
      listarIntervenciones(orden.id), obtenerColaOrden(orden.id)
    ]);
    if (idCarga !== carga) return;

    const pendientesLocal = colaOrden.filter(function (item) {
      return item.tipo === 'crear_intervencion' && !intervenciones.some(function (i) { return i.id === item.intervencion_id; });
    }).map(function (item) {
      return Object.assign({}, item.payload, { local_pendiente: true, intervencion_tramos: [] });
    });
    const lista = intervenciones.concat(pendientesLocal);
    const activo = colaOrden.find(function (item) { return item.tipo === 'tramo_local' && item.estado_local === 'en_curso_local'; });
    const eventosPendientes = colaOrden.filter(function (item) {
      return item.estado_local === 'pendiente' || item.estado_local === 'retenido_conflicto';
    });

    let html = formularioInicio(orden, colaOrden, lista);
    if (activo) html += formularioCierre(activo) + '<p class="intervencion-meta">Tiempo transcurrido: <strong data-cronometro data-inicio="' + activo.payload.iniciado_en + '"></strong></p>';
    if (eventosPendientes.length) {
      html += '<div class="intervencion-item"><strong>Eventos por sincronizar</strong>' + eventosPendientes.map(function (item) {
        const estadoEvento = item.estado_local === 'retenido_conflicto' ? 'Retenido por conflicto' : 'Pendiente de sincronización';
        return '<div class="intervencion-meta">' + M.ui.esc(estadoEvento) + ' · ' + M.ui.esc(item.tipo) + '</div>';
      }).join('') + '</div>';
    }
    html += colaOrden.filter(function (item) { return item.estado_local === 'conflicto' || item.estado_local === 'revision'; }).map(function (item) {
      const servidor = item.tramo_servidor || {};
      return '<div class="tramo-item intervencion-conflicto"><strong>' + (item.estado_local === 'revision' ? 'En revisión del supervisor' : 'Conflicto de sincronización') + '</strong>' +
        '<p>Tramo local: ' + fechaLegible(item.payload.iniciado_en) + ' — ' + fechaLegible(item.payload.finalizado_en) + ', ' + M.ui.esc(etiquetaTurno(item.payload.turno)) + '</p>' +
        '<p>Tramo en servidor: ' + fechaLegible(servidor.iniciado_en) + ' — ' + fechaLegible(servidor.finalizado_en) + ', ' + M.ui.esc(etiquetaTurno(servidor.turno || '')) + '</p>' +
        (item.estado_local === 'revision' ? '<p>La sub-cola queda retenida hasta la resolución auditada del supervisor.</p>' :
          '<label>Nota técnica<textarea data-nota-conflicto="' + item.secuencia + '" maxlength="2000">' + M.ui.esc(item.payload.observaciones || item.payload.diagnostico || '') + '</textarea></label>' +
          '<button class="intervencion-btn secundario" data-conflicto="nota" data-secuencia="' + item.secuencia + '">Guardar como nota técnica complementaria</button>' +
          '<button class="intervencion-btn" data-conflicto="revision" data-secuencia="' + item.secuencia + '">Enviar a revisión del Supervisor</button>') +
        '<p class="intervencion-meta">Los eventos de esta intervención quedan retenidos; las demás órdenes siguen sincronizando.</p></div>';
    }).join('');

    html += lista.map(function (item) {
      const tramos = item.intervencion_tramos || [];
      const estado = item.local_pendiente ? 'Pendiente de sincronización' : (item.estado || '');
      return '<div class="intervencion-item"><strong>Intervención</strong> · ' + fechaLegible(item.iniciado_en) +
        '<div class="intervencion-meta">' + estado + (item.local_pendiente ? ' · local' : '') + '</div>' +
        '<div>' + M.ui.esc(item.descripcion || '') + '</div>' + tramos.map(htmlTramo).join('') + '</div>';
    }).join('');

    if (!html) html = '<p>No hay intervención registrada para esta orden.</p>';
    contenido.innerHTML = html;
    actualizarCronometro();
  }

  async function iniciarIntervencion(orden, perfil, descripcion, turno, intervencionExistente) {
    const ahora = new Date().toISOString();
    const intervencionId = intervencionExistente || uid();
    if (!intervencionExistente) {
      await cola.agregar({
        tipo: 'crear_intervencion', orden_id: orden.id, intervencion_id: intervencionId,
        payload: { id: intervencionId, orden_id: orden.id, tecnico_id: perfil.id, descripcion: descripcion.trim(), iniciado_en: ahora }
      });
    }
    await cola.agregar({
      tipo: 'tramo_local', orden_id: orden.id, intervencion_id: intervencionId,
      estado_local: 'en_curso_local',
      payload: { client_id: uid(), intervencion_id: intervencionId, tecnico_id: perfil.id, turno: turno, iniciado_en: ahora }
    });
    if (navigator.onLine !== false) await procesarCola();
    await pintar(contexto);
  }

  async function guardarCierre(formulario) {
    const secuencia = Number(formulario.dataset.secuencia);
    const evento = (await cola.listar()).find(function (item) { return item.secuencia === secuencia; });
    if (!evento) return;
    const valores = new FormData(formulario);
    const transicion = valores.get('transicion');
    const estadoEquipo = valores.get('estado_equipo');
    const observacion = String(valores.get('observacion_pendiente') || '').trim();
    if (transicion === 'completar' && estadoEquipo === 'operativo_con_observaciones' && !observacion) {
      M.ui.aviso('La observación técnica es obligatoria para cerrar con este estado.');
      return;
    }
    evento.tipo = 'registrar_tramo';
    evento.estado_local = 'pendiente';
    evento.payload.finalizado_en = new Date().toISOString();
    evento.payload.diagnostico = String(valores.get('diagnostico') || '').trim() || null;
    evento.payload.acciones = String(valores.get('acciones') || '').trim() || null;
    evento.payload.observaciones = String(valores.get('observaciones') || '').trim() || null;
    evento.transicion = transicion === 'relevo' ? 'relevo' : 'completar';
    evento.estado_equipo = estadoEquipo;
    evento.observacion_pendiente = observacion || null;
    await cola.actualizar(evento);
    await procesarCola();
  }

  async function resolverConflicto(secuencia, accion) {
    const evento = (await cola.listar()).find(function (item) { return item.secuencia === secuencia; });
    if (!evento || !evento.tramo_id) return;
    const area = contenido.querySelector('[data-nota-conflicto="' + secuencia + '"]');
    const detalle = area ? area.value.trim() : '';
    if (accion === 'nota' && !detalle) {
      M.ui.aviso('Escribe la nota técnica complementaria.');
      return;
    }
    await cola.agregar({
      tipo: 'accion_conflicto', orden_id: evento.orden_id,
      intervencion_id: evento.intervencion_id, conflicto_secuencia: secuencia,
      tramo_id: evento.tramo_id, client_id: uid(),
      accion: accion === 'nota' ? 'nota_complementaria' : 'solicitar_revision', detalle: detalle || null
    });
    await procesarCola();
  }

  function actualizarCronometro() {
    const reloj = contenido && contenido.querySelector('[data-cronometro]');
    if (!reloj) return;
    const minutos = minutosEntre(reloj.dataset.inicio, new Date());
    reloj.textContent = Math.floor(minutos / 60) + ' h ' + (minutos % 60) + ' min';
  }

  function eventos() {
    contenido.addEventListener('submit', async function (evento) {
      evento.preventDefault();
      const formulario = evento.target;
      try {
        if (formulario.dataset.form === 'inicio') {
          const valores = new FormData(formulario);
          const descripcion = String(valores.get('descripcion') || '').trim();
          if (!descripcion) return;
          await iniciarIntervencion(contexto.orden, contexto.perfil, descripcion, valores.get('turno'));
        } else if (formulario.dataset.form === 'continuar') {
          const valores = new FormData(formulario);
          await iniciarIntervencion(contexto.orden, contexto.perfil, '', valores.get('turno'), formulario.dataset.intervencion);
        } else if (formulario.dataset.form === 'cierre') {
          await guardarCierre(formulario);
        }
      } catch (error) { M.ui.aviso(M.datos.traducirError(error)); }
    });
    contenido.addEventListener('change', function (evento) {
      if (evento.target.name !== 'transicion') return;
      const form = evento.target.closest('form');
      const final = form && form.querySelector('[data-cierre-final]');
      if (final) final.hidden = evento.target.value !== 'completar';
    });
    contenido.addEventListener('change', function (evento) {
      if (evento.target.name !== 'estado_equipo') return;
      const obs = evento.target.closest('form').querySelector('[name="observacion_pendiente"]');
      if (obs) obs.required = evento.target.value === 'operativo_con_observaciones';
    });
    contenido.addEventListener('click', async function (evento) {
      const boton = evento.target.closest('[data-conflicto]');
      if (boton) await resolverConflicto(Number(boton.dataset.secuencia), boton.dataset.conflicto);
    });
  }

  window.addEventListener('mantto:orden-detalle', function (evento) { pintar(evento.detail); });
  window.addEventListener('online', procesarCola);
  window.addEventListener('mantto:cola-intervenciones', procesarCola);
  document.addEventListener('DOMContentLoaded', function () {
    eventos();
    intervaloReloj = window.setInterval(actualizarCronometro, 30000);
  });
  void intervaloReloj;
})();
