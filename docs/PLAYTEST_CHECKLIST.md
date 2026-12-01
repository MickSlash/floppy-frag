# Checklist per il playtest manuale

Da eseguire su dispositivi reali. I test automatici (vedi [TEST_REPORT.md](TEST_REPORT.md)) girano
su Edge headless con WebGL software: **non sostituiscono** queste prove. Segna ✔ / ✘ e annota
dispositivo, browser e versione.

Avvio: `node dist/server.js`, poi apri `http://<ip-del-pc>:8080` dai dispositivi sulla stessa rete.

## 1. Primo avvio (persona che non gioca mai)
- [ ] La schermata "Come vuoi giocare?" è chiara senza spiegazioni a voce.
- [ ] Con **Divertimento Facile** la persona è in partita entro pochi secondi.
- [ ] Il tutorial si completa in meno di 90 secondi senza aiuto esterno.
- [ ] Dopo 3 minuti contro bot Principiante la persona ha fatto almeno qualche eliminazione e si diverte.
- [ ] Nessun termine tecnico incomprensibile nei menu (IT e EN).

## 2. PC (Windows / Linux / macOS — Chrome, Edge, Firefox, Safari)
- [ ] Il mouse viene catturato al clic e rilasciato con Esc (menu di pausa).
- [ ] WASD, salto, corsa, accovacciamento, ricarica, cambio arma (1-9, rotella, Q).
- [ ] 60 fps stabili (Impostazioni → Grafica → "Mostra dati prestazioni", oppure F3).
- [ ] Audio: ogni arma è riconoscibile a occhi chiusi; i suoni arrivano dalla direzione giusta.
- [ ] Gamepad: levette, grilletti, salto, ricarica, cambio arma, pausa.
- [ ] Schermo intero e ridimensionamento della finestra senza deformazioni.

## 3. Telefono e tablet (iPhone, iPad, Android)
- [ ] La pagina chiede di ruotare il dispositivo in verticale e gioca in orizzontale.
- [ ] Levetta sinistra, trascinamento a destra per guardare, SPARA (continuando a mirare con lo stesso pollice), SALTA, ricarica, cambio arma.
- [ ] Due dita contemporaneamente (muovi + guarda) senza input persi.
- [ ] I pulsanti non finiscono sotto notch / angoli arrotondati / barra home (safe area).
- [ ] Impostazioni → Controlli → "Sposta i pulsanti", layout per mancini, dimensione pulsanti.
- [ ] iPhone: l'audio parte dopo il primo tocco; aggiunta alla schermata Home = schermo intero.
- [ ] iPad con mouse/tastiera: si gioca trascinando con il tasto premuto (niente pointer lock).
- [ ] Frame rate accettabile (≥ 30 fps) e telefono non rovente dopo 10 minuti; provare "Risparmio batteria".
- [ ] Blocco schermo / cambio app e ritorno: l'audio riprende, la partita offline era in pausa.

## 4. Multiplayer
- [ ] Partita Rapida da due dispositivi → stessa partita.
- [ ] Stanza privata: link d'invito e codice funzionano; squadre, pronto, avvio dell'host.
- [ ] Mappa personalizzata e armi personalizzate dell'host arrivano a tutti.
- [ ] Wi-Fi debole / 4G: il proprio movimento resta immediato, gli altri non "saltano" troppo.
- [ ] Spegnere e riaccendere il Wi-Fi per 10 secondi: si rientra nello stesso posto.
- [ ] L'host rimuove un giocatore; l'host esce e un altro diventa host.
- [ ] Fine partita: voto mappa, "Gioca ancora", conto alla rovescia.
- [ ] 8 persone reali nella stessa stanza per una partita intera.

## 5. Modalità e contenuti
- [ ] Tutte le 8 modalità: obiettivo comprensibile dall'HUD senza leggere istruzioni.
- [ ] Tutte le 6 mappe: nessun punto in cui si resta incastrati; jump pad e teletrasporti affidabili.
- [ ] Tutte le 12 armi, fuoco principale e speciale: ognuna ha un motivo per essere scelta.
- [ ] Modificatori Festa (gravità lunare, teste giganti, …) da soli e combinati.
- [ ] Sopravvivenza cooperativa in 2-4: le ondate crescono in modo equo.

## 6. Editor
- [ ] Editor mappe con solo il dito: piazzare, selezionare, spostare, annullare, "Prova subito".
- [ ] "Genera Arena" → mappa giocabile; condivisione con codice tra due dispositivi.
- [ ] Editor armi: creare un'arma assurda, sentirne il suono, provarla al poligono, usarla in Sandbox e online.

## 7. Accessibilità
- [ ] Modalità daltonismo: nemici e alleati distinguibili anche solo dalla forma (▲ / ●).
- [ ] "Mostra i suoni sullo schermo": si capisce da dove arrivano spari ed esplosioni senza audio.
- [ ] Tremolio a 0, "Riduci movimento", "Lampi luminosi" disattivati: nessun effetto fastidioso residuo.
- [ ] Dimensione testi 1.6: nulla esce dallo schermo su telefono.
- [ ] Campo visivo 60–120 senza distorsioni dell'arma.

## 8. Floppy
- [ ] Scrivere `dist/floppyfrag.img` su un vero floppy da 3,5" (o montarlo) e aprire `INDEX.HTM`.
- [ ] `node SERVER.JS` dalla cartella del floppy serve il gioco.
