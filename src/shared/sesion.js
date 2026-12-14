/**
 * sesion.js — Gestión centralizada de autenticación, perfil y control de roles
 * para Web y App Móvil (DoD-6 / RNF-3).
 * Requiere supabase.js cargado previamente.
 */
(function () {
  'use strict';

  const CLAVE_PERFIL = 'mantto_v1:perfil';

  const ETIQUETAS_ROL = {
    admin: 'Administrador',
    supervisor: 'Supervisor de mantenimiento',
    tecnico: 'Técnico de mantenimiento',
    produccion: 'Operario de producción',
    bodega: 'Encargado de bodega',
    jefatura: 'Jefatura de planta'
  };

  function db() {
    return window.mantto && window.mantto.db;
  }

  /**
   * Calcula el prefijo de ruta hasta la raíz del proyecto según la URL actual.
   * Funciona tanto desde /public/ como desde /src/pages/WebSite/<Modulo>/ o /src/pages/AppMobile/<Modulo>/.
   */
  function prefijoRaiz() {
    const ruta = decodeURIComponent(window.location.pathname || '');
    const idxSrc = ruta.indexOf('/src/');
    if (idxSrc !== -1) {
      const resto = ruta.slice(idxSrc + 1);
      const niveles = resto.split('/').length - 1;
      return '../'.repeat(niveles);
    }
    const idxPublic = ruta.indexOf('/public/');
    if (idxPublic !== -1) {
      const resto = ruta.slice(idxPublic + 1);
      const niveles = resto.split('/').length - 1;
      return '../'.repeat(niveles);
    }
    return './';
  }

  function rutaProyecto(rutaDesdeRaiz) {
    return prefijoRaiz() + rutaDesdeRaiz.replace(/^\/+/, '');
  }

  function esContextoMovil() {
    const ruta = decodeURIComponent(window.location.pathname || '').toLowerCase();
    return ruta.indexOf('/appmobile/') !== -1;
  }

  function esDispositivoMovil() {
    const nav = window.navigator || {};
    const ua = nav.userAgent || '';
    if (nav.userAgentData && nav.userAgentData.mobile === true) return true;
    if (/(iphone|ipod|ipad|tablet|mobile|windows phone|android)/i.test(ua)) return true;
    if (/macintosh/i.test(ua) && nav.maxTouchPoints > 1) return true;
    // El ancho solo adapta el diseño: una ventana de escritorio estrecha sigue siendo web.
    return false;
  }

  function rutaLogin() {
    return rutaLoginSegunDispositivo();
  }

  function rutaLoginSegunDispositivo() {
    return rutaProyecto(esDispositivoMovil()
      ? 'src/pages/AppMobile/InicioSesion/InicioSesion.html'
      : 'src/pages/WebSite/Login/login.html');
  }

  function rutaInicioSegunRol(perfil) {
    const rol = perfil && perfil.rol;
    if (rol === 'admin') {
      return rutaProyecto('public/index.html');
    }
    if (esDispositivoMovil()) {
      if (rol === 'bodega') {
        return rutaProyecto('src/pages/WebSite/Inventario/Inventario.html');
      }
      return rutaProyecto('src/pages/AppMobile/inicio/inicio.html');
    }
    if (rol === 'tecnico' || rol === 'produccion') {
      return rutaProyecto('src/pages/WebSite/PortalOperativo/PortalOperativo.html');
    }
    if (rol === 'bodega') {
      return rutaProyecto('src/pages/WebSite/Inventario/Inventario.html');
    }
    return rutaProyecto('src/pages/WebSite/Dashboard/Dashboard.html');
  }

  function guardarPerfilCache(perfil) {
    try {
      if (perfil) {
        window.localStorage.setItem(CLAVE_PERFIL, JSON.stringify({
          datos: perfil,
          actualizadoEn: new Date().toISOString()
        }));
      }
    } catch (_err) {
      // Ignora cuotas excedidas o modo privado restringido
    }
  }

  function perfilCacheado() {
    try {
      const bruto = window.localStorage.getItem(CLAVE_PERFIL);
      if (!bruto) return null;
      const parsed = JSON.parse(bruto);
      return parsed && parsed.datos ? parsed.datos : parsed;
    } catch (_err) {
      return null;
    }
  }

  function limpiarPerfilCache() {
    try {
      window.localStorage.removeItem(CLAVE_PERFIL);
    } catch (_err) {
      // Sin acción
    }
  }

  function esSupervisor(perfil) {
    return Boolean(perfil && (perfil.rol === 'supervisor' || perfil.rol === 'admin' || perfil.rol === 'jefatura'));
  }

  function etiquetaRol(rol) {
    return ETIQUETAS_ROL[rol] || rol || 'Sin rol';
  }

  async function cargarPerfil(userId) {
    const cliente = db();
    if (!cliente || !userId) return null;

    const { data, error } = await cliente
      .from('usuarios')
      .select('id, nombre, correo, rol, activo, usuario_especialidades(especialidades(id, nombre, etiqueta))')
      .eq('id', userId)
      .maybeSingle();

    if (error) throw error;
    if (!data) return null;

    const especialidades = Array.isArray(data.usuario_especialidades)
      ? data.usuario_especialidades
          .map(function (rel) { return rel && rel.especialidades; })
          .filter(Boolean)
      : [];

    const perfil = {
      id: data.id,
      nombre: data.nombre,
      correo: data.correo,
      rol: data.rol,
      activo: data.activo,
      especialidades: especialidades
    };

    guardarPerfilCache(perfil);
    return perfil;
  }

  async function perfilActual(opciones) {
    const permitirOffline = Boolean(opciones && opciones.permitirOffline);
    const cliente = db();

    if (!cliente) {
      return permitirOffline ? perfilCacheado() : null;
    }

    if (navigator.onLine === false && permitirOffline) {
      return perfilCacheado();
    }

    try {
      const { data: sessionData, error: sessionErr } = await cliente.auth.getSession();
      if (sessionErr) throw sessionErr;
      const sesion = sessionData && sessionData.session;
      if (!sesion || !sesion.user) return null;

      return await cargarPerfil(sesion.user.id);
    } catch (err) {
      if (permitirOffline) {
        const cache = perfilCacheado();
        if (cache) return cache;
      }
      throw err;
    }
  }

  function notificarUI(perfil) {
    if (window.manttoMenu && typeof window.manttoMenu.actualizarSesion === 'function') {
      window.manttoMenu.actualizarSesion(perfil);
    }

    document.querySelectorAll('.user-name').forEach(function (el) {
      if (perfil) el.textContent = perfil.nombre;
    });
    document.querySelectorAll('.user-role').forEach(function (el) {
      if (perfil) el.textContent = etiquetaRol(perfil.rol);
    });

    window.dispatchEvent(new CustomEvent('mantto:sesion', { detail: { perfil: perfil } }));
  }

  async function iniciarSesion(correo, clave) {
    const cliente = db();
    if (!cliente) throw new Error('Cliente Supabase no inicializado.');

    const { data, error } = await cliente.auth.signInWithPassword({
      email: String(correo || '').trim(),
      password: String(clave || '')
    });
    if (error) throw error;

    const perfil = await cargarPerfil(data.user.id);
    if (!perfil) {
      await cliente.auth.signOut();
      throw new Error('PERFIL');
    }
    if (perfil.activo === false) {
      await cliente.auth.signOut();
      throw new Error('INACTIVO');
    }

    notificarUI(perfil);
    return { sesion: data.session, perfil: perfil };
  }

  async function cerrarSesion() {
    const cliente = db();
    limpiarPerfilCache();
    try {
      if (cliente) {
        await cliente.auth.signOut();
      }
    } catch (_err) {
      // Si está sin conexión igualmente limpia la sesión local y redirige
    }
    window.location.replace(rutaLoginSegunDispositivo());
  }

  /**
   * Protege una vista verificando sesión activa y (opcionalmente) roles permitidos.
   * opciones: { rolesPermitidos?: string[], permitirOffline?: boolean, redirigir?: boolean }
   */
  async function exigirSesion(opciones) {
    const cfg = Object.assign({
      rolesPermitidos: null,
      permitirOffline: false,
      redirigir: true
    }, opciones || {});

    let perfil = null;
    try {
      perfil = await perfilActual({ permitirOffline: cfg.permitirOffline });
    } catch (_err) {
      perfil = cfg.permitirOffline ? perfilCacheado() : null;
    }

    if (!perfil || perfil.activo === false) {
      limpiarPerfilCache();
      if (cfg.redirigir) {
        window.location.replace(rutaLoginSegunDispositivo());
      }
      return null;
    }

    if (Array.isArray(cfg.rolesPermitidos) && cfg.rolesPermitidos.length > 0) {
      const autorizado = cfg.rolesPermitidos.includes(perfil.rol) ||
        ((perfil.rol === 'admin' || perfil.rol === 'jefatura') && cfg.rolesPermitidos.includes('supervisor'));
      if (!autorizado) {
        if (cfg.redirigir) {
          window.location.replace(rutaInicioSegunRol(perfil));
        }
        return null;
      }
    }

    window.mantto.perfilActual = perfil;
    notificarUI(perfil);
    return perfil;
  }

  window.mantto = window.mantto || {};
  window.mantto.sesion = {
    ETIQUETAS_ROL: ETIQUETAS_ROL,
    etiquetaRol: etiquetaRol,
    esSupervisor: esSupervisor,
    prefijoRaiz: prefijoRaiz,
    rutaProyecto: rutaProyecto,
    esContextoMovil: esContextoMovil,
    rutaLogin: rutaLogin,
    rutaLoginSegunDispositivo: rutaLoginSegunDispositivo,
    esDispositivoMovil: esDispositivoMovil,
    rutaInicioSegunRol: rutaInicioSegunRol,
    cargarPerfil: cargarPerfil,
    perfilActual: perfilActual,
    perfilCacheado: perfilCacheado,
    guardarPerfilCache: guardarPerfilCache,
    limpiarPerfilCache: limpiarPerfilCache,
    iniciarSesion: iniciarSesion,
    cerrarSesion: cerrarSesion,
    exigirSesion: exigirSesion,
    notificarUI: notificarUI
  };
})();
