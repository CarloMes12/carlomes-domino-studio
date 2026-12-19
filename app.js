'use strict';
const $=id=>document.getElementById(id),P=window.DominoPlanner,SERVICE='3de10001-61ac-4f16-8732-ccad10260001',RX='3de10002-61ac-4f16-8732-ccad10260001',TX='3de10003-61ac-4f16-8732-ccad10260001';
const CAP=133,storeKey='carloMes.domino.draft.v1',runKey='carloMes.domino.run.v1';
const fields=[
 ['Motore principale','speed','Velocità PWM',120,50,255,1],['Motore principale','smartSpeed','Velocità intelligente',1,0,1,1,'bool'],['Motore principale','curveSlow','Rallentamento massimo curve (%)',15,0,40,1],['Motore principale','motorInvert','Polarità motore (calibrazione)',0,0,1,1,'bool'],['Motore principale','ramp','Accelerazione (ms)',0,0,1000,10],['Motore principale','brake','Frenata (ms)',0,0,250,10],['Motore principale','post','Dopo scatto (ms)',300,30,1000,10],
 ['Sterzo','center','Centro servo (°)',90,45,135,1],['Sterzo','left','Escursione sinistra (°)',40,5,60,1],['Sterzo','right','Escursione destra (°)',40,5,60,1],['Sterzo','steerInvert','Inverti sterzo',0,0,1,1,'bool'],['Sterzo','settle','Attesa sterzo (ms)',180,0,1000,10],['Sterzo','trim','Correzione traiettoria (%)',0,-15,15,.5],
 ['Carosello','neutral','Servo neutro',91,80,100,1],['Carosello','spin','Rotazione servo',105,65,125,1],['Carosello','bump','Riallineamento inverso',78,65,125,1],['Carosello','bumpMs','Durata inversione (ms)',170,0,500,10],['Carosello','bumpWait','Pausa inversione (ms)',100,0,500,10],
 ['Microswitch e sicurezza','debounce','Antirimbalzo (ms)',15,3,80,1],['Microswitch e sicurezza','polE','Espulsore: attivo HIGH',0,0,1,1,'bool'],['Microswitch e sicurezza','polC','Carosello: attivo HIGH',0,0,1,1,'bool'],['Microswitch e sicurezza','cycleMax','Timeout ciclo (ms)',15000,1000,15000,100],['Microswitch e sicurezza','indexMax','Timeout carosello (ms)',5000,1000,15000,100],['Microswitch e sicurezza','watchdog','Timeout BLE (ms)',1800,800,4000,100],
 ['Geometria e calibrazione','spacing','Distanza fra domino (cm)',3,.5,20,.1],['Geometria e calibrazione','wheelbase','Interasse (cm)',20,5,100,.1],['Geometria e calibrazione','width','Larghezza robot (cm)',20,5,100,.1],['Geometria e calibrazione','length','Lunghezza robot (cm)',32,10,150,.1],['Geometria e calibrazione','radiusL','Raggio minimo sinistro (cm)',40,5,500,.1],['Geometria e calibrazione','radiusR','Raggio minimo destro (cm)',40,5,500,.1],['Geometria e calibrazione','offset','Centro corpo davanti all’uscita (cm)',16,-60,60,.1]
];
const defaults=Object.fromEntries(fields.map(f=>[f[1],f[3]]));
let demo=false,virtual=null,virtualTimer=null;
let cfg={...defaults},cfgIncoming={},device=null,rx=null,tx=null,connected=false,connecting=false,heartbeat=null,writeChain=Promise.resolve(),pending=null,recv='',lastStatusAt=0,stale=false;
let status={state:'offline',stock:-1,col:1,total:0,job:0,done:0,target:0,home:0,e:0,c:0,mode:0,fault:'-'};
let page='home',toastTimer=0,modalResolve=null,modalKind='',emptyShown=false,lastFault='',configBusy=false;
let name='Nuovo percorso',points=[],area=[300,200],history=[],future=[],scaleBase=null,plan=P.plan([],cfg,area),drawing=false,layout=null,simPos=-1,simTimer=null,run=null;
let calibrationRun=null;
let rotation=0,configReady=false,modernFirmware=false,usage=null;
let soundEnabled=readStorage('carloMes.domino.sound')!==false,audio=null,wasEmpty=false;
const optionalKeys=['smartSpeed','curveSlow'];
function unlockAudio(){
 if(!soundEnabled)return;
 try{const Audio=window.AudioContext||window.webkitAudioContext;if(!Audio)return;if(!audio)audio=new Audio();if(audio.state==='suspended')audio.resume().catch(()=>{});}catch{}
}
document.addEventListener('pointerdown',unlockAudio,{passive:true});
document.addEventListener('keydown',unlockAudio);
function playSound(kind){
 if(!soundEnabled||!audio||audio.state!=='running')return;
 try{const notes=kind==='done'?[523,659,784]:kind==='empty'?[440,330,440]:[220,165,220];
 notes.forEach((f,i)=>{const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+i*.22;o.frequency.value=f;o.type='sine';g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.14,t+.025);g.gain.exponentialRampToValueAtTime(.001,t+.19);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.21)})}catch{}
}
$('soundEnabled').checked=soundEnabled;
$('soundEnabled').onchange=()=>{soundEnabled=$('soundEnabled').checked;saveStorage('carloMes.domino.sound',soundEnabled);if(soundEnabled){unlockAudio();setTimeout(()=>playSound('done'),120)}};
$('testSound').onclick=()=>{if(!soundEnabled){toast('Attiva prima gli avvisi sonori.');return}unlockAudio();setTimeout(()=>playSound('done'),120)};
function durationText(ms){if(!Number.isFinite(ms))return '—';const sec=Math.max(0,Math.round(ms/1000)),h=Math.floor(sec/3600),m=Math.floor(sec%3600/60);return (h?h+' h ':'')+(m?m+' min ':'')+(h?'':sec%60+' s')||'0 s'}
function updateStats(){
 $('statsDescription').textContent=demo?'Contatori della sessione virtuale. Nessun dato scritto nell’ESP32.':'Totali conservati nella memoria del robot, anche cambiando telefono.';
 $('statsBadge').textContent=usage?(demo?'Demo':'Memoria ESP32'):(connected&&!connecting&&!modernFirmware?'Aggiorna firmware':'In attesa');
 $('statCycles').textContent=usage?usage.cycles.toLocaleString('it-IT'):'—';
 $('statDistance').textContent=usage?(usage.distanceMm/1000).toLocaleString('it-IT',{maximumFractionDigits:2})+' m':'—';
 $('statReloads').textContent=usage?usage.reloads.toLocaleString('it-IT'):'—';
 $('statTime').textContent=usage?durationText(usage.activeMs):'—';
}
function creationKey(){return 'carloMes.domino.creations.v1'+(demo?'.demo':'')}
function getCreations(){const rows=readStorage(creationKey());return Array.isArray(rows)?rows:[]}
function saveCreation(r){
 const row={project:r.project,date:new Date().toISOString(),cycles:r.total,duration:Math.max(0,Date.now()-r.started)};
 const rows=[row,...getCreations()].slice(0,20);
 try{localStorage.setItem(creationKey(),JSON.stringify(rows));}catch{toast('Spazio di archiviazione esaurito: salva il disegno in TXT.')}
}
function buildCreations(){
 const rows=getCreations();$('creationGrid').replaceChildren();$('historyEmpty').classList.toggle('hidden',rows.length>0);$('clearCreations').disabled=!rows.length;
 $('historyDescription').textContent=demo?'Archivio delle prove virtuali, separato dalle creazioni reali.':'Gli ultimi 20 percorsi completati sono salvati in questo browser. Riaprili o esportali in TXT.';
 for(const r of rows){
  if(!r.project||!Array.isArray(r.project.points)||r.project.points.length<2)continue;
  const b=document.createElement('button');b.className='gallery-card';
  const canvas=document.createElement('canvas');canvas.width=300;canvas.height=210;drawMini(canvas,r.project.points);
  const title=document.createElement('b');title.textContent=r.project.name;
  const detail=document.createElement('small');detail.textContent=new Date(r.date).toLocaleDateString('it-IT')+' · '+r.cycles+' domino · '+durationText(r.duration);
  b.append(canvas,title,detail);b.onclick=()=>{setProject(r.project);dirtyDraft()};$('creationGrid').append(b);
 }
}
$('clearCreations').onclick=async()=>{if(await modal('Cancellare l’archivio?','I percorsi di questo archivio saranno eliminati dal browser. I file TXT già scaricati e le statistiche del robot restano invariati.',{ok:'Cancella archivio',cancel:'Annulla',style:'warn'})){saveStorage(creationKey(),null);buildCreations()}};

