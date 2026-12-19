/*
  Carlo.Mes Domino Studio V1.4 – ESP32 DevKit V1 (ESP32 WROOM)
  Meccanica DIY Machines, RC Domino Laying Machine V1/V3:
  https://www.diymachines.co.uk/rc-domino-laying-machine
  Firmware nuovo, BLE GATT, nessun Wi-Fi/Blynk/LCD, nessuna libreria esterna.
  Arduino-ESP32 2.x / 3.x. Leggere README per cablaggio e primo collaudo.
*/
#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <Preferences.h>
#include <esp_arduino_version.h>
#include <math.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>

constexpr int ENA=25, IN1=26, IN2=27, STEER=18, CAROUSEL=19, SW_C=32, SW_E=33;
constexpr int STACK=19, COLUMNS=7, CAPACITY=133;
constexpr char SERVICE[]="3de10001-61ac-4f16-8732-ccad10260001";
constexpr char RX_UUID[]="3de10002-61ac-4f16-8732-ccad10260001";
constexpr char TX_UUID[]="3de10003-61ac-4f16-8732-ccad10260001";
struct Param { const char *key; float value, def, lo, hi; bool integer; };
#define P(k,v,l,h,i) {k,v,v,l,h,i}
Param cfg[]={
 P("speed",120,50,255,true), P("smartSpeed",1,0,1,true), P("curveSlow",15,0,40,true), P("motorInvert",0,0,1,true),
 P("ramp",0,0,1000,true), P("brake",0,0,250,true),
 P("center",90,45,135,true), P("left",40,5,60,true), P("right",40,5,60,true),
 P("steerInvert",0,0,1,true), P("settle",180,0,1000,true),
 P("neutral",91,80,100,true), P("spin",105,65,125,true),
 P("bump",78,65,125,true), P("bumpMs",170,0,500,true),
 P("bumpWait",100,0,500,true), P("post",300,30,1000,true),
 P("debounce",15,3,80,true), P("polE",0,0,1,true), P("polC",0,0,1,true),
 P("cycleMax",15000,1000,15000,true), P("indexMax",5000,1000,15000,true),
 P("watchdog",1800,800,4000,true),
 P("spacing",3,0.5,20,false), P("wheelbase",20,5,100,false),
 P("width",20,5,100,false), P("length",32,10,150,false),
 P("radiusL",40,5,500,false), P("radiusR",40,5,500,false),
 P("offset",16,-60,60,false), P("trim",0,-15,15,false)
};
#undef P
constexpr size_t N=sizeof(cfg)/sizeof(cfg[0]);
Preferences prefs;
float v(const char *k){for(auto &p:cfg) if(!strcmp(p.key,k)) return p.value; return 0;}
int vi(const char *k){return lroundf(v(k));}
bool validConfig(){
 return v("center")-max(v("left"),v("right"))>=0 &&
        v("center")+max(v("left"),v("right"))<=180 &&
        fabs(v("spin")-v("neutral"))>=3 &&
        (v("bumpMs")==0 || ((v("spin")-v("neutral"))*(v("bump")-v("neutral"))<0));
}
void loadCfg(){ for(auto &p:cfg){float a=prefs.getFloat(p.key,p.def);p.value=isfinite(a)&&a>=p.lo&&a<=p.hi?a:p.def;} if(!validConfig()) for(auto &p:cfg)p.value=p.def;}
void pwmSetup(int pin,int channel,int freq,int bits){
#if ESP_ARDUINO_VERSION_MAJOR >= 3
 ledcAttachChannel(pin,freq,bits,channel);
#else
 ledcSetup(channel,freq,bits);ledcAttachPin(pin,channel);
#endif
}
void pwm(int pin,int channel,uint32_t duty){
#if ESP_ARDUINO_VERSION_MAJOR >= 3
 ledcWrite(pin,duty);
#else
 ledcWrite(channel,duty);
#endif
}
void servo(int pin,int channel,int angle){
 angle=constrain(angle,0,180);
 uint32_t pulse=544UL+(1856UL*angle)/180;
 pwm(pin,channel,(pulse*65535UL)/20000UL);
}
void carousel(int x){servo(CAROUSEL,4,x);}
int angleCmd=0;
void steering(int x){
 angleCmd=constrain(x,-100,100);
 int a=angleCmd*(vi("steerInvert")?-1:1);
 float delta=a<0?(-a/100.0f)*v("left"):(-a/100.0f)*v("right");
 servo(STEER,2,constrain(lroundf(v("center")+delta),0L,180L));
}
struct Sw {
 int pin; const char *pol; bool raw=false,stable=false; uint32_t changed=0;
 bool value(){return digitalRead(pin)==(vi(pol)?HIGH:LOW);}
 void reset(){raw=stable=value();changed=millis();}
 void tick(){bool z=value();uint32_t t=millis();if(z!=raw){raw=z;changed=t;}if(t-changed>=(uint32_t)vi("debounce"))stable=raw;}
};
Sw se{SW_E,"polE"},sc{SW_C,"polC"};
BLECharacteristic *tx=nullptr;
volatile bool connected=false, lost=false, overflowed=false;
struct Message{char text[100];};
QueueHandle_t incoming=nullptr;
char rxBuf[100];size_t rxLen=0;
class ServerCallbacks:public BLEServerCallbacks {
 void onConnect(BLEServer*) override {connected=true;rxLen=0;}
 void onDisconnect(BLEServer*) override {connected=false;lost=true;rxLen=0;}
};
class RxCallbacks:public BLECharacteristicCallbacks {
 void onWrite(BLECharacteristic *c) override {
  auto val=c->getValue();
  for(size_t i=0;i<val.length();i++){
   char b=val[i];
   if(b=='\n'){
    if(rxLen){Message m{};memcpy(m.text,rxBuf,rxLen); if(xQueueSend(incoming,&m,0)!=pdTRUE) overflowed=true;}
    rxLen=0;
   } else if(b!='\r'){
    if(rxLen<sizeof(rxBuf)-1)rxBuf[rxLen++]=b;
    else {rxLen=0;overflowed=true;}
   }
  }
 }
};
void say(const char *s){
 if(!connected || !tx)return;
 String line=String(s)+"\n";
 for(size_t i=0;i<line.length()&&connected;i+=20){
  size_t end=min(i+20,(size_t)line.length());
  String chunk=line.substring(i,end);
  tx->setValue((uint8_t*)chunk.c_str(),chunk.length());tx->notify();
  delay(2);
 }
}
void ack(const char *s){char b[100];snprintf(b,sizeof(b),"A %s",s);say(b);}
void err(const char *s){char b[100];snprintf(b,sizeof(b),"E %s",s);say(b);}
enum Stage {IDLE,SETTLE,EXIT_E,FIND_E,POST_E,BRAKE,INDEX_CLEAR,INDEX_FIND,INDEX_EXIT,INDEX_WAIT,INDEX_BUMP,EMPTY,FAULT};
Stage stage=IDLE;
enum JobMode {NONE,PATH,MANUAL,HOME,TEST_INDEX,REFILL=6};
void enter(Stage s);
JobMode mode=NONE;
bool paused=false,homed=false,stockKnown=false,manualFinish=false;
int stock=0,col=1,used=0,job=0,done=0,target=0,total=0;
uint32_t entered=0, cycleStart=0,indexStart=0,motorStart=0,lastPing=0,lastStatus=0,pauseAt=0;
const char *faultCode="-";
bool dirty=true;
// Persistent, estimated usage. A single NVS record avoids partial counter updates.
struct Usage { uint64_t cycles, distanceMm, reloads, activeMs; uint32_t cycleMs, indexMs; };
Usage usage{};
bool usageDirty=false;
uint64_t savedCycles=0;
uint32_t lastUsageTick=0,lastUsageSave=0,lastUsageReport=0;
void loadUsage(){
 if(prefs.getBytesLength("usage-v1")==sizeof(usage))prefs.getBytes("usage-v1",&usage,sizeof(usage));
 savedCycles=usage.cycles;
}
void saveUsage(){
 if(!usageDirty)return;
 if(prefs.putBytes("usage-v1",&usage,sizeof(usage))==sizeof(usage)){
  usageDirty=false;savedCycles=usage.cycles;
 }
 lastUsageSave=millis();
}
void sendUsage(){
 char b[150];snprintf(b,sizeof(b),"T %llu %llu %llu %llu %lu %lu",
 (unsigned long long)usage.cycles,(unsigned long long)usage.distanceMm,
 (unsigned long long)usage.reloads,(unsigned long long)usage.activeMs,
 (unsigned long)usage.cycleMs,(unsigned long)usage.indexMs);
 say(b);lastUsageReport=millis();
}
uint32_t averageMs(uint32_t avg,uint32_t sample){return avg?(avg*7+sample)/8:sample;}

