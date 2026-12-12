/**
 * ConfUsers.js
 * Página «Configuración de usuarios» conectada a Supabase.
 *
 * - Directorio: usuarios reales con filtros por rol, estado y texto.
 * - Editar: cambia nombre, rol, estado y especialidades (solo el supervisor, según las políticas RLS).
 * - Roles y permisos: matriz de solo consulta que refleja las políticas de seguridad_fila.sql.
 * - Invitar usuarios necesita una función de servidor (clave de servicio), por eso no se hace desde el navegador.
 */
(function () {
  'use strict';

  const ui = window.mantto.ui;
  const datos = window.mantto.datos;
  const esc = ui.esc;
  const normalizar = ui.normalizar;

  const TAMANO_PAGINA = 8;
  const ROLES = {
    admin: 'Administrador',
    supervisor: 'Supervisor',
    tecnico: 'Técnico',
    produccion: 'Producción',
    bodega: 'Bodega',
    jefatura: 'Jefatura'
  };

  // Refleja lo que permiten las políticas de seguridad_fila.sql e inventario_existencias.sql.
  // El administrador tiene los mismos permisos que el supervisor.
  const PERMISOS = [
    'Reportar fallas',
    'Consultar equipos y fichas',
    'Ver órdenes de trabajo',
    'Registrar intervenciones',
    'Crear y asignar órdenes',
    'Administrar equipos y códigos QR',
    'Administrar inventario',
    'Ver reportes',
    'Administrar usuarios'
  ];
  const ACCESO = {
    tecnico: [true, true, true, true, false, false, false, false, false],
    supervisor: [true, true, true, true, true, true, true, true, true],
    produccion: [true, true, false, false, false, false, false, false, false],
    bodega: [true, true, false, false, false, false, true, false, false],
    jefatura: [true, true, false, false, false, false, false, true, false]
  };
  const NOTAS = { tecnico: { 2: 'solo las asignadas', 3: 'solo las propias' } };
  const ROLES_PERMISOS = ['tecnico', 'supervisor', 'produccion', 'bodega', 'jefatura'];

  let usuarios = [];
  let especialidades = [];
  let perfil = null;
  let filtroEstado = 'todos';
  let paginaActual = 1;
  let rolPermisos = 'tecnico';
  let editando = null;

  const el = {
    cuerpo: document.getElementById('cuerpo-usuarios'),
    busqueda: document.getElementById('buscar-usuario'),
    rol: document.getElementById('filtro-rol'),
    resumen: document.getElementById('resumen-usuarios'),
    paginacion: document.getElementById('paginacion-usuarios'),
    dialogo: document.getElementById('dlg-usuario')
  };

  function texto(id, valor) { document.getElementById(id).textContent = valor; }
  function porId(id) { return usuarios.find(function (u) { return u.id === id; }); }
  function especialidadesDe(u) {
    return (u.usuario_especialidades || []).map(function (x) { return x.especialidades; }).filter(Boolean);
  }
  function contar(lista, estadoActivo) {
    return lista.filter(function (u) { return u.activo === estadoActivo; }).length;
  }

  /* ------------------------------ Indicadores ------------------------------ */

  function pintarIndicadores() {
    const por = function (roles) { return usuarios.filter(function (u) { return roles.indexOf(u.rol) !== -1; }); };
    const tecnicos = por(['tecnico']);
    const supervisores = por(['supervisor', 'admin']);
    const otros = por(['produccion', 'bodega', 'jefatura']);
    const activosDe = function (lista) { return contar(lista, true) + ' activos · ' + contar(lista, false) + ' inactivos'; };

    texto('c1-valor', ui.numero(usuarios.length));
    texto('c1-desc', 'Personal de ' + ui.config.PLANTA);
    texto('c1-sub', activosDe(usuarios));
    texto('c2-valor', ui.dos(tecnicos.length));
    texto('c2-sub', activosDe(tecnicos));
    texto('c3-valor', ui.dos(supervisores.length));
    texto('c3-sub', activosDe(supervisores));
    texto('c4-valor', ui.dos(otros.length));
    texto('c4-sub', por(['produccion']).length + ' producción · ' + por(['bodega']).length + ' bodega · ' + por(['jefatura']).length + ' jefatura');

    texto('e-todos', usuarios.length);
    texto('e-activo', contar(usuarios, true));
    texto('e-inactivo', contar(usuarios, false));
    texto('conteo-usuarios', usuarios.length + (usuarios.length === 1 ? ' usuario' : ' usuarios'));
  }

  /* --------------------------------- Directorio --------------------------------- */

  function filtrados() {
    const consulta = normalizar(el.busqueda.value);
    return usuarios.filter(function (u) {
      if (filtroEstado === 'activo' && !u.activo) return false;
      if (filtroEstado === 'inactivo' && u.activo) return false;
      if (el.rol.value && u.rol !== el.rol.value) return false;
      return !consulta || normalizar(u.nombre + ' ' + u.correo).includes(consulta);
    });
  }

  function filaHtml(u) {
    const esp = especialidadesDe(u).map(function (e) { return e.etiqueta || e.nombre; });
    return '<tr>' +
      '<td><div class="user-cell"><span class="name">' + esc(u.nombre) + '</span><span class="email">' + esc(u.correo) + '</span></div></td>' +
      '<td>' + esc(ROLES[u.rol] || u.rol) + (u.rol === 'tecnico' && esp.length ? '<div class="user-cell"><span class="email">' + esc(esp.join(' · ')) + '</span></div>' : '') + '</td>' +
      '<td><span class="status-badge ' + (u.activo ? 'active">Activo' : 'pending">Inactivo') + '</span></td>' +
      '<td><button type="button" class="btn-text" data-id="' + esc(u.id) + '">Editar</button></td></tr>';
  }

  function dibujarDirectorio() {
    const lista = filtrados();
    const totalPaginas = Math.max(1, Math.ceil(lista.length / TAMANO_PAGINA));
    paginaActual = Math.min(paginaActual, totalPaginas);
    const pagina = lista.slice((paginaActual - 1) * TAMANO_PAGINA, paginaActual * TAMANO_PAGINA);
    el.cuerpo.innerHTML = pagina.length
      ? pagina.map(filaHtml).join('')
      : '<tr><td colspan="4" class="mt-vacio">No hay usuarios con los filtros aplicados.</td></tr>';
    const desde = lista.length ? (paginaActual - 1) * TAMANO_PAGINA + 1 : 0;
    el.resumen.textContent = 'Mostrando ' + desde + '–' + ((paginaActual - 1) * TAMANO_PAGINA + pagina.length) + ' de ' + lista.length + ' usuarios';
    ui.paginacion(el.paginacion, paginaActual, totalPaginas, function (n) { paginaActual = n; dibujarDirectorio(); });
  }

  /* ----------------------------- Roles y permisos ----------------------------- */

  function dibujarPermisos() {
    document.getElementById('tabs-roles').innerHTML = ROLES_PERMISOS.map(function (r) {
      return '<button type="button" class="tab' + (r === rolPermisos ? ' active' : '') + '" data-rol="' + r + '">' + esc(ROLES[r]) + '</button>';
    }).join('');

    const miembros = usuarios.filter(function (u) { return u.rol === rolPermisos || (rolPermisos === 'supervisor' && u.rol === 'admin'); });
    texto('rol-titulo', ROLES[rolPermisos]);
    texto('rol-detalle', miembros.length + (miembros.length === 1 ? ' usuario' : ' usuarios') +
      (rolPermisos === 'supervisor' ? ' (incluye administradores)' : ''));

    const notas = NOTAS[rolPermisos] || {};
    document.getElementById('lista-permisos').innerHTML =
      '<div class="permission-header"><span>PERMISO</span><span>ACCESO</span></div>' +
      PERMISOS.map(function (permiso, i) {
        return '<div class="permission-item"><span>' + esc(permiso) + (notas[i] ? ' <small style="color:#53666A">(' + esc(notas[i]) + ')</small>' : '') + '</span>' +
          '<input type="checkbox" class="toggle" disabled' + (ACCESO[rolPermisos][i] ? ' checked' : '') + ' aria-label="' + esc(permiso) + '"></div>';
      }).join('');
  }

  /* ------------------------------- Edición ------------------------------- */

  function campo(id) { return document.getElementById(id); }

  function mostrarErrorUsuario(mensaje) {
    campo('u-error').textContent = mensaje;
    campo('u-error').hidden = !mensaje;
  }

  function alternarEspecialidades() {
    campo('u-bloque-especialidades').hidden = campo('u-rol').value !== 'tecnico';
  }

  function abrirEdicion(id) {
    const u = porId(id);
    if (!u) return;
    editando = u;
    mostrarErrorUsuario('');
    const propio = u.id === perfil.id;
    campo('u-aviso-propio').hidden = !propio;
    campo('u-nombre').value = u.nombre;
    campo('u-correo').value = u.correo;
    campo('u-rol').innerHTML = Object.keys(ROLES).map(function (r) {
      return '<option value="' + r + '">' + esc(ROLES[r]) + '</option>';
    }).join('');
    campo('u-rol').value = u.rol;
    campo('u-activo').value = u.activo ? '1' : '0';
    campo('u-rol').disabled = propio;
    campo('u-activo').disabled = propio;
    const propias = especialidadesDe(u).map(function (e) { return e.id; });
    campo('u-especialidades').innerHTML = especialidades.map(function (e) {
      return '<label><input type="checkbox" value="' + esc(e.id) + '"' + (propias.indexOf(e.id) !== -1 ? ' checked' : '') + '> ' + esc(e.etiqueta || e.nombre) + '</label>';
    }).join('');
    alternarEspecialidades();
    el.dialogo.showModal();
  }

  async function guardarUsuario(evento) {
    evento.preventDefault();
    mostrarErrorUsuario('');
    const nombre = campo('u-nombre').value.trim();
    if (!nombre) return mostrarErrorUsuario('Ingresa el nombre del usuario.');

    const propio = editando.id === perfil.id;
    const cambios = { nombre: nombre };
    if (!propio) {
      cambios.rol = campo('u-rol').value;
      cambios.activo = campo('u-activo').value === '1';
    }
    const rolFinal = propio ? editando.rol : cambios.rol;

    const boton = campo('u-guardar');
    boton.disabled = true;
    try {
      await datos.actualizarUsuario(editando.id, cambios);
      if (rolFinal === 'tecnico') {
        const ids = Array.from(campo('u-especialidades').querySelectorAll('input:checked')).map(function (c) { return c.value; });
        await datos.definirEspecialidades(editando.id, ids);
      }
      el.dialogo.close();
      await recargar();
      ui.aviso('Cambios guardados en ' + nombre + '.');
    } catch (error) {
      mostrarErrorUsuario('No se pudo guardar: ' + ui.mensajeError(error));
    } finally {
      boton.disabled = false;
    }
  }

  function exportar() {
    const filas = [['Nombre', 'Correo', 'Rol', 'Estado', 'Especialidades']];
    filtrados().forEach(function (u) {
      filas.push([u.nombre, u.correo, ROLES[u.rol] || u.rol, u.activo ? 'Activo' : 'Inactivo',
        especialidadesDe(u).map(function (e) { return e.etiqueta || e.nombre; }).join(', ')]);
    });
    ui.descargarCsv('usuarios.csv', filas);
  }

  async function recargar() {
    usuarios = await datos.listarUsuarios();
    pintarIndicadores();
    dibujarDirectorio();
    dibujarPermisos();
  }

  /* --------------------------------- Inicio --------------------------------- */

  ui.iniciar(async function (p) {
    perfil = p;
    el.rol.innerHTML = '<option value="">Todos los roles</option>' +
      Object.keys(ROLES).map(function (r) { return '<option value="' + r + '">' + esc(ROLES[r]) + '</option>'; }).join('');
    especialidades = await datos.listarEspecialidades();
    await recargar();

    document.querySelectorAll('.status-tabs .tab').forEach(function (boton) {
      boton.addEventListener('click', function () {
        filtroEstado = boton.dataset.estado;
        document.querySelectorAll('.status-tabs .tab').forEach(function (otro) { otro.classList.toggle('active', otro === boton); });
        paginaActual = 1;
        dibujarDirectorio();
      });
    });
    el.busqueda.addEventListener('input', function () { paginaActual = 1; dibujarDirectorio(); });
    el.rol.addEventListener('change', function () { paginaActual = 1; dibujarDirectorio(); });
    el.cuerpo.addEventListener('click', function (evento) {
      const boton = evento.target.closest('button[data-id]');
      if (boton) abrirEdicion(boton.dataset.id);
    });
    document.getElementById('tabs-roles').addEventListener('click', function (evento) {
      const boton = evento.target.closest('button[data-rol]');
      if (boton) { rolPermisos = boton.dataset.rol; dibujarPermisos(); }
    });
    campo('u-rol').addEventListener('change', alternarEspecialidades);
    campo('u-cancelar').addEventListener('click', function () { el.dialogo.close(); });
    campo('form-usuario').addEventListener('submit', guardarUsuario);
    document.getElementById('btn-exportar').addEventListener('click', exportar);
    document.getElementById('btn-invitar').addEventListener('click', function () {
      ui.aviso('Invitar usuarios requiere una función de servidor con la clave de servicio de Supabase. Por ahora, crea el usuario en Authentication y luego ajusta su rol aquí.');
    });
    ui.conectarBusquedaGlobal(function (t) { el.busqueda.value = t; paginaActual = 1; dibujarDirectorio(); });
  }, ['supervisor', 'admin'], 'configuraciones');
})();