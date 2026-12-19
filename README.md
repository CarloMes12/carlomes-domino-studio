# Carlo.Mes Domino Studio

**Disegna. Crea. Lascia il segno.**

Telecomando e Designer di percorsi per il robot posa-domino. Web Bluetooth BLE, firmware ESP32 DevKit V1, sette colonne da 19 domino (133 cicli per ricarica). Il sito non richiede Supabase, account, rete Wi-Fi del robot o un'app dedicata.

## Aprire il sito e installare il firmware

- Sito GitHub Pages: https://carlomes12.github.io/carlomes-domino-studio/ (richiede che Pages sia attivo su `main`, cartella `/`).
- Usa Chrome su Android con Bluetooth e permessi attivi; in alternativa un browser desktop compatibile. Web Bluetooth richiede HTTPS o localhost. Chrome su iPad/iOS non offre in generale lo stesso supporto di Android: verificare la disponibilità effettiva di `navigator.bluetooth`.
- Scarica [CarloMes_DominoStudio.ino](firmware/CarloMes_DominoStudio/CarloMes_DominoStudio.ino) dalla Home oppure dal repository.
- Arduino IDE: installa il supporto schede **esp32 by Espressif Systems** (firmware progettato per Arduino-ESP32 2.x/3.x); seleziona **ESP32 Dev Module**, porta USB corretta e carica il file. Non occorrono librerie aggiuntive, token, SSID o password. Non modificare il sorgente.
- Scarica o stampa il [QR code per il robot](qr-domino-studio.png), che punta al sito Pages.
- Accendi il robot, apri il sito e premi **Connetti robot**. Seleziona `Carlo.Mes Domino Studio`. Solo dopo la connessione si apre lo studio. Il pulsante Modalità dimostrativa permette di usare lo studio con un robot virtuale senza Bluetooth, con configurazione e bozze separate. Esci dalla dimostrazione per tornare alla schermata di accesso.

## Cablaggio

| Etichetta | ESP32 | Componente |
| --- | --- | --- |
| E | GPIO 25 | ENA L298N (rimuovere jumper ENA) |
| A | GPIO 26 | IN1 L298N |
| I | GPIO 27 | IN2 L298N |
| S | GPIO 18 | Segnale servo sterzo 180° |
| R | GPIO 19 | Segnale servo carosello 360° |
| C | GPIO 32 | Microswitch carosello NO |
| D | GPIO 33 | Microswitch espulsore NO |
| G | GND | Comune a driver, servo, batteria e switch COM |
| B | VIN/5V | Alimentazione regolata 5 V (verificare la scheda) |

Motore TT sui terminali OUT1/OUT2 del canale A del driver. Verificare che il motore giri nel verso di avanzamento; l'inversione è configurabile. I microswitch sono di default attivi LOW con pull-up interno: NO al GPIO, COM a GND, NC non collegato. Non applicare 5 V ai GPIO dell'ESP32. I servo richiedono l'alimentazione conforme alle loro specifiche (tipicamente 5 V), **non** la linea 3,3 V della scheda. Verificare che riconoscano il segnale di controllo a 3,3 V.

**Importante alimentazione:** il regolatore integrato di molti moduli L298N non è dimensionato per alimentare due servomotori e un ESP32 contemporaneamente, specie durante i picchi di corrente o a batteria scarica. Verificare con un adulto la scheda effettiva, la sua tensione di ingresso, jumper 5V-EN, corrente di uscita, temperatura e assorbimento prima di collegare la macchina completa. Non collegare due uscite 5 V tra loro. Non usare l'uscita 5 V del L298N come alimentazione dei servo senza una specifica adeguata; se necessario utilizzare un'alimentazione regolata separata correttamente dimensionata. Prove iniziali con ruote sollevate, motore libero, mani lontane da ruote, ingranaggi e carosello; interruttore generale raggiungibile. Non lasciare il robot acceso incustodito. Non è un sistema di sicurezza certificato e non dispone di sensori ostacoli.

## Primo avvio

