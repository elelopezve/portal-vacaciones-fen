/* API del Portal de Vacaciones FEN (función de Vercel).
   GET  /api/vacaciones  → estado (solo con sesión iniciada; nunca incluye PIN)
   POST /api/vacaciones  → ingresar y acciones, validadas en core.js
   La sesión viaja en una cookie segura (HttpOnly, Secure, SameSite=Strict) que la página no puede leer.
   Datos: Upstash Redis (Vercel → Almacenamiento). Variables de entorno:
     KV_REST_API_URL + KV_REST_API_TOKEN   (o UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN)
     ADMIN_MASTER_PIN                      PIN maestro del administrador (llave de respaldo)
     RESEND_API_KEY                        avisos por correo (nueva solicitud, aprobada, rechazada). Sin ella no se envían.
     AVISO_EMAIL                           correo(s) que siempre reciben los avisos de administrador, separados por coma
     AVISO_FROM / PORTAL_URL               opcionales: remitente y dirección del portal para los enlaces */
const Core=require('../core.js');

const URL_=process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_URL;
const TOKEN=process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY='fen:vacaciones:db',LOCK='fen:vacaciones:lock',COOKIE='fen_s';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

async function redis(cmd){
  const r=await fetch(URL_,{method:'POST',headers:{Authorization:`Bearer ${TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify(cmd)});
  const j=await r.json();
  if(j.error)throw new Error(j.error);
  return j.result;
}
const store={
  async get(){const v=await redis(['GET',KEY]);return v?JSON.parse(v):null},
  async set(db){await redis(['SET',KEY,JSON.stringify(db)])},
  async lock(){   // un solo cambio a la vez, para que dos personas no se pisen
    const t=Math.random().toString(36).slice(2);
    for(let i=0;i<50;i++){
      if(await redis(['SET',LOCK,t,'NX','PX','5000']))return t;
      await sleep(100);
    }
    throw new Error('busy');
  },
  async unlock(t){
    await redis(['EVAL',"if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('del',KEYS[1]) else return 0 end",'1',LOCK,t]);
  }
};
/* Envía los correos que armó core.js. Un error de correo nunca bloquea la acción: solo queda en el registro de Vercel. */
async function sendMails(ms){
  const key=process.env.RESEND_API_KEY;
  if(!key||!ms||!ms.length)return;
  const from=process.env.AVISO_FROM||'Portal Vacaciones FEN <onboarding@resend.dev>';
  const rs=await Promise.allSettled(ms.map(m=>fetch('https://api.resend.com/emails',{method:'POST',
    headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(6000),
    body:JSON.stringify({from,to:m.to,cc:m.cc&&m.cc.length?m.cc:undefined,subject:m.subject,html:m.html})})
    .then(async r=>{if(!r.ok)throw new Error('Resend '+r.status+': '+(await r.text()).slice(0,200))})));
  rs.forEach(x=>{if(x.status==='rejected')console.error('Aviso por correo no enviado:',x.reason&&x.reason.message)});
}
function readCookie(req){
  const m=String(req.headers.cookie||'').match(/(?:^|;\s*)fen_s=([a-f0-9]{48})/);
  return m?m[1]:null;
}

module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!URL_||!TOKEN){
    res.status(500).json({ok:false,code:'config',error:'Falta conectar la base de datos (Upstash Redis) en Vercel.'});return;
  }
  if(req.method!=='GET'&&req.method!=='POST'){res.status(405).json({ok:false,error:'Método no permitido.'});return}
  /* Protección contra peticiones falsificadas desde otros sitios: los POST deben venir de la propia página. */
  if(req.method==='POST'&&req.headers['x-fen']!=='1'){res.status(403).json({ok:false,code:'csrf',error:'Petición no permitida.'});return}
  let body=req.body;
  if(typeof body==='string'){try{body=JSON.parse(body)}catch(e){body=null}}
  const ip=String(req.headers['x-forwarded-for']||'').split(',')[0].trim()||'?';
  try{
    const r=await Core.handle(store,{method:req.method,body,ip,session:readCookie(req)},{ADMIN_MASTER_PIN:process.env.ADMIN_MASTER_PIN,AVISO_EMAIL:process.env.AVISO_EMAIL,PORTAL_URL:process.env.PORTAL_URL});
    if(r.mails&&r.mails.length)await sendMails(r.mails);
    if(r.setSession!==undefined){
      res.setHeader('Set-Cookie',r.setSession
        ?`${COOKIE}=${r.setSession}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.floor(Core.SESSION_MS/1000)}`
        :`${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`);
    }
    res.status(r.status||200).json(r.body);
  }catch(e){
    console.error(e);
    res.status(503).json({ok:false,code:'server',error:'El servidor está ocupado. Inténtalo de nuevo en unos segundos.'});
  }
};
