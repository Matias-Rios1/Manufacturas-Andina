/**
 * InicioSesion.js — Autenticación móvil conectada a Supabase Auth y sesion.js (DoD-6 / RNF-3).
 */
(function () {
  'use strict';

  const M = window.Mantto;
  const S = window.mantto && window.mantto.sesion;

  const formulario = document.getElementById('login-form');
  const campoCorreo = document.getElementById('email');
  const campoClave = document.getElementById('password');
  const botonOjo = document.getElementById('btn-toggle-clave');
  const botonIngresar = document.getElementById('btn-ingresar');
  const enlaceOlvido = document.getElementById('btn-olvido-clave');
  const mensajeError = document.getElementById('mensaje-error');
  const estadoConexion = document.getElementById('estado-conexion');
  const textoConexion = document.getElementById('texto-conexion');

  function actualizarRed() {
    const enLinea = navigator.onLine !== false;
    estadoConexion.classList.toggle('offline', !enLinea);
    textoConexion.textContent = enLinea ? 'En línea' : 'Sin conexión';
  }

  function mostrarError(texto) {
    mensajeError.textContent = texto || '';
    mensajeError.hidden = !texto;
  }

  function fijarCargando(valor) {
    botonIngresar.disabled = valor;
    M.util.etiquetaBoton(botonIngresar, valor ? 'Ingresando…' : 'Ingresar');
  }

  function traducirError(error) {
    const texto = String((error && error.message) || error);
    if (texto === 'PERFIL') return 'Tu cuenta no tiene un perfil asignado en MANTTO. Contacta a tu supervisor.';
    if (texto === 'INACTIVO') return 'Tu cuenta está desactivada. Contacta a tu supervisor.';
    if (/invalid login credentials/i.test(texto)) return 'Correo o contraseña incorrectos.';
    if (/email not confirmed/i.test(texto)) return 'Debes confirmar tu correo corporativo antes de ingresar.';
    if (/fetch|network/i.test(texto)) return 'No hay conexión con el servidor. Verifica tu red e inténtalo nuevamente.';
    return 'No se pudo iniciar sesión. Inténtalo nuevamente.';
  }

  botonOjo.addEventListener('click', function () {
    const oculto = campoClave.type === 'password';
    campoClave.type = oculto ? 'text' : 'password';
    botonOjo.setAttribute('aria-label', oculto ? 'Ocultar contraseña' : 'Mostrar contraseña');
  });

  formulario.addEventListener('submit', async function (evento) {
    evento.preventDefault();
    mostrarError('');

    const correo = campoCorreo.value.trim();
    const clave = campoClave.value;

    if (!correo || !clave) {
      mostrarError('Ingresa tu correo corporativo y tu contraseña.');
      return;
    }

    if (!S || !M.cliente) {
      mostrarError('El servicio de autenticación no está inicializado. Recarga la página con conexión.');
      return;
    }

    if (navigator.onLine === false) {
      mostrarError('Sin conexión. El primer inicio de sesión requiere acceso a Internet.');
      return;
    }

    fijarCargando(true);
    try {
      const resultado = await S.iniciarSesion(correo, clave);
      M.cache.guardar('perfil', resultado.perfil);
      window.location.replace(S.rutaInicioSegunRol(resultado.perfil));
    } catch (error) {
      mostrarError(traducirError(error));
      fijarCargando(false);
    }
  });

  enlaceOlvido.addEventListener('click', async function (evento) {
    evento.preventDefault();
    const correo = campoCorreo.value.trim();
    if (!correo) {
      M.ui.aviso('Escribe tu correo corporativo y vuelve a presionar «¿Olvidaste tu contraseña?».');
      campoCorreo.focus();
      return;
    }
    if (!M.cliente || navigator.onLine === false) {
      M.ui.aviso('Necesitas conexión a Internet para recuperar tu contraseña.');
      return;
    }
    const res = await M.cliente.auth.resetPasswordForEmail(correo);
    M.ui.aviso(
      res.error
        ? 'No se pudo enviar el correo de recuperación.'
        : 'Si la cuenta existe, recibirás un enlace para restablecer tu contraseña.'
    );
  });

  async function verificarSesionPrevia() {
    if (!S) return;
    try {
      const perfil = await S.perfilActual({ permitirOffline: true });
      if (perfil && perfil.activo !== false) {
        M.cache.guardar('perfil', perfil);
        window.location.replace(S.rutaInicioSegunRol(perfil));
      }
    } catch (_err) {
      // Sin sesión activa: se mantiene el formulario de acceso
    }
  }

  window.addEventListener('online', actualizarRed);
  window.addEventListener('offline', actualizarRed);

  document.addEventListener('DOMContentLoaded', function () {
    actualizarRed();
    M.registrarSW();
    verificarSesionPrevia();
  });
})();
