/* Carlo.Mes – planner geometrico. Coordinate in centimetri, x verso destra, y verso il basso. */
(function(root){
'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), dist=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
const bounds=p=>p.reduce((b,[x,y])=>[Math.min(b[0],x),Math.min(b[1],y),Math.max(b[2],x),Math.max(b[3],y)],[Infinity,Infinity,-Infinity,-Infinity]);
function simplify(p,eps){
 if(p.length<=2)return p.slice();
 const a=p[0],b=p[p.length-1],dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;
 let d=0,j=0;
 for(let i=1;i<p.length-1;i++){let t=den?clamp(((p[i][0]-a[0])*dx+(p[i][1]-a[1])*dy)/den,0,1):0;let e=dist(p[i],mix(a,b,t));if(e>d){d=e;j=i;}}
 return d>eps?simplify(p.slice(0,j+1),eps).slice(0,-1).concat(simplify(p.slice(j),eps)):[a,b];
}
function smooth(p){
 let q=p;
 for(let k=0;k<2;k++){
  const n=[q[0]];
  for(let i=1;i<q.length;i++){n.push(mix(q[i-1],q[i],.25),mix(q[i-1],q[i],.75));}
  n.push(q[q.length-1]);q=n;
 }return q;
}
function resample(p,spacing){
 const out=[p[0]];let left=spacing,last=p[0],length=0;
 for(let i=1;i<p.length;i++){
  const end=p[i];let d=dist(last,end);length+=d;
  while(d>=left&&out.length<=4000){last=mix(last,end,left/d);out.push(last);d=dist(last,end);left=spacing;}
  if(out.length>4000)break;
  left-=d;last=end;
 }
 return {points:out,length};
}
function integrate(x,y,h,k,s){
 let nh=h+k*s;
 if(Math.abs(k)<1e-8)return [x+s*Math.cos(h),y+s*Math.sin(h),nh];
 return [x+(Math.sin(nh)-Math.sin(h))/k,y+(Math.cos(h)-Math.cos(nh))/k,nh];
}
function plan(raw,cfg,area){
 const result={steps:[],segments:[],warnings:[],length:0,heading:0,desired:[],predicted:[],maxError:0};
 if(!Array.isArray(raw)||raw.length<2)return result;
 const s=Number(cfg.spacing),l=Number(cfg.radiusL),r=Number(cfg.radiusR),wb=Number(cfg.wheelbase);
 if(![s,l,r,wb].every(x=>Number.isFinite(x)&&x>0))return {...result,warnings:["Calibrazione non valida."]};
 const clean=raw.filter((p,i)=>!i||dist(p,raw[i-1])>.02);
 if(clean.length<2)return result;
 // Preserve the original polyline. Sampling creates domino positions without moving the drawn vertices.
 const {points:ds,length}=resample(clean,s);
 result.length=length;result.desired=ds;
 if(ds.length>4000){result.warnings.push("Percorso troppo lungo: suddividilo in più progetti (massimo 4.000 cicli).");result.invalid=true;return result;}
 if(ds.length<2){result.warnings.push("Il percorso è più corto della distanza tra due domino.");return result;}
 let [x,y]=ds[0],h=Math.atan2(ds[1][1]-y,ds[1][0]-x);result.heading=h;result.predicted.push({x,y,h});
 let saturated=0,collision=false,outside=false;
 // Il modello usa la curvatura misurata a sterzo massimo, non un GPS.
 for(let i=1;i<ds.length;i++){
  const goal=ds[i];
  const d=Math.hypot(goal[0]-x,goal[1]-y),err=wrap(Math.atan2(goal[1]-y,goal[0]-x)-h);
  const desiredK=d>.02?2*Math.sin(err)/Math.max(d,s):0;
  let k=clamp(desiredK,-1/l,1/r);
  if(Math.abs(desiredK-k)>.001)saturated++;
  let norm=k<0?-Math.atan(wb*-k)/Math.atan(wb/l):Math.atan(wb*k)/Math.atan(wb/r);
  // Piccoli gruppi di sterzata quantizzata riducono le trasmissioni BLE.
  let steer=clamp(Math.round((norm*100)/5)*5,-100,100);
  let effective=steer/100;
  k=effective<0?-Math.tan(-effective*Math.atan(wb/l))/wb:Math.tan(effective*Math.atan(wb/r))/wb;
  [x,y,h]=integrate(x,y,h,k,s);
  const wire=clamp(Math.round(steer+Number(cfg.trim||0)),-100,100);
  result.steps.push(wire);result.predicted.push({x,y,h});
  result.maxError=Math.max(result.maxError,Math.hypot(x-ds[i][0],y-ds[i][1]));
  if(area&&(x<0||y<0||x>area[0]||y>area[1]))outside=true;
  // Controllo conservativo del rettangolo stimato del robot contro domino precedenti.
  const lengthRobot=Number(cfg.length),width=Number(cfg.width),offset=Number(cfg.offset);
  const cx=x+Math.cos(h)*offset,cy=y+Math.sin(h)*offset;
  // Esclude la coda locale dove il domino viene appena rilasciato.
  const skip=Math.ceil((lengthRobot+width)/s)+2;
  for(let j=0;j<result.predicted.length-skip;j++){
   const p=result.predicted[j],dx=p.x-cx,dy=p.y-cy;
   if(Math.abs(dx)>lengthRobot+width||Math.abs(dy)>lengthRobot+width)continue;
   const along=dx*Math.cos(h)+dy*Math.sin(h),cross=-dx*Math.sin(h)+dy*Math.cos(h);
   if(Math.abs(along)<lengthRobot/2+1&&Math.abs(cross)<width/2+1){collision=true;break;}
  }
 }
 for(const angle of result.steps){
  const last=result.segments.at(-1);
  if(last&&last.angle===angle&&last.count<60)last.count++;
  else result.segments.push({angle,count:1});
 }
 if(saturated)result.warnings.push("Alcune curve superano il raggio di sterzata. Il disegno resta invariato; attiva Traiettoria robot per confrontare la stima.");
 if(result.maxError>Math.max(s*2,8)){result.blocked=true;result.warnings.push("Percorso non eseguibile con questa calibrazione: scostamento stimato di "+Math.round(result.maxError)+" cm. Ingrandisci il percorso o ridisegna le curve.");}
 if(collision)result.warnings.push("Possibile incrocio con domino già posati: verifica lo spazio; non c'è rilevamento ostacoli.");
 if(area&&clean.some(([a,b])=>a<0||b<0||a>area[0]||b>area[1]))outside=true;
 if(outside){result.blocked=true;result.warnings.push("Il disegno o la traiettoria stimata esce dall’area di lavoro. Adatta il percorso prima di avviarlo.");}
 return result;
}
function fit(p,w,h,margin=.1){
 const [x0,y0,x1,y1]=bounds(p),s=Math.min(w*(1-margin*2)/Math.max(x1-x0,1),h*(1-margin*2)/Math.max(y1-y0,1));
 return p.map(([x,y])=>[(x-(x0+x1)/2)*s+w/2,(y-(y0+y1)/2)*s+h/2]);
}
function resize(p,f,anchor){if(!p.length)return [];const a=anchor||p[0];return p.map(([x,y])=>[a[0]+(x-a[0])*f,a[1]+(y-a[1])*f]);}
function parse(txt){
 const o=JSON.parse(txt);if(!o||o.format!=="CarloMes-DominoStudio"||o.version!==1||o.units!=="cm")throw Error("Formato TXT non riconosciuto.");
 if(typeof o.name!=="string"||!o.name.trim()||o.name.length>100)throw Error("Nome percorso non valido.");
 const w=Number(o.canvas?.width),h=Number(o.canvas?.height);
 if(!Number.isFinite(w)||!Number.isFinite(h)||w<50||h<50||w>2000||h>2000)throw Error("Area non valida (50–2.000 cm).");
 if(!Array.isArray(o.points)||o.points.length<2||o.points.length>12000||!o.points.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<10000&&Math.abs(p[1])<10000))throw Error("Coordinate non valide.");
 return {name:o.name.trim(),width:w,height:h,points:o.points};
}
const templates=[
 ["Cuore","M49 85 C38 75 13 56 10 34 C7 7 34 3 48 25 Q50 29 52 25 C66 3 93 7 90 34 C87 55 65 73 55 81"],
 ["Cerchio","M44 9 A41 41 0 1 1 35 12"],
 ["Spirale","M50 54 C42 52 45 38 58 39 C78 40 77 70 52 73 C16 77 7 28 44 14 C84 -1 106 40 89 74"],
 ["Infinito aperto","M43 40 C17 10 2 32 12 55 C22 81 49 66 64 37 C81 8 103 29 91 56 C85 72 69 75 57 66"],
 ["Stella morbida","M45 14 Q50 2 55 14 L66 35 Q68 39 74 40 L89 42 Q98 44 90 51 L73 65 Q69 68 70 74 L73 88 Q73 96 65 91 L55 84 Q50 80 45 84 L35 91 Q27 96 27 88 L30 74 Q31 68 27 65 L10 51 Q2 44 11 42 L26 40 Q32 39 34 35 L40 23"],
 ["Serpentina","M12 86 V28 Q12 8 31 8 Q50 8 50 28 V72 Q50 92 69 92 Q88 92 88 72 V14"],
 ["Onda","M5 52 C18 10 37 10 50 52 S82 94 95 52"],
 ["Labirinto","M8 92 V20 Q8 8 20 8 H80 Q92 8 92 20 V80 Q92 92 80 92 H32 Q20 92 20 80 V35 Q20 22 32 22 H65 Q78 22 78 35 V65 Q78 78 65 78 H45 Q33 78 33 65 V48 Q33 35 46 35 H58 Q65 35 65 48 V61"],
 ["Fiore","M48 22 C28 -3 8 15 21 38 Q25 46 14 50 C-6 68 23 90 40 74 Q48 66 50 78 C57 104 89 95 82 69 Q79 61 88 55 C110 40 88 13 68 27 Q56 36 58 23"],
 ["Quadrato morbido","M31 10 H70 Q90 10 90 30 V70 Q90 90 70 90 H30 Q10 90 10 70 V30 Q10 10 20 10"],
 ["Ferro di cavallo","M15 90 V45 A35 35 0 0 1 85 45 V90"],
 ["Pista","M36 15 H65 A35 35 0 0 1 65 85 H35 A35 35 0 0 1 26 16"]
];
function preset(d){
 const p=document.createElementNS("http://www.w3.org/2000/svg","path");p.setAttribute("d",d);
 const length=p.getTotalLength(),out=[];
 for(let i=0;i<=Math.ceil(length/1.5);i++){const a=p.getPointAtLength(Math.min(length,i*1.5));out.push([a.x,a.y]);}
 return out;
}
const api={clamp,dist,bounds,fit,resize,plan,parse,templates,preset,integrate};
if(typeof module!=="undefined")module.exports=api;else root.DominoPlanner=api;
})(typeof window!=="undefined"?window:globalThis);
