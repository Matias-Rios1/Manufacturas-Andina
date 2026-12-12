/**
 * login.js — Autenticación web de MANTTO conectada a Supabase (sesion.js).
 * Ruta esperada: src/pages/WebSite/Login/login.js
 */
(function () {
  'use strict';

  function iniciar() {
    const S = window.mantto && window.mantto.sesion;
    const db = window.mantto && window.mantto.db;

    const formulario = document.getElementById('login-form');
    const campoCorreo = document.getElementById('email');
    const campoClave = document.getElementById('password');
    const botonOjo = document.getElementById('toggle-password');
    const lineaOjo = document.getElementById('eye-slash');
    const enlaceRecuperar = document.getElementById('forgot-password');
    const mensaje = document.getElementById('form-feedback');
    const botonIngresar = document.getElementById('btn-submit');
    const etiquetaBoton = document.getElementById('btn-submit-label');

    function mostrarMensaje(texto, esInfo) {
      mensaje.textContent = texto;
      mensaje.classList.toggle('is-info', Boolean(esInfo));
      mensaje.hidden = !texto;
    }

    function establecerCargando(cargando) {
      botonIngresar.disabled = cargando;
      etiquetaBoton.textContent = cargando ? 'Ingresando…' : 'Ingresar';
    }

    function traducirError(error) {
      const texto = String((error && error.message) || error || '');
      if (texto === 'PERFIL') {
        return 'Tu cuenta no tiene un perfil asignado en MANTTO. Contacta a tu supervisor.';
      }
      if (texto === 'INACTIVO') {
        return 'Tu cuenta está desactivada. Contacta a tu supervisor.';
      }
      if (/invalid login credentials/i.test(texto)) {
        return 'Correo o contraseña incorrectos.';
      }
      if (/email not confirmed/i.test(texto)) {
        return 'Debes confirmar tu correo electrónico antes de ingresar.';
      }
      if (/too many requests|rate limit/i.test(texto)) {
        return 'Demasiados intentos seguidos. Espera unos minutos e inténtalo de nuevo.';
      }
      if (/fetch|network/i.test(texto)) {
        return 'No se pudo conectar con el servidor. Verifica tu conexión a internet.';
      }
      return 'No se pudo iniciar sesión. Inténtalo nuevamente.';
    }

    // Mostrar / ocultar contraseña
    botonOjo.addEventListener('click', function () {
      const visible = campoClave.type === 'text';
      const nuevoEstado = !visible;

      campoClave.type = nuevoEstado ? 'text' : 'password';
      lineaOjo.hidden = !nuevoEstado;
      botonOjo.setAttribute('aria-pressed', String(nuevoEstado));
      botonOjo.setAttribute('aria-label', nuevoEstado ? 'Ocultar contraseña' : 'Mostrar contraseña');
    });

    // Envío del formulario contra Supabase Auth
    formulario.addEventListener('submit', async function (evento) {
      evento.preventDefault();
      mostrarMensaje('', false);

      const correo = campoCorreo.value.trim();
      const clave = campoClave.value;

      if (!correo || !clave) {
        mostrarMensaje('Ingresa tu correo corporativo y tu contraseña.', false);
        (!correo ? campoCorreo : campoClave).focus();
        return;
      }

      if (!campoCorreo.checkValidity()) {
        mostrarMensaje('Ingresa un correo corporativo válido.', false);
        campoCorreo.focus();
        return;
      }

      if (!S || !db) {
        mostrarMensaje('El servicio de autenticación no está disponible. Recarga la página.', false);
        return;
      }

      if (navigator.onLine === false) {
        mostrarMensaje('Sin conexión a internet. Necesitas red para iniciar sesión.', false);
        return;
      }

      establecerCargando(true);
      try {
        const resultado = await S.iniciarSesion(correo, clave);
        window.location.replace(S.rutaInicioSegunRol(resultado.perfil));
      } catch (error) {
        mostrarMensaje(traducirError(error), false);
        establecerCargando(false);
      }
    });

    // Recuperación de contraseña vía Supabase Auth
    let recuperando = false;
    enlaceRecuperar.addEventListener('click', async function (evento) {
      evento.preventDefault();
      if (recuperando) return;
      mostrarMensaje('', false);

      const correo = campoCorreo.value.trim();
      if (!correo) {
        mostrarMensaje('Escribe tu correo corporativo arriba y vuelve a hacer clic en «¿Olvidaste tu contraseña?».', true);
        campoCorreo.focus();
        return;
      }

      if (!campoCorreo.checkValidity()) {
        mostrarMensaje('Ingresa un correo corporativo válido para recuperar tu contraseña.', false);
        campoCorreo.focus();
        return;
      }

      if (!db || navigator.onLine === false) {
        mostrarMensaje('Necesitas conexión a internet para solicitar el restablecimiento.', false);
        return;
      }

      recuperando = true;
      try {
        const respuesta = await db.auth.resetPasswordForEmail(correo);
        if (respuesta.error) {
          mostrarMensaje('No se pudo enviar el correo de recuperación. Inténtalo más tarde.', false);
        } else {
          mostrarMensaje('Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.', true);
        }
      } catch (_error) {
        mostrarMensaje('No se pudo conectar con el servidor para enviar el correo.', false);
      } finally {
        recuperando = false;
      }
    });

    // Si ya existe una sesión activa válida, redirige al módulo correspondiente al rol
    if (S) {
      S.perfilActual({ permitirOffline: false })
        .then(function (perfil) {
          if (perfil && perfil.activo !== false) {
            window.location.replace(S.rutaInicioSegunRol(perfil));
          }
        })
        .catch(function () {
          // Sin sesión activa: permanece en el formulario de inicio de sesión
        });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', iniciar);
  } else {
    iniciar();
  }
})();