let manualDriving=false,manualStarting=false,manualStopping=false,manualAngle=0,steerInput=null,manualExitTarget=null,leavingManual=false;
const DEMO_CYCLE_MS=7000,DEMO_INDEX_MS=2000;
function readStorage(k){try{return JSON.parse(localStorage.getItem(k)||'null')}catch{return null}}
function saveStorage(k,v){try{if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,JSON.stringify(v));}catch{/* storage may be unavailable */}}
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500)}
function closeModal(value){if($('modal').open)$('modal').close();const r=modalResolve;modalResolve=null;modalKind='';if(r)r(value)}
function modal(title,body,options={}){
 if(modalResolve)closeModal(false);
 $('modalTitle').textContent=title;$('modalBody').textContent=body;$('modalIcon').textContent=options.icon||'i';$('modalIcon').className='modal-icon '+(options.style||'');
 $('modalOk').textContent=options.ok||'OK';$('modalCancel').textContent=options.cancel||'Chiudi';$('modalCancel').classList.toggle('hidden',options.cancel===false);
 $('modalExtra').replaceChildren();if(options.input){let input=document.createElement('input');input.type='text';input.id='modalInput';input.maxLength=100;input.value=options.input;$('modalExtra').append(input)}
 modalKind=options.kind||'';$('modal').showModal();return new Promise(resolve=>{modalResolve=resolve})
}
$('modalOk').onclick=()=>closeModal($('modalInput')?$('modalInput').value:true);$('modalCancel').onclick=()=>closeModal(false);
$('modal').addEventListener('cancel',e=>{e.preventDefault();closeModal(false)});
const infos={
 firmware:['Come installare il firmware','Scarica il file .ino sul PC, aprilo in Arduino IDE e seleziona ESP32 Dev Module. Installa il pacchetto esp32 di Espressif Systems. Non servono librerie esterne. Non collegare i servo ai 3,3 V; consulta il README prima di alimentare tutto.'],
 draw:['Disegna un percorso continuo','Il primo punto è la partenza; la freccia verde indica l’orientamento del robot. Disegna un unico tratto o continua dall’ultimo punto. Il tuo tratto resta invariato. Se una curva è troppo stretta, usa Adatta al robot per proporre un disegno con curve più dolci. Puoi annullare la modifica. Traiettoria robot mostra la stima fisica. Annulla e ripristina le modifiche con le frecce.'],
 scale:['Dimensioni reali','Le dimensioni sono in centimetri. Cambia l’area disponibile per la griglia, oppure usa Scala per ingrandire/ridurre il disegno. Adatta all’area lo centra mantenendo le proporzioni.'],
 estimate:['Stima e precisione','La simulazione usa distanza per ciclo e raggi di curvatura calibrati. Non misura la posizione reale né rileva ostacoli. Verifica fisicamente che la superficie sia libera e lascia spazio attorno all’intero percorso.'],
 manual:['Guida dal vivo','Tocca Avanti una volta: il robot continua ad avanzare anche quando sollevi il dito. Tieni premuto Sinistra o Destra per sterzare; al rilascio torna dritto. STOP ferma subito la macchina. Tocca Avanti per riprendere il ciclo sospeso. Non è prevista alcuna retromarcia.'],
 setup:['Primo avvio','Rimuovi il carosello PRIMA dell’allineamento dell’espulsore. Verifica gli switch, poi prova il carosello vuoto. Carica 19 domino in ognuna delle 7 colonne, senza spostare la posizione allineata. Conferma la ricarica. Se spegni la macchina, riallinea e ricarica prima di ripartire.'],
 measurement:['Misurare la traiettoria','Per la linea misura da centro a centro la distanza fra primo e decimo domino: il sito la divide per nove. Nelle curve misura il raggio della traiettoria (dal centro del cerchio al centro delle tessere). I valori vengono proposti nei campi di configurazione; premi Salva nell’ESP32 per conservarli.'],
 diag:['Diagnostica','Gli stati dei due microswitch sono letti dall’ESP32 (attivo/inattivo, con antirimbalzo). Testa con motore fermo premendo a mano ogni switch, senza avvicinare le dita alle parti mobili. Stop mette in pausa; Annulla può richiedere un nuovo allineamento.']
};
document.querySelectorAll('[data-info]').forEach(b=>b.onclick=()=>modal(...infos[b.dataset.info],{cancel:false}));
function nav(to,allowManualExit=false){
 if(!document.getElementById(to)?.classList.contains('page'))to='home';
 if(!connected||connecting){to='home';}
 else if(to==='home')to='dashboard';
 if(!connected){page='home';document.querySelectorAll('.page').forEach(p=>p.classList.toggle('hidden',p.id!=='home'));historyReplace('home');window.scrollTo(0,0);return}

 if(run&&to!=='editor'&&page==='editor'){historyReplace(page);toast('Metti fine al percorso prima di cambiare pagina.');return}
 if(calibrationRun&&to!=='settings'){historyReplace(page);toast('Completa o annulla la calibrazione prima di cambiare pagina.');return}
 if(page==='live'&&to!=='live'&&connected&&!allowManualExit&&(manualDriving||manualStarting||manualStopping||status.mode===2&&['run','index','paused'].includes(status.state))){historyReplace(page);leaveManual(to);return}
 page=to;document.querySelectorAll('.page').forEach(p=>p.classList.toggle('hidden',p.id!==to));if(location.hash!=='#'+to)historyReplace(to);
 if(to==='editor'){requestAnimationFrame(()=>{sizeBoard();renderBoard()});updateEditor()}
 if(to==='gallery')buildGallery();
 if(to==='creations')buildCreations();
 if(to==='statistics'){updateStats();if(modernFirmware&&!demo)send('STATS').catch(()=>{})}
 if(to==='designer')$('restoreDraft').classList.toggle('hidden',!readStorage(draftKey())&&(demo||!readStorage(runKey)));
 if(to==='live'){drawStock();refresh()}window.scrollTo({top:0,behavior:'instant'});
}
function historyReplace(to){window.history.replaceState(null,'','#'+to)}
document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>nav(b.dataset.go));$('gear').onclick=()=>nav('settings');
window.addEventListener('hashchange',()=>nav(location.hash.slice(1)||'home'));
function showConn(){
 $('sessionActions').classList.toggle('hidden',!connected||connecting);
 $('exitDemo').classList.toggle('hidden',!demo);
 $('demoBanner').classList.toggle('hidden',!demo);
 $('connection').classList.toggle('demo',demo);
 $('connectionText').textContent=demo?'Dimostrazione':connecting?'Connessione…':connected?(stale?'Verifica link…':'Robot connesso'):'Non connesso';
 $('connection').classList.toggle('connected',connected&&!demo&&!stale);$('connect').textContent=connecting?'Connessione…':'⌁  Connetti robot';$('connect').disabled=connecting;
 $('enterDemo').disabled=connecting;
 $('compat').textContent=navigator.bluetooth?'Bluetooth diretto · Nessuna configurazione Wi-Fi':'Web Bluetooth non disponibile in questo browser. Prova la modalità dimostrativa.';
 $('settingsDescription').textContent=demo?'Le modifiche valgono soltanto per il robot virtuale. Nessuna impostazione viene inviata all’ESP32.':'Le impostazioni salvate rimangono nella memoria dell’ESP32.';
 $('saveConfig').textContent=demo?'Salva nella demo':'Salva nell’ESP32';
 $('configHelp').textContent=demo?'Prova le impostazioni sul robot virtuale. I valori salvati valgono solo fino all’uscita dalla dimostrazione.':'Modifica i valori a robot fermo. Applica per prova invia i valori senza salvarli; Salva nell’ESP32 li conserva anche dopo lo spegnimento.';
 refresh();
}
function resetSession(){
 if(pending){clearTimeout(pending.timer);pending.reject(Error('Sessione terminata'));pending=null}
 clearInterval(virtualTimer);virtualTimer=null;virtual=null;manualDriving=false;manualStarting=false;manualStopping=false;manualAngle=0;steerInput=null;manualExitTarget=null;leavingManual=false;drawSteer();calibrationRun=null;
 simStop();run=null;drawing=false;rotation=0;configReady=false;modernFirmware=false;usage=null;wasEmpty=false;updateStats();points=[];history=[];future=[];scaleBase=null;name='Nuovo percorso';area=[300,200];cfg={...defaults};fillConfig();$('cfgStatus').textContent='Valori iniziali';$('calState').textContent='Pronta';$('areaW').value=300;$('areaH').value=200;$('scale').value=100;$('scaleLabel').textContent='100%';$('showPlan').checked=false;
 status={state:'offline',stock:-1,col:1,total:0,job:0,done:0,target:0,home:0,e:0,c:0,mode:0,fault:'-'};emptyShown=false;lastFault='';configBusy=false;stale=false;replan();
}
function enterDemo(){
 if(connected||connecting)return;
 resetSession();demo=true;connected=true;configReady=true;modernFirmware=true;
 usage={cycles:0,distanceMm:0,reloads:0,activeMs:0,cycleMs:DEMO_CYCLE_MS,indexMs:DEMO_INDEX_MS};
 unlockAudio();virtual={...status,state:'idle',stock:CAP,home:1,config:{...defaults},saved:{...defaults},elapsed:0,lastTick:performance.now(),resumeState:'run',angle:0,manualFinish:false};
 virtualTimer=setInterval(virtualTick,100);
 virtualStatus();showConn();nav('dashboard');toast('Dimostrazione attiva · circa 7 secondi per domino');
}
function setVirtualState(state,reset=true){
 const v=virtual;v.state=state;v.lastTick=performance.now();if(reset)v.elapsed=0;
}
function virtualTick(){
 if(!demo||!virtual)return;
 const v=virtual,now=performance.now(),dt=Math.max(0,now-v.lastTick);v.lastTick=now;
 if(document.hidden||!['run','index'].includes(v.state))return;
 v.elapsed+=Math.min(dt,250);
 if(v.state==='index'){
  if(v.elapsed<DEMO_INDEX_MS)return;
  usage.activeMs+=DEMO_INDEX_MS;v.c=0;v.col=v.col%7+1;
  if(v.mode===6||v.mode===1&&v.done>=v.target||v.mode===2&&v.manualFinish){v.mode=0;setVirtualState('idle')}
  else setVirtualState('run');
 }else{
  if(v.elapsed<DEMO_CYCLE_MS)return;
  if(v.stock<=0){setVirtualState('empty');virtualStatus();return}
  v.stock--;v.total++;v.done++;usage.cycles++;usage.distanceMm+=Math.round(cfg.spacing*10);usage.activeMs+=DEMO_CYCLE_MS;v.e=1-v.e;
  if(!v.stock)setVirtualState('empty');
  else if((CAP-v.stock)%19===0){v.c=1;setVirtualState('index')}
  else if(v.mode===1&&v.done>=v.target||v.mode===2&&v.manualFinish){v.mode=0;setVirtualState('idle')}
  else setVirtualState('run');
 }
 updateStats();virtualStatus();
}
function exitDemo(){
 if(!demo)return;
 connected=false;demo=false;if(modalResolve)closeModal(false);resetSession();showConn();nav('home');
}
function virtualStatus(){
 if(!demo||!virtual)return;
 const v=virtual;handleLine('S '+[v.state,v.stock,v.col,v.total,v.job,v.done,v.target,v.home,v.e,v.c,v.mode,'-'].join(' '));
}
function demoSend(line){
 if(!demo||!virtual)return Promise.reject(Error('Dimostrazione terminata'));
 const v=virtual,[cmd,a,b,c]=line.split(' ');let ack=cmd;
 switch(cmd){
  case 'PING':return Promise.resolve();
  case 'STATUS':virtualStatus();return Promise.resolve();
  case 'GET':Object.entries(v.config).forEach(([key,val])=>handleLine('C '+key+' '+val));ack='CONFIG';break;
  case 'SET':v.config[a]=Number(b);ack='SET '+a;break;
  case 'SAVE':v.saved={...v.config};break;
  case 'LOAD':v.config={...v.saved};break;
  case 'DEFAULT':v.config={...defaults};break;
  case 'RUN':v.job=Number(a);v.target=Number(c);v.done=0;v.mode=1;v.angle=Number(b);setVirtualState('run');break;
  case 'MAN':
   if(v.stock<=0||v.mode!==2&&v.state!=='idle')return Promise.reject(Error('Robot non pronto'));
   v.angle=Number(a);v.manualFinish=false;
   if(v.mode===2&&v.state==='paused')setVirtualState(v.resumeState,false);
   else if(v.state==='idle'){v.job=0;v.done=0;v.target=0;v.mode=2;setVirtualState('run')}
   break;
  case 'STEER':v.angle=Number(a);break;
  case 'PAUSE':
   if(['run','index'].includes(v.state)){v.resumeState=v.state;setVirtualState('paused',false)}
   if(v.mode===2)v.angle=0;
   break;
  case 'RESUME':if(v.state==='paused')setVirtualState(v.resumeState,false);break;
  case 'CANCEL':setVirtualState('idle');v.mode=0;break;
  case 'ENDMAN':
   if(v.mode===2){v.manualFinish=true;if(v.state==='paused')setVirtualState(v.resumeState,false)}
   break;
  case 'FULL':
   if(v.stock<CAP){usage.reloads++;updateStats()}
   if(v.state==='empty'){v.stock=CAP;if(v.mode!==1||v.done>=v.target)v.mode=6;setVirtualState('index')}
   else {v.stock=CAP;v.col=1;v.mode=0;setVirtualState('idle')}
   break;
  case 'HOME':v.home=1;setVirtualState('idle');v.stock=-1;break;
  case 'INDEX':v.col=v.col%7+1;v.c=1-v.c;v.stock=-1;break;
  case 'REVERSE':return Promise.reject(Error('Retromarcia non consentita'));

 }
 handleLine('A '+ack);virtualStatus();return Promise.resolve();
}
$('enterDemo').onclick=enterDemo;$('exitDemo').onclick=exitDemo;
async function connect(){
 unlockAudio();
 if(demo)return;
 if(connected){if(await modal('Disconnettere il robot?','La macchina verrà fermata e il percorso rimarrà in pausa, se possibile.',{ok:'Disconnetti',cancel:'Resta connesso',icon:'⌁'})){try{await send('PAUSE')}catch{}device?.gatt?.disconnect()}return}
 if(connecting)return;
 if(!navigator.bluetooth){await modal('Browser non compatibile','Usa Chrome su Android o un browser desktop compatibile con Web Bluetooth, su HTTPS. Su iPhone/iPad il normale Chrome non offre necessariamente Web Bluetooth.',{cancel:false,icon:'!'});return}
 connecting=true;showConn();
 try{
  device=await navigator.bluetooth.requestDevice({filters:[{services:[SERVICE]}]});
  device.addEventListener('gattserverdisconnected',disconnected);
  const gatt=await device.gatt.connect(),svc=await gatt.getPrimaryService(SERVICE);
  rx=await svc.getCharacteristic(RX);tx=await svc.getCharacteristic(TX);
  recv='';tx.addEventListener('characteristicvaluechanged',onNotification);await tx.startNotifications();
  connected=true;stale=false;lastStatusAt=Date.now();lastFault='';emptyShown=false;writeChain=Promise.resolve();
  await send('PING');await send('STATUS');heartbeat=setInterval(()=>{if(!connected)return;if(Date.now()-lastStatusAt>Math.max(3000,cfg.watchdog+800)){if(!stale){stale=true;manualDriving=false;manualStarting=false;manualExitTarget=null;clearSteer(false);send('PAUSE').catch(()=>{});showConn()}return}if(!document.hidden&&!stale)send('PING').catch(()=>{});},400);
  try{await getConfig();if(modernFirmware)await send('STATS')}catch(e){toast('Configurazione non letta: '+e.message)}
  connecting=false;showConn();toast('Robot collegato via Bluetooth');nav('dashboard');
 }catch(e){if(device?.gatt?.connected)device.gatt.disconnect();disconnected();if(e.name!=='NotFoundError')toast('Connessione non riuscita: '+e.message)}
 finally{connecting=false;showConn()}
}
function disconnected(){
 if(demo)return;
 if(modalResolve)closeModal(false);
 clearInterval(heartbeat);heartbeat=null;connected=false;stale=false;manualDriving=false;rx=null;tx=null;recv='';
 if(pending){clearTimeout(pending.timer);pending.reject(Error('Bluetooth disconnesso'));pending=null}
 if(run){run.hold=true;run.recover=true;run.refilling=false;run.resuming=false;persistRun();}
 if(calibrationRun){calibrationRun=null;$('calState').textContent='Test interrotto'}
 resetSession();showConn();nav('home');if(!connecting)toast('Bluetooth disconnesso. Il robot si arresta.');
}
$('connect').onclick=connect;$('connection').onclick=connect;
const enc=new TextEncoder(),dec=new TextDecoder();
function send(line){
 if(demo)return demoSend(line);
 if(!connected||!rx)return Promise.reject(Error('Robot non connesso'));
 const char=rx,bytes=enc.encode(line+'\n');
 const work=async()=>{if(!connected||char!==rx)throw Error('Bluetooth disconnesso');for(let i=0;i<bytes.length;i+=18)await (char.writeValueWithResponse?char.writeValueWithResponse(bytes.slice(i,i+18)):char.writeValue(bytes.slice(i,i+18)));};
 const p=writeChain.then(work,work);writeChain=p.catch(()=>{});return p;
}
async function request(line,expected,timeout=5000){
 if(pending)throw Error('Operazione in corso');
 const answer=new Promise((resolve,reject)=>{pending={expected,resolve,reject,timer:setTimeout(()=>{pending=null;reject(Error('Nessuna risposta dal robot'))},timeout)}});
 try{await send(line)}catch(e){if(pending){clearTimeout(pending.timer);pending.reject(e);pending=null}}
 return answer;
}
function onNotification(event){
 recv+=dec.decode(event.target.value,{stream:true});
 if(recv.length>4096)recv='';
 const lines=recv.split('\n');recv=lines.pop();
 for(const line of lines){if(line)handleLine(line.trim())}
}
function handleLine(line){
 if(line.startsWith('A ')){
  if(pending&&line.slice(2)===pending.expected){clearTimeout(pending.timer);const a=pending;pending=null;a.resolve(line)}
 }else if(line.startsWith('E ')){
  const e=errorLabel(line.slice(2));
  if(pending){clearTimeout(pending.timer);const a=pending;pending=null;a.reject(Error(e))}else toast(e);
 }else if(line.startsWith('C ')){
  const [,k,v]=line.split(' ');if(k in defaults&&Number.isFinite(Number(v)))cfgIncoming[k]=Number(v);
 }else if(line.startsWith('T ')){
  const a=line.slice(2).split(' ').map(Number);if(a.length!==6||a.some(n=>!Number.isFinite(n)||n<0))return;
  usage={cycles:a[0],distanceMm:a[1],reloads:a[2],activeMs:a[3],cycleMs:a[4],indexMs:a[5]};updateStats();updateEditor();
 }else if(line.startsWith('S ')){
  const a=line.split(' ');if(a.length!==13)return;
  const nums=a.slice(2,12).map(Number);if(nums.some(n=>!Number.isFinite(n)))return;
  status={state:a[1],stock:nums[0],col:nums[1],total:nums[2],job:nums[3],done:nums[4],target:nums[5],home:nums[6],e:nums[7],c:nums[8],mode:nums[9],fault:a[12]};
  if(status.state==='empty'&&!wasEmpty&&!(run&&status.job===run.job&&run.before+status.done>=run.total))playSound('empty');wasEmpty=status.state==='empty';
  lastStatusAt=Date.now();if(stale){stale=false;showConn()}
  if(status.mode===2&&['run','index'].includes(status.state)){if(!manualStopping&&!document.hidden)manualDriving=true;}
  else if(!manualStarting||['paused','empty','fault'].includes(status.state)){manualDriving=false;manualStopping=false;clearSteer(false)}
  if(manualExitTarget&&['idle','empty','fault'].includes(status.state)){
   const to=manualExitTarget;manualExitTarget=null;leavingManual=false;
   if(status.state!=='fault')nav(to,true);else toast('Riallinea il robot prima di continuare.');
  }
  processRun();processCalibration();refresh();maybeRefill();
  if(status.state==='fault'&&lastFault!==status.fault){lastFault=status.fault;playSound('fault');toast(errorLabel(status.fault))}
  else if(status.state!=='fault')lastFault='';
 }
}
function errorLabel(code){return ({EJECTOR_TIMEOUT:'Espulsore: microswitch non rilevato. Verifica meccanica e cablaggio.',EJECTOR_STUCK:'Espulsore: switch ancora attivo dopo il ciclo. Verifica i 300 ms e la meccanica.',CAROUSEL_TIMEOUT:'Carosello: finecorsa non rilevato. Verifica meccanica e cablaggio.',REALIGN:'Posizione non certa. Riallinea espulsore e ricarica il carosello.',NOT_READY:'Il robot non è pronto: esegui il primo avvio nelle impostazioni.',ALIGN_REQUIRED:'Allinea prima il meccanismo.',CONFIG_LIMITS:'Controlla centro, limiti dello sterzo e direzioni del servo carosello.',BUSY:'Robot occupato. Ferma il movimento.',NOT_PAUSED:'Il robot non è in pausa.',VALUE:'Valore fuori intervallo.',BUSY_OR_PARAM:'Robot occupato o parametro non valido.',NO_REVERSE:'La retromarcia non è consentita.'})[code]||('Robot: '+code)}
async function action(line,success){if(!connected||stale){toast('Connetti il robot prima di continuare.');return false}try{await request(line,line.split(' ')[0]);if(success)toast(success);return true}catch(e){toast(e.message);return false}}
async function getConfig(){
 cfgIncoming={};await request('GET','CONFIG',9000);
 if(!fields.every(f=>optionalKeys.includes(f[1])||f[1] in cfgIncoming))throw Error('Configurazione incompleta');
 modernFirmware=optionalKeys.every(k=>k in cfgIncoming);configReady=true;cfg={...defaults,...cfgIncoming};if(!modernFirmware)cfg.smartSpeed=0;updateStats();fillConfig();replan();$('cfgStatus').textContent=demo?'Valori dimostrativi':'Letti dal robot';return cfg;
}
function refresh(){
 const ready=connected&&!stale&&configReady&&status.home===1&&status.stock>=0;
 $('liveStatus').textContent=connected?stateLabel(status.state):'Non connesso';
 $('columnLabel').textContent=status.stock>=0?'Colonna '+status.col+' / 7':'7 colonne';
 $('stockLive').textContent=connected&&status.stock>=0?status.stock:'—';$('totalLive').textContent=connected?status.total:'—';
 $('swE').textContent=connected?(status.e?'● Attivo':'○ Inattivo'):'—';$('swC').textContent=connected?(status.c?'● Attivo':'○ Inattivo'):'—';
 $('diagState').textContent=connected?stateLabel(status.state):'—';$('diagReady').textContent=ready?'Pronto':'Da allineare';
 $('setupState').textContent=ready?(status.stock===0?'Carosello esaurito, ricarica tutte le colonne.':'Meccanismo allineato. '+status.stock+' domino disponibili.'):'Rimuovi il carosello e allinea l’espulsore prima della posa.';
 const available=connected&&!stale&&!run&&!calibrationRun;
 const idle=['idle','empty','fault'].includes(status.state);
 ['homeTest','indexTest','testLeft','testCenter','testRight'].forEach(id=>$(id).disabled=!(available&&idle));
 $('settingsFull').disabled=$('refillLive').disabled=!(available&&status.home&&['idle','empty'].includes(status.state));
 $('diagPause').disabled=!connected||idle;$('diagResume').disabled=!connected||status.state!=='paused'||!!run||status.mode===2;$('diagCancel').disabled=!connected||idle||!!run;
 $('calLine').disabled=!(available&&ready&&status.state==='idle'&&status.stock>=10);$('calLeft').disabled=$('calRight').disabled=!(available&&ready&&status.state==='idle'&&status.stock>=12);
 const driveActive=manualDriving||manualStarting||status.mode===2&&['run','index'].includes(status.state)&&!manualStopping;
 $('forward').disabled=!(available&&ready&&status.stock>0&&!manualStopping&&!driveActive&&(status.state==='idle'||status.mode===2&&status.state==='paused'));
 $('liveStop').disabled=!connected||(!driveActive&&!manualStopping&&!(status.mode===2&&status.state==='paused')&&idle);
 $('left').disabled=$('right').disabled=!(available&&ready&&driveActive&&!manualStopping&&!manualExitTarget);
 $('drivePad').classList.toggle('is-driving',driveActive&&!manualStopping);
 $('forward').setAttribute('aria-pressed',String(driveActive&&!manualStopping));
 $('liveHint').textContent=demo?'Demo · un domino ogni 7 secondi, cambio colonna di 2 secondi.':status.mode===2&&status.state==='paused'?'Ciclo in pausa. Tocca Avanti per riprendere.':manualExitTarget?'Completamento del ciclo in corso. STOP interrompe subito.':'';
 ['applyConfig','saveConfig','loadConfig','defaultConfig'].forEach(id=>$(id).disabled=!(available&&idle&&!configBusy));
 optionalKeys.forEach(k=>{$('cfg-'+k).disabled=!modernFirmware});drawStock();updateEditor();
}
function stateLabel(s){return({offline:'Non connesso',idle:'Fermo',run:'In movimento',index:'Cambio colonna',paused:'In pausa',empty:'Carosello vuoto',fault:'Riallineamento necessario',test:'Test in corso'})[s]||s}
function snapshot(){return {name,width:area[0],height:area[1],rotation,points:points.map(p=>p.slice())}}
function restore(s){rotation=[0,90,180,270].includes(s.rotation)?s.rotation:0;points=s.points.map(p=>p.slice());name=s.name;area=[s.width,s.height];$('areaW').value=area[0];$('areaH').value=area[1];scaleBase=null;$('scale').value=100;$('scaleLabel').textContent='100%';if(page==='editor')sizeBoard();replan()}
function remember(){history.push(snapshot());if(history.length>50)history.shift();future=[];scaleBase=null}
function draftKey(){return demo?storeKey+'.demo':storeKey}
function dirtyDraft(){saveStorage(draftKey(),points.length>1?snapshot():null)}
function setProject(s){if(!connected||connecting)return;history=[];future=[];simStop();$('showPlan').checked=false;restore(s);nav('editor')}
$('newPath').onclick=()=>setProject({name:'Nuovo percorso',width:300,height:200,points:[]});
$('importPath').onclick=()=>$('pathFile').click();
$('pathFile').onchange=async()=>{const f=$('pathFile').files[0];$('pathFile').value='';if(!f)return;try{if(f.size>1000000)throw Error('File troppo grande');setProject(P.parse(await f.text()));dirtyDraft();toast('Percorso importato')}catch(e){modal('File non valido',e.message,{cancel:false,style:'warn',icon:'!'})}};
$('restoreDraft').onclick=async()=>{
 const saved=demo?null:readStorage(runKey),draft=readStorage(draftKey());
 if(saved?.project&&await modal('Recuperare il percorso interrotto?','Il disegno e la sequenza inviata sono salvati. Per riprendere il movimento serve la stessa sessione ESP32 e devi verificare la posizione fisica del robot.',{ok:'Recupera',cancel:'Solo disegno',icon:'↺'})){
  try{setProject(saved.project);if(!Array.isArray(saved.segments)||!saved.segments.length)throw Error('Sequenza non valida');run={...saved,hold:true,recover:true,sending:false};updateEditor();toast('Percorso recuperato. Connetti il robot e verifica la posizione.');return}catch(e){toast('Ripristino non disponibile')}
 }
 if(draft)setProject(draft);else if(saved?.project)setProject(saved.project);
};
function download(filename,data){const blob=new Blob([JSON.stringify(data,null,2)],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)}
function cleanName(s){return s.replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').trim().slice(0,100)||'Percorso'}
$('savePath').onclick=async()=>{if(points.length<2){toast('Disegna prima un percorso.');return}const label=await modal('Salva la tua creazione','Dai un nome al percorso. Potrai importarlo nuovamente da qualsiasi dispositivo.',{input:name==='Nuovo percorso'?'Il mio percorso':name,ok:'Scarica TXT',cancel:'Annulla',icon:'↓'});if(typeof label!=='string'||!label.trim())return;name=label.trim();download(cleanName(name)+'.txt',{format:'CarloMes-DominoStudio',version:1,name,units:'cm',canvas:{width:area[0],height:area[1]},rotation,startHeading:Math.round(plan.heading*180/Math.PI*100)/100,points:points.map(p=>p.map(x=>Math.round(x*100)/100))});dirtyDraft();updateEditor();toast('Percorso salvato')};
function replan(){if(drawing)return;if(!run&&(simTimer||simPos>=0))simStop();plan=P.plan(points,cfg,area);updateEditor();renderBoard()}
function checks(){
 return [
  [connected&&!stale&&!connecting,demo?'Sessione virtuale':'Bluetooth attivo'],
  [configReady&&status.home===1&&status.state==='idle','Robot allineato e fermo'],
  [plan.steps.length>0&&!plan.invalid&&!plan.blocked,'Percorso compatibile con la calibrazione'],
  [status.stock>0,status.stock>0?status.stock+' domino disponibili':'Carosello da caricare']
 ];
}
function renderChecklist(){
 const el=$('preflight');el.classList.toggle('hidden',!!run);
 el.replaceChildren();
 for(const [ok,label] of checks()){
  const line=document.createElement('div');line.className=ok?'ok':'';
  const marker=document.createElement('span');marker.textContent=ok?'✓':'○';const t=document.createElement('span');t.textContent=label;line.append(marker,t);el.append(line);
 }
}
function updateEditor(){
 $('editorName').textContent=name;$('drawHint').classList.toggle('hidden',points.length>0);
 ['undo','redo','clear','savePath','simBtn','areaW','areaH','scale','fitPath','adaptPath'].forEach(id=>$(id).disabled=!!run);
 $('adaptPath').disabled=!!run||points.length<2;
 for(const b of document.querySelectorAll('[data-rotation]')){b.disabled=!!run||points.length<2;b.setAttribute('aria-pressed',String(Number(b.dataset.rotation)===rotation))}
 $('mirrorPath').disabled=$('reversePath').disabled=!!run||points.length<2;
 $('undo').disabled=!!run||!history.length;$('redo').disabled=!!run||!future.length;
 $('routeLength').textContent=(plan.length/100).toLocaleString('it-IT',{maximumFractionDigits:2})+' m';
 const count=run?run.total:plan.steps.length,stock=connected&&status.stock>=0?status.stock:CAP,remaining=run?Math.max(0,run.total-run.completed):count;
 $('routeCount').textContent=count;$('routeStock').textContent=connected&&status.stock>=0?status.stock:'—';
 $('routeRefills').textContent=Math.max(0,Math.ceil((remaining-stock)/CAP));
 $('routeTime').textContent=count?'≈ '+durationText(P.estimateTime(remaining,stock,usage?.cycleMs,usage?.indexMs)):'—';$('timeLabel').textContent=run?'Tempo residuo stimato · ricariche escluse':'Tempo stimato · ricariche escluse';renderChecklist();
 $('warnings').replaceChildren();for(const warning of plan.warnings){const d=document.createElement('div');d.className='warning';d.textContent='⚠ '+warning;$('warnings').append(d)}
 if(!plan.warnings.length&&count){const d=document.createElement('div');d.className='warning good';d.textContent='✓ Traiettoria stimata pronta';$('warnings').append(d)}
 const done=run?run.completed:0,pct=count?Math.min(100,Math.round(done/count*100)):0;
 $('runBar').style.width=pct+'%';$('runProgress').textContent=done+' / '+count;$('runPercent').textContent=pct+'%';
 $('startPath').disabled=!!run||!checks().every(c=>c[0]);
 $('startPath').classList.toggle('hidden',!!run);
 $('runTitle').textContent=run?(run.hold?'Percorso in pausa':'Creazione in corso'):'Pronto a partire?';
 $('runBadge').textContent=run?(run.hold?'In pausa':stateLabel(status.state)):'In attesa';$('runBadge').className='tag '+(run?(run.hold?'gold':'green'):'');
 $('startPath').textContent=demo?'▶ Avvia prova virtuale':'▶ Avvia percorso';
 $('runHelp').textContent=run?(status.state==='empty'?'Ricarica tutte le colonne del carosello.':run.recover?'Verifica la posizione del robot prima di riprendere.':'Il robot sta seguendo la sequenza di movimenti.'):plan.blocked?'Questo percorso supera i limiti di sterzata. Usa Adatta al robot oppure correggi le curve.':demo?'Avvia una prova virtuale senza inviare comandi Bluetooth.':'Posiziona il robot sulla partenza, orientandolo come la freccia verde.';
 $('pausePath').textContent=run&&status.state==='empty'?'↻ Ricarica':run?.hold?'▶ Riprendi':'Ⅱ Pausa';$('pausePath').disabled=!run||!connected||stale;$('cancelPath').disabled=!run;
 $('board').style.cursor=run?'default':'crosshair';
}
$('undo').onclick=()=>{if(!history.length||run)return;future.push(snapshot());restore(history.pop());dirtyDraft()};
$('redo').onclick=()=>{if(!future.length||run)return;history.push(snapshot());restore(future.pop());dirtyDraft()};
$('clear').onclick=()=>{if(run)return;remember();points=[];rotation=0;replan();saveStorage(draftKey(),null)};
document.querySelectorAll('[data-rotation]').forEach(b=>b.onclick=()=>{
 const next=Number(b.dataset.rotation);if(run||points.length<2||rotation===next)return;
 remember();const result=P.rotatePath(points,area,next-rotation);
 rotation=next;points=result.points;area=result.area;$('areaW').value=area[0];$('areaH').value=area[1];sizeBoard();replan();dirtyDraft();
});
$('mirrorPath').onclick=()=>{if(run||points.length<2)return;remember();points=points.map(([x,y])=>[area[0]-x,y]);replan();dirtyDraft()};
$('reversePath').onclick=()=>{if(run||points.length<2)return;remember();points=points.slice().reverse();replan();dirtyDraft()};
function changeArea(){if(run)return;let w=P.clamp(Number($('areaW').value)||300,50,2000),h=P.clamp(Number($('areaH').value)||200,50,2000);remember();area=[w,h];$('areaW').value=w;$('areaH').value=h;sizeBoard();replan();dirtyDraft()}
$('areaW').onchange=changeArea;$('areaH').onchange=changeArea;
$('scale').onpointerdown=()=>{if(run)return;history.push(snapshot());future=[];scaleBase=points.map(p=>p.slice())};
$('scale').oninput=()=>{if(run)return;if(!scaleBase){history.push(snapshot());future=[];scaleBase=points.map(p=>p.slice());}points=P.resize(scaleBase,Number($('scale').value)/100);$('scaleLabel').textContent=$('scale').value+'%';replan()};
$('scale').onchange=()=>{scaleBase=null;$('scale').value=100;$('scaleLabel').textContent='100%';dirtyDraft()};
$('fitPath').onclick=()=>{if(points.length<2||run)return;remember();simStop();points=P.fit(points,...area,.12);replan();dirtyDraft()};
$('adaptPath').onclick=async()=>{
 if(run||points.length<2)return;
 if(!plan.blocked&&!plan.invalid&&!plan.collision&&!plan.warnings.length&&plan.steps.length){toast('Il percorso è già compatibile con il modello.');return}
 const original=snapshot();
 $('adaptPath').disabled=true;$('adaptPath').textContent='Calcolo…';
 await new Promise(resolve=>setTimeout(resolve,30));
 const candidate=P.adaptDrawing(original.points,cfg,[original.width,original.height]);
 $('adaptPath').disabled=false;$('adaptPath').textContent='Adatta al robot';
 if(!candidate){await modal('Non basta arrotondare le curve','Questo disegno richiede curve o incroci che il robot non può eseguire nello spazio disponibile. Prova a semplificarlo o a ingrandire l’area.',{cancel:false,icon:'!',style:'warn'});return}
 const body='Il sito propone una versione arrotondata e, se necessario, più grande, compatibile con i raggi di sterzata impostati. Area proposta: '+candidate.width+' × '+candidate.height+' cm. Puoi tornare al disegno originale con Annulla.';
 if(!await modal('Adattare il percorso?',body,{ok:'Applica adattamento',cancel:'Mantieni originale',icon:'↗'}))return;
 if(page!=='editor'||run||JSON.stringify(snapshot())!==JSON.stringify(original))return;
 remember();simStop();restore({name:original.name,width:candidate.width,height:candidate.height,rotation:original.rotation,points:candidate.points});sizeBoard();dirtyDraft();toast('Percorso adattato · disegno originale recuperabile con Annulla');
};
$('showPlan').onchange=()=>{if(!$('showPlan').checked&&!run)simStop();renderBoard()};
function sizeBoard(){
 const canvas=$('board'),wr=$('boardWrap'),r=wr.getBoundingClientRect();if(!r.width)return;
 const d=Math.min(devicePixelRatio||1,2),w=r.width,h=r.height;canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
 const s=Math.min((w-26)/area[0],(h-26)/area[1]);layout={w,h,d,s,x:(w-area[0]*s)/2,y:(h-area[1]*s)/2};renderBoard()
}
new ResizeObserver(sizeBoard).observe($('boardWrap'));
function pathLine(ctx,arr,x,y,style,width=2,dash=[]){if(arr.length<2)return;ctx.beginPath();arr.forEach((p,i)=>{const a=x(p),b=y(p);i?ctx.lineTo(a,b):ctx.moveTo(a,b)});ctx.strokeStyle=style;ctx.lineWidth=width;ctx.lineJoin='round';ctx.lineCap='round';ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([])}
function renderBoard(){
 if(!layout||page!=='editor')return;
 const {w,h,d,s,x,y}=layout,ctx=$('board').getContext('2d');ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,w,h);ctx.fillStyle='#0b1421';ctx.fillRect(0,0,w,h);
 ctx.fillStyle='#101e30';ctx.fillRect(x,y,area[0]*s,area[1]*s);
 ctx.strokeStyle='#27394e';ctx.lineWidth=.65;const grid=[5,10,20,50,100,200].find(n=>n*s>=18)||500;$('gridLabel').textContent='Griglia '+grid+' cm';
 ctx.beginPath();for(let i=0;i<=area[0]+.001;i+=grid){ctx.moveTo(x+i*s,y);ctx.lineTo(x+i*s,y+area[1]*s)}for(let i=0;i<=area[1]+.001;i+=grid){ctx.moveTo(x,y+i*s);ctx.lineTo(x+area[0]*s,y+i*s)}ctx.stroke();
 ctx.strokeStyle='#435d7c';ctx.strokeRect(x,y,area[0]*s,area[1]*s);
 // The drawing is never replaced by the robot's estimated movement.
 pathLine(ctx,points,p=>x+p[0]*s,p=>y+p[1]*s,'#80b8ff',3);
 if(!drawing&&!$('showPlan').checked&&plan.desired.length){
  ctx.fillStyle='#b4d7ff';
  for(let i=1;i<plan.desired.length;i++){const a=plan.desired[i-1],p=plan.desired[i],h=Math.atan2(p[1]-a[1],p[0]-a[0]);ctx.save();ctx.translate(x+p[0]*s,y+p[1]*s);ctx.rotate(h);ctx.fillRect(-Math.max(1,s*.28),-Math.max(2,s*1.1),Math.max(2,s*.56),Math.max(4,s*2.2));ctx.restore()}
 }
 if(!drawing&&$('showPlan').checked&&plan.predicted.length){
  const pp=plan.predicted,n=run?run.completed:simPos>=0?simPos:0;
  pathLine(ctx,pp,p=>x+p.x*s,p=>y+p.y*s,'#295992',2);
  for(let i=1;i<pp.length;i++){const p=pp[i];ctx.save();ctx.translate(x+p.x*s,y+p.y*s);ctx.rotate(p.h);ctx.fillStyle=i<=n?'#5cdda4':'#6a9cfa';ctx.fillRect(-Math.max(1.2,s*.32),-Math.max(2.4,s*1.35),Math.max(2.4,s*.64),Math.max(4.8,s*2.7));ctx.restore()}
  const r=pp[Math.min(n,pp.length-1)];if(n>0||run||simPos>=0){ctx.save();ctx.translate(x+r.x*s,y+r.y*s);ctx.rotate(r.h);ctx.fillStyle='#1b65ca';ctx.strokeStyle='#b8dbff';ctx.lineWidth=1.5;const len=Math.max(16,Math.min(45,cfg.length*s)),wid=Math.max(12,Math.min(28,cfg.width*s));ctx.fillRect(-len*.15,-wid/2,len,wid);ctx.strokeRect(-len*.15,-wid/2,len,wid);ctx.fillStyle='white';ctx.beginPath();ctx.moveTo(len*.7,0);ctx.lineTo(len*.44,-4);ctx.lineTo(len*.44,4);ctx.fill();ctx.restore()}
 }
 if(!drawing&&$('showPlan').checked)pathLine(ctx,points,p=>x+p[0]*s,p=>y+p[1]*s,'#d7eaff',2,[5,5]);
 if(points.length){const a=points[0],e=points.at(-1),xx=x+a[0]*s,yy=y+a[1]*s,hg=points.length>1?Math.atan2(points[1][1]-a[1],points[1][0]-a[0]):0;ctx.save();ctx.translate(xx,yy);ctx.rotate(plan.steps.length?plan.heading:hg);ctx.fillStyle='#59daa7';ctx.beginPath();ctx.moveTo(15,0);ctx.lineTo(-7,-8);ctx.lineTo(-4,0);ctx.lineTo(-7,8);ctx.closePath();ctx.fill();ctx.restore();ctx.beginPath();ctx.arc(x+e[0]*s,y+e[1]*s,4.5,0,Math.PI*2);ctx.fillStyle='#ffba72';ctx.fill()}
}
function eventPoint(e){const r=$('board').getBoundingClientRect();return [P.clamp((e.clientX-r.left-layout.x)/layout.s,0,area[0]),P.clamp((e.clientY-r.top-layout.y)/layout.s,0,area[1])]}
$('board').addEventListener('pointerdown',e=>{if(run||!layout||e.button>0)return;e.preventDefault();simStop();const p=eventPoint(e);if(points.length&&P.dist(p,points.at(-1))*layout.s>30){toast('Continua dall’arrivo arancione oppure cancella il percorso.');return}remember();drawing=true;$('board').setPointerCapture(e.pointerId);if(!points.length)points.push(p);$('drawHint').classList.add('hidden');renderBoard()});
$('board').addEventListener('pointermove',e=>{if(!drawing)return;const events=e.getCoalescedEvents?.();for(const ev of events?.length?events:[e]){const pt=eventPoint(ev);if(points.length<12000&&P.dist(pt,points.at(-1))*layout.s>=2)points.push(pt)}renderBoard()});
function finishDraw(){if(!drawing)return;drawing=false;replan();dirtyDraft()}
$('board').addEventListener('pointerup',finishDraw);$('board').addEventListener('pointercancel',finishDraw);
function simStop(){clearInterval(simTimer);simTimer=null;simPos=-1;$('simBtn').textContent='▷ Simula'}
$('simBtn').onclick=()=>{if(run)return;if(plan.blocked){toast('Adatta prima il disegno al robot. Puoi confrontare la stima con Traiettoria robot.');return}if(simTimer){simStop();renderBoard();return}if(!plan.steps.length){toast('Disegna un percorso prima di simulare');return}simPos=0;$('showPlan').checked=true;$('simBtn').textContent='■ Ferma simulazione';const step=Math.max(1,Math.ceil(plan.steps.length/180));simTimer=setInterval(()=>{simPos=Math.min(plan.steps.length,simPos+step);renderBoard();if(simPos>=plan.steps.length){clearInterval(simTimer);simTimer=null;$('simBtn').textContent='▷ Simula';toast('Simulazione completata')}},45)};
function persistRun(){if(demo)return;if(run){const {sending,...r}=run;saveStorage(runKey,r)}else saveStorage(runKey,null)}
function newJobId(){return Math.floor(Math.random()*2000000000)+1}
$('startPath').onclick=async()=>{
 if(run||!checks().every(c=>c[0]))return;unlockAudio();
 const message=demo?'Il percorso sarà eseguito soltanto dal robot virtuale. Nessun dispositivo sarà contattato.': 'Posiziona il robot sul punto verde e orientalo secondo la freccia. Controlla che l’intero spazio sia libero.\n'+plan.steps.length+' domino previsti.'+(plan.warnings.length?'\n\n'+plan.warnings.join('\n'):'');
 const report=checks().map(c=>'✓ '+c[1]).join('\n')+'\nTempo stimato: '+durationText(P.estimateTime(plan.steps.length,status.stock,usage?.cycleMs,usage?.indexMs))+' (senza pause di ricarica).';
 if(!await modal('Pronto a creare?',report+'\n\n'+message,{ok:demo?'Avvia dimostrazione':'Avvia il robot',cancel:'Annulla',icon:'▷',style:plan.warnings.length?'warn':'success'}))return;
 if(run||!checks().every(c=>c[0]))return toast('Robot non pronto.');
 simStop();$('showPlan').checked=true;run={project:snapshot(),segments:plan.segments.map(s=>({...s})),total:plan.steps.length,completed:0,index:0,before:0,job:0,hold:false,recover:false,sending:false,started:Date.now()};persistRun();updateEditor();await nextSegment();
};
async function nextSegment(){
 if(!run||run.hold||run.sending||!connected||stale||status.state!=='idle')return;
 if(run.index>=run.segments.length){finishRun();return}
 run.sending=true;run.job=newJobId();const r=run,segment=r.segments[r.index];persistRun();
 try{await request('RUN '+r.job+' '+segment.angle+' '+segment.count,'RUN');}
 catch(e){if(run===r){r.hold=true;r.recover=true;persistRun();toast(e.message)}}
 finally{if(run===r){r.sending=false;updateEditor()}}
}
function processRun(){
 if(!run||!connected)return;
 const r=run;if(status.state!=='empty')r.refilling=false;if(status.state==='run'||status.state==='index')r.resuming=false;
 if(status.job===r.job&&r.job>0){
  r.completed=Math.min(r.total,r.before+status.done);persistRun();renderBoard();
  if(status.state==='paused'&&!r.resuming||status.state==='empty'&&!r.refilling){r.hold=true;persistRun()}
  if(status.state==='fault'){r.hold=true;r.recover=true;persistRun()}
  const seg=r.segments[r.index];
  if(seg&&status.done>=seg.count&&['idle','empty'].includes(status.state)){
   if(r.index===r.segments.length-1){finishRun();return}
   // Advance only after user-controlled resume/reconnect; never auto-start a stale session.
   if(!r.hold&&!r.recover&&!r.sending&&status.state==='idle'){
    r.before+=seg.count;r.index++;persistRun();nextSegment();
   }
  }
 }else if(status.state==='fault'){r.hold=true;r.recover=true;persistRun()}
}
function finishRun(){
 if(!run)return;const r=run;saveCreation(r);playSound('done');run=null;persistRun();simPos=r.total;updateEditor();renderBoard();
 const duration=Math.max(0,Math.round((Date.now()-r.started)/1000));
 modal(demo?'Dimostrazione completata!':'Missione completata!',demo?'Il robot virtuale ha completato '+r.total+' cicli di posa. Nessun comando è stato inviato alla macchina.':'Il robot ha completato '+r.total+' cicli di posa in '+Math.floor(duration/60)+' min '+duration%60+' s. Rimuovi delicatamente il robot e preparati a dare il via allo spettacolo!',{ok:'Fantastico!',cancel:false,style:'success',icon:'✓'});
}
$('pausePath').onclick=async()=>{
 if(!run||!connected)return;
 const r=run;
 if(!r.hold){r.hold=true;persistRun();await action('PAUSE','Percorso in pausa');updateEditor();return}
 if(status.state==='empty'){maybeRefill(true);return}
 if((r.job!==0&&status.job!==r.job)||!status.home||status.stock<0||status.state==='fault'){toast('Sessione o posizione non certa. Annulla e riallinea il robot.');return}
 if(r.recover&&!await modal('Riprendere il percorso?','Verifica che il robot non sia stato spostato e che il meccanismo sia correttamente allineato.',{ok:'Riprendi',cancel:'Annulla',style:'warn',icon:'!'}))return;
 r.hold=false;r.recover=false;persistRun();
 if(status.state==='paused'){r.resuming=true;if(!await action('RESUME')){r.hold=true;r.resuming=false;}}
 else if(status.state==='idle'&&status.done>=r.segments[r.index]?.count){r.before+=r.segments[r.index].count;r.index++;nextSegment()}
 else if(status.state==='idle'&&r.job===0)nextSegment();
 else if(status.state!=='run'&&status.state!=='index'){r.hold=true;toast('Lo stato del robot non permette la ripresa.')}
 updateEditor();
};
$('cancelPath').onclick=async()=>{
 if(!run)return;
 // Stop immediately, then ask whether to discard the remaining route.
 const r=run;r.hold=true;persistRun();if(connected)await send('PAUSE').catch(()=>{});
 if(!await modal('Annullare il percorso?','Il robot è in pausa. Se annulli a metà di un ciclo, sarà necessario riallinearlo e ricaricarlo prima di una nuova creazione.',{ok:'Annulla percorso',cancel:'Mantieni in pausa',style:'warn',icon:'■'})){updateEditor();return}
 if(connected&&!await action('CANCEL')){updateEditor();return}
 run=null;persistRun();simPos=-1;updateEditor();renderBoard();toast('Percorso annullato');
};
async function maybeRefill(force=false){
 if(status.state!=='empty'){emptyShown=false;return}
 if(!connected||stale||modalResolve||emptyShown&&!force)return;
 emptyShown=true;
 if(await modal('È ora di fare il pieno!','Il robot ha terminato tutti i domino. Ricarica tutte le 7 colonne del carosello: 19 domino ciascuna. Non modificare la posizione del carosello durante la ricarica.'+(run?'\nIl percorso riprenderà dal punto in cui si è fermato.':''),{ok:'Ricarica completata, continua',cancel:'Più tardi',style:'warn',icon:'↻',kind:'refill'})){
  if(run){run.hold=false;run.recover=false;run.refilling=true;persistRun()}
  const ok=await action('FULL','Ricarica confermata');if(run&&!ok){run.refilling=false;run.hold=true;persistRun()}
  updateEditor();
 }
}
async function full(){
 if(status.state==='empty'){maybeRefill(true);return}
 if(!await modal('Carosello completamente carico?','Conferma solo dopo aver verificato l’allineamento della colonna attiva e inserito 19 domino in ciascuna delle 7 colonne.',{ok:'Conferma 133 domino',cancel:'Annulla',icon:'↻'}))return;
 await action('FULL','Carosello pronto');
}
$('refillLive').onclick=full;$('settingsFull').onclick=full;
function drawSteer(){
 $('steerOut').textContent=manualAngle===0?'Dritto':manualAngle<0?'Sinistra':'Destra';
 $('left').setAttribute('aria-pressed',String(manualAngle<0));
 $('right').setAttribute('aria-pressed',String(manualAngle>0));
}
function setSteer(angle,transmit=true){
 if(manualAngle===angle)return;
 manualAngle=angle;drawSteer();
 if(transmit&&connected&&!stale&&!run&&!manualStopping)send('STEER '+angle).catch(e=>{toast(e.message);stopManual()});
}
function clearSteer(transmit=true){steerInput=null;setSteer(0,transmit)}
async function startManual(){
 if($('forward').disabled||page!=='live'||document.hidden)return;
 manualStarting=true;manualDriving=true;manualStopping=false;manualExitTarget=null;clearSteer(false);refresh();
 try{await request('MAN 0','MAN');}
 catch(e){manualDriving=false;toast(e.message);await stopManual();}
 finally{manualStarting=false;refresh()}
}
async function stopManual(){
 manualExitTarget=null;manualDriving=false;manualStopping=true;clearSteer(false);refresh();
 if(!connected){manualStopping=false;return}
 // The stop is queued after any in-flight forward/steer write; never waits for a dialog.
 try{await send('PAUSE');await send('STEER 0');}
 catch(e){stale=true;showConn();toast('Comando STOP non confermato. Spegni il robot se necessario.');if(!demo)device?.gatt?.disconnect();}
 finally{if(!connected||!['run','index'].includes(status.state))manualStopping=false;refresh()}
}
$('forward').onclick=startManual;
$('liveStop').onclick=()=>stopManual();
const pad=$('drivePad');
for(const event of ['contextmenu','selectstart','dragstart'])pad.addEventListener(event,e=>e.preventDefault());
pad.addEventListener('pointerdown',()=>{window.getSelection()?.removeAllRanges()});
for(const [id,angle] of [['left',-100],['right',100]]){
 const b=$(id);
 b.addEventListener('pointerdown',e=>{
  if(b.disabled||e.button!==0)return;e.preventDefault();
  if(steerInput!==null)return;steerInput=e.pointerId;
  try{b.setPointerCapture(e.pointerId)}catch{}
  setSteer(angle);
 });
 const released=e=>{if(steerInput===e.pointerId)clearSteer()};
 b.addEventListener('pointerup',released);b.addEventListener('pointercancel',released);b.addEventListener('lostpointercapture',released);
 b.addEventListener('keydown',e=>{if(![' ','Enter','ArrowLeft','ArrowRight'].includes(e.key)||b.disabled||e.repeat)return;e.preventDefault();if(steerInput===null){steerInput=id;setSteer(angle)}});
 b.addEventListener('keyup',e=>{if(steerInput===id){e.preventDefault();clearSteer()}});
 b.addEventListener('blur',()=>{if(steerInput===id)clearSteer()});
}
window.addEventListener('pointerup',e=>{if(steerInput===e.pointerId)clearSteer()});
window.addEventListener('pointercancel',e=>{if(steerInput===e.pointerId)clearSteer()});
async function leaveManual(to){
 if(leavingManual)return;leavingManual=true;
 await stopManual();
 // Wait for actual state; the transport write alone is not a stop acknowledgement.
 const until=Date.now()+2500;
 while(connected&&['run','index'].includes(status.state)&&Date.now()<until)await new Promise(r=>setTimeout(r,80));
 if(!connected||page!=='live'){leavingManual=false;return}
 if(['run','index'].includes(status.state)){leavingManual=false;toast('Arresto non confermato. Verifica il robot.');return}
 if(status.mode===2&&status.state==='paused'){
  const complete=await modal('Guida in pausa','Il robot è fermo durante un ciclo. Puoi lasciarlo in pausa e riprenderlo da Controllo dal vivo, oppure completare solo il ciclo in corso per liberare il robot per il Designer. Prima di completarlo, verifica che lo spazio sia libero.',{ok:'Completa il ciclo e vai',cancel:'Lascia in pausa',icon:'■',style:'warn'});
  if(!connected||page!=='live'){leavingManual=false;return}
  if(complete){
   manualExitTarget=to;leavingManual=false;
   if(!await action('ENDMAN','Completamento ciclo in corso')){manualExitTarget=null;refresh()}
   return;
  }
 }
 leavingManual=false;nav(to,true);
}
function suspendPage(){
 if(!connected)return;
 if(page==='live'&&(manualDriving||manualStarting||manualExitTarget||status.mode===2)){stopManual()}
 else {if(run){run.hold=true;persistRun()}send('PAUSE').catch(()=>{})}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)suspendPage()});
