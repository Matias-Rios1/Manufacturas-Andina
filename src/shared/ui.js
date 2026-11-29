/**
 * ui.js — Utilidades de interfaz compartidas por las páginas del sitio web.
 * Se carga después de supabase.js y antes de datos.js y del script de cada página.
 */
(function () {
  'use strict';
  window.mantto = window.mantto || {};

  const config = {
    // El esquema no tiene una tabla de plantas; si hubiera más de una, créala y reemplaza este valor.
    PLANTA: 'Planta Norte',
    // Meta (%) de cumplimiento de plazos y de mantención preventiva.
    META_CUMPLIMIENTO: 95
  };

  const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  /* ------------------------------ Texto y formato ------------------------------ */

  function normalizar(texto) {
    return String(texto == null ? '' : texto)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Evita que un texto de la base de datos se interprete como HTML.
  function esc(texto) {
    return String(texto == null ? '' : texto)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function dos(n) { return String(n).padStart(2, '0'); }

  function fecha(valor) {
    if (!valor) return '—';
    const d = new Date(valor);
    return dos(d.getDate()) + ' ' + MESES[d.getMonth()] + ' ' + d.getFullYear();
  }

  function fechaCorta(valor) {
    if (!valor) return '—';
    const d = new Date(valor);
    return dos(d.getDate()) + ' ' + MESES[d.getMonth()];
  }

  function hora(valor) {
    const d = new Date(valor);
    return dos(d.getHours()) + ':' + dos(d.getMinutes());
  }

  function fechaHora(valor) {
    return valor ? fecha(valor) + ' · ' + hora(valor) : '—';
  }

  function numero(n, decimales) {
    return new Intl.NumberFormat('es-CL', { maximumFractionDigits: decimales == null ? 0 : decimales }).format(n);
  }

  function moneda(n) {
    return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(n || 0);
  }

  function porcentaje(parte, total, decimales) {
    return numero(total ? (parte * 100) / total : 0, decimales == null ? 0 : decimales) + ' %';
  }

  // 3,667 h → «3 h 40 min»
  function duracion(horas) {
    if (horas == null) return '—';
    const minutos = Math.round(horas * 60);
    const h = Math.floor(minutos / 60);
    const m = minutos % 60;
    const partes = [];
    if (h) partes.push(h + ' h');
    if (m || !h) partes.push(m + ' min');
    return partes.join(' ');
  }

  function variacion(actual, anterior) {
    if (actual == null || anterior == null || Number(anterior) === 0) return 'Sin datos del período anterior';
    const v = Math.round(((actual - anterior) / anterior) * 100);
    return (v < 0 ? '−' : v > 0 ? '+' : '') + Math.abs(v) + ' % vs. período anterior';
  }

  function codigoOT(orden) {
    return 'OT-' + (orden.numero != null
      ? String(orden.numero).padStart(4, '0')
      : String(orden.id).slice(0, 6).toUpperCase());
  }

  function mensajeError(error) {
    if (error && error.code === '23505') return 'Ya existe un registro con ese identificador o código.';
    if (error && error.code === '42501') return 'No tienes permiso para realizar esta acción.';
    return (error && error.message) || String(error);
  }

  function parametro(nombre) {
    return new URLSearchParams(window.location.search).get(nombre);
  }

  /* --------------------------------- Períodos --------------------------------- */

  function isoLocal(d) {
    return d.getFullYear() + '-' + dos(d.getMonth() + 1) + '-' + dos(d.getDate());
  }

  function periodos() {
    const hoy = new Date();
    const hasta = isoLocal(hoy);
    const atras = function (dias) {
      const d = new Date(hoy);
      d.setDate(d.getDate() - dias + 1);
      return isoLocal(d);
    };
    return [
      { id: 'mes', etiqueta: 'Mes en curso', desde: isoLocal(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), hasta: hasta },
      { id: '30d', etiqueta: 'Últimos 30 días', desde: atras(30), hasta: hasta },
      { id: '90d', etiqueta: 'Últimos 90 días', desde: atras(90), hasta: hasta },
      { id: 'anio', etiqueta: 'Año en curso', desde: isoLocal(new Date(hoy.getFullYear(), 0, 1)), hasta: hasta }
    ];
  }

  function rangoTexto(p) {
    return fecha(p.desde + 'T00:00:00') + ' – ' + fecha(p.hasta + 'T00:00:00');
  }

  // Límites en UTC, iguales a los que usa reporte_analitico en la base de datos (hasta es exclusivo).
  function limitesISO(p) {
    const fin = new Date(p.hasta + 'T00:00:00Z');
    fin.setUTCDate(fin.getUTCDate() + 1);
    return { desde: p.desde + 'T00:00:00Z', hasta: fin.toISOString() };
  }

  /* ------------------------------ Componentes ------------------------------ */

  let temporizadorAviso = null;

  function aviso(mensaje) {
    let nodo = document.getElementById('aviso-navegacion');
    if (!nodo) {
      nodo = document.createElement('div');
      nodo.id = 'aviso-navegacion';
      nodo.setAttribute('role', 'status');
      Object.assign(nodo.style, {
        position: 'fixed', bottom: '24px', left: '50%', transform: 'translateX(-50%)',
        background: '#142C32', color: '#D5F66A', padding: '12px 20px', borderRadius: '8px',
        fontSize: '13px', fontWeight: '600', boxShadow: '0 4px 12px rgba(20, 44, 50, 0.25)',
        zIndex: '1000', opacity: '0', transition: 'opacity 0.2s', pointerEvents: 'none',
        maxWidth: 'calc(100vw - 48px)', textAlign: 'center'
      });
      document.body.appendChild(nodo);
    }
    nodo.textContent = mensaje;
    nodo.style.opacity = '1';
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(function () { nodo.style.opacity = '0'; }, 3200);
  }

  // Dibuja «‹ 1 2 3 … 22 ›» y avisa cuando se elige otra página.
  function paginacion(contenedor, paginaActual, totalPaginas, alCambiar) {
    const paginas = [];
    for (let n = 1; n <= totalPaginas; n += 1) {
      if (n <= 3 || n === totalPaginas || Math.abs(n - paginaActual) <= 1) {
        paginas.push(n);
      } else if (paginas[paginas.length - 1] !== '…') {
        paginas.push('…');
      }
    }
    contenedor.innerHTML = '';
    function crear(texto, pagina, activo, deshabilitado, etiqueta) {
      const boton = document.createElement('button');
      boton.type = 'button';
      boton.className = 'btn-pagina' + (activo ? ' active' : '');
      boton.textContent = texto;
      boton.disabled = deshabilitado;
      if (etiqueta) boton.setAttribute('aria-label', etiqueta);
      if (activo) boton.setAttribute('aria-current', 'page');
      boton.addEventListener('click', function () { alCambiar(pagina); });
      contenedor.appendChild(boton);
    }
    crear('‹', paginaActual - 1, false, paginaActual <= 1, 'Página anterior');
    paginas.forEach(function (p) {
      if (p === '…') {
        const puntos = document.createElement('span');
        puntos.className = 'puntos-pagina';
        puntos.textContent = '…';
        contenedor.appendChild(puntos);
      } else {
        crear(String(p), p, p === paginaActual, false, 'Página ' + p);
      }
    });
    crear('›', paginaActual + 1, false, paginaActual >= totalPaginas, 'Página siguiente');
  }

  /* ------------------------------ Menú lateral ------------------------------ */

  const RUTAS_MENU = {
    'dashboard': '../Dashboard/Dashboard.html',
    'equipos': '../Equipos/Equipos.html',
    'ordenes de trabajo': '../OrdenTrabajo/OrdenTrabajo.html',
    'inventario': '../Inventario/Inventario.html',
    'codigos qr': '../CodigoQR/CodigoQR.html',
    'reportes': '../ReportesAnaliticos/ReportesAnaliticos.html',
    'configuracion': '../ConfUsers/ConfUsers.html',
    'centro de ayuda': '../CentroAyuda/CentroAyuda.html'
  };

  // Marca la sección activa del menú y navega a las demás. seccionActual es una clave de RUTAS_MENU.
  function conectarMenuLateral(seccionActual) {
    document.querySelectorAll('.nav-item').forEach(function (enlace) {
      const seccion = normalizar(enlace.textContent.replace(/[^\p{L}\s]/gu, ''));
      if (seccion === seccionActual) {
        enlace.classList.add('active');
        enlace.setAttribute('aria-current', 'page');
      }
      enlace.addEventListener('click', function (evento) {
        evento.preventDefault();
        if (RUTAS_MENU[seccion] && seccion !== seccionActual) {
          window.location.href = RUTAS_MENU[seccion];
        }
      });
    });
  }

  // Búsqueda de la barra superior: Enter ejecuta alBuscar o abre Equipos con el texto. Ctrl/⌘ + K enfoca el campo.
  function conectarBusquedaGlobal(alBuscar) {
    const campo = document.querySelector('.topbar .search-bar input, .header-search input');
    if (!campo) return;
    const atajo = document.querySelector('.topbar .search-bar .atajo');
    if (atajo && !/Mac|iPhone|iPad/.test(navigator.platform || '')) atajo.textContent = 'Ctrl K';
    campo.addEventListener('keydown', function (evento) {
      if (evento.key !== 'Enter') return;
      const texto = campo.value.trim();
      if (!texto) return;
      if (alBuscar) {
        alBuscar(texto);
      } else {
        window.location.href = '../Equipos/Equipos.html?buscar=' + encodeURIComponent(texto);
      }
    });
    document.addEventListener('keydown', function (evento) {
      if ((evento.ctrlKey || evento.metaKey) && evento.key.toLowerCase() === 'k') {
        evento.preventDefault();
        campo.focus();
        campo.select();
      }
    });
  }

  function mostrarHoraActual() {
    const ahora = hora(new Date());
    document.querySelectorAll('[data-hora]').forEach(function (nodo) { nodo.textContent = ahora; });
  }

  // Descarga un CSV (separador «;» y BOM para que Excel lo abra con tildes).
  function descargarCsv(nombre, filas) {
    const texto = filas.map(function (fila) {
      return fila.map(function (celda) {
        let s = String(celda == null ? '' : celda);
        if (typeof celda === 'string' && /^[=+\-@]/.test(s)) s = "'" + s; // evita fórmulas en Excel
        return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      }).join(';');
    }).join('\r\n');
    const blob = new Blob(['\uFEFF' + texto], { type: 'text/csv;charset=utf-8' });
    const enlace = document.createElement('a');
    enlace.href = URL.createObjectURL(blob);
    enlace.download = nombre;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(function () { URL.revokeObjectURL(enlace.href); }, 1000);
  }

  // Punto de entrada de cada página: exige sesión (y rol, si se indica), activa el menú y ejecuta principal(perfil).
  function iniciar(principal, roles, seccion) {
    document.addEventListener('DOMContentLoaded', async function () {
      if (seccion) conectarMenuLateral(seccion);
      try {
        const perfil = await window.mantto.datos.exigirSesion(roles);
        if (!perfil) return;
        await principal(perfil);
      } catch (error) {
        console.error(error);
        aviso('No se pudo cargar la información: ' + mensajeError(error));
      }
    });
  }

  function inyectarEstilos() {
    const estilo = document.createElement('style');
    estilo.textContent =
      '.mt-dialogo{margin:auto;width:min(520px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow-y:auto;padding:24px;border:1px solid #DCE3DD;border-radius:12px;background:#fff;color:#142C32;font-family:Inter,system-ui,sans-serif;box-shadow:0 12px 32px rgba(20,44,50,.25)}' +
      '.mt-dialogo::backdrop{background:rgba(20,44,50,.45)}' +
      '.mt-dialogo h3{font-size:18px;font-weight:600;margin:0 0 4px}' +
      '.mt-dialogo p.mt-ayuda{font-size:12px;color:#53666A;margin:0 0 8px}' +
      '.mt-dialogo label{display:block;font-size:12px;font-weight:500;color:#53666A;margin:12px 0 6px}' +
      '.mt-dialogo input[type=text],.mt-dialogo input[type=number],.mt-dialogo input[type=datetime-local],.mt-dialogo select,.mt-dialogo textarea{width:100%;padding:9px 10px;border:1px solid #DCE3DD;border-radius:8px;font-size:13px;font-family:inherit;color:#142C32;background:#fff}' +
      '.mt-dialogo input[readonly]{background:#F3F5F2}' +
      '.mt-dialogo textarea{min-height:64px;resize:vertical}' +
      '.mt-dialogo .mt-fila{display:flex;gap:12px}.mt-dialogo .mt-fila>div{flex:1;min-width:0}' +
      '.mt-dialogo .mt-checks{display:flex;flex-direction:column;gap:6px;max-height:140px;overflow-y:auto;padding:4px 2px}' +
      '.mt-dialogo .mt-checks label{display:flex;align-items:center;gap:8px;margin:0;font-size:13px;color:#142C32;font-weight:400}' +
      '.mt-acciones{display:flex;justify-content:flex-end;gap:12px;margin-top:20px}' +
      '.mt-error{margin-top:12px;padding:10px 12px;border-radius:8px;background:#FCE8DF;color:#9A351E;font-size:12px;font-weight:500}' +
      '.mt-error[hidden]{display:none}' +
      '.mt-vacio{padding:32px 16px;text-align:center;color:#53666A;font-size:13px}' +
      '.mt-paginacion{display:flex;align-items:center;gap:4px}' +
      '.mt-paginacion .btn-pagina{min-width:30px;height:28px;padding:0 8px;border:none;border-radius:6px;background:transparent;font-size:12px;color:#53666A;cursor:pointer}' +
      '.mt-paginacion .btn-pagina:hover:not(:disabled):not(.active){background:#EDF1EC}' +
      '.mt-paginacion .btn-pagina.active{background:#142C32;color:#fff}' +
      '.mt-paginacion .btn-pagina:disabled{opacity:.4;cursor:default}' +
      '.mt-pie-tabla{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px;font-size:12px;color:#53666A}' +
      '.mt-clicable{cursor:pointer}.mt-clicable:hover{background:#F9FBF6}';
    document.head.appendChild(estilo);
  }
  inyectarEstilos();

  window.mantto.ui = {
    config: config,
    normalizar: normalizar, esc: esc, dos: dos,
    fecha: fecha, fechaCorta: fechaCorta, hora: hora, fechaHora: fechaHora,
    numero: numero, moneda: moneda, porcentaje: porcentaje, duracion: duracion, variacion: variacion,
    codigoOT: codigoOT, mensajeError: mensajeError, parametro: parametro,
    periodos: periodos, rangoTexto: rangoTexto, limitesISO: limitesISO,
    aviso: aviso, paginacion: paginacion,
    conectarMenuLateral: conectarMenuLateral, conectarBusquedaGlobal: conectarBusquedaGlobal,
    mostrarHoraActual: mostrarHoraActual, descargarCsv: descargarCsv, iniciar: iniciar
  };
})();