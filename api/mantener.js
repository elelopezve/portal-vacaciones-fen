/* Tarea diaria de mantención (Vercel Cron, ver vercel.json).
   1. Hace una consulta a Upstash Redis para que la base de datos gratuita no quede "inactiva"
      y sea archivada en las temporadas en que nadie abre el portal.
   2. Copia diaria automática dentro de Upstash: guarda una copia con fecha (clave fen:vacaciones:copia:AAAA-MM-DD)
      que se borra sola a los 31 días, así siempre hay ~30 días de historial. Para restaurar una: copiar su valor
      desde la consola de Upstash a un archivo .json y usar "Restaurar copia" en el panel de administrador.
   3. Si toca hacer copia de seguridad (cambios sin respaldar y 7 días, o 15 cambios o más), envía la copia
      ADJUNTA por correo a los administradores (AVISO_EMAIL) y la marca como hecha. Si falla, reintenta al día siguiente.
      El archivo adjunto contiene los datos del portal (incluye los PIN): los correos de AVISO_EMAIL deben ser solo de administradores.
   4. Si los avisos de "nueva solicitud" están en modo "Resumen cada mañana", envía a los administradores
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
const KEY='fen:vacaciones:db',LOCK='fen:vacaciones:lock',DIGKEY='fen:vacaciones:aviso-resumen';
const SNAP='fen:vacaciones:copia:',SNAP_TTL=31*24*60*60;   // copias diarias: se borran solas a los 31 días
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
/* Misma copia que "Descargar copia" del panel (sin sesiones ni bloqueos): se puede restaurar con "Restaurar copia". */
function exportCopy(db){
  const c=JSON.parse(JSON.stringify(db));
  delete c.fails;delete c.ipFails;delete c.sessions;delete c.bk;delete c.lost;delete c.missed;
  return JSON.stringify(c,null,2);
}
/* Marca la copia como hecha, con el mismo candado que usa la app, y solo si nadie cambió nada mientras tanto. */
async function markBackupDone(sent){
  const t=Math.random().toString(36).slice(2);
  let got=false;
  for(let i=0;i<30&&!got;i++){got=!!await redis(['SET',LOCK,t,'NX','PX','5000']);if(!got)await sleep(100)}
  if(!got)return false;
  try{
    const raw=await redis(['GET',KEY]);if(!raw)return false;
    const db=JSON.parse(raw);
    if(exportCopy(db)!==sent)return false;          // hubo cambios: se respalda en la próxima pasada
    const now=Date.now();
    db.bk={at:now,by:'Copia automática por correo',changes:0,since:0};
    db.log=db.log||[];db.log.unshift({at:new Date(now).toISOString(),who:'Sistema',what:'Envió la copia de seguridad por correo'});
    if(db.log.length>300)db.log.length=300;
    await redis(['SET',KEY,JSON.stringify(db)]);
    return true;
  }finally{
    await redis(['EVAL',"if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end",'1',LOCK,t]);
  }
}

async function redis(cmd){
  const r=await fetch(URL_,{method:'POST',headers:{Authorization:`Bearer ${TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify(cmd)});
  const j=await r.json();
  if(j.error)throw new Error(j.error);
  return j.result;
}
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fdate=iso=>new Date(iso).toLocaleDateString('es-CL',{day:'numeric',month:'long',year:'numeric',timeZone:'America/Santiago'});

async function sendMail(b,copy){
  const key=process.env.RESEND_API_KEY,to=String(process.env.AVISO_EMAIL||'').split(',').map(s=>s.trim()).filter(Boolean);
  if(!key||!to.length)return 'sin-config';
  const url=process.env.PORTAL_URL||'https://vacaciones-fen.vercel.app';
  const dia=Core.today(),file=`vacaciones-fen-${dia}.json`;
  const cambios=b.changes===1?'1 cambio':`${b.changes} cambios`;
  const ultima=b.at?`La copia anterior fue el ${fdate(b.at)}${b.by?`, por ${b.by}`:''}.`:'Es la primera copia del portal.';
  const text=`Hola:\n\nAdjunta va la copia de seguridad del Portal de Vacaciones FEN (${cambios} desde la copia anterior). ${ultima}\n\n`+
    `Guarda este correo o el archivo ${file}. Si alguna vez hay que recuperar los datos: entra a ${url} , abre el panel de administrador y pulsa "Restaurar copia".\n\n`+
    `El archivo contiene los PIN de los trabajadores: no lo reenvíes.\n\nCopia automática del portal.`;
  const html=`<div style="font-family:Arial,sans-serif;font-size:15px;color:#111;line-height:1.5">
    <p>Hola:</p>
    <p>Adjunta va la <b>copia de seguridad del Portal de Vacaciones FEN</b> (${cambios} desde la copia anterior). ${esc(ultima)}</p>
    <p>Guarda este correo o el archivo <b>${esc(file)}</b>. Si alguna vez hay que recuperar los datos, abre el panel de administrador y pulsa <b>Restaurar copia</b>.</p>
    <p><a href="${url}" style="display:inline-block;background:#e1261d;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:bold">Abrir el portal</a></p>
    <p style="color:#b3170f;font-size:13px"><b>El archivo contiene los PIN de los trabajadores: no lo reenvíes.</b></p>
    <p style="color:#777;font-size:12px">Copia automática del portal. Llega cuando hay cambios sin respaldar (7 días o 15 cambios).</p></div>`;
  const r=await fetch('https://api.resend.com/emails',{method:'POST',
    headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
    body:JSON.stringify({from:process.env.AVISO_FROM||'Portal Vacaciones FEN <onboarding@resend.dev>',to,
      subject:`💾 Copia de seguridad del Portal de Vacaciones · ${dia}`,text,html,
      attachments:[{filename:file,content:Buffer.from(copy,'utf8').toString('base64')}]})});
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
    let copia='sin-datos',aviso='no-toca';
    if(raw){
      const db=JSON.parse(raw),now=Date.now(),exp=exportCopy(db);
      // copia diaria (una por día; NX = no se sobrescribe si ya existe la de hoy)
      copia=await redis(['SET',SNAP+Core.today(),exp,'EX',String(SNAP_TTL),'NX'])?'guardada':'ya-existia';
      const b=Core.backupStatus(db,now);
      if(b.due){
        try{
          aviso=await sendMail(b,exp);
          if(aviso==='enviado'&&!await markBackupDone(exp))aviso='enviado-sin-marcar';
        }catch(e){console.error(e);aviso='error'}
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
    res.status(200).json({ok:true,copia,aviso,resumen});
  }catch(e){
    console.error(e);
    res.status(503).json({ok:false});
  }
};
