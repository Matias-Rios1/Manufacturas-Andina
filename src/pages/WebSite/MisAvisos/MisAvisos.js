(function () {
  'use strict';
  const M=window.Mantto, ui=window.mantto.ui, esc=ui.esc;
  const estados={recibido:'Recibido',en_atencion:'En atención',cerrado:'Cerrado',pendiente_envio:'Pendiente de sincronización'};
  const tipos={vibracion:'Vibración',fuga:'Fuga',ruido:'Ruido',otra:'Otra falla'};
  let perfil, avisos=[];
  const id=new URLSearchParams(location.search).get('id');
  function etiqueta(a) { return estados[a.estado]||a.estado||'Sin estado'; }
  function fecha(a) { return M.util.fechaCorta(a.reportado_en||a.creado_en)||'Sin fecha'; }
  function pintarLista() {
    const q=ui.normalizar(document.getElementById('avisos-buscar').value);
    const lista=avisos.filter(function(a){return ui.normalizar([a.tipo_falla,a.descripcion,(a.equipo||{}).nombre,(a.equipo||{}).identificador].join(' ')).includes(q);});
    document.getElementById('avisos-registros').innerHTML=lista.length
      ? '<div class="m-table-wrap"><table class="m-table"><thead><tr><th>Equipo / falla</th><th>Fecha</th><th>Estado</th><th>Detalle</th></tr></thead><tbody>'+lista.map(function(a){
        return '<tr><td>'+esc((a.equipo||{}).nombre||'Equipo sin datos')+'<br>'+esc(tipos[a.tipo_falla]||a.tipo_falla)+'</td><td>'+esc(fecha(a))+'</td><td><span class="m-badge">'+esc(etiqueta(a))+'</span></td><td><a href="MisAvisos.html?id='+encodeURIComponent(a.id)+'">Ver aviso</a></td></tr>';
      }).join('')+'</tbody></table></div>'
      : '<p class="m-state">No hay avisos disponibles con los filtros actuales.</p>';
  }
  async function pintarDetalle() {
    document.getElementById('avisos-lista').hidden=true;
    document.getElementById('aviso-detalle').hidden=false;
    const a=avisos.find(function(item){return String(item.id)===id;});
    const contenido=document.getElementById('aviso-contenido');
    if(!a) { contenido.innerHTML='<p class="m-state">El aviso no está disponible para tu cuenta o no está guardado en este dispositivo.</p>'; return; }
    const eq=a.equipo||{};
    const campos=[['Equipo',[eq.identificador,eq.nombre].filter(Boolean).join(' — ')||'Sin datos'],['Tipo de falla',tipos[a.tipo_falla]||a.tipo_falla],['Estado',etiqueta(a)],['Reportado',fecha(a)],['Descripción',a.descripcion||'Sin descripción registrada']];
    contenido.innerHTML='<dl class="m-detail">'+campos.map(function(c){return '<div><dt>'+esc(c[0])+'</dt><dd>'+esc(c[1])+'</dd></div>';}).join('')+'</dl>';
    if(a.foto_path && navigator.onLine!==false) {
      try {
        const url=await window.mantto.datos.obtenerUrlFotoAviso(a.foto_path);
        if(url) { const img=document.createElement('img'); img.className='m-evidence'; img.alt='Evidencia del aviso'; img.src=url; contenido.appendChild(img); }
      } catch (_) { const p=document.createElement('p'); p.textContent='No se pudo cargar la evidencia fotográfica.'; contenido.appendChild(p); }
    } else if(a.tieneFoto || a.foto_path) {
      const p=document.createElement('p'); p.textContent=a.estado==='pendiente_envio'?'El aviso tiene una fotografía pendiente de sincronización.':'La fotografía requiere conexión para consultarse.'; contenido.appendChild(p);
    }
  }
  async function cargar() {
    const boton=document.getElementById('avisos-actualizar'), estado=document.getElementById('avisos-estado');
    boton.disabled=true;
    try {
      const res=await M.datos.listarAvisos(perfil.id);
      avisos=res.datos||[];
      estado.classList.toggle('error',Boolean(res.error));
      estado.textContent=res.error?'No se pudo actualizar. Se muestran los registros guardados disponibles.':res.offline?'Sin conexión. Se muestran avisos guardados y pendientes de envío.':'Información actualizada.';
      if(id) await pintarDetalle(); else pintarLista();
    } catch(error) { estado.classList.add('error'); estado.textContent='No se pudo cargar: '+ui.mensajeError(error); }
    finally { boton.disabled=false; }
  }
  ui.iniciar(async function(p){
    perfil=p;
    document.getElementById('avisos-buscar').addEventListener('input',pintarLista);
    document.getElementById('avisos-actualizar').addEventListener('click',cargar);
    window.addEventListener('online',cargar); window.addEventListener('offline',cargar);
    await M.iniciar();
    await cargar();
  },{permitirOffline:true});
})();
