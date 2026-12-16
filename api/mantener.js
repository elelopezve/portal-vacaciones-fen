/* Tarea diaria de mantención (Vercel Cron, ver vercel.json).
   1. Hace una consulta a Upstash Redis para que la base de datos gratuita no quede "inactiva"
      y sea archivada en las temporadas en que nadie abre el portal.
   2. Si toca hacer copia de seguridad (cambios sin respaldar y 7 días, o 15 cambios o más),
      envía un correo de aviso a los administradores. Mientras siga pendiente, lo repite cada 3 días.
      El correo no incluye datos de nadie: solo cuántos cambios hay y cuándo fue la última copia.
   3. Si los avisos de "nueva solicitud" están en modo "Resumen cada mañana", envía a los administradores
      un resumen con las solicitudes por aprobar (una vez al día, solo si hay alguna).
   Variables de entorno (Vercel → Configuración → Variables de entorno):
     RESEND_API_KEY   clave de Resend (resend.com, plan gratuito). Sin ella no se envían correos.
     AVISO_EMAIL      correo(s) que reciben el aviso, separados por coma.
     AVISO_FROM       opcional: remitente. Por defecto "Portal Vacaciones FEN <onboarding@resend.dev>".
     PORTAL_URL       opcional: dirección del portal para el enlace del correo.
     CRON_SECRET      opcional: si existe, solo Vercel puede ejecutar esta tarea. */
const Core=require('../core.js');
const URL_=process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_URL;
const TOKEN=process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY='fen:vacaciones:db',MAILKEY='fen:vacaciones:aviso-copia',DIGKEY='fen:vacaciones:aviso-resumen';
const REPEAT_MS=3*24*60*60*1000;

async function redis(cmd){
  const r=await fetch(URL_,{method:'POST',headers:{Authorization:`Bearer ${TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify(cmd)});
  const j=await r.json();
  if(j.error)throw new Error(j.error);
  return j.result;
}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fdate=iso=>new Date(iso).toLocaleDateString('es-CL',{day:'numeric',month:'long',year:'numeric',timeZone:'America/Santiago'});

async function sendMail(b){
  const key=process.env.RESEND_API_KEY,to=String(process.env.AVISO_EMAIL||'').split(',').map(s=>s.trim()).filter(Boolean);
  if(!key||!to.length)return 'sin-config';
  const url=process.env.PORTAL_URL||'https://vacaciones-fen.vercel.app';
  const cambios=b.changes===1?'1 cambio':`${b.changes} cambios`;
  const ultima=b.at?`La última copia fue el ${fdate(b.at)}${b.by?`, por ${b.by}`:''}.`:'Todavía no se ha descargado ninguna copia.';
  const text=`Hola:\n\nEl Portal de Vacaciones FEN tiene ${cambios} sin respaldar. ${ultima}\n\n`+
    `Para hacer la copia: entra a ${url} , abre el panel de administrador y pulsa "Descargar copia" (o toca la barra azul). `+
    `Guarda el archivo en tu correo o en Drive.\n\nEste es un aviso automático del portal.`;
  const html=`<div style="font-family:Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
    <p>Hola:</p>
    <p>El <b>Portal de Vacaciones FEN</b> tiene <b>${cambios} sin respaldar</b>. ${esc(ultima)}</p>
    <p><a href="${url}" style="display:inline-block;background:#e1261d;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir el portal</a></p>
    <p>Abre el panel de administrador y pulsa <b>Descargar copia</b> (o toca la barra azul). Guarda el archivo en tu correo o en Drive.</p>
    <p style="color:#777;font-size:12px">Aviso automático del portal. Se repite cada 3 días mientras la copia siga pendiente.</p></div>`;
  const r=await fetch('https://api.resend.com/emails',{method:'POST',
    headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
    body:JSON.stringify({from:process.env.AVISO_FROM||'Portal Vacaciones FEN <onboarding@resend.dev>',to,
      subject:`💾 Toca hacer la copia de seguridad del Portal de Vacaciones (${cambios})`,text,html})});
  if(!r.ok)throw new Error('Resend '+r.status+': '+(await r.text()).slice(0,200));
  return 'enviado';
}

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const secret=process.env.CRON_SECRET;
  if(secret&&req.headers.authorization!==`Bearer ${secret}`){res.status(401).json({ok:false});return}
  if(!URL_||!TOKEN){res.status(500).json({ok:false,error:'Falta conectar la base de datos.'});return}
  try{
    const raw=await redis(['GET',KEY]);            // esta lectura también mantiene activa la base de datos
    let aviso='no-toca';
    if(raw){
      const now=Date.now(),b=Core.backupStatus(JSON.parse(raw),now);
      if(b.due){
        const last=Number(await redis(['GET',MAILKEY])||0);
        if(now-last>=REPEAT_MS){
          aviso=await sendMail(b);
          if(aviso==='enviado')await redis(['SET',MAILKEY,String(now)]);
        }else aviso='ya-avisado';
      }
    }
    let resumen='no-toca';
    if(raw){
      const dia=Core.today(),d=Core.digestMail(JSON.parse(raw),{AVISO_EMAIL:process.env.AVISO_EMAIL,PORTAL_URL:process.env.PORTAL_URL});
      if(d&&process.env.RESEND_API_KEY&&await redis(['GET',DIGKEY])!==dia){
        const r=await fetch('https://api.resend.com/emails',{method:'POST',
          headers:{Authorization:`Bearer ${process.env.RESEND_API_KEY}`,'Content-Type':'application/json'},
          body:JSON.stringify({from:process.env.AVISO_FROM||'Portal Vacaciones FEN <onboarding@resend.dev>',to:d.to,subject:d.subject,html:d.html})});
        if(r.ok){await redis(['SET',DIGKEY,dia]);resumen='enviado'}else{console.error('Resumen no enviado: '+r.status);resumen='error'}
      }
    }
    res.status(200).json({ok:true,aviso,resumen});
  }catch(e){
    console.error(e);
    res.status(503).json({ok:false});
  }
};
