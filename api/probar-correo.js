/* PRUEBA TEMPORAL de los avisos por correo (borrar después de probar).
   No lee ni escribe la base de datos: solo envía correos de ejemplo a AVISO_EMAIL.
   Uso:  https://<tu-portal>/api/probar-correo?clave=<CRON_SECRET>
         &tipo=nueva | aprobada | rechazada | todos   (por defecto: todos)
   Si no existe CRON_SECRET en Vercel, no pide clave.
   Variables: RESEND_API_KEY, AVISO_EMAIL (tu correo), AVISO_FROM y PORTAL_URL opcionales. */

const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

const EJEMPLO={name:'Camila Rodríguez',area:'FEN Oficina central',periodo:'lunes 1 de marzo al viernes 5 de marzo de 2027',
  days:5,saldo:10,clash:'Bruno Díaz ya tiene el 3 y 4 de marzo.',by:'Leonardo López'};

/* Plantilla de correo (HTML con tablas y estilos en línea: se ve bien en Outlook, Gmail y celular) */
function plantilla(tipo,d,url){
  const T={
    nueva:{color:'#f5a524',tag:'Por aprobar',title:`${d.name} pidió vacaciones`,
      intro:'Hay una solicitud nueva esperando tu respuesta.',cta:'Revisar en el portal'},
    aprobada:{color:'#22c55e',tag:'Aprobada',title:'Tus vacaciones fueron aprobadas',
      intro:`Hola ${d.name.split(' ')[0]}, ${d.by} aprobó tu solicitud. ¡Que las disfrutes!`,cta:'Ver mis vacaciones'},
    rechazada:{color:'#8a96aa',tag:'Rechazada',title:'Tu solicitud no fue aprobada',
      intro:`Hola ${d.name.split(' ')[0]}, ${d.by} rechazó tu solicitud. Los días volvieron a tu saldo y puedes elegir otras fechas.`,cta:'Elegir otras fechas'}
  }[tipo];
  const fila=(k,v)=>`<tr><td style="padding:9px 0;border-bottom:1px solid #ececec;color:#6b6d74;font-size:14px;width:42%">${k}</td><td style="padding:9px 0;border-bottom:1px solid #ececec;color:#111;font-size:14px;font-weight:bold">${v}</td></tr>`;
  const filas=(tipo==='nueva'?fila('Trabajador',esc(d.name))+fila('Área',esc(d.area)):'')+
    fila('Periodo',esc(d.periodo))+fila('Días hábiles',d.days===1?'1 día':d.days+' días')+
    fila(tipo==='rechazada'?'Saldo disponible':'Saldo después',d.saldo+' días');
  const alerta=tipo==='nueva'&&d.clash?`<tr><td style="padding:0 28px 6px"><div style="background:#fff4dd;border:1px solid #f3d08b;color:#7a4b00;border-radius:8px;padding:10px 12px;font-size:13px">⚠ Choca con alguien de su área: ${esc(d.clash)}</div></td></tr>`:'';
  return `<!DOCTYPE html><html lang="es"><body style="margin:0;padding:0;background:#f1f1ee">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f1ee;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif">
  <tr><td style="background:#0b0b0d;padding:18px 28px;border-bottom:4px solid #e1261d">
    <span style="color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:1px">FEN</span>
    <span style="color:#bdbdbd;font-size:14px;padding-left:10px">Portal de Vacaciones</span></td></tr>
  <tr><td style="padding:26px 28px 8px">
    <span style="display:inline-block;background:${T.color};color:#ffffff;font-size:12px;font-weight:bold;border-radius:99px;padding:4px 11px">${T.tag}</span>
    <h1 style="margin:14px 0 6px;font-size:21px;line-height:1.25;color:#111">${esc(T.title)}</h1>
    <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#333">${esc(T.intro)}</p></td></tr>
  ${alerta}
  <tr><td style="padding:4px 28px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${filas}</table></td></tr>
  <tr><td style="padding:4px 28px 26px"><a href="${esc(url)}" style="display:inline-block;background:#e1261d;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;border-radius:9px;padding:12px 20px">${T.cta}</a>
    <p style="margin:14px 0 0;font-size:12px;color:#8a8b91;line-height:1.5">${tipo==='nueva'?'Para aprobar o rechazar entra al portal con tu PIN. Por seguridad, este correo no trae botones de aprobación.':'Si tienes dudas, conversa con el administrador de vacaciones.'}</p></td></tr>
  <tr><td style="background:#fafaf8;padding:14px 28px;font-size:11px;color:#9a9ba1">Aviso automático del Portal de Vacaciones FEN · FEN Soluciones Eléctricas Industriales</td></tr>
</table></td></tr></table></body></html>`;
}
const ASUNTO={
  nueva:d=>`🔔 Nueva solicitud: ${d.name} · ${d.days} días`,
  aprobada:()=>'✅ Tus vacaciones fueron aprobadas',
  rechazada:()=>'Tu solicitud de vacaciones no fue aprobada'
};

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const q=new URL(req.url,'http://x').searchParams;
  const secret=process.env.CRON_SECRET;
  if(secret&&q.get('clave')!==secret){res.status(401).json({ok:false,error:'Falta la clave (?clave=...).'});return}
  const key=process.env.RESEND_API_KEY,to=String(process.env.AVISO_EMAIL||'').split(',').map(s=>s.trim()).filter(Boolean);
  if(!key||!to.length){res.status(500).json({ok:false,error:'Falta RESEND_API_KEY o AVISO_EMAIL en Vercel.'});return}
  const url=process.env.PORTAL_URL||'https://vacaciones-fen.vercel.app';
  const pedido=q.get('tipo')||'todos',tipos=pedido==='todos'?['nueva','aprobada','rechazada']:[pedido];
  if(!tipos.every(t=>ASUNTO[t])){res.status(400).json({ok:false,error:'tipo debe ser nueva, aprobada, rechazada o todos.'});return}
  const out=[];
  for(const t of tipos){
    const r=await fetch('https://api.resend.com/emails',{method:'POST',
      headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
      body:JSON.stringify({from:process.env.AVISO_FROM||'Portal Vacaciones FEN <onboarding@resend.dev>',to,
        subject:'[PRUEBA] '+ASUNTO[t](EJEMPLO),html:plantilla(t,EJEMPLO,url)})});
    out.push({tipo:t,ok:r.ok,detalle:r.ok?'enviado':(await r.text()).slice(0,300)});
  }
  res.status(out.every(o=>o.ok)?200:502).json({ok:out.every(o=>o.ok),para:to,resultado:out});
};
