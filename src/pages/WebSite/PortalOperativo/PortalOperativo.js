/* Diseño de Figma adaptado a sesión y datos reales. */
(function () {
  'use strict';
  const ui=window.mantto.ui, M=window.Mantto, esc=ui.esc;
  const estados={pendiente:'Pendiente',asignada:'Asignada',en_progreso:'En progreso',en_espera:'En espera',completada:'Completada',cancelada:'Cancelada',recibido:'Recibido',pendiente_envio:'Pendiente de sincronización'};
  let perfil;
  function enlace(href,titulo,texto,icono) {
    return '<a class="m-quick" href="'+esc(href)+'"><span class="m-icon-tile">'+window.mantto.icono(icono)+'</span><span><strong>'+esc(titulo)+'</strong><small>'+esc(texto)+'</small></span></a>';
  }
  async function cargar() {
    const estado=document.getElementById('portal-estado'), boton=document.getElementById('portal-actualizar');
    boton.disabled=true;
    estado.textContent='Cargando información…';
    estado.classList.remove('error');
    try {
      const tecnico=perfil.rol==='tecnico';
      const res=tecnico?await M.datos.listarOrdenes(perfil.id):await M.datos.listarAvisos(perfil.id);
      const lista=res.datos||[];
      estado.classList.toggle('error',Boolean(res.error));
      estado.textContent=res.error?'No se pudo actualizar. Se muestran los datos guardados disponibles.':res.offline?'Sin conexión: información guardada en este dispositivo.':'Información actualizada.';
      const resumen=document.getElementById('portal-resumen');
      resumen.hidden=!tecnico;
      if(tecnico) {
        const grupos=[['En progreso',['en_progreso']],['Por iniciar',['pendiente','asignada']],['En espera',['en_espera']]];
        resumen.innerHTML=grupos.map(function(g){return '<div class="m-stat"><span class="m-stat-label">'+esc(g[0])+'</span><strong>'+lista.filter(function(o){return g[1].includes(o.estado);}).length+'</strong></div>';}).join('');
      }
      document.getElementById('portal-lista').innerHTML=lista.length?'<div class="m-shortcuts">'+lista.slice(0,6).map(function(item){
        const eq=item.equipo||{}, id=item.id||item.local_id;
        const href=tecnico?'../TrabajoTecnico/OrdenTrabajo.html?id='+encodeURIComponent(id):'../MisAvisos/MisAvisos.html?id='+encodeURIComponent(id);
        return enlace(href,tecnico?M.util.codigoOT(item)+' · '+(item.titulo||'Orden de trabajo'):(item.tipo_falla||'Aviso de falla'),[eq.nombre,estados[item.estado]||item.estado||'Sin estado'].filter(Boolean).join(' · '),tecnico?'orders':'inbox');
      }).join('')+'</div>':'<p class="m-state">'+(res.error||res.offline?'No hay registros guardados disponibles.':tecnico?'No tienes órdenes asignadas.':'Aún no tienes avisos registrados.')+'</p>';
    } catch(error) { estado.classList.add('error'); estado.textContent='No se pudo cargar: '+ui.mensajeError(error); }
    finally { boton.disabled=false; }
  }
  ui.iniciar(async function(p){
    perfil=p;
    const tecnico=p.rol==='tecnico';
    document.getElementById('portal-titulo').textContent=tecnico?'Espacio del técnico':'Espacio de producción';
    document.getElementById('portal-descripcion').textContent=tecnico?'Consulta tus órdenes asignadas y registra tus intervenciones.':'Consulta equipos y da seguimiento a tus avisos.';
    document.getElementById('portal-rol').textContent=window.mantto.sesion.etiquetaRol(p.rol);
    document.getElementById('portal-saludo').textContent='Hola, '+p.nombre;
    document.getElementById('portal-fecha').textContent=new Intl.DateTimeFormat('es-CL',{dateStyle:'long'}).format(new Date());
    document.getElementById('portal-lista-titulo').textContent=tecnico?'Mis órdenes de trabajo':'Mis avisos recientes';
    document.getElementById('portal-acciones').innerHTML=
      enlace('../Equipos/Equipos.html','Consultar equipos','Ficha, ubicación y estado del activo','equipment')+
      enlace('../ReportarFallas/ReportarFallas.html','Reportar falla','Registrar una anomalía con evidencia','alert')+
      enlace('../MisAvisos/MisAvisos.html','Mis avisos','Revisar los reportes que has registrado','inbox')+
      (tecnico?enlace('../TrabajoTecnico/OrdenTrabajo.html','Órdenes e intervenciones','Consultar todas tus órdenes asignadas','orders'):'');
    document.getElementById('portal-actualizar').addEventListener('click',cargar);
    window.addEventListener('online',cargar); window.addEventListener('offline',cargar);
    await M.iniciar({rolesPermitidos:['tecnico','produccion']});
    await cargar();
  },{rolesPermitidos:['tecnico','produccion'],permitirOffline:true});
})();