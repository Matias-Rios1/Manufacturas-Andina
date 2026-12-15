/**
 * Datos.js — Capa de acceso a datos de Supabase para Web y App Móvil.
 * Requiere supabase.js y sesion.js cargados previamente.
 */
(function () {
  'use strict';

  let plantaIdCache = null;

  function db() {
    return window.mantto && window.mantto.db;
  }

  function sesionApi() {
    return window.mantto && window.mantto.sesion;
  }

  function sanitizarFiltroOr(texto) {
    return String(texto || '')
      .trim()
      .replace(/[,()*%\\]/g, ' ')
      .replace(/\s+/g, ' ');
  }

  function traducirError(error) {
    if (!error) return 'Ocurrió un error inesperado.';
    const codigo = String(error.code || '');
    const mensaje = String(error.message || error);

    if (codigo === '23505' || /duplicate key|unique constraint/i.test(mensaje)) {
      return 'El identificador o código ingresado ya existe en el sistema. Utiliza uno distinto.';
    }
    if (codigo === '42501' || /row-level security|permission denied/i.test(mensaje)) {
      return 'No tienes permisos para realizar esta acción.';
    }
    if (codigo === '23514' || codigo === 'P0001') {
      return mensaje;
    }
    if (/failed to fetch|networkerror|network/i.test(mensaje)) {
      return 'Sin conexión con el servidor. Verifica tu red e inténtalo nuevamente.';
    }
    return mensaje;
  }

  async function obtenerPlantaId(preferido) {
    if (preferido) return preferido;
    if (plantaIdCache) return plantaIdCache;

    const perfil = window.mantto.perfilActual || (sesionApi() && sesionApi().perfilCacheado());
    if (perfil && perfil.planta_id) {
      plantaIdCache = perfil.planta_id;
      return plantaIdCache;
    }

    let uid = perfil && perfil.id;
    if (!uid) {
      const authRes = await db().auth.getUser();
      uid = authRes && authRes.data && authRes.data.user && authRes.data.user.id;
    }

    if (uid) {
      const { data: usuario } = await db()
        .from('usuarios')
        .select('planta_id')
        .eq('id', uid)
        .maybeSingle();

      if (usuario && usuario.planta_id) {
        plantaIdCache = usuario.planta_id;
        return plantaIdCache;
      }
    }

    const { data: planta, error: errPlanta } = await db()
      .from('plantas')
      .select('id')
      .order('creado_en', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (errPlanta) throw errPlanta;

    if (planta && planta.id) {
      plantaIdCache = planta.id;
      return plantaIdCache;
    }

    throw new Error('No se encontró ninguna planta registrada en el sistema.');
  }

  // ---------- Sesión (delegada a sesion.js para mantener compatibilidad) ----------
  async function iniciarSesion(correo, clave) {
    plantaIdCache = null;
    return sesionApi().iniciarSesion(correo, clave);
  }

  async function cerrarSesion() {
    plantaIdCache = null;
    return sesionApi().cerrarSesion();
  }

  async function exigirSesion(opciones) {
    return sesionApi().exigirSesion(opciones);
  }

  async function perfilActual(opciones) {
    return sesionApi().perfilActual(opciones);
  }

  // ---------- Equipos (HU-9.1, HU-9.2, HU-9.3, HU-1) ----------
  async function listarEquipos(filtros) {
    const { estado, ubicacion, texto } = filtros || {};
    let q = db()
      .from('equipos')
      .select(
        'id, planta_id, identificador, codigo_qr, nombre, descripcion, ubicacion, area, ' +
        'marca, modelo, criticidad, estado, fecha_instalacion, qr_impreso_en, ' +
        'creado_en, actualizado_en, actualizado_por, ' +
        'editor:actualizado_por(id, nombre)'
      )
      .neq('estado', 'retirado')
      .order('identificador', { ascending: true });

    if (estado && estado !== 'todos') {
      q = q.eq('estado', estado);
    }
    if (ubicacion) {
      q = q.eq('ubicacion', ubicacion);
    }
    const limpio = sanitizarFiltroOr(texto);
    if (limpio) {
      q = q.or(
        'nombre.ilike.%' + limpio + '%,' +
        'identificador.ilike.%' + limpio + '%,' +
        'ubicacion.ilike.%' + limpio + '%,' +
        'area.ilike.%' + limpio + '%'
      );
    }

    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  async function obtenerEquipoPorId(id) {
    const { data, error } = await db()
      .from('equipos')
      .select(
        'id, planta_id, identificador, codigo_qr, nombre, descripcion, ubicacion, area, ' +
        'marca, modelo, criticidad, estado, fecha_instalacion, qr_impreso_en, ' +
        'creado_en, actualizado_en, actualizado_por, editor:actualizado_por(id, nombre)'
      )
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    return data;
  }

  async function obtenerEquipoPorCodigo(codigoBruto) {
    const texto = String(codigoBruto || '').trim();
    if (!texto) return null;

    const identificador = texto.replace(/^mantto:/i, '').trim().toUpperCase();
    const codigoQr = 'MANTTO:' + identificador;

    const { data, error } = await db()
      .from('equipos')
      .select(
        'id, planta_id, identificador, codigo_qr, nombre, descripcion, ubicacion, area, ' +
        'marca, modelo, criticidad, estado, fecha_instalacion, actualizado_en'
      )
      .or('identificador.eq.' + identificador + ',codigo_qr.eq.' + codigoQr)
      .maybeSingle();

    if (error) throw error;
    return data;
  }

  // HU-4: lectura completa por equipo; las tablas de origen siguen siendo la fuente de verdad.
  async function listarHistorialEquipo(equipoId) {
    if (!equipoId) throw new Error('Selecciona un equipo para consultar su historial.');
    async function leerPaginas(tabla, columnas, campo, valores) {
      const grupos = Array.isArray(valores)
        ? Array.from({ length: Math.ceil(valores.length / 100) }, function (_v, i) { return valores.slice(i * 100, (i + 1) * 100); })
        : [valores];
      const resultados = await Promise.all(grupos.map(async function (grupo) {
        const filas = [];
        for (let inicio = 0; ; inicio += 500) {
          let consulta = db().from(tabla).select(columnas).order('id', { ascending: true }).range(inicio, inicio + 499);
          consulta = Array.isArray(grupo) ? consulta.in(campo, grupo) : consulta.eq(campo, grupo);
          const { data, error } = await consulta;
          if (error) throw error;
          filas.push(...(data || []));
          if (!data || data.length < 500) break;
        }
        return filas;
      }));
      return resultados.flat();
    }

    const [avisos, ordenes, detenciones, seguimientos] = await Promise.all([
      leerPaginas('avisos', 'id, equipo_id, reportado_por_id, tipo_falla, descripcion, foto_path, estado, reportado_en, prioridad, resumen_resolucion, reportado_por:usuarios!reportado_por_id(nombre)', 'equipo_id', equipoId),
      leerPaginas('ordenes_trabajo', 'id, equipo_id, aviso_id, numero, tipo, titulo, descripcion, estado, prioridad, tecnico_id, creada_en, completada_en, tecnico:usuarios!tecnico_id(nombre)', 'equipo_id', equipoId),
      leerPaginas('detenciones_equipo', 'id, equipo_id, aviso_id, orden_id, intervencion_id, iniciada_en, finalizada_en', 'equipo_id', equipoId),
      leerPaginas('seguimientos_equipo', 'id, equipo_id, intervencion_origen_id, observacion, creado_en, cerrado_en', 'equipo_id', equipoId)
    ]);
    const intervenciones = ordenes.length
      ? await leerPaginas('intervenciones', 'id, orden_id, tecnico_id, descripcion, iniciado_en, finalizado_en, estado, diagnostico, estado_equipo_resultante, observacion_pendiente, tecnico:usuarios!tecnico_id(nombre)', 'orden_id', ordenes.map(function (o) { return o.id; }))
      : [];
    const ids = intervenciones.map(function (i) { return i.id; });
    const [tramos, movimientos] = ids.length ? await Promise.all([
      leerPaginas('intervencion_tramos', 'id, intervencion_id, tecnico_id, turno, iniciado_en, finalizado_en, diagnostico, acciones, observaciones, estado_registro, tecnico:usuarios!tecnico_id(nombre)', 'intervencion_id', ids),
      leerPaginas('movimientos_repuestos', 'id, intervencion_id, repuesto_id, tipo, movimiento_origen_id, cantidad, costo_unitario, tecnico_receptor_id, registrado_en, repuestos(sku, nombre, unidad), receptor:usuarios!tecnico_receptor_id(nombre)', 'intervencion_id', ids)
    ]) : [[], []];
    return { avisos: avisos, ordenes: ordenes, intervenciones: intervenciones, tramos: tramos,
      movimientos: movimientos, detenciones: detenciones, seguimientos: seguimientos,
      sincronizadoEn: new Date().toISOString() };
  }

  async function contarEquiposPorEstado() {
    const { data, error } = await db()
      .from('equipos')
      .select('estado')
      .neq('estado', 'retirado');

    if (error) throw error;

    const resultado = {
      total: 0,
      operativo: 0,
      en_mantenimiento: 0,
      fuera_de_servicio: 0
    };

    (data || []).forEach(function (fila) {
      resultado.total += 1;
      if (Object.prototype.hasOwnProperty.call(resultado, fila.estado)) {
        resultado[fila.estado] += 1;
      }
    });

    return resultado;
  }

  async function crearEquipo(datos) {
    const plantaId = await obtenerPlantaId(datos.planta_id);
    const identificador = String(datos.identificador || '').trim().toUpperCase();
    const payload = {
      planta_id: plantaId,
      identificador: identificador,
      codigo_qr: 'MANTTO:' + identificador,
      nombre: String(datos.nombre || '').trim(),
      descripcion: datos.descripcion ? String(datos.descripcion).trim() : null,
      ubicacion: datos.ubicacion ? String(datos.ubicacion).trim() : null,
      area: datos.area ? String(datos.area).trim() : (datos.ubicacion ? String(datos.ubicacion).trim() : null),
      marca: datos.marca ? String(datos.marca).trim() : null,
      modelo: datos.modelo ? String(datos.modelo).trim() : null,
      criticidad: String(datos.criticidad || 'media').toLowerCase(),
      estado: datos.estado || 'operativo',
      fecha_instalacion: datos.fecha_instalacion || null
    };

    const { data, error } = await db()
      .from('equipos')
      .insert(payload)
      .select(
        'id, planta_id, identificador, codigo_qr, nombre, descripcion, ubicacion, area, ' +
        'marca, modelo, criticidad, estado, fecha_instalacion, qr_impreso_en, ' +
        'creado_en, actualizado_en, actualizado_por, editor:actualizado_por(id, nombre)'
      )
      .single();

    if (error) throw error;
    return data;
  }

  // CA-9.2-2: nunca incluye identificador ni codigo_qr en el UPDATE
  async function actualizarEquipo(id, datos) {
    const payload = {
      nombre: datos.nombre !== undefined ? String(datos.nombre || '').trim() : undefined,
      descripcion: datos.descripcion !== undefined ? (datos.descripcion ? String(datos.descripcion).trim() : null) : undefined,
      ubicacion: datos.ubicacion !== undefined ? (datos.ubicacion ? String(datos.ubicacion).trim() : null) : undefined,
      area: datos.area !== undefined ? (datos.area ? String(datos.area).trim() : null) : undefined,
      marca: datos.marca !== undefined ? (datos.marca ? String(datos.marca).trim() : null) : undefined,
      modelo: datos.modelo !== undefined ? (datos.modelo ? String(datos.modelo).trim() : null) : undefined,
      criticidad: datos.criticidad ? String(datos.criticidad).toLowerCase() : undefined,
      estado: datos.estado || undefined,
      fecha_instalacion: datos.fecha_instalacion !== undefined ? (datos.fecha_instalacion || null) : undefined
    };

    Object.keys(payload).forEach(function (k) {
      if (payload[k] === undefined) delete payload[k];
    });

    const { data, error } = await db()
      .from('equipos')
      .update(payload)
      .eq('id', id)
      .select(
        'id, planta_id, identificador, codigo_qr, nombre, descripcion, ubicacion, area, ' +
        'marca, modelo, criticidad, estado, fecha_instalacion, qr_impreso_en, ' +
        'creado_en, actualizado_en, actualizado_por, editor:actualizado_por(id, nombre)'
      )
      .single();

    if (error) throw error;
    return data;
  }

  async function crearEquiposLote(lista) {
    const plantaId = await obtenerPlantaId();
    const filas = (lista || []).map(function (item) {
      const identificador = String(item.identificador || '').trim().toUpperCase();
      return {
        planta_id: item.planta_id || plantaId,
        identificador: identificador,
        codigo_qr: 'MANTTO:' + identificador,
        nombre: String(item.nombre || '').trim(),
        ubicacion: item.ubicacion ? String(item.ubicacion).trim() : null,
        area: item.area ? String(item.area).trim() : (item.ubicacion ? String(item.ubicacion).trim() : null),
        marca: item.marca ? String(item.marca).trim() : null,
        modelo: item.modelo ? String(item.modelo).trim() : null,
        criticidad: String(item.criticidad || 'media').toLowerCase(),
        estado: item.estado || 'operativo'
      };
    });

    const { data, error } = await db()
      .from('equipos')
      .insert(filas)
      .select('id, planta_id, identificador, codigo_qr, nombre, ubicacion, area, marca, modelo, criticidad, estado, actualizado_en');

    if (error) throw error;
    return data || [];
  }

  async function marcarQrImpreso(ids) {
    if (!Array.isArray(ids) || ids.length === 0) return;
    const { error } = await db()
      .from('equipos')
      .update({ qr_impreso_en: new Date().toISOString() })
      .in('id', ids);
    if (error) throw error;
  }

  // ---------- Especialidades y Técnicos (HU-3) ----------
  async function listarEspecialidades() {
    const { data, error } = await db()
      .from('especialidades')
      .select('id, nombre, etiqueta')
      .order('nombre', { ascending: true });

    if (error) throw error;
    return data || [];
  }

  async function listarTecnicos(filtros) {
    const especialidadRequerida = filtros && filtros.especialidad;
    const { data, error } = await db()
      .from('usuarios')
      .select('id, nombre, correo, rol, activo, usuario_especialidades(especialidades(id, nombre, etiqueta))')
      .eq('rol', 'tecnico')
      .eq('activo', true)
      .order('nombre', { ascending: true });

    if (error) throw error;

    const tecnicos = (data || []).map(function (u) {
      const especialidades = Array.isArray(u.usuario_especialidades)
        ? u.usuario_especialidades
            .map(function (rel) { return rel && rel.especialidades; })
            .filter(Boolean)
        : [];
      return {
        id: u.id,
        nombre: u.nombre,
        correo: u.correo,
        usuario_especialidades: u.usuario_especialidades || [],
        especialidades: especialidades,
        nombresEspecialidades: especialidades.map(function (e) { return e.nombre; })
      };
    });

    if (especialidadRequerida) {
      return tecnicos.filter(function (t) {
        return t.nombresEspecialidades.includes(especialidadRequerida);
      });
    }
    return tecnicos;
  }

  // ---------- Avisos de anomalías (HU-2, HU-3) ----------
  async function listarAvisos(filtros) {
    const { estado, reportadoPorId, desde, hasta } = filtros || {};
    let q = db()
      .from('avisos')
      .select(
        'id, equipo_id, reportado_por_id, tipo_falla, descripcion, foto_path, estado, reportado_en, creado_en, ' +
        'equipos(id, identificador, nombre, ubicacion, estado), ' +
        'reportado_por:usuarios!reportado_por_id(id, nombre)'
      )
      .order('reportado_en', { ascending: false });

    if (estado) q = q.eq('estado', estado);
    if (reportadoPorId) q = q.eq('reportado_por_id', reportadoPorId);
    if (desde) q = q.gte('reportado_en', desde);
    if (hasta) q = q.lt('reportado_en', hasta);

    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  async function listarAvisosPendientes() {
    return listarAvisos({ estado: 'recibido' });
  }

  async function subirFotoAviso(userId, archivoOBlob, nombreOriginal) {
    const extension = nombreOriginal && nombreOriginal.includes('.')
      ? nombreOriginal.slice(nombreOriginal.lastIndexOf('.') + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
      : 'jpg';
    const nombre = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + (extension || 'jpg');
    const ruta = userId + '/' + nombre;

    const { error } = await db()
      .storage
      .from('avisos-fotos')
      .upload(ruta, archivoOBlob, {
        contentType: archivoOBlob.type || 'image/jpeg',
        upsert: false
      });

    if (error) throw error;
    return ruta;
  }

  async function obtenerUrlFotoAviso(fotoPath) {
    if (!fotoPath) return null;
    const { data, error } = await db()
      .storage
      .from('avisos-fotos')
      .createSignedUrl(fotoPath, 3600);
    if (error) throw error;
    return data ? data.signedUrl : null;
  }

  async function crearAviso(datos) {
    const payload = {
      equipo_id: datos.equipo_id,
      reportado_por_id: datos.reportado_por_id,
      tipo_falla: datos.tipo_falla,
      descripcion: String(datos.descripcion || '').slice(0, 500),
      foto_path: datos.foto_path || null,
      reportado_en: datos.reportado_en || new Date().toISOString()
    };

    const { data, error } = await db()
      .from('avisos')
      .insert(payload)
      .select(
        'id, equipo_id, reportado_por_id, tipo_falla, descripcion, foto_path, estado, reportado_en, creado_en, ' +
        'equipos(id, identificador, nombre, ubicacion)'
      )
      .single();

    if (error) throw error;
    return data;
  }

  // ---------- Órdenes de trabajo (HU-3) ----------
  async function listarOrdenes(filtros) {
    const { estado, estados, prioridad, tipo, desde, hasta, limite } = filtros || {};
    let q = db()
      .from('ordenes_trabajo')
      .select(
        'id, planta_id, numero, equipo_id, aviso_id, tecnico_id, creado_por_id, titulo, descripcion, ' +
        'tipo, especialidad_requerida, prioridad, riesgo_seguridad, estado, fecha_limite, creada_en, completada_en, ' +
        'equipos(id, identificador, nombre, ubicacion, estado), ' +
        'orden_tecnicos(tecnico_id, asignado_en, usuarios!tecnico_id(id, nombre, correo))'
      )
      .order('creada_en', { ascending: false });

    if (Array.isArray(estados) && estados.length > 0) {
      q = q.in('estado', estados);
    } else if (estado && estado !== 'todas') {
      q = q.eq('estado', estado);
    }
    if (prioridad && prioridad !== 'todas') q = q.eq('prioridad', prioridad);
    if (tipo && tipo !== 'todos') q = q.eq('tipo', tipo);
    if (desde) q = q.gte('creada_en', desde);
    if (hasta) q = q.lt('creada_en', hasta);
    if (limite) q = q.limit(limite);

    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  }

  async function obtenerOrden(id) {
    const { data, error } = await db()
      .from('ordenes_trabajo')
      .select(
        'id, planta_id, numero, equipo_id, aviso_id, tecnico_id, creado_por_id, titulo, descripcion, ' +
        'tipo, especialidad_requerida, prioridad, riesgo_seguridad, estado, fecha_limite, creada_en, completada_en, ' +
        'equipos(id, identificador, codigo_qr, nombre, ubicacion, marca, modelo, criticidad, estado), ' +
        'avisos(id, tipo_falla, descripcion, foto_path, reportado_en, reportado_por:usuarios!reportado_por_id(nombre)), ' +
        'orden_tecnicos(tecnico_id, asignado_en, usuarios!tecnico_id(id, nombre, correo))'
      )
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    return data;
  }

  async function listarOrdenesTecnico(tecnicoId) {
    const todas = await listarOrdenes({});
    const filtradas = todas.filter(function (orden) {
      if (orden.tecnico_id === tecnicoId) return true;
      return Array.isArray(orden.orden_tecnicos) &&
        orden.orden_tecnicos.some(function (ot) { return ot.tecnico_id === tecnicoId; });
    });

    const pesoPrioridad = { alta: 0, media: 1, baja: 2 };
    return filtradas.sort(function (a, b) {
      const pa = pesoPrioridad[a.prioridad] ?? 3;
      const pb = pesoPrioridad[b.prioridad] ?? 3;
      if (pa !== pb) return pa - pb;
      return new Date(a.fecha_limite || a.creada_en).getTime() - new Date(b.fecha_limite || b.creada_en).getTime();
    });
  }

  // La columna numero es GENERATED ALWAYS AS IDENTITY en PostgreSQL: no debe enviarse en INSERT.
  async function crearOrden(datos) {
    const plantaId = await obtenerPlantaId(datos.planta_id);
    const tecnicosIds = Array.isArray(datos.tecnicosIds) ? datos.tecnicosIds.filter(Boolean) : [];
    const perfil = window.mantto.perfilActual || (sesionApi() && sesionApi().perfilCacheado());

    const payload = {
      planta_id: plantaId,
      equipo_id: datos.equipo_id,
      aviso_id: datos.aviso_id || null,
      creado_por_id: datos.creado_por_id || datos.creada_por_id || (perfil && perfil.id) || null,
      titulo: String(datos.titulo || '').trim(),
      descripcion: datos.descripcion ? String(datos.descripcion).trim() : null,
      tipo: datos.tipo || 'correctiva',
      especialidad_requerida: datos.especialidad_requerida,
      prioridad: datos.prioridad || 'media',
      riesgo_seguridad: Boolean(datos.riesgo_seguridad),
      estado: 'pendiente',
      fecha_limite: datos.fecha_limite || null
    };

    const { data: ordenCreada, error } = await db()
      .from('ordenes_trabajo')
      .insert(payload)
      .select('id')
      .single();

    if (error) throw error;

    if (tecnicosIds.length > 0) {
      await asignarTecnicosOrden(ordenCreada.id, tecnicosIds);
    }

    return obtenerOrden(ordenCreada.id);
  }

  async function asignarTecnicosOrden(ordenId, tecnicosIds) {
    const unicos = Array.from(new Set((tecnicosIds || []).filter(Boolean)));
    if (unicos.length === 0) return [];

    const filas = unicos.map(function (tecnicoId) {
      return { orden_id: ordenId, tecnico_id: tecnicoId };
    });

    const { data, error } = await db()
      .from('orden_tecnicos')
      .upsert(filas, { onConflict: 'orden_id,tecnico_id' })
      .select('orden_id, tecnico_id');

    if (error) throw error;
    return data || [];
  }

  async function asignarTecnico(ordenId, tecnicoId) {
    return asignarTecnicosOrden(ordenId, [tecnicoId]);
  }

  async function actualizarOrden(id, cambios) {
    const { data, error } = await db()
      .from('ordenes_trabajo')
      .update(cambios)
      .eq('id', id)
      .select('id')
      .single();

    if (error) throw error;
    return obtenerOrden(data.id);
  }

  async function listarMonitoreoOrdenes() {
    const { data, error } = await db().from('v_monitoreo_ordenes').select('*')
      .in('estado_orden', ['pendiente', 'asignada', 'en_progreso', 'en_espera']);
    if (error) throw error;
    return data || [];
  }

  async function listarPlantas() {
    const { data, error } = await db().from('plantas').select('id, nombre').order('nombre');
    if (error) throw error;
    return data || [];
  }

  async function listarMonitoreoDetenciones() {
    const { data, error } = await db().from('v_monitoreo_equipos_detenidos').select('*');
    if (error) throw error;
    return data || [];
  }

  async function listarSeguimientosActivos() {
    const { data, error } = await db().from('seguimientos_equipo')
      .select('id, equipo_id, observacion, creado_en, equipos(id, identificador, nombre, area, estado)')
      .is('cerrado_en', null).order('creado_en', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function listarUmbralesOperativos() {
    const { data, error } = await db().from('umbrales_operativos')
      .select('criticidad, detencion_interval');
    if (error) throw error;
    return data || [];
  }

  async function actualizarUmbralOperativo(criticidad, horas, usuarioId) {
    const { data, error } = await db().from('umbrales_operativos')
      .update({ detencion_interval: horas + ' hours', actualizado_en: new Date().toISOString(), actualizado_por: usuarioId })
      .eq('criticidad', criticidad).select('criticidad, detencion_interval').single();
    if (error) throw error;
    return data;
  }

  async function cambiarResponsablePrioridad(ordenId, tecnicoId, prioridad, motivo) {
    const { error } = await db().rpc('gestionar_orden_monitoreo', {
      p_orden_id: ordenId,
      p_tecnico_id: tecnicoId,
      p_prioridad: prioridad,
      p_motivo: motivo
    });
    if (error) throw error;
  }

  async function listarConflictosTramos() {
    const { data, error } = await db().from('intervencion_tramos')
      .select('id, intervencion_id, tecnico_id, turno, iniciado_en, finalizado_en, diagnostico, acciones, observaciones, intervenciones(orden_id, ordenes_trabajo(numero, equipos(id, identificador, nombre, area)))')
      .eq('estado_registro', 'conflicto_sincronizacion').order('creado_en', { ascending: false });
    if (error) throw error;
    return data || [];
  }

  async function resolverConflictoTramo(tramoId, tipo, detalle) {
    const { error } = await db().rpc('resolver_conflicto_tramo', {
      p_tramo_id: tramoId, p_tipo: tipo, p_detalle: detalle
    });
    if (error) throw error;
  }

  // ---------- Inventario (v_inventario, repuestos, existencias) ----------
  async function listarInventario() {
    const { data, error } = await db()
      .from('v_inventario')
      .select(
        'repuesto_id, sku, nombre, descripcion, unidad, categoria, costo_unitario, ' +
        'ubicacion_almacen, stock_actual, stock_minimo, estado, actualizado_en, actualizado_por_nombre'
      )
      .order('nombre', { ascending: true });

    if (error) throw error;
    return data || [];
  }

  async function crearRepuesto(datos) {
    const repuestoPayload = {
      sku: String(datos.sku || '').trim().toUpperCase(),
      nombre: String(datos.nombre || '').trim(),
      descripcion: datos.descripcion ? String(datos.descripcion).trim() : null,
      unidad: datos.unidad ? String(datos.unidad).trim() : 'unidad',
      categoria: datos.categoria ? String(datos.categoria).trim() : null,
      costo_unitario: datos.costo_unitario === '' || datos.costo_unitario == null ? null : Number(datos.costo_unitario)
    };

    const { data: repuesto, error: errRepuesto } = await db()
      .from('repuestos')
      .insert(repuestoPayload)
      .select('id')
      .single();

    if (errRepuesto) throw errRepuesto;

    const existenciaPayload = {
      repuesto_id: repuesto.id,
      ubicacion_almacen: datos.ubicacion_almacen ? String(datos.ubicacion_almacen).trim() : null,
      stock_actual: Number(datos.stock_actual) || 0,
      stock_minimo: Number(datos.stock_minimo) || 0
    };

    const { error: errExistencia } = await db()
      .from('existencias')
      .upsert(existenciaPayload, { onConflict: 'repuesto_id' });

    if (errExistencia) throw errExistencia;

    const { data: vista, error: errVista } = await db()
      .from('v_inventario')
      .select(
        'repuesto_id, sku, nombre, descripcion, unidad, categoria, costo_unitario, ' +
        'ubicacion_almacen, stock_actual, stock_minimo, estado, actualizado_en, actualizado_por_nombre'
      )
      .eq('repuesto_id', repuesto.id)
      .maybeSingle();

    if (errVista) throw errVista;
    return vista;
  }

  async function actualizarRepuesto(repuestoId, cambios) {
    const repuestoPayload = {
      nombre: cambios.nombre !== undefined ? String(cambios.nombre || '').trim() : undefined,
      descripcion: cambios.descripcion !== undefined ? (cambios.descripcion ? String(cambios.descripcion).trim() : null) : undefined,
      unidad: cambios.unidad !== undefined ? (String(cambios.unidad || '').trim() || 'unidad') : undefined,
      categoria: cambios.categoria !== undefined ? (cambios.categoria ? String(cambios.categoria).trim() : null) : undefined,
      costo_unitario: cambios.costo_unitario !== undefined
        ? (cambios.costo_unitario === '' || cambios.costo_unitario == null ? null : Number(cambios.costo_unitario))
        : undefined
    };

    Object.keys(repuestoPayload).forEach(function (k) {
      if (repuestoPayload[k] === undefined) delete repuestoPayload[k];
    });

    if (Object.keys(repuestoPayload).length > 0) {
      const { error: errRepuesto } = await db()
        .from('repuestos')
        .update(repuestoPayload)
        .eq('id', repuestoId);
      if (errRepuesto) throw errRepuesto;
    }

    const tieneExistencias =
      cambios.ubicacion_almacen !== undefined ||
      cambios.stock_actual !== undefined ||
      cambios.stock_minimo !== undefined;

    if (tieneExistencias) {
      const existenciaPayload = {
        repuesto_id: repuestoId,
        ubicacion_almacen: cambios.ubicacion_almacen ? String(cambios.ubicacion_almacen).trim() : null,
        stock_actual: Number(cambios.stock_actual) || 0,
        stock_minimo: Number(cambios.stock_minimo) || 0
      };

      const { error: errExistencia } = await db()
        .from('existencias')
        .upsert(existenciaPayload, { onConflict: 'repuesto_id' });
      if (errExistencia) throw errExistencia;
    }

    const { data: vista, error: errVista } = await db()
      .from('v_inventario')
      .select(
        'repuesto_id, sku, nombre, descripcion, unidad, categoria, costo_unitario, ' +
        'ubicacion_almacen, stock_actual, stock_minimo, estado, actualizado_en, actualizado_por_nombre'
      )
      .eq('repuesto_id', repuestoId)
      .maybeSingle();

    if (errVista) throw errVista;
    return vista;
  }

  async function listarIntervencionesActivasRepuestos() {
    const { data: intervenciones, error } = await db().from('intervenciones')
      .select('id, orden_id, tecnico_id, iniciado_en, estado')
      .in('estado', ['en_curso', 'pendiente_relevo'])
      .order('iniciado_en', { ascending: false });
    if (error) throw error;
    const lista = intervenciones || [];
    const ordenIds = Array.from(new Set(lista.map(function (item) { return item.orden_id; })));
    const tecnicoIds = Array.from(new Set(lista.map(function (item) { return item.tecnico_id; })));
    if (!lista.length) return [];

    const [ordenesRes, tecnicosRes] = await Promise.all([
      db().from('ordenes_trabajo')
        .select('id, numero, estado, equipo_id, equipos(identificador, nombre)')
        .in('id', ordenIds),
      db().from('usuarios').select('id, nombre').in('id', tecnicoIds)
    ]);
    if (ordenesRes.error) throw ordenesRes.error;
    if (tecnicosRes.error) throw tecnicosRes.error;
    const ordenes = new Map((ordenesRes.data || []).map(function (item) { return [item.id, item]; }));
    const tecnicos = new Map((tecnicosRes.data || []).map(function (item) { return [item.id, item]; }));
    return lista.filter(function (item) { return ordenes.has(item.orden_id); }).map(function (item) {
      return Object.assign({}, item, { orden: ordenes.get(item.orden_id), tecnico: tecnicos.get(item.tecnico_id) || null });
    });
  }

  async function listarDevolucionesPendientes() {
    const { data, error } = await db().from('v_devoluciones_pendientes')
      .select('entrega_id, intervencion_id, repuesto_id, cantidad_entregada, cantidad_utilizada, cantidad_conciliada, cantidad_pendiente, costo_unitario')
      .gt('cantidad_pendiente', 0)
      .order('intervencion_id', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  async function registrarMovimientoRepuesto(movimiento) {
    const { data, error } = await db().from('movimientos_repuestos')
      .insert(movimiento).select('*').single();
    if (!error) return data;
    if (error.code === '23505' && movimiento.client_id) {
      const { data: existente, error: errorLectura } = await db().from('movimientos_repuestos')
        .select('*').eq('client_id', movimiento.client_id).maybeSingle();
      if (!errorLectura && existente) return existente;
    }
    throw error;
  }

  // ---------- Dashboard y Reportes Analíticos (RPC) ----------
  async function resumenOperacion() {
    const { data, error } = await db().rpc('resumen_operacion');
    if (error) throw error;
    return data;
  }

  async function reporteAnalitico(desde, hasta) {
    const { data, error } = await db().rpc('reporte_analitico', {
      p_desde: desde,
      p_hasta: hasta
    });
    if (error) throw error;
    return data;
  }

  // ---------- Usuarios y Especialidades ----------
  async function listarUsuarios() {
    const { data, error } = await db()
      .from('usuarios')
      .select('id, planta_id, nombre, correo, rol, activo, usuario_especialidades(especialidades(id, nombre, etiqueta))')
      .order('nombre', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  async function actualizarUsuario(id, cambios) {
    const payload = {
      nombre: cambios.nombre !== undefined ? String(cambios.nombre || '').trim() : undefined,
      rol: cambios.rol !== undefined ? cambios.rol : undefined,
      activo: cambios.activo !== undefined ? Boolean(cambios.activo) : undefined
    };

    Object.keys(payload).forEach(function (k) {
      if (payload[k] === undefined) delete payload[k];
    });

    const { data, error } = await db()
      .from('usuarios')
      .update(payload)
      .eq('id', id)
      .select('id, nombre, correo, rol, activo')
      .single();

    if (error) throw error;
    return data;
  }

  async function definirEspecialidades(usuarioId, especialidadIds) {
    const { error } = await db().rpc('definir_especialidades', {
      p_usuario: usuarioId,
      p_especialidades: Array.isArray(especialidadIds) ? especialidadIds : []
    });
    if (error) throw error;
  }

  window.mantto = window.mantto || {};
  window.mantto.datos = {
    traducirError: traducirError,
    obtenerPlantaId: obtenerPlantaId,
    iniciarSesion: iniciarSesion,
    cerrarSesion: cerrarSesion,
    exigirSesion: exigirSesion,
    perfilActual: perfilActual,
    listarEquipos: listarEquipos,
    obtenerEquipoPorId: obtenerEquipoPorId,
    obtenerEquipoPorCodigo: obtenerEquipoPorCodigo,
    listarHistorialEquipo: listarHistorialEquipo,
    contarEquiposPorEstado: contarEquiposPorEstado,
    crearEquipo: crearEquipo,
    actualizarEquipo: actualizarEquipo,
    crearEquiposLote: crearEquiposLote,
    marcarQrImpreso: marcarQrImpreso,
    marcarQrImpresos: marcarQrImpreso,
    listarEspecialidades: listarEspecialidades,
    listarTecnicos: listarTecnicos,
    listarAvisos: listarAvisos,
    listarAvisosPendientes: listarAvisosPendientes,
    subirFotoAviso: subirFotoAviso,
    obtenerUrlFotoAviso: obtenerUrlFotoAviso,
    crearAviso: crearAviso,
    listarOrdenes: listarOrdenes,
    obtenerOrden: obtenerOrden,
    listarOrdenesTecnico: listarOrdenesTecnico,
    crearOrden: crearOrden,
    asignarTecnicosOrden: asignarTecnicosOrden,
    asignarTecnico: asignarTecnico,
    actualizarOrden: actualizarOrden,
    listarMonitoreoOrdenes: listarMonitoreoOrdenes,
    listarPlantas: listarPlantas,
    listarMonitoreoDetenciones: listarMonitoreoDetenciones,
    listarSeguimientosActivos: listarSeguimientosActivos,
    listarUmbralesOperativos: listarUmbralesOperativos,
    actualizarUmbralOperativo: actualizarUmbralOperativo,
    cambiarResponsablePrioridad: cambiarResponsablePrioridad,
    listarConflictosTramos: listarConflictosTramos,
    resolverConflictoTramo: resolverConflictoTramo,
    listarInventario: listarInventario,
    crearRepuesto: crearRepuesto,
    actualizarRepuesto: actualizarRepuesto,
    listarIntervencionesActivasRepuestos: listarIntervencionesActivasRepuestos,
    listarDevolucionesPendientes: listarDevolucionesPendientes,
    registrarMovimientoRepuesto: registrarMovimientoRepuesto,
    resumenOperacion: resumenOperacion,
    reporteAnalitico: reporteAnalitico,
    listarUsuarios: listarUsuarios,
    actualizarUsuario: actualizarUsuario,
    definirEspecialidades: definirEspecialidades
  };
})();
