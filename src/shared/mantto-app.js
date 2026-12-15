/**
 * mantto-app.js — Puente unificado (window.Mantto) entre la App Móvil y el núcleo
 * compartido (window.mantto). Incluye caché estructurada, IndexedDB para fotos
 * y cola de sincronización offline-first (DoD-7 / RNF-1).
 * Requiere supabase.js, sesion.js y Datos.js cargados previamente.
 */
(function () {
  'use strict';

  const PREFIJO_CACHE = 'mantto_cache_v1:';
  const CLAVE_COLA_META = 'cola_avisos_meta';
  const IDB_NOMBRE = 'mantto_offline_db';
  const IDB_VERSION = 2;
  const IDB_STORE = 'cola_avisos';
  const IDB_STORE_INTERVENCIONES = 'cola_intervenciones';

  const CFG = {
    PLANTA: 'Planta Norte',
    EMPRESA: 'Manufacturas Andina S.A.'
  };

  const RUTAS_DESTINO = {
    login: 'src/pages/AppMobile/InicioSesion/InicioSesion.html',
    inicio: 'src/pages/AppMobile/inicio/inicio.html',
    escanear: 'src/pages/AppMobile/EscanerQR/EscanerQR.html',
    reportar: 'src/pages/AppMobile/ReportarFallas/ReportarFallas.html',
    orden: 'src/pages/AppMobile/Ordenes-Trabajo/OrdenTrabajo.html',
    dashboard: 'src/pages/WebSite/Dashboard/Dashboard.html'
  };

  function sesionApi() {
    return window.mantto && window.mantto.sesion;
  }

  function datosApi() {
    return window.mantto && window.mantto.datos;
  }

  function db() {
    return window.mantto && window.mantto.db;
  }

  /* ------------------------------ Utilidades ------------------------------ */

  function esc(texto) {
    return String(texto == null ? '' : texto)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizar(texto) {
    return String(texto || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function primerNombre(nombre) {
    const limpio = String(nombre || '').trim();
    return limpio ? limpio.split(/\s+/)[0] : 'Usuario';
  }

  function turno() {
    const hora = new Date().getHours();
    if (hora >= 6 && hora < 14) return 'Turno de mañana';
    if (hora >= 14 && hora < 22) return 'Turno de tarde';
    return 'Turno de noche';
  }

  function hace(fechaIso) {
    if (!fechaIso) return 'recién';
    const segundos = Math.max(0, Math.floor((Date.now() - new Date(fechaIso).getTime()) / 1000));
    if (segundos < 60) return 'hace un momento';
    const minutos = Math.floor(segundos / 60);
    if (minutos < 60) return 'hace ' + minutos + ' min';
    const horas = Math.floor(minutos / 60);
    if (horas < 24) return 'hace ' + horas + ' h';
    const dias = Math.floor(horas / 24);
    return dias === 1 ? 'ayer' : 'hace ' + dias + ' días';
  }

  function codigoOT(orden) {
    if (!orden) return 'OT-0000';
    if (orden.numero != null) {
      return 'OT-' + String(orden.numero).padStart(4, '0');
    }
    return 'OT-' + String(orden.id || '0000').slice(0, 6).toUpperCase();
  }

  function fechaCorta(fechaIso) {
    if (!fechaIso) return '';
    const fecha = new Date(fechaIso);
    if (Number.isNaN(fecha.getTime())) return '';
    const ahora = new Date();
    const mismoDia =
      fecha.getFullYear() === ahora.getFullYear() &&
      fecha.getMonth() === ahora.getMonth() &&
      fecha.getDate() === ahora.getDate();

    const hora = fecha.toLocaleTimeString('es-CL', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
    if (mismoDia) return 'Hoy, ' + hora;

    const dia = fecha.toLocaleDateString('es-CL', {
      day: '2-digit',
      month: 'short'
    });
    return dia + ', ' + hora;
  }

  function etiquetaBoton(boton, texto) {
    if (!boton) return;
    const nodoTexto = Array.from(boton.childNodes).find(function (n) {
      return n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0;
    });
    if (nodoTexto) {
      nodoTexto.textContent = ' ' + texto + ' ';
    } else {
      const span = boton.querySelector('span');
      if (span) {
        span.textContent = texto;
      } else {
        boton.textContent = texto;
      }
    }
  }

  function extraerIdentificadorQR(texto) {
    return String(texto || '')
      .trim()
      .replace(/^mantto:/i, '')
      .trim()
      .toUpperCase();
  }

  /* --------------------------------- UI --------------------------------- */

  let temporizadorAviso = null;

  function aviso(mensaje, duracion) {
    let caja = document.getElementById('mantto-toast');
    if (!caja) {
      caja = document.createElement('div');
      caja.id = 'mantto-toast';
      caja.setAttribute('role', 'status');
      Object.assign(caja.style, {
        position: 'fixed',
        bottom: '24px',
        left: '50%',
        transform: 'translateX(-50%)',
        maxWidth: 'calc(100vw - 32px)',
        background: '#142C32',
        color: '#D5F66A',
        padding: '12px 18px',
        borderRadius: '10px',
        fontSize: '13px',
        fontWeight: '600',
        textAlign: 'center',
        boxShadow: '0 6px 18px rgba(20, 44, 50, 0.28)',
        zIndex: '2000',
        opacity: '0',
        transition: 'opacity 0.2s',
        pointerEvents: 'none'
      });
      document.body.appendChild(caja);
    }
    caja.textContent = mensaje;
    caja.style.opacity = '1';
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(function () {
      caja.style.opacity = '0';
    }, duracion || 3000);
  }

  /* ------------------------------ Caché Local ------------------------------ */

  const cache = {
    guardar: function (clave, valor) {
      try {
        window.localStorage.setItem(PREFIJO_CACHE + clave, JSON.stringify(valor));
        if (clave === 'perfil' && sesionApi()) {
          sesionApi().guardarPerfilCache(valor);
        }
      } catch (_err) {
        // Ignorar cuota excedida
      }
    },
    leer: function (clave) {
      try {
        const bruto = window.localStorage.getItem(PREFIJO_CACHE + clave);
        return bruto ? JSON.parse(bruto) : null;
      } catch (_err) {
        return null;
      }
    },
    eliminar: function (clave) {
      try {
        window.localStorage.removeItem(PREFIJO_CACHE + clave);
      } catch (_err) {
        // Sin acción
      }
    }
  };

  /* --------------------- IndexedDB para cola de avisos --------------------- */

  function abrirIDB() {
    return new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) {
        resolve(null);
        return;
      }
      const req = window.indexedDB.open(IDB_NOMBRE, IDB_VERSION);
      req.onupgradeneeded = function (ev) {
        const base = ev.target.result;
        if (!base.objectStoreNames.contains(IDB_STORE)) {
          base.createObjectStore(IDB_STORE, { keyPath: 'idLocal' });
        }
        if (!base.objectStoreNames.contains(IDB_STORE_INTERVENCIONES)) {
          base.createObjectStore(IDB_STORE_INTERVENCIONES, {
            keyPath: 'secuencia',
            autoIncrement: true
          });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function idbGuardar(registro) {
    const base = await abrirIDB();
    if (!base) return false;
    return new Promise(function (resolve, reject) {
      const tx = base.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(registro);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function idbListar() {
    const base = await abrirIDB();
    if (!base) return [];
    return new Promise(function (resolve, reject) {
      const tx = base.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function idbEliminar(idLocal) {
    const base = await abrirIDB();
    if (!base) return;
    return new Promise(function (resolve, reject) {
      const tx = base.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(idLocal);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function idbAgregarEventoIntervencion(evento) {
    const base = await abrirIDB();
    if (!base) throw new Error('IndexedDB no está disponible en este dispositivo.');
    return new Promise(function (resolve, reject) {
      const tx = base.transaction(IDB_STORE_INTERVENCIONES, 'readwrite');
      const req = tx.objectStore(IDB_STORE_INTERVENCIONES).add(evento);
      let secuencia = null;
      req.onsuccess = function () { secuencia = req.result; };
      tx.oncomplete = function () { resolve(secuencia); };
      tx.onerror = function () { reject(tx.error || req.error); };
    });
  }

  async function idbListarEventosIntervencion() {
    const base = await abrirIDB();
    if (!base) return [];
    return new Promise(function (resolve, reject) {
      const tx = base.transaction(IDB_STORE_INTERVENCIONES, 'readonly');
      const req = tx.objectStore(IDB_STORE_INTERVENCIONES).getAll();
      req.onsuccess = function () {
        resolve((req.result || []).sort(function (a, b) { return a.secuencia - b.secuencia; }));
      };
      req.onerror = function () { reject(req.error); };
    });
  }

  async function idbActualizarEventoIntervencion(evento) {
    const base = await abrirIDB();
    if (!base) throw new Error('IndexedDB no está disponible en este dispositivo.');
    return new Promise(function (resolve, reject) {
      const tx = base.transaction(IDB_STORE_INTERVENCIONES, 'readwrite');
      tx.objectStore(IDB_STORE_INTERVENCIONES).put(evento);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  async function idbEliminarEventoIntervencion(secuencia) {
    const base = await abrirIDB();
    if (!base) return;
    return new Promise(function (resolve, reject) {
      const tx = base.transaction(IDB_STORE_INTERVENCIONES, 'readwrite');
      tx.objectStore(IDB_STORE_INTERVENCIONES).delete(secuencia);
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error); };
    });
  }

  const colaIntervenciones = {
    agregar: async function (evento) {
      const ahora = new Date().toISOString();
      const secuencia = await idbAgregarEventoIntervencion(Object.assign({
        estado_local: 'pendiente',
        creado_en_local: ahora
      }, evento));
      window.dispatchEvent(new CustomEvent('mantto:cola-intervenciones'));
      return secuencia;
    },
    listar: idbListarEventosIntervencion,
    actualizar: idbActualizarEventoIntervencion,
    eliminar: idbEliminarEventoIntervencion
  };

  function leerColaMeta() {
    const lista = cache.leer(CLAVE_COLA_META);
    return Array.isArray(lista) ? lista : [];
  }

  function guardarColaMeta(lista) {
    cache.guardar(CLAVE_COLA_META, lista);
    window.dispatchEvent(new CustomEvent('mantto:cola', { detail: { pendientes: lista.length } }));
  }

  function dataUrlABlob(dataUrl) {
    const partes = dataUrl.split(',');
    const mimeMatch = partes[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const binario = atob(partes[1]);
    const bytes = new Uint8Array(binario.length);
    for (let i = 0; i < binario.length; i += 1) {
      bytes[i] = binario.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  let sincronizandoCola = false;

  const cola = {
    cantidad: function () {
      return leerColaMeta().length;
    },
    listarResumen: function () {
      return leerColaMeta();
    },
    encolarAviso: async function (entrada) {
      const idLocal = 'LOCAL-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
      const ahora = new Date().toISOString();
      const registroCompleto = {
        idLocal: idLocal,
        equipo_id: entrada.equipo_id,
        equipo: entrada.equipo || null,
        reportado_por_id: entrada.reportado_por_id,
        tipo_falla: entrada.tipo_falla,
        descripcion: entrada.descripcion || '',
        fotoDataUrl: entrada.fotoDataUrl || null,
        fotoNombre: entrada.fotoNombre || 'evidencia.jpg',
        reportado_en: entrada.reportado_en || ahora
      };

      const guardadoIDB = await idbGuardar(registroCompleto).catch(function () { return false; });
      const meta = leerColaMeta();
      meta.unshift({
        id: idLocal,
        idLocal: idLocal,
        equipo_id: registroCompleto.equipo_id,
        equipo: registroCompleto.equipo,
        reportado_por_id: registroCompleto.reportado_por_id,
        tipo_falla: registroCompleto.tipo_falla,
        descripcion: registroCompleto.descripcion,
        estado: 'pendiente_envio',
        creado_en: registroCompleto.reportado_en,
        reportado_en: registroCompleto.reportado_en,
        tieneFoto: Boolean(registroCompleto.fotoDataUrl),
        respaldoLocal: guardadoIDB ? null : registroCompleto
      });
      guardarColaMeta(meta);
      return meta[0];
    },
    sincronizar: async function () {
      if (sincronizandoCola || navigator.onLine === false || !db()) {
        return { enviados: 0, restantes: leerColaMeta().length };
      }

      const meta = leerColaMeta();
      if (meta.length === 0) return { enviados: 0, restantes: 0 };

      sincronizandoCola = true;
      let enviados = 0;

      try {
        const registrosIDB = await idbListar().catch(function () { return []; });
        const mapaIDB = new Map(registrosIDB.map(function (r) { return [r.idLocal, r]; }));
        const restantes = [];

        for (let i = 0; i < meta.length; i += 1) {
          const item = meta[i];
          const completo = mapaIDB.get(item.idLocal) || item.respaldoLocal || item;
          try {
            let fotoPath = null;
            if (completo.fotoDataUrl) {
              const blob = dataUrlABlob(completo.fotoDataUrl);
              fotoPath = await datosApi().subirFotoAviso(
                completo.reportado_por_id,
                blob,
                completo.fotoNombre
              );
            }
            await datosApi().crearAviso({
              equipo_id: completo.equipo_id,
              reportado_por_id: completo.reportado_por_id,
              tipo_falla: completo.tipo_falla,
              descripcion: completo.descripcion || '',
              foto_path: fotoPath,
              reportado_en: completo.reportado_en
            });
            await idbEliminar(item.idLocal).catch(function () { /* sin acción */ });
            enviados += 1;
          } catch (_err) {
            restantes.push(item);
          }
        }

        guardarColaMeta(restantes);
        if (enviados > 0) {
          aviso(
            enviados === 1
              ? 'Se sincronizó 1 aviso pendiente.'
              : 'Se sincronizaron ' + enviados + ' avisos pendientes.'
          );
        }
        return { enviados: enviados, restantes: restantes.length };
      } finally {
        sincronizandoCola = false;
      }
    }
  };

  /* --------------------- Datos con respaldo Offline-First --------------------- */

  function normalizarOrdenParaMovil(orden) {
    return Object.assign({}, orden, {
      equipo: orden.equipos || orden.equipo || {}
    });
  }

  function normalizarAvisoParaMovil(avisoItem) {
    return Object.assign({}, avisoItem, {
      equipo: avisoItem.equipos || avisoItem.equipo || {}
    });
  }

  const datos = {
    pendientes: function () {
      return cola.cantidad();
    },

    sincronizarEquipos: async function () {
      if (navigator.onLine === false || !db()) {
        const previo = cache.leer('equipos');
        return { datos: (previo && previo.datos) || [], offline: true };
      }
      try {
        const lista = await datosApi().listarEquipos({});
        const paquete = { datos: lista, sincronizadoEn: new Date().toISOString() };
        cache.guardar('equipos', paquete);
        return { datos: lista, offline: false };
      } catch (err) {
        const previo = cache.leer('equipos');
        return { datos: (previo && previo.datos) || [], error: err, offline: true };
      }
    },

    buscarEquipoPorCodigo: async function (codigoBruto) {
      const identificador = extraerIdentificadorQR(codigoBruto);
      if (!identificador) return { equipo: null, desdeCache: false };

      if (navigator.onLine !== false && db()) {
        try {
          const remoto = await datosApi().obtenerEquipoPorCodigo(identificador);
          if (remoto) {
            const previo = cache.leer('equipos') || { datos: [] };
            const lista = Array.isArray(previo.datos) ? previo.datos.slice() : [];
            const idx = lista.findIndex(function (e) { return e.id === remoto.id; });
            if (idx >= 0) lista[idx] = remoto;
            else lista.push(remoto);
            cache.guardar('equipos', { datos: lista, sincronizadoEn: new Date().toISOString() });
            return { equipo: remoto, desdeCache: false };
          }
          return { equipo: null, desdeCache: false };
        } catch (_err) {
          // Cae al respaldo local si falla la red
        }
      }

      const guardado = cache.leer('equipos');
      const lista = (guardado && Array.isArray(guardado.datos)) ? guardado.datos : [];
      const encontrado = lista.find(function (e) {
        return String(e.identificador || '').toUpperCase() === identificador ||
          String(e.codigo_qr || '').toUpperCase() === 'MANTTO:' + identificador;
      }) || null;

      return { equipo: encontrado, desdeCache: true };
    },

    listarOrdenes: async function (tecnicoId) {
      const previo = cache.leer('ordenes');
      if (navigator.onLine === false || !db()) {
        const locales = previo && previo.uid === tecnicoId ? previo.datos : [];
        return { datos: locales, offline: true };
      }

      try {
        const remotas = await datosApi().listarOrdenesTecnico(tecnicoId);
        const normalizadas = remotas.map(normalizarOrdenParaMovil);
        const anteriores = previo && previo.uid === tecnicoId && Array.isArray(previo.datos) ? previo.datos : null;
        const idsPrevios = new Set((anteriores || []).map(function (o) { return o.id; }));
        const idsActuales = new Set(normalizadas.map(function (o) { return o.id; }));
        const asignacionesCambiaron = Boolean(anteriores &&
          (normalizadas.some(function (o) { return !idsPrevios.has(o.id); }) ||
           anteriores.some(function (o) { return !idsActuales.has(o.id); })));
        cache.guardar('ordenes', {
          uid: tecnicoId,
          datos: normalizadas,
          sincronizadoEn: new Date().toISOString()
        });
        return { datos: normalizadas, offline: false, asignacionesCambiaron: asignacionesCambiaron };
      } catch (err) {
        const locales = previo && previo.uid === tecnicoId ? previo.datos : [];
        return { datos: locales, error: err, offline: true };
      }
    },

    obtenerOrden: async function (ordenId, tecnicoId) {
      if (navigator.onLine !== false && db()) {
        try {
          const remota = await datosApi().obtenerOrden(ordenId);
          if (remota) return { orden: normalizarOrdenParaMovil(remota), desdeCache: false };
        } catch (_err) {
          // Respaldo desde caché
        }
      }

      const previo = cache.leer('ordenes');
      const lista = (previo && (!tecnicoId || previo.uid === tecnicoId) && Array.isArray(previo.datos))
        ? previo.datos
        : [];
      const local = lista.find(function (o) { return o.id === ordenId; }) || null;
      return { orden: local, desdeCache: true };
    },

    listarAvisos: async function (userId) {
      const pendientesLocales = leerColaMeta().filter(function (a) {
        return a.reportado_por_id === userId;
      });
      const previo = cache.leer('avisos');

      if (navigator.onLine === false || !db()) {
        const guardados = previo && previo.uid === userId ? previo.datos : [];
        return { datos: pendientesLocales.concat(guardados), offline: true };
      }

      try {
        const remotos = await datosApi().listarAvisos({ reportadoPorId: userId });
        const normalizados = remotos.map(normalizarAvisoParaMovil);
        cache.guardar('avisos', {
          uid: userId,
          datos: normalizados,
          sincronizadoEn: new Date().toISOString()
        });
        return { datos: pendientesLocales.concat(normalizados), offline: false };
      } catch (err) {
        const guardados = previo && previo.uid === userId ? previo.datos : [];
        return { datos: pendientesLocales.concat(guardados), error: err, offline: true };
      }
    },

    enviarAviso: async function (entrada) {
      if (!entrada || !entrada.equipo_id) {
        throw new Error('Debes identificar un equipo antes de enviar el reporte.');
      }

      if (navigator.onLine === false || !db()) {
        const encolado = await cola.encolarAviso(entrada);
        return { ok: true, offline: true, aviso: encolado };
      }

      try {
        let fotoPath = null;
        if (entrada.fotoArchivo) {
          fotoPath = await datosApi().subirFotoAviso(
            entrada.reportado_por_id,
            entrada.fotoArchivo,
            entrada.fotoArchivo.name
          );
        } else if (entrada.fotoDataUrl) {
          const blob = dataUrlABlob(entrada.fotoDataUrl);
          fotoPath = await datosApi().subirFotoAviso(
            entrada.reportado_por_id,
            blob,
            entrada.fotoNombre
          );
        }

        const creado = await datosApi().crearAviso({
          equipo_id: entrada.equipo_id,
          reportado_por_id: entrada.reportado_por_id,
          tipo_falla: entrada.tipo_falla,
          descripcion: entrada.descripcion || '',
          foto_path: fotoPath,
          reportado_en: entrada.reportado_en || new Date().toISOString()
        });

        return { ok: true, offline: false, aviso: normalizarAvisoParaMovil(creado) };
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (/failed to fetch|network|offline/i.test(msg) || navigator.onLine === false) {
          const encolado = await cola.encolarAviso(entrada);
          return { ok: true, offline: true, aviso: encolado };
        }
        throw err;
      }
    }
  };

  /* --------------------------- Navegación y SW --------------------------- */

  function irA(destino, parametros, reemplazar) {
    const rutasWeb = {
      login: 'src/pages/WebSite/Login/login.html',
      inicio: 'src/pages/WebSite/PortalOperativo/PortalOperativo.html',
      escanear: 'src/pages/WebSite/Equipos/Equipos.html',
      reportar: 'src/pages/WebSite/ReportarFallas/ReportarFallas.html',
      orden: 'src/pages/WebSite/TrabajoTecnico/OrdenTrabajo.html'
    };
    const esWeb = window.location.pathname.toLowerCase().includes('/website/');
    if (esWeb && destino === 'inicio') {
      const perfil = window.mantto.perfilActual;
      if (perfil && !['tecnico', 'produccion'].includes(perfil.rol)) {
        rutasWeb.inicio = perfil.rol === 'bodega'
          ? 'src/pages/WebSite/Inventario/Inventario.html'
          : 'src/pages/WebSite/Dashboard/Dashboard.html';
      }
    }
    const rutaBase = (esWeb && rutasWeb[destino]) || RUTAS_DESTINO[destino];
    if (!rutaBase || !sesionApi()) return;

    const consulta = parametros ? '?' + new URLSearchParams(parametros).toString() : '';
    const url = sesionApi().rutaProyecto(rutaBase) + consulta;
    if (reemplazar) {
      window.location.replace(url);
    } else {
      window.location.href = url;
    }
  }

  function registrarSW() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return;
    }
    const rutaSW = sesionApi() ? sesionApi().rutaProyecto('sw.js') : '/sw.js';
    navigator.serviceWorker.register(rutaSW).catch(function () {
      // El Service Worker no bloquea la ejecución de la app si falla el registro
    });
  }

  let listenerOnlineRegistrado = false;

  async function iniciar(opciones) {
    registrarSW();
    const perfil = await sesionApi().exigirSesion(Object.assign({
      permitirOffline: true,
      redirigir: true
    }, opciones || {}));

    if (!perfil) return null;

    if (!listenerOnlineRegistrado) {
      listenerOnlineRegistrado = true;
      window.addEventListener('online', function () {
        cola.sincronizar();
        datos.sincronizarEquipos();
      });
    }

    if (navigator.onLine !== false) {
      cola.sincronizar();
      datos.sincronizarEquipos();
    }

    return perfil;
  }

  /* ----------------------- Exposición Unificada ----------------------- */

  const Mantto = {
    cfg: CFG,
    get cliente() { return db(); },
    get configurado() { return Boolean(db()); },
    cargarPerfil: function (userId) { return sesionApi().cargarPerfil(userId); },
    cerrarSesion: function () { return sesionApi().cerrarSesion(); },
    iniciar: iniciar,
    irA: irA,
    registrarSW: registrarSW,
    cache: cache,
    cola: cola,
    colaIntervenciones: colaIntervenciones,
    datos: datos,
    ui: {
      esc: esc,
      aviso: aviso
    },
    util: {
      normalizar: normalizar,
      primerNombre: primerNombre,
      turno: turno,
      hace: hace,
      codigoOT: codigoOT,
      fechaCorta: fechaCorta,
      etiquetaBoton: etiquetaBoton,
      extraerIdentificadorQR: extraerIdentificadorQR
    }
  };

  window.Mantto = Mantto;
  window.mantto = window.mantto || {};
  window.mantto.app = Mantto;
})();