window.addEventListener('pagehide',()=>{suspendPage();if(run)persistRun()});
window.addEventListener('blur',()=>{if(page==='live'&&(manualDriving||manualStarting||manualExitTarget))stopManual();else clearSteer(false)});
async function unloaded(kind){
 const msg=kind==='HOME'?'Rimuovi completamente il carosello e lascia il meccanismo libero. Il motore farà un ciclo di allineamento in avanti.':'Monta il carosello vuoto, tieni le mani lontane e verifica che abbia spazio per ruotare. Il conteggio attuale verrà azzerato.';
 if(await modal('Test del robot',msg,{ok:'Esegui test',cancel:'Annulla',style:'warn',icon:'!'}))await action(kind,'Test avviato');
}
$('homeTest').onclick=()=>unloaded('HOME');$('indexTest').onclick=()=>unloaded('INDEX');
$('diagPause').onclick=()=>action('PAUSE','Robot in pausa');$('diagResume').onclick=()=>action('RESUME','Test ripreso');$('diagCancel').onclick=async()=>{if(await action('CANCEL','Test annullato')){calibrationRun=null;$('calState').textContent='Test annullato';refresh()}};
$('testLeft').onclick=()=>send('STEER -100').catch(e=>toast(e.message));$('testCenter').onclick=()=>send('STEER 0').catch(e=>toast(e.message));$('testRight').onclick=()=>send('STEER 100').catch(e=>toast(e.message));
async function calibrate(angle){
 if(!connected||stale||status.state!=='idle'||calibrationRun||run)return;
 const count=angle===0?10:12;
 if(status.stock<count)return toast('Servono almeno '+count+' domino per la prova.');
 if(!await modal('Calibrazione guidata','Disponi il robot in un’area libera e sufficientemente ampia. Verranno posati '+count+' domino '+(angle===0?'in linea retta.':'con sterzo massimo '+(angle<0?'a sinistra.':'a destra.')),{ok:'Avvia prova',cancel:'Annulla',icon:'↗'}))return;
 const id=newJobId();calibrationRun={id,count,angle};$('calState').textContent='Prova in corso';refresh();
 try{await request('RUN '+id+' '+angle+' '+count,'RUN')}catch(e){calibrationRun=null;$('calState').textContent='Prova non avviata';toast(e.message);refresh()}
}
async function processCalibration(){
 const c=calibrationRun;if(!c)return;
 if(status.state==='fault'){calibrationRun=null;$('calState').textContent='Prova interrotta';return}
 if(status.job!==c.id)return;
 $('calState').textContent=status.state==='paused'?'In pausa':status.done+'/'+c.count+' cicli';
 if(status.done<c.count||!['idle','empty'].includes(status.state))return;
 calibrationRun=null;$('calState').textContent='Misura il risultato';refresh();
 const key=c.angle===0?'spacing':c.angle<0?'radiusL':'radiusR';
 const input=await modal('Inserisci la misura',c.angle===0?'Misura in centimetri la distanza dal centro del primo al centro del decimo domino. Il valore verrà diviso per 9.':'Inserisci il raggio effettivo della curva in centimetri, misurato fino al centro dei domino.',{input:String(c.angle===0?cfg.spacing*9:cfg[key]),ok:'Calcola valore',cancel:'Annulla',icon:'↔'});
 if(typeof input!=='string')return;
 const measured=Number(input.replace(',','.')),value=Math.round((c.angle===0?measured/9:measured)*10)/10;
 const f=fields.find(f=>f[1]===key);if(!Number.isFinite(value)||value<f[4]||value>f[5]){toast('Misura fuori intervallo.');return}
 $('cfg-'+key).value=value;$('cfgStatus').textContent='Calibrazione da salvare';$('calState').textContent='Valore proposto: '+value+' cm';toast('Valore calcolato. Premi Salva nell’ESP32 per applicarlo.');
}
$('calLine').onclick=()=>calibrate(0);$('calLeft').onclick=()=>calibrate(-100);$('calRight').onclick=()=>calibrate(100);
function createSettings(){
 for(const group of [...new Set(fields.map(f=>f[0]))]){
  const panel=document.createElement('div');panel.className='panel';const title=document.createElement('h3');title.textContent=group;panel.append(title);
  const grid=document.createElement('div');grid.className='fields';
  for(const [,key,label,def,min,max,step,type] of fields.filter(f=>f[0]===group)){
   const lb=document.createElement('label');lb.textContent=label;let input;
   if(type==='bool'){input=document.createElement('select');input.innerHTML='<option value="0">No</option><option value="1">Sì</option>'}else{input=document.createElement('input');input.type='number';Object.assign(input,{min,max,step})}
   input.id='cfg-'+key;input.value=def;input.addEventListener('input',()=>{$('cfgStatus').textContent='Modifiche non inviate'});lb.append(input);grid.append(lb);
  }panel.append(grid);$('settingsGrid').append(panel);
 }
}
function fillConfig(obj=cfg){for(const [,key] of fields)$('cfg-'+key).value=obj[key]}
function validateConfig(o){
 for(const [,k,label,,min,max,step] of fields){const x=o[k];if(!Number.isFinite(x)||x<min||x>max||(step>=1&&!Number.isInteger(x)))throw Error(label+': valore non valido ('+min+'–'+max+')')}
 if(o.center-Math.max(o.left,o.right)<0||o.center+Math.max(o.left,o.right)>180)throw Error('Centro ed escursione superano i limiti 0–180°.');
 if(Math.abs(o.spin-o.neutral)<3||o.bumpMs>0&&(o.spin-o.neutral)*(o.bump-o.neutral)>=0)throw Error('Rotazione e riallineamento devono essere su lati opposti del neutro.');
 return o;
}
function fieldValues(){return validateConfig(Object.fromEntries(fields.map(f=>[f[1],$('cfg-'+f[1]).value===''?NaN:Number($('cfg-'+f[1]).value)])))}
async function applyConfig(save){
 if(!connected||stale||configBusy)return;
 let values;try{values=fieldValues()}catch(e){toast(e.message);return}
 if(!await modal(save?'Salvare la configurazione?':'Applicare i nuovi valori?','Il robot deve essere fermo. Le modifiche ai servo possono produrre piccoli movimenti: tieni libero il meccanismo.'+(save?(demo?' I valori resteranno nella sessione virtuale.':' I valori resteranno nella memoria dell’ESP32.'):''),{ok:save?(demo?'Salva nella demo':'Salva nell’ESP32'):'Applica',cancel:'Annulla',icon:'⚙'}))return;
 configBusy=true;refresh();try{
  for(const [,key] of fields)if((modernFirmware||!optionalKeys.includes(key))&&values[key]!==cfg[key])await request('SET '+key+' '+values[key],'SET '+key);
  if(save)await request('SAVE','SAVE');
  await getConfig();$('cfgStatus').textContent=save?(demo?'Salvati nella demo':'Salvati nell’ESP32'):'Applicati, non salvati';toast(save?(demo?'Impostazioni salvate nella demo':'Impostazioni salvate nella macchina'):'Valori applicati per prova');
 }catch(e){toast(e.message);try{await getConfig()}catch{}}finally{configBusy=false;refresh()}
}
$('applyConfig').onclick=()=>applyConfig(false);$('saveConfig').onclick=()=>applyConfig(true);
$('loadConfig').onclick=async()=>{if(await action('LOAD')){try{await getConfig();toast('Valori salvati ripristinati')}catch(e){toast(e.message)}}};
$('defaultConfig').onclick=async()=>{if(!await modal('Ripristinare i valori iniziali?','Le impostazioni predefinite verranno applicate. Salvale nell’ESP32 per renderle permanenti.',{ok:'Ripristina',cancel:'Annulla',icon:'↺'}))return;if(await action('DEFAULT')){try{await getConfig();$('cfgStatus').textContent='Predefiniti, non salvati'}catch(e){toast(e.message)}}};
$('exportConfig').onclick=()=>{try{download('DominoStudio-config.txt',{format:'CarloMes-DominoConfig',version:1,values:fieldValues()});toast('Configurazione esportata')}catch(e){toast(e.message)}};
$('importConfig').onclick=()=>$('cfgFile').click();$('cfgFile').onchange=async()=>{const f=$('cfgFile').files[0];$('cfgFile').value='';if(!f)return;try{if(f.size>100000)throw Error('File troppo grande');const o=JSON.parse(await f.text());if(o.format!=='CarloMes-DominoConfig'||o.version!==1)throw Error('Formato non valido');fillConfig(validateConfig({...defaults,...o.values}));$('cfgStatus').textContent='Importati, non inviati';toast('Valori importati. Applica o salva per inviarli.')}catch(e){toast(e.message)}};
function drawStock(){
 const c=$('stockCanvas'),ctx=c.getContext('2d'),w=c.width,h=c.height;ctx.clearRect(0,0,w,h);
 let stock=connected?status.stock:-1,active=stock>=0?status.col-1:-1,used=stock>=0?CAP-stock:0;
 for(let i=0;i<7;i++){const x=8+i*56;ctx.fillStyle=i===active?'#213c62':'#19283c';ctx.strokeStyle=i===active?'#6da4ff':'#344960';ctx.lineWidth=1.5;ctx.beginPath();ctx.roundRect(x,10,48,145,8);ctx.fill();ctx.stroke();const remaining=stock<0?0:Math.max(0,Math.min(19,19-Math.max(0,used-i*19)));for(let j=0;j<19;j++){ctx.fillStyle=j<remaining?(i===active?'#83b1ff':'#62c6ab'):'#25364b';ctx.beginPath();ctx.roundRect(x+6,143-j*6.8,36,4.8,1.5);ctx.fill()}ctx.fillStyle='#9eb5d4';ctx.font='13px system-ui';ctx.textAlign='center';ctx.fillText(String(i+1),x+24,175)}
}
function drawMini(canvas,pts,color='#7fb0ff',fill='#13233b'){
 const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);ctx.fillStyle=fill;ctx.fillRect(0,0,w,h);
 ctx.strokeStyle='#ffffff0b';ctx.beginPath();for(let x=0;x<w;x+=20){ctx.moveTo(x,0);ctx.lineTo(x,h)}for(let y=0;y<h;y+=20){ctx.moveTo(0,y);ctx.lineTo(w,y)}ctx.stroke();
 const p=P.fit(pts,w,h,.14);pathLine(ctx,p,a=>a[0],a=>a[1],color,3,[4,6]);ctx.fillStyle='#70ddac';ctx.beginPath();ctx.arc(...p[0],5,0,Math.PI*2);ctx.fill();ctx.fillStyle='#f7b76e';ctx.beginPath();ctx.arc(...p.at(-1),4,0,Math.PI*2);ctx.fill()
}
function buildGallery(){
 $('galleryGrid').replaceChildren();
 for(const [title,shape] of P.templates){
  const b=document.createElement('button');b.className='gallery-card';
  const c=document.createElement('canvas');c.width=300;c.height=210;drawMini(c,shape);
  const t=document.createElement('b');t.textContent=title;
  const sub=document.createElement('small');
  const project=P.makeProject(title,shape,cfg);
  const ready=project&&!project.check.blocked&&!project.check.invalid&&!project.check.collision&&!project.check.warnings.length;
  if(ready){sub.textContent=project.width+' × '+project.height+' cm · '+project.check.steps.length+' domino';b.onclick=()=>{setProject(project);dirtyDraft()}}
  else{sub.textContent='Richiede una calibrazione o uno spazio diverso';b.disabled=true}
  b.append(c,t,sub);$('galleryGrid').append(b);
 }
}
function heroArt(){
 const c=$('heroCanvas'),ctx=c.getContext('2d'),w=c.width,h=c.height;
 ctx.clearRect(0,0,w,h);const proj=(x,y,z=0)=>[w*.51+x*1.02-y*.66,h*.56+x*.36+y*.43-z];
 // Isometric ground and upright dominoes; bespoke, illustrative rendering.
 ctx.beginPath();for(let x=-270;x<=270;x+=30){const a=proj(x,-170),b=proj(x,170);ctx.moveTo(...a);ctx.lineTo(...b)}for(let y=-170;y<=170;y+=30){const a=proj(-270,y),b=proj(270,y);ctx.moveTo(...a);ctx.lineTo(...b)}ctx.strokeStyle='#8cc6e91b';ctx.lineWidth=1;ctx.stroke();
 const tiles=[];for(let i=0;i<43;i++){const t=i/42,x=-205+t*410,y=80*Math.sin(t*2*Math.PI*1.25);tiles.push({x,y,t})}tiles.sort((a,b)=>(a.x*.36+a.y*.43)-(b.x*.36+b.y*.43));
 function poly(points,color){ctx.beginPath();points.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();ctx.fillStyle=color;ctx.fill()}
 for(const {x,y,t} of tiles){const a=proj(x-4,y-15),b=proj(x+4,y-15),d=proj(x-4,y+15),e=proj(x+4,y+15),A=proj(x-4,y-15,44),B=proj(x+4,y-15,44),D=proj(x-4,y+15,44),E=proj(x+4,y+15,44);poly([a,b,B,A],t>.58?'#387d9d':'#3e6ba9');poly([b,e,E,B],t>.58?'#79f0c6':'#8fbaff');poly([A,B,E,D],t>.58?'#ccffec':'#d7e8ff');ctx.fillStyle='#0f3851';for(const z of [14,29]){const p=proj(x+4,y,z);ctx.beginPath();ctx.ellipse(p[0],p[1],2.4,2.1,0,0,7);ctx.fill()}}
 const robot=proj(208,80*Math.sin(2*Math.PI*1.25));ctx.save();ctx.translate(robot[0],robot[1]-14);ctx.fillStyle='#091e32';ctx.beginPath();ctx.ellipse(0,9,47,19,0,0,7);ctx.fill();ctx.fillStyle='#254b70';ctx.beginPath();ctx.roundRect(-41,-32,82,43,11);ctx.fill();ctx.strokeStyle='#77b8e4';ctx.stroke();ctx.fillStyle='#152a49';ctx.beginPath();ctx.ellipse(-10,-49,30,19,0,0,7);ctx.fill();for(let i=0;i<7;i++){const a=i/7*2*Math.PI;ctx.fillStyle='#74b5e3';ctx.fillRect(-14+Math.cos(a)*21,-50+Math.sin(a)*11,9,36)}ctx.fillStyle='#a5e5ff';ctx.fillRect(24,-20,11,8);ctx.restore();
}
createSettings();fillConfig();buildGallery();heroArt();updateStats();
drawMini($('newArt'),P.preset('M5 70 C30 5 65 96 100 22'),'#8ebcff','#1a355a');
drawMini($('galleryArt'),P.templates[0][1],'#73e5b7','#1b403e');
drawMini($('importArt'),P.preset('M10 80 V20 H65 L90 45 V80 H10 M65 20 V45 H90'),'#ffcc8d','#493b36');
showConn();nav('home');
