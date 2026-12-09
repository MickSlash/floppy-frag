# FLOPPY FRAG

**Uno sparatutto arena 3D multigiocatore completo che sta in un floppy disk da 1,44 MB.**

Engine 3D, fisica, 17 armi, 6 mappe, 8 modalità, bot, multiplayer con server autoritativo, editor
di mappe, editor di armi, tutorial, audio e musica: tutto in **un solo file HTML di circa 297 KB**,
cioè circa il 20% di un floppy. Nessuna texture, nessun file audio, nessuna libreria, nessun CDN:
ogni cosa è generata dal codice. Sul floppy c'è posto anche per il server (circa 93 KB).

**Gioca: <https://floppy-frag-eu.onrender.com>** (hosting gratuito: dopo un periodo di inattività il primo
caricamento può richiedere 20–60 secondi). [English](README.md)

![Gameplay](docs/img/gameplay.gif)

| | |
|---|---|
| ![Menu](docs/img/menu.png) | ![Floppy Arena](docs/img/map-floppy-arena.png) |
| ![Neon Factory](docs/img/map-neon-factory.png) | ![Sky Islands](docs/img/map-sky-islands.png) |
| ![Editor mappe](docs/img/map-editor.png) | ![Editor armi](docs/img/weapon-editor.png) |
| ![R-144 Redline](docs/img/redline.gif) | ![ARC-X Emerald Storm](docs/img/arcx.gif) |

## Giocare subito

**Offline (nessuna installazione):** apri `dist/index.html` (dopo `npm run build`) in un browser moderno. Bot, allenamento,
tutorial, Sandbox e i due editor funzionano senza rete.

**Con gli amici:**

```
node dist/server.js
```

poi apri `http://localhost:8080` (dagli altri dispositivi: `http://<ip-del-pc>:8080`). Serve solo
Node.js 20 o superiore; il server non ha dipendenze. Per pubblicarlo su Internet con HTTPS/WSS vedi
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (nginx, Caddy, systemd, Docker).

**Dal floppy:** `dist/floppyfrag.img` è un'immagine FAT12 da 1.474.560 byte con `INDEX.HTM`,
`SERVER.JS` e `README.TXT`. Scrivila su un dischetto o montala e apri `INDEX.HTM`.

**Su iPad / iPhone (iOS 12 o superiore):** la cartella `ios/` contiene un'app nativa (un guscio
WKWebView con il gioco dentro, giocabile offline; online usa il server pubblico). L'IPA viene
compilata da GitHub Actions (`.github/workflows/ios.yml`) ed è firmata solo ad-hoc: va installata con
uno strumento di sideloading (Sideloadly, AltStore) o su un dispositivo con jailbreak.
**Non è stata provata su un dispositivo reale.**

**Su Android:** `android/` contiene un'app nativa (WebView con il gioco dentro), compilata da GitHub
Actions (`.github/workflows/android.yml`) in un APK di circa 110 KB, firmato con una chiave di debug creata
durante la build. Il gioco gira dentro l'app da
Android 5.0; su Android 4.1–4.4 il WebView di sistema non ha WebGL, quindi l'app apre il gioco nel
browser (Chrome 71 o Firefox 68, le ultime versioni per quei sistemi).
**Browser vecchi:** il server offre anche `/legacy.html`, lo stesso gioco compilato per motori del
2018 circa (Safari 12, Chrome 63+, Firefox 68); la pagina normale ci reindirizza da sola.
**Nessuna di queste varianti è stata provata su un dispositivo reale.**

## Cosa c'è dentro

- **Modalità:** Tutti contro tutti, Scontro a squadre, Gun Game, Instagib, Re della Collina,
  Sopravvivenza cooperativa a ondate, Modalità Festa (regole a sorpresa che ruotano), Sandbox.
