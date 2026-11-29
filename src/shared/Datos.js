/**
 * datos.js — Consultas a Supabase usadas por las páginas web.
 * Requiere supabase.js cargado antes. Las funciones lanzan el error de Supabase si algo falla.
 */
(function () {
  'use strict';
  window.mantto = window.mantto || {};
  const db = () => window.mantto.db;

  // Desde src/pages/WebSite/<Página>/ hasta la pantalla de inicio de sesión de la app móvil.
  const LOGIN = '../../AppMobile/InicioSesion/InicioSesion.html';

  const ROLES = {
    admin: 'Administrador',
    supervisor: 'Supervisor/a de mantenimiento',
    tecnico: 'Técnico/a de mantenimiento',
    produccion: 'Personal de producción',
    bodega: 'Personal de bodega',
    jefatura: 'Jefatura'
  };

  function etiquetaRol(rol) { return ROLES[rol] || rol; }

  /* --------------------------------- Sesión --------------------------------- */

  async function iniciarSesion(correo, clave) {
    const { data, error } = await db().auth.signInWithPassword({ email: correo, password: clave });
    if (error) throw error;
    return data;
  }

  async function cerrarSesion() {
    await db().auth.signOut();
    location.href = LOGIN;
  }

  async function perfilActual() {
    const { data: { user } } = await db().auth.getUser();
    if (!user) return null;
    const { data, error } = await db().from('usuarios')
      .select('id, nombre, correo, rol, activo').eq('id', user.id).maybeSingle();
    if (error) throw error;
    return data;
  }

  // Muestra el nombre y el rol reales en la barra superior y en el menú lateral.
  function pintarPerfil(perfil) {
    document.querySelectorAll('.user-name').forEach(function (n) { n.textContent = perfil.nombre; });
    document.querySelectorAll('.user-role').forEach(function (n) { n.textContent = etiquetaRol(perfil.rol); });
    const sesion = document.getElementById('mt-sesion');
    if (sesion) {
      sesion.textContent = perfil.nombre + ' · ' + etiquetaRol(perfil.rol);
      if (!sesion.dataset.listo) {
        sesion.dataset.listo = '1';
        sesion.style.cursor = 'pointer';
        sesion.title = 'Cerrar sesión';
        sesion.addEventListener('click', function () {
          if (window.confirm('¿Cerrar la sesión de ' + perfil.nombre + '?')) cerrarSesion();
        });
      }
    }
  }

  function sinPermiso(perfil) {
    document.querySelectorAll('main').forEach(function (m) {
      m.innerHTML = '<p class="mt-vacio">Tu rol (' + etiquetaRol(perfil.rol) + ') no tiene acceso a esta sección.</p>';
    });
  }

  // Exige sesión activa y, si se indica, uno de los roles permitidos. Devuelve el perfil o null.
  async function exigirSesion(roles) {
    const { data } = await db().auth.getSession();
    if (!data.session) {
      location.href = LOGIN;
      return null;
    }
    const perfil = await perfilActual();
    if (!perfil || !perfil.activo) {
      await db().auth.signOut();
      location.href = LOGIN;
      return null;
    }
    pintarPerfil(perfil);
    if (roles && roles.indexOf(perfil.rol) === -1) {
      sinPermiso(perfil);
      return null;
    }
    return perfil;
  }

  /* --------------------------------- Equipos --------------------------------- */

  async function listarEquipos({ incluirRetirados } = {}) {
    let q = db().from('equipos')
      .select('id, identificador, codigo_qr, nombre, ubicacion, marca, modelo, criticidad, estado, creado_en, actualizado_en, qr_impreso_en')
      .order('identificador');
    if (!incluirRetirados) q = q.neq('estado', 'retirado');
    const { data, error } = await q;
    if (error) throw error;
    return data;
  }

  async function crearEquipo(datos) {
    const { data, error } = await db().from('equipos').insert(datos).select().single();
    if (error) throw error;
    return data;
  }

  async function actualizarEquipo(uuid, cambios) {
    const { data, error } = await db().from('equipos').update(cambios).eq('id', uuid).select().single();
    if (error) throw error;
    return data;
  }

  async function crearEquiposLote(filas) {
    const { data, error } = await db().from('equipos').insert(filas).select();
    if (error) throw error;
    return data;
  }

  async function marcarQrImpresos(uuids) {
    if (!uuids.length) return;
    const { error } = await db().from('equipos')
      .update({ qr_impreso_en: new Date().toISOString() }).in('id', uuids);
    if (error) throw error;
  }

  /* ---------------------------- Órdenes de trabajo ---------------------------- */

  const SELECT_ORDENES =
    'id, numero, titulo, descripcion, tipo, estado, prioridad, especialidad_requerida, riesgo_seguridad, ' +
    'aviso_id, creada_en, fecha_limite, completada_en, ' +
    'equipos(id, identificador, nombre, ubicacion), ' +
    'orden_tecnicos(tecnico_id, usuarios!tecnico_id(id, nombre))';

  // desde / hasta son fechas ISO (hasta exclusivo) y se aplican a creada_en.
  async function listarOrdenes({ estados, desde, hasta, limite } = {}) {
    let q = db().from('ordenes_trabajo').select(SELECT_ORDENES)
      .order('creada_en', { ascending: false }).limit(limite || 500);
    if (estados && estados.length) q = q.in('estado', estados);
    if (desde) q = q.gte('creada_en', desde);
    if (hasta) q = q.lt('creada_en', hasta);
    const { data, error } = await q;
    if (error) throw error;
    return data;
  }

  async function crearOrden(datos) {
    const { data, error } = await db().from('ordenes_trabajo').insert(datos).select().single();
    if (error) throw error;
    return data;
  }

  // El disparador validar_asignacion rechaza técnicos inactivos o sin la especialidad requerida.
  async function asignarTecnico(ordenId, tecnicoId) {
    const { error } = await db().from('orden_tecnicos').insert({ orden_id: ordenId, tecnico_id: tecnicoId });
    if (error) throw error;
  }

  async function listarTecnicos() {
    const { data, error } = await db().from('usuarios')
      .select('id, nombre, usuario_especialidades(especialidades(id, nombre, etiqueta))')
      .eq('rol', 'tecnico').eq('activo', true).order('nombre');
    if (error) throw error;
    return data;
  }

  async function listarEspecialidades() {
    const { data, error } = await db().from('especialidades').select('id, nombre, etiqueta').order('etiqueta');
    if (error) throw error;
    return data;
  }

  /* ---------------------------------- Avisos ---------------------------------- */

  async function listarAvisosPendientes() {
    const { data, error } = await db().from('avisos')
      .select('id, tipo_falla, descripcion, equipo_id, reportado_en, equipos(identificador, nombre)')
      .eq('estado', 'recibido').order('reportado_en', { ascending: false });
    if (error) throw error;
    return data;
  }

  async function crearAviso({ equipo_id, reportado_por_id, tipo_falla, descripcion }) {
    const { data, error } = await db().from('avisos')
      .insert({ equipo_id, reportado_por_id, tipo_falla, descripcion }).select().single();
    if (error) throw error;
    return data;
  }

  /* ------------------------------ Dashboard y reportes ------------------------------ */

  async function resumenOperacion() {
    const { data, error } = await db().rpc('resumen_operacion');
    if (error) throw error;
    return data;
  }

  // desde / hasta: fechas 'AAAA-MM-DD'.
  async function reporteAnalitico(desde, hasta) {
    const { data, error } = await db().rpc('reporte_analitico', { p_desde: desde, p_hasta: hasta });
    if (error) throw error;
    return data;
  }

  /* --------------------------------- Inventario --------------------------------- */

  async function listarInventario() {
    const { data, error } = await db().from('v_inventario').select('*').order('nombre');
    if (error) throw error;
    return data;
  }

  async function crearRepuesto(d) {
    const { data: repuesto, error } = await db().from('repuestos')
      .insert({ sku: d.sku, nombre: d.nombre, categoria: d.categoria, unidad: d.unidad, costo_unitario: d.costo_unitario })
      .select('id').single();
    if (error) throw error;
    const { error: errorStock } = await db().from('existencias').insert({
      repuesto_id: repuesto.id, ubicacion_almacen: d.ubicacion_almacen,
      stock_actual: d.stock_actual, stock_minimo: d.stock_minimo
    });
    if (errorStock) {
      await db().from('repuestos').delete().eq('id', repuesto.id); // deshace el alta incompleta
      throw errorStock;
    }
    return repuesto;
  }

  async function actualizarRepuesto(id, d) {
    const r1 = await db().from('repuestos')
      .update({ nombre: d.nombre, categoria: d.categoria, unidad: d.unidad, costo_unitario: d.costo_unitario })
      .eq('id', id);
    if (r1.error) throw r1.error;
    const r2 = await db().from('existencias').upsert({
      repuesto_id: id, ubicacion_almacen: d.ubicacion_almacen,
      stock_actual: d.stock_actual, stock_minimo: d.stock_minimo
    }, { onConflict: 'repuesto_id' });
    if (r2.error) throw r2.error;
  }

  async function listarRepuestos() {
    const { data, error } = await db().from('repuestos')
      .select('id, sku, nombre, descripcion, unidad, categoria').order('nombre');
    if (error) throw error;
    return data;
  }

  async function listarIntervenciones(ordenId) {
    const { data, error } = await db().from('intervenciones')
      .select('id, descripcion, iniciado_en, finalizado_en, usuarios(nombre),' +
        'intervencion_repuestos(cantidad, costo_unitario, repuestos(nombre, unidad))')
      .eq('orden_id', ordenId).order('iniciado_en', { ascending: false });
    if (error) throw error;
    return data;
  }

  /* --------------------------------- Usuarios --------------------------------- */

  async function listarUsuarios() {
    const { data, error } = await db().from('usuarios')
      .select('id, nombre, correo, rol, activo, creado_en, usuario_especialidades(especialidades(id, nombre, etiqueta))')
      .order('nombre');
    if (error) throw error;
    return data;
  }

  async function actualizarUsuario(id, cambios) {
    const { error } = await db().from('usuarios').update(cambios).eq('id', id);
    if (error) throw error;
  }

  async function definirEspecialidades(usuarioId, especialidadIds) {
    const { error } = await db().rpc('definir_especialidades',
      { p_usuario: usuarioId, p_especialidades: especialidadIds });
    if (error) throw error;
  }

  window.mantto.datos = {
    etiquetaRol: etiquetaRol,
    iniciarSesion: iniciarSesion, cerrarSesion: cerrarSesion, exigirSesion: exigirSesion, perfilActual: perfilActual,
    listarEquipos: listarEquipos, crearEquipo: crearEquipo, actualizarEquipo: actualizarEquipo,
    crearEquiposLote: crearEquiposLote, marcarQrImpresos: marcarQrImpresos,
    listarOrdenes: listarOrdenes, crearOrden: crearOrden, asignarTecnico: asignarTecnico,
    listarTecnicos: listarTecnicos, listarEspecialidades: listarEspecialidades,
    listarAvisosPendientes: listarAvisosPendientes, crearAviso: crearAviso,
    resumenOperacion: resumenOperacion, reporteAnalitico: reporteAnalitico,
    listarInventario: listarInventario, crearRepuesto: crearRepuesto, actualizarRepuesto: actualizarRepuesto,
    listarRepuestos: listarRepuestos, listarIntervenciones: listarIntervenciones,
    listarUsuarios: listarUsuarios, actualizarUsuario: actualizarUsuario, definirEspecialidades: definirEspecialidades
  };
})();