1. Apri **Impostazioni** (ingranaggio). Verifica a macchina ferma che premendo i due microswitch in diagnostica ciascuno passi da inattivo ad attivo e viceversa.
2. **Rimuovi completamente il carosello**, solleva le ruote dal pavimento e premi **Allinea espulsore**. Il motore avanza fino a un ciclo del microswitch, poi esegue il tempo di rilascio originale (300 ms). Se il finecorsa rimane attivo o non si rileva, si arresta.
3. Verifica senso, centro e limiti dello sterzo. Il servo 360° deve essere fermo in posizione neutra (91 nel progetto originale). Regola con carosello vuoto.
4. Monta il carosello vuoto. Premi **Ruota una colonna** e verifica che passi esattamente alla successiva e che questa sia allineata al foro di rilascio. Il firmware ignora l'eventuale scatto già attivo, cerca quello successivo, lo supera, attende 100 ms e riallinea con il comando inverso per 170 ms. Se non corrisponde alla meccanica reale, regola i valori prima di caricare. Un microswitch non identifica la colonna assoluta: l'allineamento iniziale e la verifica visiva sono indispensabili.
5. Posiziona una colonna allineata all'uscita e riempi **tutte** le 7 colonne, ciascuna con 19 domino. Conferma 133 domino. La prima colonna fisica è la colonna logica 1.
6. Prova la guida dal vivo con un breve tratto, poi misura distanze e raggi di curvatura. Non avviare un percorso lungo prima di aver verificato il rilascio e il cambio della prima colonna.
7. Ogni 19 cicli il robot ferma il motore, ruota il carosello e riprende. Dopo 133 cicli attende ricarica completa. Riempi tutti gli scomparti senza spostare il carosello, poi conferma il popup. Il carosello avanza alla nuova prima colonna. Il percorso riprende (se restano movimenti). Non ricaricare parzialmente.

Il microswitch dell'espulsore misura cicli meccanici, non la presenza effettiva di una tessera. Un blocco o una colonna caricata male può alterare il conteggio.

## Calibrazione

Nella sezione **Calibrazione guidata**, avvia una linea di 10 domino o una curva di 12 domino a sterzo massimo. Dopo la prova il sito chiede la misura e propone distanza media o raggio, da applicare e salvare. Modifica ogni valore dalla pagina Impostazioni. **Applica per prova** invia i valori RAM; **Salva nell'ESP32** scrive nella memoria NVS. I valori vengono letti a ogni connessione e sono condivisi fra dispositivi. Esportazione/importazione della configurazione e ripristino sono disponibili.

Valori meccanici iniziali dalla versione V3 del progetto DIY Machines: PWM 120/255; centro 90°, escursione 40° per lato; neutro 91, rotazione 105, inversione 78, tempo inversione 170 ms, movimento dopo switch 300 ms. La geometria iniziale (3 cm per ciclo, 20 cm interasse, 20×32 cm corpo, 40 cm raggio minimo, 16 cm tra uscita e centro corpo) è **solo un'ipotesi da sostituire con misure reali**.

- Distanza: posa 10–15 tessere in linea, misura la distanza tra prima e ultima e dividi per il numero di intervalli (N−1).
- Sterzo: in sicurezza, verifica il centro a 0% e i limiti a destra e sinistra. Regola finché la macchina non forza i finecorsa meccanici.
- Raggi: su superficie ampia, traccia una curva con sterzo massimo a sinistra/destra. Misura il raggio della traiettoria dei domino, non del bordo del robot. Inserisci separatamente i due raggi.
- Interasse: misura da asse anteriore a posteriore.
- Dimensioni e offset: misura ingombro reale e distanza longitudinale tra il punto di posa e il centro del corpo per gli avvisi di prossimità.
- Timeout: devono superare il tempo normale del ciclo/rotazione di poco, non essere aumentati per mascherare un guasto. Il watchdog interrompe il movimento anche se il browser smette di comunicare.

## Designer

Nuovo percorso, galleria di 12 forme o importazione TXT. Disegna un tratto continuo, partendo dal punto verde e orientando il robot secondo la freccia. Puoi proseguire dal punto arancione. Le coordinate sono espresse in cm. Imposta larghezza e altezza dell'area, scala o adatta il percorso. Annulla/ripristina le modifiche, salva il TXT e simula prima di avviare.

