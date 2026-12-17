/* Portal de Vacaciones FEN · lógica compartida.
   La usan el servidor (api/vacaciones.js, en Vercel) y el navegador (calendario y modo de prueba local).
   Toda regla importante (sesiones, PIN, turnos, saldo, aprobaciones) se valida aquí, en el servidor. */
(function(root,factory){
  const C=factory();
  if(typeof module==='object'&&module.exports)module.exports=C;else root.FenCore=C;
})(typeof self!=='undefined'?self:this,function(){

const AREAS=['FEN Oficina central','FEN Servicios','FEN Taller - San Felipe'];
const PALETTE=['#f59e0b','#ec4899','#10b981','#8b5cf6','#06b6d4','#84cc16','#f97316','#14b8a6','#eab308','#a855f7',
  '#22d3ee','#f472b6','#4ade80','#fb923c','#c084fc','#2dd4bf','#facc15','#a3e635','#e879f9'];
const EMOJIS=['🦊','🐻','🦉','🐼','🦁','🐯','🐨','🐸','🐙','🐧','🐢','🦋','🐝','🐬','🦄','🐺','🐹','🦒','🐳'];
/* Feriados de Chile (dic 2026 – dic 2027). Edita esta lista si cambia el calendario oficial. */
const HOLIDAYS={
  '2026-12-08':'Inmaculada Concepción','2026-12-25':'Navidad',
  '2027-01-01':'Año Nuevo','2027-03-26':'Viernes Santo','2027-03-27':'Sábado Santo',
  '2027-05-01':'Día del Trabajo','2027-05-21':'Glorias Navales','2027-06-21':'Día de los Pueblos Indígenas',
  '2027-06-28':'San Pedro y San Pablo','2027-07-16':'Virgen del Carmen','2027-08-15':'Asunción de la Virgen',
  '2027-09-18':'Fiestas Patrias','2027-09-19':'Glorias del Ejército','2027-10-11':'Encuentro de Dos Mundos',
  '2027-10-31':'Iglesias Evangélicas','2027-11-01':'Todos los Santos','2027-12-08':'Inmaculada Concepción',
  '2027-12-25':'Navidad'
};
const RANGE_START='2026-12-01',RANGE_END='2027-12-31';
/* Gerentes con permiso de administrador (Felipe: Taller y Oficina central · Bruno y Leonardo: Servicios) */
const ADMINS=['felipe carvajal','bruno díaz','leonardo lópez'];
const STATUS={pendiente:'Pendiente',aprobada:'Aprobada',revision:'En revisión',rechazada:'Rechazada'};
const MIN=60000,HOUR=60*MIN,DAY=24*HOUR;
const MAX_FAILS=5,LOCK_MS=MIN;            // 5 PIN malos para la misma persona = 1 min de bloqueo
const IP_MAX=20,IP_LOCK=HOUR;             // 20 errores desde una misma conexión en 1 hora = 1 hora de bloqueo
const TURN_MS=5*MIN;                      // el turno se libera si el equipo deja de responder 5 min
const GRACE_MS=10*MIN;                    // cuando el turno recién llega, se espera hasta 10 min a que la persona aparezca
const SESSION_MS=30*MIN;                  // una sesión de trabajador dura 30 min; luego pide el PIN de nuevo
const ADMIN_MS=2*HOUR;                    // el modo administrador dura 2 horas
const LOG_MAX=300;
const DATE=/^\d{4}-\d{2}-\d{2}$/;

/* ---------- fechas ---------- */
const pad=n=>String(n).padStart(2,'0');
const key=(y,m,d)=>`${y}-${pad(m+1)}-${pad(d)}`;
const parse=s=>{const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const fmt=d=>key(d.getFullYear(),d.getMonth(),d.getDate());
const addDays=(s,n)=>{const d=parse(s);d.setDate(d.getDate()+n);return fmt(d)};
const isWeekend=s=>{const w=parse(s).getDay();return w===0||w===6};
const isWorkday=s=>!isWeekend(s)&&!HOLIDAYS[s];
const eachDay=(a,b)=>{const o=[];for(let s=a;s<=b&&o.length<400;s=addDays(s,1))o.push(s);return o};
const workdays=(a,b)=>eachDay(a,b).filter(isWorkday);
function today(){   // fecha de hoy en Chile (el servidor de Vercel usa hora UTC)
  try{return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}
  catch(e){return fmt(new Date())}
}
const byStart=(a,b)=>a.start<b.start?-1:a.start>b.start?1:0;
const isOpen=st=>st==='pendiente'||st==='revision';
const validPin=p=>/^\d{4,6}$/.test(String(p));
const norm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
function matchName(w,input){    // acepta "nombre apellido" completo, sin importar tildes ni mayúsculas
  const n=norm(input),full=norm(w.name),p=full.split(' ');
  return !!n&&(n===full||n===p[0]+' '+p[p.length-1]);
}

/* ---------- azar seguro ---------- */
function bytes(n){
  try{if(typeof crypto!=='undefined'&&crypto.getRandomValues)return Array.from(crypto.getRandomValues(new Uint8Array(n)))}catch(e){}
  try{if(typeof require==='function')return Array.from(require('crypto').randomBytes(n))}catch(e){}
  return Array.from({length:n},()=>Math.floor(Math.random()*256));
}
const rnd=()=>{const b=bytes(4);return ((b[0]<<24>>>0)+(b[1]<<16)+(b[2]<<8)+b[3])/4294967296};
const uid=()=>Date.now().toString(36)+Math.floor(rnd()*1e8).toString(36);
const newToken=()=>bytes(24).map(x=>x.toString(16).padStart(2,'0')).join('');
function randPin(taken){
  let p;do{p=String(1000+Math.floor(rnd()*9000))}while(taken.has(p));
  taken.add(p);return p;
}
const clone=o=>JSON.parse(JSON.stringify(o));


/* ---------- avatares ilustrados (todos con pelo) ---------- */
const AV={
  hair:['corto','lateral','rapado','rizado','flequillo','melena','tomate','largo','cola'],
  hc:['#1d2029','#3f2a20','#6b4127','#b5672f','#d8ac55','#a7adb6','#8e2b2b'],
  skin:['#f8d9c0','#efc4a2','#dca67f','#b98058','#8a5636'],
  shirt:['#203a5e','#e1261d','#2f6b4f','#5b3f8c','#1f7a8c','#c2571a','#3b3b44','#f2efe8','#b3305f','#6c9be0'],
  bg:['#eee3cc','#f3c9a8','#d8e4ec','#e8d6ea','#d9ead7','#f5e1a6','#f1d0cf']
};
const HAIR_M=['corto','lateral','rapado','rizado'],HAIR_F=['flequillo','melena','tomate','largo','cola'];
const FEM_NAMES=['nancy','damary','isabel','raquel','carmen','beatriz','ines','pilar','ruth','belen','consuelo','soledad',
  'mercedes','dolores','luz','abigail','ester','miriam','noemi','yasmin','jocelyn','karen','evelyn','ingrid','maribel','rocio','solange'];
function hashStr(s){let h=2166136261;for(const c of String(s)){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
function defaultAv(w){              // avatar inicial estable (mismo resultado siempre para la misma persona)
  let h=hashStr(w.id+'|'+w.name);
  const pick=a=>{const v=a[h%a.length];h=Math.imul(h^(h>>>13),2246822507)>>>0;return v};
  const first=norm(w.name).split(' ')[0]||'',fem=(/a$/.test(first)&&first!=='joshua')||FEM_NAMES.includes(first);
  return {hair:pick(fem?HAIR_F:HAIR_M),hc:pick(AV.hc.slice(0,5)),skin:pick(AV.skin.slice(0,4)),shirt:pick(AV.shirt),
    bg:pick(AV.bg),glasses:pick([0,0,0,1])===1,beard:!fem&&pick([0,0,0,1])===1};
}
const HEX=/^#[0-9a-f]{6}$/i;
function cleanAv(x,base){            // valida un avatar que llega del navegador o de una copia
  const b=base||{},o={};
  x=x&&typeof x==='object'?x:{};
  o.hair=AV.hair.includes(x.hair)?x.hair:AV.hair.includes(b.hair)?b.hair:'corto';
  for(const k of ['hc','skin','shirt','bg'])o[k]=HEX.test(x[k]||'')?x[k]:HEX.test(b[k]||'')?b[k]:AV[k][0];
  o.glasses=x.glasses!=null?!!x.glasses:!!b.glasses;o.beard=x.beard!=null?!!x.beard:!!b.beard;
  return o;
}
const EMAIL=/^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,120}\.[a-z]{2,}$/i;
const cleanEmail=s=>{s=String(s||'').trim().toLowerCase().slice(0,190);return EMAIL.test(s)?s:''};
const cleanList=s=>String(s||'').split(/[,;\s]+/).map(cleanEmail).filter(Boolean).slice(0,10);

/* ---------- correos de aviso ----------
   El núcleo solo arma los correos (r.mails); quien los envía es api/vacaciones.js (Resend).
   Nueva solicitud → administradores · Aprobada / Rechazada → trabajador, con copia a los administradores
   (y a la lista de la empresa si está activada). Nunca incluyen PIN. */
const MESL_=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const longDate=s=>{const d=parse(s);return `${d.getDate()} de ${MESL_[d.getMonth()]} de ${d.getFullYear()}`};
const periodo=(a,b)=>a===b?longDate(a):`${longDate(a).replace(/ de \d{4}$/,a.slice(0,4)===b.slice(0,4)?'':' de '+a.slice(0,4))} al ${longDate(b)}`;
const escH=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function mailHtml(tipo,d,url){
  const first=String(d.name).split(' ')[0];
  const T={
    nueva:{color:'#f5a524',tag:'Por aprobar',title:`${d.name} pidió vacaciones`,intro:'Hay una solicitud nueva esperando tu respuesta.',cta:'Revisar en el portal'},
    aprobada:{color:'#22c55e',tag:'Aprobada',title:'Tus vacaciones fueron aprobadas',intro:`Hola ${first}, ${d.by} aprobó tu solicitud. ¡Que las disfrutes!`,cta:'Ver mis vacaciones'},
    rechazada:{color:'#8a96aa',tag:'Rechazada',title:'Tu solicitud no fue aprobada',intro:`Hola ${first}, ${d.by} rechazó tu solicitud. Los días volvieron a tu saldo y puedes elegir otras fechas.`,cta:'Elegir otras fechas'}
  }[tipo];
  const fila=(k,v)=>`<tr><td style="padding:9px 0;border-bottom:1px solid #ececec;color:#6b6d74;font-size:14px;width:42%">${k}</td><td style="padding:9px 0;border-bottom:1px solid #ececec;color:#111;font-size:14px;font-weight:bold">${v}</td></tr>`;
  const filas=(tipo==='nueva'?fila('Trabajador',escH(d.name))+fila('Área',escH(d.area)):'')+fila('Periodo',escH(d.periodo))+
    fila('Días hábiles',d.days===1?'1 día':d.days+' días')+fila(tipo==='rechazada'?'Saldo disponible':'Saldo después',d.saldo+' días');
  const alerta=tipo==='nueva'&&d.clash?`<tr><td style="padding:0 28px 6px"><div style="background:#fff4dd;border:1px solid #f3d08b;color:#7a4b00;border-radius:8px;padding:10px 12px;font-size:13px">⚠ Esas fechas ya las tiene alguien de su área: se revisa antes de aprobar.</div></td></tr>`:'';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f1ee;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif">
<tr><td style="background:#0b0b0d;padding:18px 28px;border-bottom:4px solid #e1261d"><span style="color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:1px">FEN</span><span style="color:#bdbdbd;font-size:14px;padding-left:10px">Portal de Vacaciones</span></td></tr>
<tr><td style="padding:26px 28px 8px"><span style="display:inline-block;background:${T.color};color:#ffffff;font-size:12px;font-weight:bold;border-radius:99px;padding:4px 11px">${T.tag}</span>
<div style="margin:14px 0 6px;font-size:21px;line-height:1.25;font-weight:bold;color:#111">${escH(T.title)}</div>
<div style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#333">${escH(T.intro)}</div></td></tr>${alerta}
<tr><td style="padding:4px 28px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${filas}</table></td></tr>
<tr><td style="padding:4px 28px 26px"><a href="${escH(url)}" style="display:inline-block;background:#e1261d;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;border-radius:9px;padding:12px 20px">${T.cta}</a>
<div style="margin:14px 0 0;font-size:12px;color:#8a8b91;line-height:1.5">${tipo==='nueva'?'Para aprobar o rechazar entra al portal con tu PIN. Por seguridad, este correo no trae botones de aprobación.':'Si tienes dudas, conversa con el administrador de vacaciones.'}</div></td></tr>
<tr><td style="background:#fafaf8;padding:14px 28px;font-size:11px;color:#9a9ba1">Aviso automático del Portal de Vacaciones FEN · FEN Soluciones Eléctricas Industriales</td></tr>
</table></td></tr></table>`;
}
function digestMail(db,env){         // resumen de la mañana (lo envía api/mantener.js si está en modo "daily")
  db=fix(db);
  if(db.cfg.mail!=='daily')return null;
  const open=db.requests.filter(r=>isOpen(r.status)).sort(byStart),to=adminMails(db,env);
  if(!open.length||!to.length)return null;
  const url=(env&&env.PORTAL_URL)||'https://vacaciones-fen.vercel.app';
  const rows=open.map(r=>{const w=W(db,r.workerId);return w?`<tr><td style="padding:9px 0;border-bottom:1px solid #ececec;font-size:14px;color:#111;font-weight:bold">${escH(w.name)}<div style="font-weight:normal;color:#6b6d74;font-size:12px">${escH(w.area)}${r.status==='revision'?' · fecha ya tomada en su área':''}</div></td><td style="padding:9px 0;border-bottom:1px solid #ececec;font-size:13px;color:#333;text-align:right">${escH(periodo(r.start,r.end))}<br>${r.days===1?'1 día':r.days+' días'}</td></tr>`:''}).join('');
  const n=open.length;
  return {to,subject:`🔔 ${n} solicitud${n===1?'':'es'} de vacaciones por aprobar`,
    html:`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f1ee;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif">
<tr><td style="background:#0b0b0d;padding:18px 28px;border-bottom:4px solid #e1261d"><span style="color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:1px">FEN</span><span style="color:#bdbdbd;font-size:14px;padding-left:10px">Portal de Vacaciones</span></td></tr>
<tr><td style="padding:26px 28px 8px"><span style="display:inline-block;background:#f5a524;color:#ffffff;font-size:12px;font-weight:bold;border-radius:99px;padding:4px 11px">Resumen de hoy</span>
<div style="margin:14px 0 6px;font-size:21px;font-weight:bold;color:#111">${n} solicitud${n===1?'':'es'} por aprobar</div></td></tr>
<tr><td style="padding:4px 28px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr>
<tr><td style="padding:4px 28px 26px"><a href="${escH(url)}" style="display:inline-block;background:#e1261d;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;border-radius:9px;padding:12px 20px">Revisar en el portal</a></td></tr>
<tr><td style="background:#fafaf8;padding:14px 28px;font-size:11px;color:#9a9ba1">Aviso automático del Portal de Vacaciones FEN · FEN Soluciones Eléctricas Industriales</td></tr></table></td></tr></table>`};
}
function adminMails(db,env){
  const a=db.workers.filter(w=>w.isAdmin&&w.email).map(w=>w.email).concat(cleanList(env&&env.AVISO_EMAIL));
  return [...new Set(a)];
}
function buildMails(db,env,tipo,reqs,by){
  const url=(env&&env.PORTAL_URL)||'https://vacaciones-fen.vercel.app',adm=adminMails(db,env),out=[];
  for(const r of reqs){
    const w=W(db,r.workerId);if(!w)continue;
    const d={name:w.name,area:w.area,periodo:periodo(r.start,r.end),days:r.days,saldo:w.total-used(db,w.id),clash:r.status==='revision',by};
    if(tipo==='nueva'){
      if(db.cfg.mail!=='instant'||!adm.length)continue;
      out.push({tipo,to:adm,cc:[],subject:`🔔 Nueva solicitud: ${w.name} · ${d.days===1?'1 día':d.days+' días'}`,html:mailHtml(tipo,d,url),worker:w.name});
    }else{
      const cc=adm.concat(db.cfg.listOnDecision?db.cfg.list:[]).filter(e=>e!==w.email);
      const to=w.email?[w.email]:cc.splice(0,cc.length);
      if(!to.length)continue;
      out.push({tipo,to,cc:[...new Set(cc)],subject:tipo==='aprobada'?`✅ Vacaciones aprobadas: ${w.name}`:`Solicitud de vacaciones no aprobada: ${w.name}`,
        html:mailHtml(tipo,d,url),worker:w.name});
    }
  }
  return out;
}

function seed(){
  const O='FEN Oficina central',SV='FEN Servicios',T='FEN Taller - San Felipe';
  const list=[
    ['Felipe Carvajal',O],['Bruno Díaz',O],['Leonardo López',SV],['Christian Bustos',O],['Julia Carvajal',O],
    ['Camila Rodríguez',O],['Nancy Tapia',O],['Jairo Cortéz',O],['Michael Cuevas',SV],['Manuel Fuentes',SV],
    ['Andrés Vergara',SV],['Fernando Galindo',SV],['Pablo Muñoz',SV],['Damary Cuart',O],['Javier Medina',O],
    ['Javier Colarte',T],['Christian Zamora',T],['Francisco Vega',T],['Xavier Palma',T]
  ];
  const taken=new Set();
  return {
    v:2,
    workers:list.map(([name,area],i)=>({id:uid()+i,name,area,total:15,emoji:EMOJIS[i%EMOJIS.length],
      color:PALETTE[i%PALETTE.length],pin:randPin(taken),isAdmin:ADMINS.includes(name.toLowerCase())})),
    requests:[],active:null,activeAt:0,queue:[],fails:{},ipFails:{},sessions:{},log:[]
  };
}
function fix(db){
  db.requests=db.requests||[];db.queue=db.queue||[];db.fails=db.fails||{};
  db.ipFails=db.ipFails||{};db.sessions=db.sessions||{};db.log=db.log||[];
  db.lost=db.lost||{};db.missed=db.missed||{};
  db.bk=db.bk||{at:0,by:'',changes:0,since:0};   // copia de seguridad: última descarga y cambios desde entonces
  if(db.active===undefined)db.active=null;
  if(db.activeOk===undefined)db.activeOk=true;
  db.cfg=Object.assign({mail:'instant',list:[],listOnDecision:false},db.cfg||{});
  (db.workers||[]).forEach(w=>{if(!w.av)w.av=defaultAv(w)});
  return db;
}
const used=(db,id)=>db.requests.reduce((s,r)=>r.workerId===id&&r.status!=='rechazada'?s+r.days:s,0);
const hasOpen=(db,id)=>db.requests.some(r=>r.workerId===id&&isOpen(r.status));
const pins=db=>Object.fromEntries(db.workers.map(w=>[w.id,w.pin]));
const W=(db,id)=>db.workers.find(w=>w.id===id);
function log(db,now,who,what){
  db.log.unshift({at:new Date(now).toISOString(),who:String(who||'—').slice(0,60),what:String(what).slice(0,160)});
  if(db.log.length>LOG_MAX)db.log.length=LOG_MAX;
}
const MES=['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const fday=s=>{const d=parse(s);return `${d.getDate()} ${MES[d.getMonth()]} ${d.getFullYear()}`};
const frange=(a,b)=>a===b?fday(a):`${fday(a)} al ${fday(b)}`;
const ndias=n=>n===1?'1 día':n+' días';

/* ---------- sesiones ---------- */
function getSession(db,t,now){
  const s=t&&db.sessions[t];
  if(!s||s.exp<now)return null;
  if(s.w&&!W(db,s.w))return null;
  return s;
}
const isAdminSession=(s,now)=>!!s&&s.adminUntil>now;
/* Recordatorio de copia de seguridad: hay cambios sin respaldar y ya pasaron 7 días, o son 15 cambios o más. */
const BK_DAYS=7,BK_CHANGES=15;
function backupInfo(db,now){
  const b=db.bk,due=b.changes>0&&(b.changes>=BK_CHANGES||now-b.since>=BK_DAYS*DAY);
  return {due,changes:b.changes,at:b.at?new Date(b.at).toISOString():null,by:b.by||'',
    days:b.at?Math.floor((now-b.at)/DAY):null};
}
/* Lo que ve una persona con sesión válida: nunca incluye los PIN. */
function publicState(db,s,now){
  const me=s&&s.w?W(db,s.w):null,adm=isAdminSession(s,now);
  return {
    workers:db.workers.map(w=>({id:w.id,name:w.name,area:w.area,total:w.total,emoji:w.emoji,color:w.color,av:w.av||defaultAv(w),isAdmin:!!w.isAdmin})),
    requests:db.requests.map(r=>({id:r.id,workerId:r.workerId,start:r.start,end:r.end,days:r.days,status:r.status,
      createdAt:r.createdAt,decidedAt:r.decidedAt||null})),
    active:db.active,queue:db.queue.slice(),today:today(),
    me:{id:me?me.id:null,name:me?me.name:(s?s.adminName:''),canAdmin:me?!!me.isAdmin:true,
      admin:adm,adminName:adm?s.adminName:'',adminLeft:adm?s.adminUntil-now:0,
      unseen:me?db.requests.filter(r=>r.workerId===me.id&&r.decidedAt&&!r.seen&&!isOpen(r.status)).sort(byStart)
        .map(r=>({id:r.id,start:r.start,end:r.end,days:r.days,status:r.status})):[],
      lost:me&&db.lost[me.id]||null,
      backup:adm||(me&&me.isAdmin)?backupInfo(db,now):null}
  };
}

/* ---------- turnos ---------- */
function nextTurn(db,now){
  db.queue=db.queue.filter(id=>W(db,id));
  db.active=db.queue.shift()||null;db.activeAt=db.active?now:0;
  db.activeOk=false;                     // aún no confirma que está frente a la pantalla
  if(db.active)delete db.lost[db.active];// ya tiene el turno: el aviso de turno perdido no aplica
}
/* La persona confirmó que está presente (tomó el turno, avisó "sigo aquí" o guardó). */
function confirmTurn(db,id,now){
  if(db.active===id){db.activeAt=now;db.activeOk=true}
  delete db.missed[id];delete db.lost[id];
}
const isStale=(db,now)=>!!db.active&&(!W(db,db.active)||now-(db.activeAt||0)>(db.activeOk?TURN_MS:GRACE_MS));
/* Turno sin respuesta (celular bloqueado, página cerrada): pasa al siguiente.
   La primera vez, si hay gente esperando, la persona vuelve al primer lugar de la fila. */
function releaseStale(db,now){
  if(!isStale(db,now))return false;
  const id=db.active,w=W(db,id);
  nextTurn(db,now);
  if(w){
    if(db.active&&!db.missed[id]){db.queue.unshift(id);db.missed[id]=1;db.lost[id]='requeued'}
    else{delete db.missed[id];db.lost[id]='dropped'}
    log(db,now,w.name,db.lost[id]==='requeued'?'Perdió el turno por no responder; quedó primero en la fila':'Perdió el turno por no responder');
  }
  return true;
}
/* Un ingreso correcto descuenta errores de esa conexión (útil cuando varias personas comparten el mismo wifi). */
function credit(db,ip,now){
  const g=db.ipFails[ip];
  if(g&&!(g.until>now))g.n=Math.max(0,g.n-5);
}
function conflict(db,w,a,b){
  return db.requests.some(r=>{
    if(r.status==='rechazada'||r.workerId===w.id)return false;
    const o=W(db,r.workerId);if(!o||o.area!==w.area)return false;
    if(!(r.start<=b&&a<=r.end))return false;
    return workdays(r.start<a?a:r.start,r.end>b?b:r.end).length>0;
  });
}

/* ---------- PIN y bloqueos ---------- */
const E=(status,code,error,extra)=>({status,body:Object.assign({ok:false,code,error},extra||{})});
const OK=(b,setSession)=>({status:200,body:Object.assign({ok:true},b||{}),setSession});
function clean(db,now){
  for(const k in db.fails){const f=db.fails[k];if(f.until<now&&now-(f.at||0)>10*MIN)delete db.fails[k]}
  for(const k in db.ipFails){const f=db.ipFails[k];if(f.until<now&&now-(f.first||0)>HOUR)delete db.ipFails[k]}
  for(const k in db.sessions){if(db.sessions[k].exp<now)delete db.sessions[k]}
}
function guard(db,t,ip,now){
  const g=db.ipFails[ip];
  if(g&&g.until>now)return E(429,'locked',`Demasiados intentos desde esta conexión. Espera ${Math.ceil((g.until-now)/MIN)} min.`);
  const f=db.fails[t];
  return f&&f.until>now?E(429,'locked',`Demasiados intentos. Espera ${Math.ceil((f.until-now)/1000)} s.`):null;
}
function bad(db,t,ip,now,msg){
  const g=db.ipFails[ip]&&now-db.ipFails[ip].first<HOUR?db.ipFails[ip]:(db.ipFails[ip]={n:0,first:now,until:0});
  g.n++;
  if(g.n>=IP_MAX){g.n=0;g.first=now;g.until=now+IP_LOCK;return E(429,'locked','Demasiados intentos desde esta conexión. Espera 60 min.')}
  const f=db.fails[t]||(db.fails[t]={n:0,until:0});
  f.n++;f.at=now;
  if(f.n>=MAX_FAILS){f.n=0;f.until=now+LOCK_MS;return E(429,'locked','Demasiados intentos. Espera 60 s.')}
  return E(401,'pin',msg||'PIN incorrecto.');
}
/* PIN de administrador: el de un trabajador administrador o el PIN maestro (variable de entorno). */
function adminByPin(db,pin,env){
  const p=String(pin||'');
  if(p&&env.ADMIN_MASTER_PIN&&p===String(env.ADMIN_MASTER_PIN))return {name:'Administrador general',id:null};
  const w=p&&db.workers.find(x=>x.isAdmin&&x.pin===p);
  return w?{name:w.name,id:w.id}:null;
}

/* ---------- acciones ---------- */
function act(db,b,env,now,ip,tok){
  const T=today();
  /* ----- sin sesión: ingresar ----- */
  if(b.action==='login'){
    const name=String(b.name||'').slice(0,80),t='n:'+norm(name)+'|'+ip;
    const g=guard(db,t,ip,now);if(g)return g;
    const w=db.workers.find(x=>matchName(x,name));
    if(!w||String(b.pin||'')!==w.pin){
      log(db,now,name||'(sin nombre)','Intento fallido de ingreso');
      return bad(db,t,ip,now,'Nombre o PIN incorrecto.');
    }
    delete db.fails[t];credit(db,ip,now);
    const nt=newToken();
    db.sessions[nt]={w:w.id,exp:now+SESSION_MS,adminUntil:0,adminName:'',created:now};
    log(db,now,w.name,'Ingresó al portal');
    return OK({},nt);
  }
  if(b.action==='masterLogin'){
    const t='m|'+ip,g=guard(db,t,ip,now);if(g)return g;
    if(!env.ADMIN_MASTER_PIN||String(b.pin||'')!==String(env.ADMIN_MASTER_PIN)){
      log(db,now,'Administrador general','Intento fallido con PIN maestro');
      return bad(db,t,ip,now,'PIN maestro incorrecto.');
    }
    delete db.fails[t];credit(db,ip,now);
    const nt=newToken();
    db.sessions[nt]={w:null,exp:now+ADMIN_MS,adminUntil:now+ADMIN_MS,adminName:'Administrador general',created:now};
    log(db,now,'Administrador general','Ingresó con el PIN maestro');
    return OK({},nt);
  }
  /* ----- con sesión ----- */
  const s=getSession(db,tok,now);
  if(!s)return E(401,'auth','Tu sesión terminó. Vuelve a ingresar con tu nombre y PIN.');
  const me=s.w?W(db,s.w):null;
  const who=me?me.name:s.adminName;
  switch(b.action){
    case 'logout':delete db.sessions[tok];return OK({},'');
    case 'ackDecisions':
      if(me){db.requests.forEach(r=>{if(r.workerId===me.id&&r.decidedAt&&!isOpen(r.status))r.seen=true});delete db.lost[me.id]}
      return OK();
    case 'adminLogin':{                  // abre el panel: pide de nuevo el PIN (doble llave)
      const t='a:'+(s.w||'m')+'|'+ip,g=guard(db,t,ip,now);if(g)return g;
      const p=String(b.pin||'');
      let name=null;
      if(env.ADMIN_MASTER_PIN&&p===String(env.ADMIN_MASTER_PIN))name='Administrador general';
      else if(me&&me.isAdmin&&p===me.pin)name=me.name;
      if(!name){log(db,now,who,'Intento fallido de abrir el panel de administrador');return bad(db,t,ip,now,'PIN de administrador incorrecto.')}
      delete db.fails[t];credit(db,ip,now);
      s.adminUntil=now+ADMIN_MS;s.adminName=name;if(!s.w)s.exp=Math.max(s.exp,s.adminUntil);
      log(db,now,name,'Abrió el panel de administrador');
      return OK({pins:pins(db),emails:Object.fromEntries(db.workers.map(w=>[w.id,w.email||''])),cfg:db.cfg,log:db.log.slice(0,80)});
    }
    case 'adminLogout':s.adminUntil=0;if(!s.w)delete db.sessions[tok];return OK({},s.w?undefined:'');
    case 'authorizeCancel':{             // un administrador autoriza, con su PIN, anular un periodo guardado
      const r=db.requests.find(x=>x.id===b.id);
      if(!r||!me||r.workerId!==me.id)return E(404,'data','Ese periodo ya no existe.');
      if(isOpen(r.status))return E(409,'pending','Esta solicitud está esperando respuesta: no se puede anular ni cambiar hasta que un administrador la apruebe o la rechace.');
      const t='c:'+me.id+'|'+ip,g=guard(db,t,ip,now);if(g)return g;
      const a=adminByPin(db,b.pin,env);
      if(!a){log(db,now,who,'Intento fallido de autorizar una anulación');return bad(db,t,ip,now,'PIN de administrador incorrecto.')}
      if(a.id===me.id){log(db,now,who,'Intentó autorizar su propia anulación');return E(403,'self','No puedes autorizar la anulación de tus propias vacaciones: debe ingresar su PIN otro administrador.')}
      delete db.fails[t];
      db.requests=db.requests.filter(x=>x.id!==r.id);
      log(db,now,a.name,`Autorizó anular ${frange(r.start,r.end)} de ${me.name}`);
      return OK();
    }
  }
  if(me)switch(b.action){
    case 'enter':{                       // tomar el turno, o entrar a la fila
      if(hasOpen(db,me.id))return E(409,'pending','Tienes una solicitud esperando la respuesta del administrador. Podrás pedir más días cuando la apruebe o la rechace.');   // una solicitud a la vez: primero responde el administrador
      let role,pos=0;
      if(!db.active||db.active===me.id){db.queue=db.queue.filter(q=>q!==me.id);db.active=me.id;role='active';confirmTurn(db,me.id,now)}
      else{if(!db.queue.includes(me.id))db.queue.push(me.id);pos=db.queue.indexOf(me.id)+1;role='queued';delete db.lost[me.id]}
      return OK({role,pos});
    }
    case 'ping':                         // el equipo del trabajador en turno avisa que sigue conectado
      if(db.active===me.id)confirmTurn(db,me.id,now);
      return OK({mine:db.active===me.id});
    case 'leave':
      delete db.missed[me.id];delete db.lost[me.id];
      if(db.active===me.id)nextTurn(db,now);else db.queue=db.queue.filter(q=>q!==me.id);
      return OK({next:db.active});
    case 'save':{                        // guarda uno o varios periodos y pasa el turno
      if(db.active!==me.id)return E(409,'turn','Tu turno terminó. Pulsa "Elegir mis días" para tomarlo de nuevo.');
      if(hasOpen(db,me.id)){nextTurn(db,now);return E(409,'pending','Tienes una solicitud esperando la respuesta del administrador. Podrás pedir más días cuando la apruebe o la rechace.')}
      const ps=Array.isArray(b.periods)?b.periods:[];
      if(!ps.length||ps.length>40)return E(400,'data','Marca al menos un periodo.');
      const mine=db.requests.filter(r=>r.workerId===me.id&&r.status!=='rechazada');
      const out=[];let total=0;
      for(const p of ps){
        const a=String(p&&p.start||''),e=String(p&&p.end||'');
        if(!DATE.test(a)||!DATE.test(e)||a>e)return E(400,'data','Fechas no válidas.');
        if(a<T)return E(400,'data','No puedes pedir días que ya pasaron.');
        if(a<RANGE_START||e>RANGE_END)return E(400,'data','Las fechas deben estar entre diciembre 2026 y diciembre 2027.');
        const n=workdays(a,e).length;
        if(!n)return E(400,'data','Un periodo no tiene días hábiles.');
        if(mine.some(r=>r.start<=e&&a<=r.end))return E(400,'data','Ya tienes vacaciones dentro de uno de esos periodos.');
        if(out.some(x=>x.start<=e&&a<=x.end))return E(400,'data','Hay periodos que se cruzan entre sí.');
        out.push({start:a,end:e,days:n});total+=n;
      }
      const disp=me.total-used(db,me.id);
      if(total>disp)return E(400,'saldo',`Rechazado: suma ${total} días hábiles y solo tienes ${disp} disponibles.`);
      const at=new Date(now).toISOString();
      out.sort(byStart).forEach(x=>{
        x.status=conflict(db,me,x.start,x.end)?'revision':'pendiente';
        db.requests.push({id:uid(),workerId:me.id,start:x.start,end:x.end,days:x.days,status:x.status,createdAt:at});
      });
      log(db,now,me.name,`Solicitó ${out.map(x=>frange(x.start,x.end)).join(', ')} (${ndias(total)})`);
      delete db.missed[me.id];delete db.lost[me.id];
      nextTurn(db,now);
      const res=OK({saved:out,next:db.active});
      res.mails=buildMails(db,env,'nueva',db.requests.slice(-out.length),me.name);
      return res;
    }
  }
  /* ----- acciones del administrador (sesión de administrador vigente) ----- */
  if(!isAdminSession(s,now))return E(403,'admin','Tu sesión de administrador terminó. Vuelve a ingresar tu PIN de administrador.');
  if(me&&!me.isAdmin){s.adminUntil=0;return E(403,'admin','Ya no tienes permiso de administrador.')}
  const an=s.adminName;
  const done=x=>OK(Object.assign({pins:pins(db),emails:Object.fromEntries(db.workers.map(w=>[w.id,w.email||''])),cfg:db.cfg,log:db.log.slice(0,80)},x||{}));
  switch(b.action){
    case 'adminData':return done();
    case 'pass':{const w=W(db,db.active);nextTurn(db,now);log(db,now,an,`Pasó el turno${w?` de ${w.name}`:''}`);return done({next:db.active})}
    case 'dropq':{const w=W(db,b.id);db.queue=db.queue.filter(q=>q!==b.id);log(db,now,an,`Quitó de la fila a ${w?w.name:'—'}`);return done()}
    case 'decide':{
      const r=db.requests.find(x=>x.id===b.id);
      if(!r)return E(404,'data','La solicitud ya no existe.');
      if(!isOpen(r.status))return E(409,'data','Esa solicitud ya fue respondida.');
      r.status=b.ok?'aprobada':'rechazada';r.decidedAt=new Date(now).toISOString();r.seen=false;
      const w=W(db,r.workerId);
      log(db,now,an,`${b.ok?'Aprobó':'Rechazó'} ${frange(r.start,r.end)} de ${w?w.name:'—'}`);
      const res=done();res.mails=buildMails(db,env,r.status,[r],an);
      return res;
    }
    case 'cancelReq':{
      const r=db.requests.find(x=>x.id===b.id);
      if(!r)return E(404,'data','Ese periodo ya no existe.');
      db.requests=db.requests.filter(x=>x.id!==b.id);
      const w=W(db,r.workerId);
      log(db,now,an,`Anuló ${frange(r.start,r.end)} de ${w?w.name:'—'}`);
      return done();
    }
    case 'saveWorker':{
      const x=b.worker||{};let w=W(db,x.id);const n=db.workers.length,isNew=!w;
      const name=String(x.name!=null?x.name:w?w.name:'').trim().slice(0,60);
      if(!name)return E(400,'data','El nombre no puede quedar vacío.');
      const area=x.area!=null?x.area:w?w.area:AREAS[0];
      if(!AREAS.includes(area))return E(400,'data','Área no válida.');
      const total=x.total!=null?parseInt(x.total,10):w?w.total:15;
      if(!(total>=0&&total<=60))return E(400,'data','Los días hábiles deben estar entre 0 y 60.');
      const emoji=String(x.emoji!=null?x.emoji:w?w.emoji:EMOJIS[n%EMOJIS.length]).trim().slice(0,8)||'🙂';
      const color=String(x.color!=null?x.color:w?w.color:PALETTE[n%PALETTE.length]);
      if(!/^#[0-9a-f]{6}$/i.test(color))return E(400,'data','Color no válido.');
      const pin=x.pin!=null?String(x.pin).trim():w?w.pin:randPin(new Set(db.workers.map(q=>q.pin)));
      if(!validPin(pin))return E(400,'data','El PIN debe tener entre 4 y 6 números.');
      if(db.workers.some(q=>q.pin===pin&&(!w||q.id!==w.id)))return E(400,'data','Ese PIN ya está en uso. Elige otro.');
      const isAdmin=x.isAdmin!=null?!!x.isAdmin:w?!!w.isAdmin:false;
      const email=x.email!=null?cleanEmail(x.email):w?w.email||'':'';
      if(x.email!=null&&String(x.email).trim()&&!email)return E(400,'data','Ese correo no es válido.');
      if(w&&w.isAdmin&&!isAdmin&&db.workers.filter(q=>q.isAdmin).length<=1)return E(400,'data','Debe quedar al menos un administrador.');
      if(!w){w={id:uid()};db.workers.push(w)}
      const pinChanged=!isNew&&w.pin!==pin,lostAdmin=!isNew&&w.isAdmin&&!isAdmin;
      const av=cleanAv(x.av,w.av||defaultAv({id:w.id,name}));
      Object.assign(w,{name,area,total,emoji,color,pin,isAdmin,email,av});
      for(const k in db.sessions){        // cambiar el PIN cierra las sesiones de esa persona
        const q=db.sessions[k];if(q.w!==w.id||k===tok)continue;
        if(pinChanged)delete db.sessions[k];else if(lostAdmin)q.adminUntil=0;
      }
      log(db,now,an,isNew?`Agregó a ${name}`:x.area!=null&&Object.keys(x).length<=2?`Movió a ${name} a ${area}`:`Editó a ${name}${pinChanged?' (cambió su PIN)':''}`);
      return done({id:w.id});
    }
    case 'delWorker':{
      const w=W(db,b.id);
      if(!w)return E(404,'data','Ese trabajador ya no existe.');
      if(w.isAdmin&&db.workers.filter(q=>q.isAdmin).length<=1)return E(400,'data','No puedes borrar al único administrador.');
      db.workers=db.workers.filter(q=>q.id!==w.id);
      db.requests=db.requests.filter(r=>r.workerId!==w.id);
      db.queue=db.queue.filter(q=>q!==w.id);
      for(const k in db.sessions)if(db.sessions[k].w===w.id)delete db.sessions[k];
      if(db.active===w.id)nextTurn(db,now);
      log(db,now,an,`Borró a ${w.name}`);
      return done();
    }
    case 'revokeAll':{                    // cierra todas las sesiones menos la propia
      const keep=db.sessions[tok];db.sessions={};if(keep)db.sessions[tok]=keep;
      db.queue=[];db.active=null;db.activeAt=0;
      log(db,now,an,'Cerró todas las sesiones');
      return done();
    }
    case 'export':{
      const c=clone(db);delete c.fails;delete c.ipFails;delete c.sessions;
      delete c.bk;delete c.lost;delete c.missed;
      db.bk={at:now,by:an,changes:0,since:0};
      log(db,now,an,'Descargó una copia de seguridad');
      return done({db:c});
    }
    case 'saveCfg':{                     // avisos por correo
      const x=b.cfg||{};
      if(x.mail!=null){if(!['instant','daily','off'].includes(x.mail))return E(400,'data','Opción no válida.');db.cfg.mail=x.mail}
      if(x.list!=null)db.cfg.list=cleanList(x.list);
      if(x.listOnDecision!=null)db.cfg.listOnDecision=!!x.listOnDecision;
      log(db,now,an,'Cambió los avisos por correo');
      return done();
    }
    case 'import':{
      const src=b.db;
      if(!src||!Array.isArray(src.workers)||!Array.isArray(src.requests))return E(400,'data','El archivo no es una copia válida.');
      const taken=new Set(),ws=[];
      for(const x of src.workers){
        if(!x||!x.id||!String(x.name||'').trim()||ws.some(q=>q.id===String(x.id)))continue;
        let pin=String(x.pin||'');
        if(!validPin(pin)||taken.has(pin))pin=randPin(taken);else taken.add(pin);
        const t=parseInt(x.total,10);
        ws.push({id:String(x.id),name:String(x.name).trim().slice(0,60),area:AREAS.includes(x.area)?x.area:AREAS[0],
          total:t>=0&&t<=60?t:15,emoji:String(x.emoji||'🙂').slice(0,8),
          color:/^#[0-9a-f]{6}$/i.test(x.color||'')?x.color:PALETTE[ws.length%PALETTE.length],pin,isAdmin:!!x.isAdmin,
          email:cleanEmail(x.email),av:cleanAv(x.av,defaultAv({id:String(x.id),name:String(x.name)}))});
      }
      if(!ws.length)return E(400,'data','La copia no tiene trabajadores.');
      if(!ws.some(w=>w.isAdmin))ws.forEach(w=>{if(ADMINS.includes(w.name.toLowerCase()))w.isAdmin=true});
      if(!ws.some(w=>w.isAdmin))return E(400,'data','La copia no tiene ningún administrador.');
      const ids=new Set(ws.map(w=>w.id));
      db.workers=ws;
      db.requests=src.requests.filter(r=>r&&ids.has(r.workerId)&&DATE.test(r.start||'')&&DATE.test(r.end||'')&&r.start<=r.end&&STATUS[r.status])
        .map(r=>({id:String(r.id||uid()),workerId:r.workerId,start:r.start,end:r.end,days:workdays(r.start,r.end).length,
          status:r.status,createdAt:r.createdAt||new Date(now).toISOString(),decidedAt:r.decidedAt||null,seen:!!r.seen}));
      db.active=null;db.activeAt=0;db.queue=[];
      const keep=db.sessions[tok];db.sessions={};if(keep&&(!keep.w||ids.has(keep.w)))db.sessions[tok]=keep;
      log(db,now,an,'Restauró una copia de los datos');
      return done();
    }
  }
  return E(400,'action','Acción desconocida.');
}

/* ---------- punto de entrada ----------
   store: {get():db|null, set(db), lock():token, unlock(token)}
   req:   {method, body, ip, session}   → respuesta {status, body, setSession?}  (setSession '' = cerrar sesión) */
async function tx(store,tok,now,fn){
  const l=await store.lock();
  try{
    const db=fix((await store.get())||seed());
    const before=JSON.stringify([db.workers,db.requests]);
    const r=fn(db);
    if(JSON.stringify([db.workers,db.requests])!==before){   // cambió algo que vale la pena respaldar
      if(!db.bk.changes)db.bk.since=now;
      db.bk.changes++;
    }
    await store.set(db);
    const t=r.setSession!==undefined?r.setSession:tok;
    const s=t&&getSession(db,t,now);
    if(s)r.body.state=publicState(db,s,now);
    return r;
  }finally{await store.unlock(l)}
}
const noAuth=()=>({status:401,body:{ok:false,code:'auth',error:'Ingresa con tu nombre y PIN.'}});
async function handle(store,req,env){
  env=env||{};const now=Date.now(),tok=req.session||null,ip=String(req.ip||'?');
  if(req.method==='GET'){
    const db=await store.get();
    if(db){
      fix(db);
      const s=getSession(db,tok,now);
      if(!s)return noAuth();
      if(!isStale(db,now))return {status:200,body:{ok:true,state:publicState(db,s,now)}};
    }
    return tx(store,tok,now,db=>{        // primera vez crea la base de datos; si no, libera un turno abandonado
      releaseStale(db,now);
      return getSession(db,tok,now)?{status:200,body:{ok:true}}:noAuth();
    });
  }
  const b=req.body&&typeof req.body==='object'?req.body:{};
  return tx(store,tok,now,db=>{
    clean(db,now);releaseStale(db,now);
    return act(db,b,env,now,ip,tok);
  });
}

return {AV,defaultAv,mailHtml,digestMail,AREAS,PALETTE,EMOJIS,HOLIDAYS,ADMINS,STATUS,RANGE_START,RANGE_END,TURN_MS,SESSION_MS,ADMIN_MS,
  pad,key,parse,fmt,addDays,isWeekend,isWorkday,eachDay,workdays,today,byStart,isOpen,validPin,
  seed,handle,backupStatus:(db,now)=>backupInfo(fix(db),now||Date.now())};
});
