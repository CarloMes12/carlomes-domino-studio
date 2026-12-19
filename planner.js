/* Carlo.Mes – planner geometrico. Coordinate in centimetri, x verso destra, y verso il basso. */
(function(root){
'use strict';
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), dist=(a,b)=>Math.hypot(b[0]-a[0],b[1]-a[1]);
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const mix=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
const bounds=p=>p.reduce((b,[x,y])=>[Math.min(b[0],x),Math.min(b[1],y),Math.max(b[2],x),Math.max(b[3],y)],[Infinity,Infinity,-Infinity,-Infinity]);
function resample(p,spacing,maxPoints=4001){
 const out=[p[0]];let left=spacing,last=p[0],length=0;
 for(let i=1;i<p.length;i++){
  const end=p[i];let d=dist(last,end);length+=d;
  while(d>=left&&out.length<maxPoints){last=mix(last,end,left/d);out.push(last);d=dist(last,end);left=spacing;}
  if(out.length>=maxPoints)break;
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
 if(ds.length>=4001){result.warnings.push("Percorso troppo lungo: suddividilo in più progetti (massimo 4.000 cicli).");result.invalid=true;return result;}
 if(ds.length<2){result.warnings.push("Il percorso è più corto della distanza tra due domino.");return result;}
 let [x,y]=ds[0],h=Math.atan2(ds[1][1]-y,ds[1][0]-x);
 // Estimate the tangent at the beginning, not the chord farther into a curve.
 if(ds.length>2){const next=Math.atan2(ds[2][1]-ds[1][1],ds[2][0]-ds[1][0]);h-=clamp(wrap(next-h)/2,-s/(2*l),s/(2*r))}
 result.heading=h;result.predicted.push({x,y,h});
 let saturated=0,collision=false,outside=false;
 const trim=Number(cfg.trim||0),quantum=2;
 // Keep several placements in view. Chasing a single point amplifies steering
 // quantization and makes a sharp corner contaminate the remainder of a route.
 const lookahead=clamp(Math.round(Math.min(l,r)*.35/s),2,12);
 const minNorm=Math.max(-100,-100-trim),maxNorm=Math.min(100,100-trim);
 const minK=-Math.tan(-minNorm/100*Math.atan(wb/l))/wb,maxK=Math.tan(maxNorm/100*Math.atan(wb/r))/wb;
 // Il modello usa la curvatura misurata a sterzo massimo, non un GPS.
 for(let i=1;i<ds.length;i++){
  const goal=ds[Math.min(ds.length-1,i+lookahead-1)];
  const d=Math.hypot(goal[0]-x,goal[1]-y),err=wrap(Math.atan2(goal[1]-y,goal[0]-x)-h);
  const desiredK=d>.02?2*Math.sin(err)/Math.max(d,s):0;
  let k=clamp(desiredK,minK,maxK);
  if(Math.abs(desiredK-k)>.0005)saturated++;
  let norm=k<0?-Math.atan(wb*-k)/Math.atan(wb/l):Math.atan(wb*k)/Math.atan(wb/r);
  // Piccoli gruppi di sterzata quantizzata riducono le trasmissioni BLE.
  let steer=clamp(Math.round(norm*100/quantum)*quantum,minNorm,maxNorm);
  let effective=steer/100;
  k=effective<0?-Math.tan(-effective*Math.atan(wb/l))/wb:Math.tan(effective*Math.atan(wb/r))/wb;
  [x,y,h]=integrate(x,y,h,k,s);
  const wire=clamp(Math.round(steer+trim),-100,100);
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
 result.saturated=saturated;result.collision=collision;
 if(saturated>=3&&result.maxError>Math.max(s,3))result.warnings.push("Curve troppo strette per il raggio impostato. Usa Adatta al robot o modifica il disegno.");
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
 return {name:o.name.trim(),width:w,height:h,points:o.points,...([0,90,180,270].includes(o.rotation)?{rotation:o.rotation}:{})};
}
// Presets are continuous centerlines, built out of tangent circles/lines and
// smooth parametric curves. Units are normalized and converted to cm at opening.
const rad=d=>d*Math.PI/180;
function turtle(heading,commands){
 let x=0,y=0,h=rad(heading);const out=[[x,y]];
 for(const [kind,v,r] of commands){
  const k=kind==='arc'?Math.sign(v)/r:0;
  const length=kind==='arc'?Math.abs(rad(v)*r):v;
  const n=Math.max(1,Math.ceil(length/.035)),step=length/n;
  for(let i=0;i<n;i++){[x,y,h]=integrate(x,y,h,k,step);out.push([x,y])}
 }
 return out;
}
const L=d=>['line',d],A=(d,r=1)=>['arc',d,r];
function polar(fn,start,end,n=720){
 return Array.from({length:n+1},(_,i)=>{const a=rad(start+(end-start)*i/n),r=fn(a);return [r*Math.cos(a),r*Math.sin(a)]});
}
function wave(cycles,amplitude,wavelength){
 return Array.from({length:Math.ceil(cycles*200)+1},(_,i)=>{const t=i/Math.ceil(cycles*200);return [t*cycles*wavelength,amplitude*Math.sin(t*cycles*Math.PI*2)]});
}
const templates=[
 // A true rounded heart: symmetric tangent lobes (180°) and a broad 90° notch.
 ["Cuore",turtle(-135,[L(3.55),A(180,1.5),A(-90,1),A(180,1.5),L(3.55)])],
 ["Cerchio",turtle(0,[A(330,2)])],
 ["Spirale",polar(a=>1.9+(a-rad(-90))*1.65/(2*Math.PI),-90,630)],
 ["Stella morbida",polar(a=>3.7+.49*Math.cos(5*(a-rad(-90))),82,414)],
 ["Doppia ansa",turtle(-90,[A(165,1.45),L(.8),A(-165,1.45)])],
 ["Serpentina",turtle(-90,[L(3.8),A(180,1.2),L(3.8),A(-180,1.2),L(3.8)])],
 ["Onda",wave(1,1.05,7.8)],
 ["Labirinto",turtle(0,[L(7),A(90,1),L(6),A(90,1),L(6),A(90,1),L(3.4),A(90,1),L(3.4),A(90,1),L(1)])],
 ["Fiore",polar(a=>3.45+.50*Math.cos(4*a),22,346)],
 ["Quadrato morbido",turtle(0,[L(2.2),A(90,1),L(3.6),A(90,1),L(3.6),A(90,1),L(3.6),A(90,1)])],
 ["Ferro di cavallo",turtle(-90,[L(3.3),A(180,1.7),L(3.3)])],
 ["Pista",turtle(0,[L(2.2),A(180,1.4),L(4.5),A(180,1.4),L(.55)])]
];
function minRadius(points){
 let min=Infinity;
 for(let i=1;i<points.length-1;i++){
  const a=points[i-1],b=points[i],c=points[i+1],ab=dist(a,b),bc=dist(b,c),ac=dist(a,c);
  if(ab<1e-5||bc<1e-5||ac<1e-5)continue;
  const cross=Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]));
  if(cross>1e-10)min=Math.min(min,ab*bc*ac/(2*cross));
 }
 return min;
}
function makeProject(name,shape,cfg,initial=[400,300]){
 const [x0,y0,x1,y1]=bounds(shape),dx=x1-x0,dy=y1-y0;
 const clearance=Math.max(18,Math.abs(Number(cfg.offset||0))+Number(cfg.length||32)/2+5,Number(cfg.width||20)/2+5);
 const radius=Math.max(Number(cfg.radiusL),Number(cfg.radiusR));
 // The shape has more curvature headroom than the theoretical hardware limit.
 const min=minRadius(shape);
 const required=Number.isFinite(min)?radius*1.22/min:0;
 let factor=Math.max(required,Math.min((initial[0]-2*clearance)/Math.max(dx,.001),(initial[1]-2*clearance)/Math.max(dy,.001)),.1);
 let project=null;
 for(let attempt=0;attempt<14;attempt++){
  const w=Math.ceil(Math.max(initial[0],dx*factor+2*clearance)/10)*10,h=Math.ceil(Math.max(initial[1],dy*factor+2*clearance)/10)*10;
  if(w>2000||h>2000)break;
  const points=shape.map(([x,y])=>[(x-(x0+x1)/2)*factor+w/2,(y-(y0+y1)/2)*factor+h/2]);
  const check=plan(points,cfg,[w,h]);
  project={name,width:w,height:h,points,check};
  if(check.invalid)break;
  if(!check.blocked&&!check.collision&&!check.warnings.length)return project;
  factor*=1.17;
 }
 return project;
}
function simplifyPath(p,eps){
 if(p.length<3)return p.slice();
 const keep=new Uint8Array(p.length),stack=[[0,p.length-1]];keep[0]=keep[p.length-1]=1;
 while(stack.length){const [a,b]=stack.pop(),dx=p[b][0]-p[a][0],dy=p[b][1]-p[a][1],den=dx*dx+dy*dy;let m=eps,j=-1;
  for(let i=a+1;i<b;i++){const t=den?clamp(((p[i][0]-p[a][0])*dx+(p[i][1]-p[a][1])*dy)/den,0,1):0,e=dist(p[i],mix(p[a],p[b],t));if(e>m){m=e;j=i}}
  if(j>=0){keep[j]=1;stack.push([a,j],[j,b])}
 }
 return p.filter((_,i)=>keep[i]);
}
function fillet(points,cfg){
 if(points.length<3)return points.slice();
 const p=points.filter((a,i)=>!i||dist(a,points[i-1])>.05),corners=[];
 for(let i=1;i<p.length-1;i++){
  const a=p[i-1],b=p[i],c=p[i+1],h=Math.atan2(b[1]-a[1],b[0]-a[0]),out=Math.atan2(c[1]-b[1],c[0]-b[0]),turn=wrap(out-h);
  const r=1.12*Number(turn<0?cfg.radiusL:cfg.radiusR),t=r*Math.tan(Math.abs(turn)/2);
  if(!Number.isFinite(t)||Math.abs(turn)>Math.PI-.03)return null;
  corners.push({h,out,turn,r,t,from:[b[0]-t*Math.cos(h),b[1]-t*Math.sin(h)],to:[b[0]+t*Math.cos(out),b[1]+t*Math.sin(out)]});
 }
 for(let i=0;i<p.length-1;i++)if((corners[i-1]?.t||0)+(corners[i]?.t||0)>dist(p[i],p[i+1])+.001)return null;
 const result=[p[0]];
 for(const c of corners){
  result.push(c.from);const n=Math.max(1,Math.ceil(Math.abs(c.turn)*c.r/.6)),k=Math.sign(c.turn)/c.r,step=Math.abs(c.turn)*c.r/n;
  let [x,y]=c.from,h=c.h;
  for(let j=0;j<n;j++){[x,y,h]=integrate(x,y,h,k,step);result.push([x,y])}
 }
 result.push(p.at(-1));return result;
}
// An explicit, reversible adaptation for freehand strokes. Smooth successively
// at increasing spatial windows, and only accept a trajectory that passes the
// same planner used by the real robot. Never overwrite the original automatically.
function adaptDrawing(raw,cfg,area){
 if(raw.length<2)return null;
 const step=Math.max(1,Number(cfg.spacing)/2),{points}=resample(raw,step,12001);
 if(points.length>=12001||points.length<2)return null;
 if(dist(points.at(-1),raw.at(-1))>.04)points.push(raw.at(-1));
 const radius=Math.max(Number(cfg.radiusL),Number(cfg.radiusR));
 const valid=test=>test.steps.length&&!test.blocked&&!test.invalid&&!test.collision&&!test.warnings.length;
 for(const eps of [1.2,2.5,4,7,10]){
  const candidate=fillet(simplifyPath(points,eps),cfg);
  if(candidate){const check=plan(candidate,cfg,area);if(valid(check))return {points:candidate,width:area[0],height:area[1],check};}
 }
 let best=null;
 const maxWindow=Math.min(100,Math.ceil(radius/step));
 for(const fraction of [0,.08,.15,.25,.4,.6,.85,1.2]){
  const n=Math.min(points.length-2,Math.round(maxWindow*fraction));
  let p=points;
  if(n>0)p=points.map((a,i)=>{
   if(i===0||i===points.length-1)return a.slice();
   let x=0,y=0,w=0;const range=Math.min(n,i,points.length-i-1);
   for(let j=-range;j<=range;j++){const f=range+1-Math.abs(j);x+=points[i+j][0]*f;y+=points[i+j][1]*f;w+=f}
   return [x/w,y/w];
  });
  const test=plan(p,cfg,area);
  if(valid(test))return {points:p,width:area[0],height:area[1],check:test};
  // Scale a smooth candidate uniformly only on explicit request; avoid exploding
  // a raw sharp corner or a tiny noisy gesture to many metres.
  if(fraction>=.25){const fitted=makeProject('Percorso',p,cfg,area);
   if(fitted&&valid(fitted.check)&&(!best||fitted.width*fitted.height<best.width*best.height))best=fitted;
  }
 }
 return best;
}
function preset(d){
 const p=document.createElementNS("http://www.w3.org/2000/svg","path");p.setAttribute("d",d);
 const length=p.getTotalLength(),out=[];
 for(let i=0;i<=Math.ceil(length/1.5);i++){const a=p.getPointAtLength(Math.min(length,i*1.5));out.push([a.x,a.y]);}
 return out;
}
// Exact right-angle transformations preserve distances, including on rectangular areas.
function rotatePath(points,area,degrees){
 const [w,h]=area;const d=((degrees%360)+360)%360;
 if(d===90)return {points:points.map(([x,y])=>[h-y,x]),area:[h,w]};
 if(d===180)return {points:points.map(([x,y])=>[w-x,h-y]),area:[w,h]};
 if(d===270)return {points:points.map(([x,y])=>[y,w-x]),area:[h,w]};
 return {points:points.map(p=>p.slice()),area:[w,h]};
}
function estimateTime(count,stock,cycleMs=0,indexMs=0){
 if(!count)return 0;
 const used=stock>0?(133-stock)%19:0;
 const lastEmpty=stock>0&&count>=stock&&(count-stock)%133===0;
 const switches=Math.floor((used+count)/19)-(lastEmpty?1:0);
 return count*(cycleMs||7000)+switches*(indexMs||2000);
}
const api={rotatePath,estimateTime,clamp,dist,bounds,fit,resize,plan,parse,templates,preset,integrate,minRadius,makeProject,adaptDrawing};
if(typeof module!=="undefined")module.exports=api;else root.DominoPlanner=api;
})(typeof window!=="undefined"?window:globalThis);