La galleria contiene 12 forme costruite con curve tangenti e dimensionate automaticamente per i raggi di sterzata configurati, con margine per il corpo del robot. I preset non vengono compressi in un riquadro di dimensioni fisse: alcuni richiedono più spazio. Per un disegno libero, **Adatta al robot** propone una versione arrotondata o ingrandita solo su richiesta, se la verifica geometrica riesce; Annulla ripristina il tratto originale e l’area. Il sito conserva il tratto originale e lo campiona alla distanza per ciclo. La visualizzazione iniziale mostra il disegno originale. Attiva **Traiettoria robot** per confrontare la stima del movimento fisico con il tratto. Se lo scostamento stimato supera 8 cm o due distanze per ciclo (il maggiore dei due valori), o se il disegno/la stima esce dall’area di lavoro, il sito blocca l’avvio reale; ingrandisci o correggi il disegno oppure verifica la calibrazione. Non esiste localizzazione reale. Gli avvisi di curve, uscita area e possibili collisioni sono geometrici e approssimativi; lascia spazio e sorveglia il robot. Le forme sono volutamente aperte; alcune possono richiedere un ridimensionamento importante. I percorsi si eseguono solo in avanti. Il valore di 40° nel codice originale riguarda l’escursione del servomotore e non determina da solo il raggio in centimetri; quest’ultimo va misurato a macchina montata.

Il sito invia segmenti limitati (angolo, numero di domino) all'ESP32; il firmware esegue i cicli con antirimbalzo e cambia colonna. Il Designer mostra lo stato ricevuto, non una conferma ottica della posa. Pausa immediata, ripresa esplicita, annullamento sempre disponibile. Un annullamento nel mezzo di un ciclo o un timeout invalida l'allineamento e richiede un nuovo primo avvio. Chiudendo la pagina, passando in background o perdendo BLE, il robot si mette in pausa. Non spegnerlo durante la pausa se vuoi recuperare la stessa sessione. Il sito salva il disegno e la sequenza locale e richiede la conferma di posizione al recupero; se la macchina è stata spenta o il job non corrisponde, non riparte automaticamente. Le impostazioni persistono in NVS, l’inventario e la posizione meccanica **no**: vanno confermati fisicamente dopo ogni accensione.

### Formato TXT V1

JSON UTF-8 con estensione .txt, senza SVG. Esempio:
```json
{
  "format": "CarloMes-DominoStudio",
  "version": 1,
  "name": "Curva di prova",
  "units": "cm",
  "canvas": {"width": 300, "height": 200},
  "startHeading": 0,
  "points": [[30,100],[60,100],[90,102],[120,112],[150,130],[180,155]]
}
```
Coordinate x verso destra e y verso il basso. I punti sono un percorso continuo, ordinato. La direzione iniziale viene ricalcolata dal primo tratto, in gradi rispetto alla destra, positivo in senso orario. La configurazione geometrica resta nell'ESP32; non si applicano automaticamente parametri meccanici provenienti da un file percorso. Limite 12.000 punti, 4.000 cicli per percorso.

## Controllo dal vivo

Il telecomando ha quattro tasti: **↑ Avanti** (un singolo tocco avvia la posa continua), **← Sinistra** e **→ Destra** (tenere premuto per sterzare, rilasciare per tornare dritto), **■ STOP** (arresto immediato). Dopo STOP è possibile riprendere in avanti senza perdere il ciclo corrente. Quando si lascia la guida con il ciclo sospeso, si può mantenere il robot fermo oppure autorizzare il completamento del solo ciclo in corso per passare al Designer. La perdita del Bluetooth, una pagina nascosta o un timeout arrestano il movimento. Nessun comando di retromarcia è disponibile nel sito o nel firmware V1.4. La polarità del motore è una correzione di cablaggio, da verificare a carosello rimosso; non è una marcia di guida.

