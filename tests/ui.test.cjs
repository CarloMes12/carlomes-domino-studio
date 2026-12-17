'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const server=http.createServer((req,res)=>{
 const file=path.join(root,new URL(req.url,'http://localhost').pathname==='/'?'index.html':new URL(req.url,'http://localhost').pathname);
 fs.readFile(file,(err,b)=>{if(err){res.writeHead(404);res.end();return}const ext=path.extname(file);res.setHeader('content-type',({' .html':'text/html','.html':'text/html','.js':'application/javascript','.css':'text/css','.ino':'text/plain','.png':'image/png'})[ext]||'text/plain');res.end(b)});
});
const values={speed:120,motorInvert:0,ramp:0,brake:0,center:90,left:40,right:40,steerInvert:0,settle:180,neutral:91,spin:105,bump:78,bumpMs:170,bumpWait:100,post:300,debounce:15,polE:0,polC:0,cycleMax:6000,indexMax:5000,watchdog:1800,spacing:3,wheelbase:20,width:20,length:32,radiusL:40,radiusR:40,offset:16,trim:0};
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true});
 try {
 const context=await browser.newContext({viewport:{width:1366,height:900},acceptDownloads:true});
 await context.addInitScript(config=>{
  const tx=new EventTarget(),dev=new EventTarget(),enc=new TextEncoder(),dec=new TextDecoder();
  let incoming='',stock=133,total=0,job=0,done=0,target=0,mode=0,state='idle',col=1,tick=null;
  function notify(s){for(let i=0,b=enc.encode(s+'\n');i<b.length;i+=20){const chunk=b.slice(i,i+20);tx.value=new DataView(chunk.buffer);tx.dispatchEvent(new Event('characteristicvaluechanged'))}}
  function status(){notify('S '+[state,stock,col,total,job,done,target,1,0,0,mode,'-'].join(' '))}
  function startTick(){clearInterval(tick);tick=setInterval(()=>{
   if(state!=='run')return;if(!stock){state='empty';status();return}
   stock--;total++;done++;col=Math.min(7,Math.floor((133-stock)/19)+1);
   if(mode===1&&done>=target){state='idle';mode=0}
   if(!stock)state='empty';status();
  },75)}
  const rx={writeValueWithResponse:async bytes=>{incoming+=dec.decode(bytes);let lines=incoming.split('\n');incoming=lines.pop();for(const line of lines){const [cmd,a,b,c]=line.split(' ');if(cmd==='GET'){for(const [k,v] of Object.entries(config))notify('C '+k+' '+v);notify('A CONFIG')}else if(cmd==='PING'){}else if(cmd==='STATUS')status();else if(cmd==='RUN'){job=Number(a);done=0;target=Number(c);state='run';mode=1;notify('A RUN');status();startTick()}else if(cmd==='PAUSE'){if(state==='run')state='paused';notify('A PAUSE');status()}else if(cmd==='RESUME'){state='run';notify('A RESUME');status()}else if(cmd==='CANCEL'){state='idle';mode=0;notify('A CANCEL');status()}else if(cmd==='SET'){config[a]=Number(b);notify('A SET '+a)}else if(cmd==='SAVE'){notify('A SAVE')}else if(cmd==='FULL'){stock=133;state=done<target?'run':'idle';notify('A FULL');status()}else{notify('A '+cmd)}}}};
  tx.startNotifications=async()=>tx;
  const gatt={connected:true,connect:async()=>gatt,disconnect:()=>{gatt.connected=false;clearInterval(tick);dev.dispatchEvent(new Event('gattserverdisconnected'))},getPrimaryService:async()=>({getCharacteristic:async id=>id.startsWith('3de10002')?rx:tx})};
  dev.gatt=gatt;dev.name='Carlo.Mes Domino Studio';
  window.bleRequests=0;Object.defineProperty(navigator,'bluetooth',{value:{requestDevice:async()=>{window.bleRequests++;return dev}},configurable:true});
  setInterval(()=>{if(gatt.connected)status()},600);
 },values);
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.locator('#connect').waitFor();
 assert.equal(await page.title(),'Carlo.Mes Domino Studio');
 assert.equal(await page.locator('#dashboard').isVisible(),false);
 await page.evaluate(()=>location.hash='#settings');
 await page.waitForFunction(()=>location.hash==='#home');
 assert.equal(await page.locator('#settings').isVisible(),false);
 const qr=page.waitForEvent('download');await page.locator('a[download$="QR.png"]').click();assert.equal((await qr).suggestedFilename(),'CarloMes_DominoStudio_QR.png');
 await page.locator('#enterDemo').click();await page.locator('#dashboard').waitFor({state:'visible'});
 assert.equal(await page.evaluate(()=>window.bleRequests),0);
 await page.locator('#dashboard [data-go="designer"]').click();await page.locator('#newPath').click();
 assert.equal(await page.locator('#showPlan').isChecked(),false);
 const demoRect=await page.locator('#board').boundingBox();
 await page.mouse.move(demoRect.x+demoRect.width*.2,demoRect.y+demoRect.height*.5);await page.mouse.down();await page.mouse.move(demoRect.x+demoRect.width*.35,demoRect.y+demoRect.height*.5,{steps:10});await page.mouse.up();
 await page.locator('#startPath').click();await page.locator('#modalOk').click();
 await page.getByText('Dimostrazione completata!',{exact:true}).waitFor();await page.locator('#modalOk').click();
 await page.locator('#gear').click();await page.locator('#cfg-speed').fill('140');await page.locator('#saveConfig').click();await page.locator('#modalOk').click();
 await page.waitForFunction(()=>document.querySelector('#cfgStatus').textContent==='Salvati nella demo');
 assert.equal(await page.evaluate(()=>window.bleRequests),0);
 await page.locator('#exitDemo').click();await page.locator('#connect').waitFor();
 assert.equal(await page.locator('#dashboard').isVisible(),false);
 await page.locator('#connect').click();
 await page.locator('#dashboard').waitFor({state:'visible'});
 await page.locator('#dashboard [data-go="designer"]').click();
 await page.locator('#designer').waitFor({state:'visible'});
 assert.equal(await page.evaluate(()=>window.bleRequests),1);
 await page.locator('[data-go="gallery"]').click();
 assert.equal(await page.locator('.gallery-card').count(),12);
 assert.equal(await page.locator('.gallery-card:not(:disabled)').count(),12);
 await page.locator('.gallery-card').nth(0).click();
 await page.locator('#editor').waitFor({state:'visible'});
 assert.equal(await page.locator('#editorName').textContent(),'Cuore');
 assert.equal(await page.locator('#warnings .warning:not(.good)').count(),0);
 assert.equal(await page.locator('#startPath').isEnabled(),true);
 await page.locator('#editor [data-go="designer"]').click();
 const sharp={format:'CarloMes-DominoStudio',version:1,name:'Curve a mano',units:'cm',canvas:{width:300,height:200},points:[[70,150],[160,150],[160,60],[250,60]]};
 await page.locator('#pathFile').setInputFiles({name:'curve.txt',mimeType:'text/plain',buffer:Buffer.from(JSON.stringify(sharp))});
 await page.locator('#editor').waitFor({state:'visible'});
 assert.equal(await page.locator('#startPath').isDisabled(),true);
 await page.locator('#adaptPath').click();await page.locator('#modalOk').click();
 assert.equal(await page.locator('#warnings .warning:not(.good)').count(),0);
 assert.equal(await page.locator('#startPath').isEnabled(),true);
 await page.locator('#undo').click();assert.equal(await page.locator('#startPath').isDisabled(),true);
 await page.locator('#editor [data-go="designer"]').click();
 await page.locator('[data-go="gallery"]').click();
 await page.locator('.gallery-card').nth(1).click();
 await page.locator('#editor').waitFor({state:'visible'});
 assert.ok(Number(await page.locator('#routeCount').textContent())>0);
 await page.locator('#savePath').click();await page.locator('#modalInput').fill('Test Carlo');
 const d=page.waitForEvent('download');await page.locator('#modalOk').click();const file=await d;const saved=await file.path();assert.ok(saved);assert.equal(file.suggestedFilename(),'Test Carlo.txt');
 await page.locator('#simBtn').click();await page.waitForTimeout(100);await page.locator('#simBtn').click();
 await page.locator('#editor [data-go="designer"]').click();await page.locator('#pathFile').setInputFiles(saved);await page.locator('#editor').waitFor({state:'visible'});assert.equal(await page.locator('#editorName').textContent(),'Test Carlo');
 await page.locator('#editor [data-go="designer"]').click();await page.locator('#newPath').click();
 const rect=await page.locator('#board').boundingBox();
 await page.mouse.move(rect.x+rect.width*.2,rect.y+rect.height*.5);await page.mouse.down();await page.mouse.move(rect.x+rect.width*.45,rect.y+rect.height*.5,{steps:20});await page.mouse.up();
 assert.ok(Number(await page.locator('#routeCount').textContent())>10);
 const count=Number(await page.locator('#routeCount').textContent());
 await page.locator('#undo').click();assert.equal(await page.locator('#routeCount').textContent(),'0');await page.locator('#redo').click();assert.equal(Number(await page.locator('#routeCount').textContent()),count);
 await page.locator('#startPath').click();await page.locator('#modalOk').click();
 await page.locator('#cancelPath').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('#runProgress').textContent.startsWith('1 /')||Number(document.querySelector('#runProgress').textContent.split(' / ')[0])>1);
 await page.locator('#pausePath').click();await page.waitForFunction(()=>document.querySelector('#pausePath').textContent.includes('Riprendi'));
 await page.locator('#pausePath').click();await page.getByText('Missione completata!',{exact:true}).waitFor();await page.locator('#modalOk').click();
 await page.locator('#gear').click();await page.locator('#settings').waitFor({state:'visible'});
 assert.equal(await page.locator('#cfg-speed').inputValue(),'120');await page.locator('#cfg-speed').fill('128');
 await page.locator('#saveConfig').click();await page.locator('#modalOk').click();
 await page.waitForFunction(()=>document.querySelector('#cfgStatus').textContent==='Salvati nell’ESP32');
 await page.setViewportSize({width:390,height:844});await page.locator('#settings [data-go="dashboard"]').click();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 assert.deepEqual(errors,[]);
 console.log('OK: 12 preset, download/reimport TXT, disegno, annulla/ripristina, simulazione, BLE simulato (pausa/ripresa/fine), impostazioni, layout mobile.');
 }finally{await browser.close();server.close()}
})().catch(err=>{console.error(err);server.close();process.exitCode=1});