- **Armi:** Blipper, Rattler, Buzzbee, Confetti Cannon, Longshot, Fizz Rocket, Lobber, Zapline,
  Goo Blaster, Yoink (cannone gravitazionale), Pinball (colpi che rimbalzano), Quackzooka
  (anatre esplosive), più sei armi nate da disegni originali: **R-144 Redline** (fucile al plasma
  con colpo caricato e surriscaldamento) **ARC-X Emerald Storm** (balestra elettrica con fulmini
  a catena, vortice e Carica Perfetta), **SPIKE-X** (spike con cavo che aggancia il nemico e lo
  trascina su una seconda spike), **BLAST-BLAH "Karen's Wrath"** (fucile sonoro comico: il caricatore
  è un personaggio che commenta la partita, sei Mini-Karen a grappolo, Rage Meter e Manager Meltdown),
  **Data Bomb** (dispositivo a due protocolli: esplosione di dati,
  campo di corruzione, reazione "Error 404") e **VOLT-CLUSTER** (fucile a energia con lanciagranate a
  grappolo: sei globi che rimbalzano, Chain Reaction colpendoli al volo, nucleo che si carica fino
  all'Overcharge). Ognuna ha fuoco principale e speciale, un suo suono e un
  suo ruolo. Vedi [docs/WEAPONS.md](docs/WEAPONS.md).
- **Mappe:** Floppy Arena, Neon Factory, Sky Islands, Tiny Town, Retro Lab, Gravity Pit, più un
  generatore procedurale di arene ("Genera Arena") con controllo automatico di raggiungibilità.
- **Bot:** 5 difficoltà (Principiante → Incubo), 6 personalità, difficoltà adattiva; vedono solo
  ciò che è in linea di vista, mirano con errore e tempi di reazione, funzionano su qualsiasi mappa
  e con le armi create dai giocatori. Riempiono le stanze online e cedono il posto agli umani.
- **Tre stili di gioco:** *Divertimento Facile* (mira assistita generosa, fuoco automatico,
  protezione dopo il rientro, meno pulsanti), *Classico*, *Esperto*. L'host di una stanza decide
  quanta assistenza è consentita.
- **Accessibilità:** tutorial di un minuto, sensibilità, campo visivo, modalità daltonismo (nemici
  ▲ e alleati ● distinguibili anche senza colore), suoni mostrati sullo schermo, tremolio e lampi
  regolabili, riduzione del movimento, dimensione dell'interfaccia, mirino personalizzabile.
- **Mobile:** levetta virtuale, trascinamento per guardare, pulsanti riposizionabili, layout per
  mancini, gamepad, safe area, risoluzione dinamica, risparmio batteria.
- **Multiplayer:** server autoritativo, predizione lato client, riconciliazione, interpolazione,
  snapshot delta binari (circa 3,3 KB/s per giocatore in 8), lag compensation limitata a 300 ms,
  stanze pubbliche e private, link d'invito, squadre, pronto, voto mappa, rivincita, riconnessione
  (un bot tiene il posto), espulsione, limiti anti-abuso.
- **Editor:** [mappe e armi](docs/EDITORS.md), utilizzabili anche con un dito, con salvataggio
  locale, file e codici da condividere; i contenuti vengono validati dal server.
- **Lingue:** italiano e inglese.
- **Niente** pubblicità, acquisti, registrazione o telemetria.

## Controlli

| | Tastiera e mouse | Touch | Gamepad |
|---|---|---|---|
| Muovi | W A S D | levetta sinistra | levetta sinistra |
| Guarda | mouse | trascina a destra | levetta destra |
| Spara / speciale (tieni premuto per caricare) | clic sinistro / destro | SPARA / ALT | RT / LT |
| Salta, corri, abbassati | Spazio, Shift, C | SALTA, levetta a fondo, ▼ | A, L3, B |
| Ricarica, cambia arma | R, 1-9 / rotella / Q | ↻, ⇄ | X, LB / RB |
| Punteggi, menu, guarda l'arma | Tab, Esc, I | ≡, ❚❚ | Back, Start |

## Sviluppo

```
npm install            # solo strumenti di sviluppo: esbuild e playwright-core
npm run build          # dist/index.html, dist/server.js, dist/floppyfrag.img + docs/SIZE_REPORT.md
npm test               # test unitari e di integrazione (node:test)
npm run e2e            # test end-to-end con browser reali (Microsoft Edge headless)
npm run shots          # rigenera screenshot e GIF della documentazione
node test/bench.mjs    # benchmark del server
npm run dev            # server dai sorgenti
```

La build **fallisce** se il client supera 1.450.000 byte. La dimensione misurata è quella reale del
file, non quella compressa.

Il 9/12/2026 `npm test` ha eseguito 249 test, tutti superati in due esecuzioni su tre. Nell'altra è fallito
un test di integrazione: due globi del VOLT-CLUSTER finiti nello stesso istante sono arrivati ai due client in
ordine diverso. I risultati end-to-end sono in [docs/TEST_REPORT.md](docs/TEST_REPORT.md).

## Documentazione

| | |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | architettura dell'engine |
| [docs/PROTOCOL.md](docs/PROTOCOL.md) | protocollo di rete binario |
| [docs/EDITORS.md](docs/EDITORS.md) | editor di mappe e di armi |
| [docs/WEAPONS.md](docs/WEAPONS.md) | R-144 Redline, ARC-X Emerald Storm, SPIKE-X, Data Bomb, VOLT-CLUSTER e BLAST-BLAH: meccaniche, modello, costo in byte |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | messa in produzione, HTTPS/WSS, reverse proxy, Docker |
| [docs/SIZE_REPORT.md](docs/SIZE_REPORT.md) | dimensioni per componente (generato dalla build) |
| [docs/PERFORMANCE.md](docs/PERFORMANCE.md) | prestazioni misurate e cosa non è stato misurato |
| [docs/TEST_REPORT.md](docs/TEST_REPORT.md) | risultati dei test e loro limiti |
| [docs/PLAYTEST_CHECKLIST.md](docs/PLAYTEST_CHECKLIST.md) | checklist per le prove manuali su dispositivi reali |

## Limiti noti

- I test automatici girano su Edge headless con WebGL software (emulazione). **Nessuna prova su
  telefoni, tablet, Safari o Firefox reali è stata eseguita**: usa la checklist di playtest.
- Gli obiettivi di frame rate su dispositivi reali non sono stati misurati (vedi PERFORMANCE.md).
- Il supporto a 16 giocatori è verificato lato server e con client automatici, non con 16 persone.
- Un test di integrazione può fallire per questioni di tempi (vedi *Sviluppo*); TEST_REPORT.md elenca i
  controlli end-to-end che sono risultati instabili.
- La documentazione tecnica è in inglese; questo file e la checklist sono in italiano.

## Come è stato sviluppato

Ho progettato il gioco e scritto io una parte del codice; il resto è stato scritto con agenti di
programmazione IA (Claude Code) seguendo le mie istruzioni. Ho rivisto quello che producevano e ho provato
il gioco. I commit scritti così hanno il trailer `Co-Authored-By`.

Le sei armi concept nascono da miei disegni 2D. Li ho trasformati in modelli 3D in Blender con script Python,
in parte scritti da me e in parte con Claude Code, e i modelli generati dal codice del gioco si basano su
quelli. I disegni e i file di Blender non fanno parte di questo repository.

## Licenza

Codice e documentazione: [MIT](LICENSE). I disegni originali e i file di Blender delle sei armi concept non
sono in questo repository e non sono coperti dalla licenza: vedi [NOTICE.md](NOTICE.md).
