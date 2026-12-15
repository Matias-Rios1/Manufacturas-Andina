/**
 * sw.js — Service Worker Offline-First para MANTTO (SGMA).
 * Ubicado en la raíz del proyecto para cubrir el App Shell móvil y /src/shared/ (DoD-7 / RNF-1).
 */
'use strict';

const CACHE_SHELL = 'mantto-shell-v4';
const CACHE_RUNTIME = 'mantto-runtime-v4';

const RUTAS_APP_SHELL = [
  './index.html',
  './public/index.html',
  './public/manifest.json',
  './src/shared/supabase.js',
  './src/shared/sesion.js',
  './src/shared/Datos.js',
  './src/shared/HistorialEquipo.js',
  './src/shared/HistorialEquipo.css',
  './src/shared/mantto-app.js',
  './src/shared/ui.js',
  './src/shared/Menu.js',
  './src/shared/iconos.js',
  './src/shared/operacion-web.css',
  './src/pages/WebSite/PortalOperativo/PortalOperativo.html',
  './src/pages/WebSite/PortalOperativo/PortalOperativo.css',
  './src/pages/WebSite/PortalOperativo/PortalOperativo.js',
  './src/pages/WebSite/MisAvisos/MisAvisos.html',
  './src/pages/WebSite/MisAvisos/MisAvisos.css',
  './src/pages/WebSite/MisAvisos/MisAvisos.js',
  './src/pages/WebSite/ReportarFallas/ReportarFallas.html',
  './src/pages/WebSite/ReportarFallas/ReportarFallas.css',
  './src/pages/WebSite/TrabajoTecnico/OrdenTrabajo.html',
  './src/pages/WebSite/TrabajoTecnico/OrdenTrabajo.css',
  './src/pages/AppMobile/InicioSesion/InicioSesion.html',
  './src/pages/AppMobile/InicioSesion/InicioSesion.css',
  './src/pages/AppMobile/InicioSesion/InicioSesion.js',
  './src/pages/AppMobile/inicio/inicio.html',
  './src/pages/AppMobile/inicio/inicio.css',
  './src/pages/AppMobile/inicio/inicio.js',
  './src/pages/AppMobile/EscanerQR/EscanerQR.html',
  './src/pages/AppMobile/EscanerQR/EscanerQR.css',
  './src/pages/AppMobile/EscanerQR/EscanerQR.js',
  './src/pages/AppMobile/ReportarFallas/ReportarFallas.html',
  './src/pages/AppMobile/ReportarFallas/ReportarFallas.css',
  './src/pages/AppMobile/ReportarFallas/ReportarFallas.js',
  './src/pages/AppMobile/Ordenes-Trabajo/OrdenTrabajo.html',
  './src/pages/AppMobile/Ordenes-Trabajo/OrdenTrabajo.css',
  './src/pages/AppMobile/Ordenes-Trabajo/OrdenTrabajo.js',
  './src/pages/AppMobile/Ordenes-Trabajo/Intervenciones.js'
];

const RECURSOS_CDN = [
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js',
  'https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js'
];

const HOSTS_CDN_CACHEABLES = [
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

function resolverUrl(rutaRelativa) {
  return new URL(rutaRelativa, self.location.href).href;
}

function esPeticionSupabase(url) {
  return (
    url.hostname.endsWith('.supabase.co') ||
    url.pathname.includes('/rest/v1/') ||
    url.pathname.includes('/auth/v1/') ||
    url.pathname.includes('/storage/v1/') ||
    url.pathname.includes('/realtime/v1/')
  );
}

function esRecursoCdnCacheable(url) {
  return HOSTS_CDN_CACHEABLES.includes(url.hostname);
}

async function precachearResiliente(cache, urls) {
  await Promise.allSettled(
    urls.map(async function (url) {
      try {
        const respuesta = await fetch(url, { cache: 'no-cache' });
        if (respuesta && (respuesta.ok || respuesta.type === 'opaque')) {
          await cache.put(url, respuesta.clone());
        }
      } catch (_err) {
        // Permite completar la instalación aunque algún archivo aún no exista o no haya red para CDN
      }
    })
  );
}

self.addEventListener('install', function (evento) {
  evento.waitUntil(
    (async function () {
      const cacheShell = await caches.open(CACHE_SHELL);
      const urlsLocales = RUTAS_APP_SHELL.map(resolverUrl);
      await precachearResiliente(cacheShell, urlsLocales);

      const cacheRuntime = await caches.open(CACHE_RUNTIME);
      await precachearResiliente(cacheRuntime, RECURSOS_CDN);

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', function (evento) {
  evento.waitUntil(
    (async function () {
      const nombres = await caches.keys();
      await Promise.all(
        nombres.map(function (nombre) {
          if (nombre !== CACHE_SHELL && nombre !== CACHE_RUNTIME) {
            return caches.delete(nombre);
          }
          return Promise.resolve();
        })
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', function (evento) {
  if (evento.data && evento.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function redPrimeroConRespaldoHtml(request) {
  const cacheShell = await caches.open(CACHE_SHELL);
  try {
    const respuestaRed = await fetch(request);
    if (respuestaRed && respuestaRed.ok) {
      const urlLimpia = new URL(request.url);
      urlLimpia.search = '';
      await cacheShell.put(urlLimpia.href, respuestaRed.clone());
    }
    return respuestaRed;
  } catch (_err) {
    const enCache = await caches.match(request, { ignoreSearch: true });
    if (enCache) return enCache;

    const portada = await caches.match(resolverUrl('./public/index.html'));
    if (portada) return portada;

    return new Response(
      '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Sin conexión — MANTTO</title></head>' +
      '<body style="font-family:Inter,system-ui,sans-serif;padding:24px;background:#F2F5F2;color:#142C32;">' +
      '<h1>Sin conexión</h1><p>Esta vista aún no ha sido sincronizada en el dispositivo. Conéctate a la red para cargarla por primera vez.</p>' +
      '</body></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

async function cacheConActualizacionFondo(request, nombreCache) {
  const cache = await caches.open(nombreCache);
  const enCache = await cache.match(request, { ignoreSearch: true });

  const promesaRed = fetch(request)
    .then(function (respuestaRed) {
      if (respuestaRed && (respuestaRed.ok || respuestaRed.type === 'opaque')) {
        cache.put(request, respuestaRed.clone());
      }
      return respuestaRed;
    })
    .catch(function () {
      return null;
    });

  if (enCache) {
    return enCache;
  }

  const respuestaRed = await promesaRed;
  if (respuestaRed) {
    return respuestaRed;
  }

  return new Response('', { status: 504, statusText: 'Sin conexión' });
}

self.addEventListener('fetch', function (evento) {
  const request = evento.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (esPeticionSupabase(url)) return;

  if (request.mode === 'navigate') {
    evento.respondWith(redPrimeroConRespaldoHtml(request));
    return;
  }

  if (url.origin === self.location.origin) {
    evento.respondWith(cacheConActualizacionFondo(request, CACHE_SHELL));
    return;
  }

  if (esRecursoCdnCacheable(url)) {
    evento.respondWith(cacheConActualizacionFondo(request, CACHE_RUNTIME));
  }
});