In modalità demo un domino viene posato ogni **7 secondi**, più **2 secondi** per ogni cambio colonna. La pausa conserva il tempo del ciclo ancora da completare. La simulazione di anteprima del Designer rimane accelerata e non consuma l’inventario. Nella macchina reale il tempo di posa dipende dalla meccanica e il conteggio deriva sempre dal microswitch. Timeout ciclo predefinito per nuove configurazioni: 15 s, per consentire cicli da 5–10 s. Se un'impostazione è già stata salvata nell'ESP32, rimane valida: verifica il timeout rispetto al ciclo misurato e non aumentarlo per nascondere un inceppamento.


## Novità V1.3

1. **Orientamento:** rotazione 0°, 90°, 180°, 270° (scambia le dimensioni dell’area quando necessario), specchio orizzontale. Il disegno mantiene le proporzioni; Annulla/Ripristina sono disponibili.
2. **Inverti partenza:** inverte l’ordine dei punti e ricalcola la freccia di partenza. Il robot posa sempre avanzando, non in retromarcia.
3. **Tempo stimato:** stima da durata media dei cicli e dei cambi colonna misurati dal firmware; prima delle misure usa 7 s/ciclo e 2 s/cambio. Durante la posa mostra il residuo; esclude le pause per le ricariche. Il tempo reale varia con velocità, servo e batteria.
4. **Velocità intelligente:** impostazione ESP32 (attiva inizialmente con riduzione massima del 15%, regolabile 0–40%). Riduce proporzionalmente il PWM in curva, solo nella ricerca dello scatto dell’espulsore, lasciando invariato il PWM della fase post-switch e il numero di cicli. La velocità minima è 50/255. Prima della posa verificare con ruote sollevate e poi con una breve curva che il motore non si blocchi: se necessario diminuire il rallentamento o disattivarlo. Ricalibrare distanza e raggi se si cambia velocità.
5. **Avvisi sonori:** tre segnali distinti per ricarica, fine e guasto. Impostazione locale del browser; richiede una pagina aperta e audio consentito. Gli avvisi visivi e gli arresti indipendenti del firmware rimangono.
6. **Le mie creazioni:** ultimi 20 percorsi completati in questo browser, con anteprima, data, cicli e durata trascorsa. Riapri e salva TXT. Le prove demo hanno archivio separato. Non è un backup remoto.
7. **Statistiche robot:** cicli, distanza stimata in base alla distanza calibrata al momento di ciascun ciclo, caricamenti completi confermati (incluso primo carico) e tempo operativo (anche test, esclusi intervalli in pausa). Sono conservati in un unico record NVS, con salvataggi a motori fermi, a intervalli o ai cambi colonna quando possibile. Un'interruzione improvvisa di alimentazione può perdere gli ultimi cicli o secondi non ancora salvati. Reset configurazione non azzera i contatori. Non verificano fisicamente la presenza della tessera.
8. **Checklist automatica:** controlla connessione, configurazione letta e meccanismo allineato e fermo, compatibilità geometrica e disponibilità di domino. Confermare manualmente posizione, orientamento, percorso libero da ostacoli e carico reale; le ricariche necessarie non bloccano un percorso valido.

Per utilizzare velocità adattiva e statistiche permanenti scaricare il nuovo INO dalla pagina di ingresso e caricarlo sull'ESP32. Le impostazioni precedenti compatibili vengono mantenute; un firmware precedente non offre i due nuovi parametri o le statistiche. Le lettere dei cavi e tutti i GPIO restano invariati.

## Test e limiti V1.4

`node tests/planner.test.cjs` verifica il planner e il formato di importazione. Il workflow GitHub Actions compila ogni aggiornamento per Arduino-ESP32 3.3.5 / ESP32 Dev Module e verifica l’interfaccia con Playwright e Bluetooth simulato. Il codice non costituisce collaudo hardware; verificare sul banco prima di usare la macchina. Non sono inclusi sensori ToF, importazione SVG o componenti extra.

Meccanica e valori di riferimento: [DIY Machines – RC Domino Laying Machine](https://www.diymachines.co.uk/rc-domino-laying-machine), [repository originale](https://github.com/DIY-Machines/RC-Domino-Machine-V1). Firmware e interfaccia Carlo.Mes implementati separatamente. Documentazione: [Arduino-ESP32 LEDC](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/ledc.html), [Web Bluetooth](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API).