const char* stateName(){
 if(stage==FAULT)return "fault";
 if(paused)return "paused";
 if(stage==EMPTY)return "empty";
 if(stage==IDLE)return "idle";
 if(stage>=INDEX_CLEAR&&stage<=INDEX_BUMP)return "index";
 if(mode==HOME||mode==TEST_INDEX)return "test";
 return "run";
}
void status(){
 char b[130];snprintf(b,sizeof(b),"S %s %d %d %d %d %d %d %d %d %d %d %s",
 stateName(),stockKnown?stock:-1,col,total,job,done,target,homed?1:0,se.stable?1:0,sc.stable?1:0,(int)mode,faultCode);
 say(b);dirty=false;lastStatus=millis();
}
void stopMotor(){pwm(ENA,0,0);digitalWrite(IN1,LOW);digitalWrite(IN2,LOW);}
void stopAll(){stopMotor();carousel(vi("neutral"));}
void motorOutput(){
 bool f=vi("motorInvert")==0; // Fixed forward direction; motorInvert is wiring polarity only.
 digitalWrite(IN1,f?HIGH:LOW);digitalWrite(IN2,f?LOW:HIGH);
 uint32_t r=vi("ramp");uint32_t elapsed=millis()-motorStart;
 int power=vi("speed");
 // Do not change the PWM of the calibrated switch-to-stop phase.
 if(vi("smartSpeed")&&(mode==PATH||mode==MANUAL)&&(stage==EXIT_E||stage==FIND_E)){
  float turn=fminf(1.0f,fabsf(angleCmd)/100.0f);
  power=max(50,(int)lroundf(power*(1.0f-turn*vi("curveSlow")/100.0f)));
 }
 if(r&&elapsed<r)power=max(50,(int)(power*elapsed/r));
 pwm(ENA,0,power);
}
void enter(Stage s){stage=s;entered=millis();dirty=true;}
void fail(const char *code){
 stopAll();paused=false;faultCode=code;homed=false;stockKnown=false;mode=NONE;enter(FAULT);
}
bool inMotion(){return stage!=IDLE&&stage!=EMPTY&&stage!=FAULT;}
void pauseMotion(){
 stopAll();
 if(mode==MANUAL){
  steering(0);
  // A new cycle has not started yet: exit manual cleanly, without losing alignment.
  if(stage==SETTLE){paused=false;manualFinish=false;mode=NONE;enter(IDLE);return;}
 }
 // Mid-cycle STOP is immediate. Preserve phase/remaining times for safe forward resume.
 if(inMotion()&&!paused){paused=true;pauseAt=millis();dirty=true;}
}
void resumeMotion(){
 if(!paused)return;
 uint32_t d=millis()-pauseAt;entered+=d;cycleStart+=d;indexStart+=d;motorStart=millis();
 paused=false;dirty=true;
}
void finish(){stopAll();mode=NONE;enter(IDLE);}
void cancel(){
 bool safe=stage==IDLE||stage==EMPTY||stage==SETTLE;
 stopAll();paused=false;mode=NONE;
 if(!safe){homed=false;stockKnown=false;faultCode="REALIGN";enter(FAULT);}
 else {faultCode="-";enter(stockKnown&&stock==0?EMPTY:IDLE);}
}
void beginCycle(){
 if((mode==PATH||mode==MANUAL)&&stock<=0){stopAll();enter(EMPTY);return;}
 steering(angleCmd);enter(SETTLE);
}
void beginIndex(){stopMotor();indexStart=millis();enter(sc.stable?INDEX_CLEAR:INDEX_FIND);}
void afterIndex(){
 carousel(vi("neutral"));
 usage.indexMs=averageMs(usage.indexMs,millis()-indexStart);usageDirty=true;
 if(mode==TEST_INDEX){finish();return;}
 col=col%7+1;used=0;
 if(mode==REFILL){stock=CAPACITY;stockKnown=true;finish();return;}
 if((mode==PATH&&done>=target)||(mode==MANUAL&&manualFinish)){finish();return;}
 beginCycle();
}
void cycleComplete(){
 stopMotor();
 if(mode==HOME){homed=true;faultCode="-";done=1;finish();return;}
 if(mode!=PATH&&mode!=MANUAL){fail("STATE");return;}
 stock--;used++;total++;done++;dirty=true;
 usage.cycles++;usage.distanceMm+=lroundf(v("spacing")*10.0f);
 usage.cycleMs=averageMs(usage.cycleMs,millis()-cycleStart+vi("settle"));usageDirty=true;
 if(stock<=0){stopAll();enter(EMPTY);return;}
 if(used>=STACK){beginIndex();return;}
 if((mode==PATH&&done>=target)||(mode==MANUAL&&manualFinish)){finish();return;}
 beginCycle();
}
void taskTick(){
 if(paused||stage==IDLE||stage==EMPTY||stage==FAULT)return;
 uint32_t t=millis(),dt=t-entered;
 if((stage==EXIT_E||stage==FIND_E||stage==POST_E)&&t-cycleStart>(uint32_t)vi("cycleMax")){fail("EJECTOR_TIMEOUT");return;}
 if(stage>=INDEX_CLEAR&&stage<=INDEX_BUMP&&t-indexStart>(uint32_t)vi("indexMax")){fail("CAROUSEL_TIMEOUT");return;}
 switch(stage){
 case SETTLE:
  if(dt>=(uint32_t)vi("settle")){motorStart=cycleStart=t;enter(se.stable?EXIT_E:FIND_E);}
  break;
 case EXIT_E:motorOutput();if(!se.stable)enter(FIND_E);break;
 case FIND_E:motorOutput();if(se.stable)enter(POST_E);break;
 case POST_E:
  motorOutput();
  if(dt>=(uint32_t)vi("post")){
   stopMotor();
   if(se.stable){fail("EJECTOR_STUCK");break;}
   if(vi("brake")>0){enter(BRAKE);}
   else cycleComplete();
  }break;
 case BRAKE:
  digitalWrite(IN1,LOW);digitalWrite(IN2,LOW);pwm(ENA,0,255);
  if(dt>=(uint32_t)vi("brake"))cycleComplete();
  break;
 case INDEX_CLEAR:carousel(vi("spin"));if(!sc.stable)enter(INDEX_FIND);break;
 case INDEX_FIND:carousel(vi("spin"));if(sc.stable)enter(INDEX_EXIT);break;
 case INDEX_EXIT:carousel(vi("spin"));if(!sc.stable){carousel(vi("neutral"));enter(INDEX_WAIT);}break;
 case INDEX_WAIT:carousel(vi("neutral"));if(dt>=(uint32_t)vi("bumpWait")){if(vi("bumpMs")==0)afterIndex();else enter(INDEX_BUMP);}break;
 case INDEX_BUMP:carousel(vi("bump"));if(dt>=(uint32_t)vi("bumpMs"))afterIndex();break;
 default:break;
 }
}
bool configAllowed(){return stage==IDLE||stage==FAULT||stage==EMPTY;}
void sendCfg(){
 for(auto &p:cfg){char b[55];snprintf(b,sizeof(b),"C %s %.4g",p.key,p.value);say(b);delay(10);}ack("CONFIG");
}
bool readInt(const char*s,int &out){if(!s)return false;char*e;long x=strtol(s,&e,10);if(*e||x<INT32_MIN||x>INT32_MAX)return false;out=(int)x;return true;}
void command(char *line){
 char *save=nullptr,*cmd=strtok_r(line," ",&save);
 if(!cmd)return;
 char *a=strtok_r(nullptr," ",&save),*b=strtok_r(nullptr," ",&save),*c=strtok_r(nullptr," ",&save);
 int n=0,x=0,y=0;
 if(!strcmp(cmd,"PING")){lastPing=millis();return;}
 if(!strcmp(cmd,"STATUS")){status();return;}
 if(!strcmp(cmd,"STATS")){sendUsage();return;}
 if(!strcmp(cmd,"PAUSE")){pauseMotion();ack("PAUSE");return;}
 if(!strcmp(cmd,"CANCEL")){cancel();ack("CANCEL");return;}
 if(!strcmp(cmd,"RESUME")){if(!paused){err("NOT_PAUSED");return;}lastPing=millis();resumeMotion();ack("RESUME");return;}
 if(!strcmp(cmd,"GET")){if(!configAllowed()&&!paused){err("BUSY");return;}sendCfg();return;}
 if(!strcmp(cmd,"SET")){
  if(!configAllowed()||!a||!b){err("BUSY_OR_PARAM");return;}
  char *end=nullptr;float z=strtof(b,&end);
  for(auto &p:cfg)if(!strcmp(a,p.key)){
   if(*end||!isfinite(z)||z<p.lo||z>p.hi||(p.integer&&z!=roundf(z))){err("VALUE");return;}
   // Cross-parameter validation is done on SAVE and before movement.
   if(p.value!=z&&(!strcmp(p.key,"polE")||!strcmp(p.key,"polC")||!strcmp(p.key,"motorInvert"))){homed=false;stockKnown=false;stage=IDLE;mode=NONE;}
   p.value=z;stopAll();se.reset();sc.reset();steering(0);dirty=true;
   char k[45];snprintf(k,sizeof(k),"SET %s",p.key);ack(k);return;
  }err("UNKNOWN_KEY");return;
 }
 if(!strcmp(cmd,"SAVE")||!strcmp(cmd,"LOAD")||!strcmp(cmd,"DEFAULT")){
  if(!configAllowed()){err("BUSY");return;}
  if(!strcmp(cmd,"SAVE")){
   if(!validConfig()){err("CONFIG_LIMITS");return;}
   for(auto &p:cfg)prefs.putFloat(p.key,p.value);
  } else if(!strcmp(cmd,"LOAD"))loadCfg();
  else for(auto &p:cfg)p.value=p.def;
  stopAll();se.reset();sc.reset();steering(0);ack(cmd);return;
 }
 if(!strcmp(cmd,"STEER")){
  if(!readInt(a,n)||n<-100||n>100){err("VALUE");return;}
  if(!configAllowed()&&mode!=MANUAL){err("BUSY");return;}
  if(!validConfig()){err("CONFIG_LIMITS");return;}steering(n);return;
 }
 if(!validConfig()){err("CONFIG_LIMITS");return;}
 if(!strcmp(cmd,"FULL")){
  if(!homed||paused||!configAllowed()||stage==FAULT){err("ALIGN_REQUIRED");return;}
  if(!stockKnown||stock<CAPACITY){usage.reloads++;usageDirty=true;}
  if(stage==EMPTY){
   // Reload all seven stacks, without changing carousel orientation.
   stock=CAPACITY;stockKnown=true;
   if(mode==PATH&&done<target){beginIndex();}
   else {mode=REFILL;beginIndex();}
  } else {stock=CAPACITY;stockKnown=true;col=1;used=0;dirty=true;}
  ack("FULL");return;
 }
 if(!strcmp(cmd,"REVERSE")){err("NO_REVERSE");return;}
 if(!strcmp(cmd,"HOME")||!strcmp(cmd,"INDEX")){
  if(!configAllowed()){err("BUSY");return;}
  stockKnown=false;stock=0;faultCode="-";paused=false;done=0;target=1;job=0;
  if(!strcmp(cmd,"INDEX")){mode=TEST_INDEX;beginIndex();}
  else {mode=HOME;homed=false;beginCycle();}
  ack(cmd);return;
 }
 if(!strcmp(cmd,"ENDMAN")){
  if(mode!=MANUAL){err("NOT_MANUAL");return;}
  manualFinish=true;
  if(stage==SETTLE){paused=false;finish();}
  else if(stage==EMPTY){mode=NONE;dirty=true;}
  else if(inMotion()){lastPing=millis();if(paused)resumeMotion();}
  ack("ENDMAN");return;
 }
 if(!strcmp(cmd,"MAN")&&mode==MANUAL&&inMotion()){
  if(!readInt(a,n)||n<-100||n>100){err("VALUE");return;}
  manualFinish=false;steering(n);lastPing=millis();if(paused)resumeMotion();ack("MAN");return;
 }
 if(!strcmp(cmd,"RUN")||!strcmp(cmd,"MAN")){
  if(stage!=IDLE||!homed||!stockKnown||stock<=0){err("NOT_READY");return;}
  if(!strcmp(cmd,"RUN")){
   if(!readInt(a,n)||!readInt(b,x)||!readInt(c,y)||n<1||x<-100||x>100||y<1||y>500){err("VALUE");return;}
   job=n;done=0;target=y;mode=PATH;angleCmd=x;
  }else{
   if(!readInt(a,x)||x<-100||x>100){err("VALUE");return;}
   job=0;done=0;target=0;mode=MANUAL;manualFinish=false;angleCmd=x;
  }
  lastPing=millis();beginCycle();ack(cmd);return;
 }
 err("UNKNOWN_COMMAND");
}
void setup(){
 Serial.begin(115200);
 pinMode(IN1,OUTPUT);pinMode(IN2,OUTPUT);pinMode(ENA,OUTPUT);
 digitalWrite(IN1,LOW);digitalWrite(IN2,LOW);digitalWrite(ENA,LOW);
 pinMode(SW_C,INPUT_PULLUP);pinMode(SW_E,INPUT_PULLUP);
 prefs.begin("domino-v1",false);loadCfg();loadUsage();
 pwmSetup(ENA,0,1000,8);pwmSetup(STEER,2,50,16);pwmSetup(CAROUSEL,4,50,16);
 stopAll();steering(0);se.reset();sc.reset();
 incoming=xQueueCreate(24,sizeof(Message));
 BLEDevice::init("Carlo.Mes Domino Studio");
 BLEServer *server=BLEDevice::createServer();server->setCallbacks(new ServerCallbacks);
 BLEService *svc=server->createService(SERVICE);
 tx=svc->createCharacteristic(TX_UUID,BLECharacteristic::PROPERTY_NOTIFY);tx->addDescriptor(new BLE2902);
 BLECharacteristic *rx=svc->createCharacteristic(RX_UUID,BLECharacteristic::PROPERTY_WRITE);rx->setCallbacks(new RxCallbacks);
 svc->start();BLEAdvertising *adv=BLEDevice::getAdvertising();adv->addServiceUUID(SERVICE);adv->setScanResponse(true);adv->start();
 lastPing=millis();lastUsageTick=lastUsageSave=millis();
}
void loop(){
 uint32_t now=millis();
 if(inMotion()&&!paused){usage.activeMs+=now-lastUsageTick;usageDirty=true;}
 lastUsageTick=now;
 se.tick();sc.tick();
 if(lost){lost=false;pauseMotion();xQueueReset(incoming);BLEDevice::startAdvertising();dirty=true;}
 if(overflowed){overflowed=false;xQueueReset(incoming);pauseMotion();err("RX_OVERFLOW");}
 if(inMotion()&&(!connected||millis()-lastPing>(uint32_t)vi("watchdog")))pauseMotion();
 Message m;
 if(connected){for(int i=0;i<5&&xQueueReceive(incoming,&m,0)==pdTRUE;i++){command(m.text);if(!connected){pauseMotion();break;}}}
 taskTick();
 // Never write flash while a motor is energized. Checkpoint at safe boundaries,
 // at least every column when possible, and shortly after stopping.
 bool quiet=paused||!inMotion();
 if(usageDirty&&(quiet||stage==SETTLE)&&
   (usage.cycles-savedCycles>=STACK||millis()-lastUsageSave>=(quiet?2000UL:30000UL)))saveUsage();
 if(connected&&millis()-lastUsageReport>=2000)sendUsage();
 if(connected&&(dirty||millis()-lastStatus>=400))status();
 delay(2);
}
