// English + Italian strings, and persistent settings. Plain words only: no jargon in menus.

/** key: [english, italiano] */
const STR = {
  // main menu
  quick: ['Quick Play', 'Partita Rapida'], friends: ['Play with Friends', 'Gioca con gli Amici'], bots: ['Play vs Bots', 'Gioca contro i Bot'],
  training: ['Training', 'Allenamento'], mapedit: ['Map Editor', 'Editor Mappe'], wepedit: ['Weapon Editor', 'Editor Armi'],
  settings: ['Settings', 'Impostazioni'], about: ['About', 'Informazioni'], back: ['Back', 'Indietro'], play: ['Play!', 'Gioca!'],
  tagline: ['A whole 3D shooter on one floppy disk', 'Uno sparatutto 3D intero su un solo floppy'],
  // first run
  welcome: ['Welcome! How do you want to play?', 'Benvenuto! Come vuoi giocare?'],
  p_easy: ['Easy Fun', 'Divertimento Facile'], p_easy_d: ['Never played? Start here. The game helps you aim and shoots for you.', 'Mai giocato? Parti da qui. Il gioco ti aiuta a mirare e spara per te.'],
  p_classic: ['Classic', 'Classico'], p_classic_d: ['Normal controls with a little aiming help.', 'Controlli normali con un piccolo aiuto alla mira.'],
  p_hard: ['Hardcore', 'Esperto'], p_hard_d: ['No help at all. Tough bots. Precision matters.', 'Nessun aiuto. Bot agguerriti. Conta la precisione.'],
  yourname: ['Your name', 'Il tuo nome'], tut_q: ['Quick 1-minute tutorial?', 'Tutorial veloce di 1 minuto?'], yes: ['Yes', 'Sì'], no: ['No', 'No'], skip: ['Skip', 'Salta'],
  // setup
  map: ['Map', 'Mappa'], mode: ['Game', 'Gioco'], botsN: ['Bots', 'Bot'], skill: ['Bot skill', 'Bravura dei bot'], adaptive: ['Bots adapt to me', 'I bot si adattano a me'],
  mods: ['Fun twists', 'Varianti divertenti'], time: ['Minutes', 'Minuti'], custom: ['Custom', 'Personalizzata'], random: ['Random', 'Casuale'], generated: ['Generated arena', 'Arena generata'],
  mode0: ['Deathmatch', 'Tutti contro tutti'], mode1: ['Team Deathmatch', 'Scontro a squadre'], mode2: ['Gun Game', 'Gun Game'], mode3: ['Instagib', 'Instagib'],
  mode4: ['King of the Hill', 'Re della Collina'], mode5: ['Survival (co-op)', 'Sopravvivenza (co-op)'], mode6: ['Party Mode', 'Modalità Festa'], mode7: ['Sandbox', 'Sandbox'],
  mode0d: ['Everyone for themselves. Most eliminations wins.', 'Ognuno per sé. Vince chi elimina di più.'], mode1d: ['Red against blue.', 'Rossi contro blu.'],
  mode2d: ['Every elimination gives you the next weapon.', 'Ogni eliminazione ti dà l\'arma successiva.'], mode3d: ['One shot, one elimination.', 'Un colpo, un\'eliminazione.'],
  mode4d: ['Stand in the glowing zone to score.', 'Resta nella zona luminosa per fare punti.'], mode5d: ['Team up against waves of Glitches.', 'Insieme contro ondate di Glitch.'],
  mode6d: ['Deathmatch with surprise rules that keep changing.', 'Tutti contro tutti con regole a sorpresa che cambiano.'], mode7d: ['All weapons, no limits. Try things out.', 'Tutte le armi, nessun limite. Sperimenta.'],
  sk0: ['Beginner', 'Principiante'], sk1: ['Easy', 'Facile'], sk2: ['Normal', 'Normale'], sk3: ['Hard', 'Difficile'], sk4: ['Nightmare', 'Incubo'],
  mod0: ['Moon gravity', 'Gravità lunare'], mod1: ['Giant heads', 'Teste giganti'], mod2: ['Random weapons', 'Armi casuali'], mod3: ['Double speed', 'Velocità doppia'],
  mod4: ['Bouncy shots', 'Colpi rimbalzanti'], mod5: ['Rockets for all', 'Razzi per tutti'], mod6: ['Giant explosions', 'Esplosioni giganti'], mod7: ['Mini players', 'Mini giocatori'],
  mod8: ['Extreme jumps', 'Salti estremi'], mod9: ['Total chaos', 'Caos totale'],
  // lobby
  create_pub: ['Create public room', 'Crea stanza pubblica'], create_priv: ['Create private room', 'Crea stanza privata'], join: ['Join', 'Entra'], code: ['Room code', 'Codice stanza'],
  server: ['Server address', 'Indirizzo del server'], connect: ['Connect', 'Connetti'], connecting: ['Connecting…', 'Connessione…'], noserver: ['Cannot reach the server.', 'Impossibile raggiungere il server.'],
  offline_hint: ['Opened from a file? Type the address of a FLOPPY FRAG server, or play offline against bots.', 'Aperto da file? Scrivi l\'indirizzo di un server FLOPPY FRAG, oppure gioca offline contro i bot.'],
  room: ['Room', 'Stanza'], invite: ['Copy invite link', 'Copia link invito'], copied: ['Copied!', 'Copiato!'], ready: ['Ready', 'Pronto'], notready: ['Not ready', 'Non pronto'],
  start: ['Start match', 'Avvia partita'], host: ['Host', 'Host'], kick: ['Remove', 'Rimuovi'], team: ['Team', 'Squadra'], t0: ['Auto', 'Auto'], t1: ['Red ▲', 'Rossi ▲'], t2: ['Blue ●', 'Blu ●'],
  assistmax: ['Aim help allowed', 'Aiuto mira consentito'], a0: ['None', 'Nessuno'], a1: ['Light', 'Leggero'], a2: ['Generous', 'Generoso'], public: ['Public', 'Pubblica'], private: ['Private', 'Privata'],
  wait_host: ['Waiting for the host…', 'In attesa dell\'host…'], leave: ['Leave', 'Esci'], rematch: ['Play again', 'Gioca ancora'], vote: ['Vote next map', 'Vota la prossima mappa'],
  next_in: ['Next match in', 'Prossima partita tra'], addw: ['Add my weapons', 'Aggiungi le mie armi'], mymap: ['Use my map', 'Usa la mia mappa'], players: ['Players', 'Giocatori'],
  e_nolobby: ['Room not found.', 'Stanza non trovata.'], e_full: ['Room is full.', 'La stanza è piena.'], e_kicked: ['You were removed from the room.', 'Sei stato rimosso dalla stanza.'],
  e_badmap: ['That map cannot be played (check spawn points).', 'Quella mappa non è giocabile (controlla i punti di partenza).'], e_badweapon: ['A weapon code is not valid.', 'Un codice arma non è valido.'],
  e_version: ['Game and server versions differ.', 'Gioco e server hanno versioni diverse.'], e_closed: ['Connection lost.', 'Connessione persa.'], reconnecting: ['Reconnecting…', 'Riconnessione…'],
  // settings
  s_play: ['Play style', 'Stile di gioco'], s_ctrl: ['Controls', 'Controlli'], s_see: ['Seeing', 'Vista'], s_hear: ['Sound', 'Audio'], s_gfx: ['Graphics', 'Grafica'], s_lang: ['Language', 'Lingua'],
  sens: ['Look speed', 'Velocità visuale'], inverty: ['Flip up/down look', 'Inverti su/giù'], fov: ['Field of view', 'Campo visivo'], assist: ['Aim help', 'Aiuto mira'],
  autofire: ['Shoot for me when I aim at someone', 'Spara da solo quando miro qualcuno'], autosprint: ['Always run', 'Corri sempre'], autoswitch: ['Use new weapons right away', 'Usa subito le armi nuove'],
  shake: ['Screen shake', 'Tremolio schermo'], flash: ['Bright flashes', 'Lampi luminosi'], motion: ['Reduce motion (helps dizziness)', 'Riduci movimento (aiuta contro la nausea)'],
  colorblind: ['Colour-blind friendly colours', 'Colori per daltonici'], cb0: ['Off', 'No'], cb1: ['Red/green', 'Rosso/verde'], cb2: ['Blue/yellow', 'Blu/giallo'],
  uiscale: ['Text and button size', 'Dimensione testi e pulsanti'], cross: ['Crosshair', 'Mirino'], cr_shape: ['Shape', 'Forma'], cr_size: ['Size', 'Dimensione'], cr_col: ['Colour', 'Colore'],
  sndvis: ['Show sounds on screen', 'Mostra i suoni sullo schermo'], quips: ['Talking weapons', 'Armi che parlano'], q0: ['Silent', 'Mute'], q1: ['Speech bubbles only', 'Solo fumetti'], q2: ['Bubbles and voice', 'Fumetti e voce'], v_master: ['Volume', 'Volume'], v_sfx: ['Effects', 'Effetti'], v_music: ['Music', 'Musica'],
  gfx: ['Quality', 'Qualità'], g0: ['Low', 'Bassa'], g1: ['Medium', 'Media'], g2: ['High', 'Alta'], dynres: ['Keep it smooth automatically', 'Mantieni fluido automaticamente'],
  power: ['Battery saver (30 fps)', 'Risparmio batteria (30 fps)'], diag: ['Show performance numbers', 'Mostra dati prestazioni'], touch: ['Touch buttons', 'Pulsanti touch'],
  lefty: ['Left-handed layout', 'Layout per mancini'], tsize: ['Button size', 'Dimensione pulsanti'], tedit: ['Move the buttons', 'Sposta i pulsanti'], treset: ['Reset buttons', 'Ripristina pulsanti'],
  tedit_hint: ['Drag the buttons where you like, then tap Done.', 'Trascina i pulsanti dove preferisci, poi tocca Fatto.'], done: ['Done', 'Fatto'], fullscreen: ['Full screen', 'Schermo intero'],
  keys: ['Keys: WASD move · Mouse look · Click shoot · Right-click special (hold to charge) · Space jump · Shift run · C crouch · R reload · 1-9 / wheel weapons · Tab scores · Esc menu',
    'Tasti: WASD muovi · Mouse guarda · Clic spara · Clic destro speciale (tieni premuto per caricare) · Spazio salta · Shift corri · C abbassati · R ricarica · 1-9 / rotella armi · Tab punteggi · Esc menu'],
  ios_hint: ['Tip: on iPhone, add this page to the Home Screen to play full screen.', 'Suggerimento: su iPhone aggiungi la pagina alla schermata Home per giocare a schermo intero.'],
  rotate: ['Turn your device sideways', 'Ruota il dispositivo in orizzontale'],
  // about
  about_t: ['FLOPPY FRAG is a complete multiplayer 3D arena shooter that fits on one 3.5" floppy disk (1.44 MB). No downloads, no ads, no purchases: everything you see and hear is generated by code.',
    'FLOPPY FRAG è uno sparatutto arena 3D multigiocatore completo che entra in un solo floppy da 3,5" (1,44 MB). Niente download, pubblicità o acquisti: tutto ciò che vedi e senti è generato dal codice.'],
  about_size: ['This game', 'Questo gioco'], about_of: ['of the floppy', 'del floppy'], about_free: ['free', 'liberi'], bytes: ['bytes', 'byte'],
  // hud
  hp: ['Health', 'Salute'], armor: ['Armour', 'Armatura'], ammo: ['Ammo', 'Munizioni'], reloading: ['Reloading', 'Ricarica'], overheat: ['OVERHEATED — cooling', 'SURRISCALDATA — raffreddamento'], perfect: ['PERFECT CHARGE', 'CARICA PERFETTA'], respawn: ['Back in', 'Rientri tra'], tap_respawn: ['Get ready…', 'Preparati…'],
  killedby: ['Eliminated by', 'Eliminato da'], fell: ['Oops!', 'Ops!'], youkilled: ['You got', 'Hai eliminato'], prot: ['Shielded', 'Protetto'],
  score: ['Score', 'Punti'], kills: ['Elims', 'Elim.'], deaths: ['Falls', 'Cadute'], ping: ['Ping', 'Ping'], you: ['You', 'Tu'], wave: ['Wave', 'Ondata'], lives: ['Lives', 'Vite'], level: ['Level', 'Livello'],
  hill_you: ['You hold the hill!', 'La collina è tua!'], hill_contest: ['Contested!', 'Contesa!'], hill_enemy: ['Enemy on the hill!', 'Nemico sulla collina!'], hill_free: ['Take the hill', 'Prendi la collina'],
  red: ['Red', 'Rossi'], blue: ['Blue', 'Blu'], win: ['You win!', 'Hai vinto!'], lose: ['Good game!', 'Bella partita!'], winner: ['Winner', 'Vince'], draw: ['Draw', 'Pareggio'],
  surv_end: ['You held out until wave', 'Hai resistito fino all\'ondata'], paused: ['Paused', 'In pausa'], resume: ['Resume', 'Riprendi'], quit: ['Quit to menu', 'Torna al menu'],
  pk0: ['+Health', '+Salute'], pk1: ['MEGA health!', 'MEGA salute!'], pk2: ['+Armour', '+Armatura'], pk3: ['+Ammo', '+Munizioni'],
  say1: ['Wave %a!', 'Ondata %a!'], say2: ['Wave cleared! +1 life', 'Ondata superata! +1 vita'], say3: ['New rules!', 'Nuove regole!'], say4: ['The hill moved!', 'La collina si è spostata!'], say5: ['%n: level %b', '%n: livello %b'],
  hooked: ['HOOKED!', 'AGGANCIATO!'], caught: ['Caught! You are being reeled in', 'Preso! Ti stanno trascinando'], combo: ['COMBO!', 'COMBO!'], double: ['DOUBLE TROUBLE! +1', 'DOUBLE TROUBLE! +1'], reeling: ['Reeling in…', 'Recupero del cavo…'],
  mgr: ['MANAGER MELTDOWN!', 'MANAGER MELTDOWN!'], rage: ['Rage', 'Rabbia'], mgrgo: ['press SPECIAL: call the manager', 'premi SPECIALE: chiama il manager'], we_body13: ['Complaint cannon', 'Cannone delle lamentele'],
  w_ocM: ['Full gauge waits for the special button', 'A barra piena attende il tasto speciale'], w_ocR: ['Fire-rate bonus of the special mode', 'Bonus cadenza della modalità speciale'], w_enK: ['Energy per kill (half per assist)', 'Energia per uccisione (metà per assist)'],
  w_chr1: ['Living magazine', 'Caricatore vivente'], w_chr2: ['Mascot on top', 'Mascotte sopra'], w_chr4: ['It talks (voice and bubbles)', 'Parla (voce e fumetti)'],
  chainre: ['CHAIN REACTION!', 'REAZIONE A CATENA!'], overch: ['OVERCHARGE!', 'OVERCHARGE!'], chainx: ['Chain', 'Catena'], ocbar: ['Overcharge', 'Overcharge'], energy: ['Energy', 'Energia'], wait: ['wait', 'attesa'],
  proto0: ['Data Explosion', 'Esplosione dati'], proto1: ['Reality Corruption', 'Corruzione della realtà'], glitched: ['Reality corrupted', 'Realtà corrotta'], swapped: ['Reality corrupted: controls swapped', 'Realtà corrotta: comandi invertiti'],
  saye404: ['ERROR 404: REALITY NOT FOUND', 'ERROR 404: REALITY NOT FOUND'], saybug0: ['CRITICAL BUG: moon gravity', 'CRITICAL BUG: gravità lunare'], saybug1: ['CRITICAL BUG: giant heads', 'CRITICAL BUG: teste giganti'], saybug2: ['CRITICAL BUG: holo ducks', 'CRITICAL BUG: paperelle olografiche'], saybug3: ['CRITICAL BUG: pixel people', 'CRITICAL BUG: tutti a pixel'],
  traj: ['Show where thrown devices will land', 'Mostra dove cadono i dispositivi lanciati'],
  say6: ['GO!', 'VIA!'], say7: ['One minute left', 'Manca un minuto'], sayjoin: ['%a joined', '%a è entrato'], getready: ['Get ready', 'Preparati'],
  m_head: ['Headshot!', 'In testa!'], m_double: ['Double!', 'Doppietta!'], m_multi: ['Multi!', 'Multi!'], m_s3: ['On a roll', 'Scatenato'], m_s5: ['Unstoppable', 'Inarrestabile'], m_s8: ['Floppy Legend', 'Leggenda Floppy'],
  m_first: ['First!', 'Primo colpo!'], m_revenge: ['Payback', 'Vendetta'], m_air: ['Air mail', 'Posta aerea'], m_long: ['Long shot', 'Tiro lungo'], m_duck: ['Quack attack', 'Attacco quack'],
  m_comeback: ['Comeback', 'Rimonta'], m_ender: ['Party pooper', 'Guastafeste'],
  // tutorial
  tu0: ['Look around: %look', 'Guardati intorno: %look'], tu1: ['Walk to the glowing ring: %move', 'Cammina fino all\'anello luminoso: %move'], tu2: ['Jump on the pad: %jump', 'Salta sulla pedana: %jump'],
  tu3: ['Aim at a robot and shoot: %fire', 'Mira a un robot e spara: %fire'], tu4: ['Grab the new weapon and try it', 'Prendi la nuova arma e provala'], tu5: ['Great! You are ready.', 'Ottimo! Sei pronto.'],
  k_look: ['move the mouse', 'muovi il mouse'], k_move: ['W A S D keys', 'tasti W A S D'], k_jump: ['Space', 'Spazio'], k_fire: ['left click', 'clic sinistro'],
  t_look: ['drag on the right side', 'trascina sul lato destro'], t_move: ['left stick', 'levetta sinistra'], t_jump: ['JUMP button', 'pulsante SALTA'], t_fire: ['FIRE button', 'pulsante SPARA'],
  b_fire: ['FIRE', 'SPARA'], b_alt: ['ALT', 'ALT'], b_jump: ['JUMP', 'SALTA'], b_reload: ['↻', '↻'], b_next: ['⇄', '⇄'], b_crouch: ['▼', '▼'], click_play: ['Click to play', 'Clicca per giocare'], tap_play: ['Tap to play', 'Tocca per giocare'],
  // editors
  e_save: ['Save', 'Salva'], e_load: ['Load', 'Carica'], e_new: ['New', 'Nuova'], e_del: ['Delete', 'Elimina'], e_export: ['Export file', 'Esporta file'], e_import: ['Import file', 'Importa file'],
  e_code: ['Share code', 'Codice da condividere'], e_paste: ['Paste a code here', 'Incolla qui un codice'], e_test: ['Test now', 'Prova subito'], e_gen: ['Generate Arena', 'Genera Arena'],
  e_undo: ['Undo', 'Annulla'], e_redo: ['Redo', 'Ripeti'], e_copy: ['Copy', 'Copia'], e_pastei: ['Paste', 'Incolla'], e_rot: ['Rotate', 'Ruota'], e_3d: ['3D view', 'Vista 3D'], e_top: ['Top view', 'Vista dall\'alto'],
  e_sel: ['Select', 'Seleziona'], e_place: ['Place', 'Piazza'], e_theme: ['Look', 'Aspetto'], e_name: ['Name', 'Nome'], e_ok: ['Map is playable', 'La mappa è giocabile'], e_bad: ['Problem', 'Problema'],
  e_nospawn: ['Add at least one start point', 'Aggiungi almeno un punto di partenza'], e_nofloor: ['Add a floor first', 'Aggiungi prima un pavimento'], e_spawnblocked: ['A start point is blocked', 'Un punto di partenza è bloccato'],
  e_spawnisolated: ['A start point cannot reach the others', 'Un punto di partenza non raggiunge gli altri'], e_warn: ['unreachable items', 'oggetti irraggiungibili'], e_badcode: ['That code is not valid.', 'Quel codice non è valido.'],
  e_saved: ['Saved on this device', 'Salvato su questo dispositivo'], e_level: ['Height', 'Altezza'], e_size: ['Size', 'Misure'], e_col: ['Colour', 'Colore'], e_multi: ['Multi-select', 'Selezione multipla'],
  it0: ['Block', 'Blocco'], it1: ['Ramp', 'Rampa'], it2: ['Jump pad', 'Pedana salto'], it3: ['Teleporter', 'Teletrasporto'], it4: ['Start point', 'Partenza'], it5: ['Pickup', 'Oggetto'],
  it6: ['Light', 'Luce'], it7: ['Danger zone', 'Zona pericolosa'], it8: ['Hill zone', 'Zona collina'], it9: ['Door', 'Porta'], it10: ['Decoration', 'Decorazione'], it11: ['Pillar', 'Pilastro'],
  me_file: ['Map', 'Mappa'], me_props: ['Properties', 'Proprietà'], me_pan: ['Drag moves the view', 'Trascina per spostare la vista'], me_dup: ['Duplicate', 'Duplica'], me_my: ['My Map', 'La mia mappa'], me_tpl0: ['Empty room', 'Stanza vuota'], me_tpl1: ['Two floors', 'Due piani'], me_seed: ['Seed', 'Seme'], me_slots: ['Saved maps', 'Mappe salvate'], me_empty: ['Nothing saved yet.', 'Ancora nessun salvataggio.'], me_nav: ['Bots can walk here ✓ (%a spots)', 'I bot possono camminare qui ✓ (%a punti)'], me_dots: ['Show bot paths', 'Mostra percorsi dei bot'], me_clip: ['Hide what is above', 'Nascondi ciò che sta sopra'], me_few: ['Add a second start point', 'Aggiungi un secondo punto di partenza'], me_pick: ['A pickup cannot be reached', 'Un oggetto non è raggiungibile'], me_hill: ['A hill zone cannot be reached', 'Una zona collina non è raggiungibile'], me_badfile: ['That file is not a valid map.', 'Quel file non è una mappa valida.'], me_full: ['All 20 slots are full: delete one first.', 'Tutti i 20 spazi sono pieni: eliminane uno.'], me_max: ['Too many pieces (700 at most).', 'Troppi pezzi (700 al massimo).'], me_h: ['Jump height', 'Altezza del salto'], me_d: ['Jump distance', 'Distanza del salto'], me_ch: ['Channel', 'Canale'], me_chd: ['Teleporters with the same channel are linked. The arrow shows where you come out.', 'I teletrasporti con lo stesso canale sono collegati. La freccia indica da dove esci.'], me_rad: ['Radius', 'Raggio'], me_shape: ['Shape', 'Forma'], me_s0: ['Box', 'Scatola'], me_s1: ['Cylinder', 'Cilindro'], me_s2: ['Pyramid', 'Piramide'], me_s3: ['Ball', 'Sfera'], me_s5: ['Tree', 'Albero'], me_mega: ['Mega health', 'Mega salute'], me_wall: ['Wall', 'Muro'], me_floor: ['Floor', 'Pavimento'], me_plat: ['Platform', 'Piattaforma'], me_crate: ['Crate', 'Cassa'], me_top: ['Work at this height', 'Lavora a questa altezza'], me_n: ['%a pieces selected', '%a pezzi selezionati'], me_none: ['Tap a piece to select it, or choose a piece below and tap where it should go.', 'Tocca un pezzo per selezionarlo, oppure scegli un pezzo qui sotto e tocca dove metterlo.'],
  w_name: ['Name', 'Nome'], w_look: ['Looks', 'Aspetto'], w_shape: ['Shape', 'Forma'], w_sizeW: ['Size', 'Dimensione'], w_parts: ['Parts', 'Componenti'], w_ammo: ['Ammo', 'Munizioni'],
  w_mag: ['Clip size', 'Caricatore'], w_res: ['Spare ammo (0 = endless)', 'Scorta (0 = infinita)'], w_reload: ['Reload time', 'Tempo di ricarica'], w_pri: ['Main fire', 'Fuoco principale'], w_sec: ['Special fire', 'Fuoco speciale'],
  w_kind: ['Type', 'Tipo'], wk0: ['Instant bullet', 'Proiettile istantaneo'], wk1: ['Flying shot', 'Colpo volante'], wk2: ['Piercing beam', 'Raggio perforante'], wk3: ['Shove blast', 'Onda d\'urto'], wk4: ['Zoom', 'Zoom'], wk5: ['None', 'Nessuno'],
  w_dmg: ['Damage', 'Danno'], w_rate: ['Shots per second', 'Colpi al secondo'], w_spread: ['Scatter', 'Dispersione'], w_n: ['Shots at once', 'Colpi insieme'], w_spd: ['Shot speed', 'Velocità colpo'],
  w_grav: ['Shot weight', 'Peso del colpo'], w_bnc: ['Bounces', 'Rimbalzi'], w_rad: ['Explosion size', 'Raggio esplosione'], w_knock: ['Push (negative pulls)', 'Spinta (negativa attira)'],
  w_self: ['Kickback on you', 'Contraccolpo su di te'], w_life: ['Lifetime', 'Durata'], w_cost: ['Ammo per shot', 'Munizioni per colpo'], w_auto: ['Hold to keep firing', 'Tieni premuto per sparare'],
  w_psz: ['Shot size', 'Dimensione colpo'], w_ps: ['Shot look', 'Aspetto colpo'], w_rec: ['Recoil', 'Rinculo'], w_fx: ['Sparkles', 'Particelle'], w_head: ['Headshot bonus', 'Bonus in testa'],
  w_f1: ['Follows enemies', 'Insegue i nemici'], w_f2: ['Sticks to walls', 'Si attacca ai muri'], w_f4: ['Pulls enemies in', 'Attira i nemici'], w_f8: ['Explodes when someone is near', 'Esplode se qualcuno è vicino'], w_f16: ['Keeps bouncing until time runs out', 'Rimbalza finché non scade il tempo'],
  w_f32: ['Hook: sticks to the enemy on an energy tether', 'Arpione: si aggancia al nemico con un cavo di energia'], w_f64: ['Reality corruption: leaves a glitch field', 'Corruzione della realtà: lascia un campo glitch'], w_f128: ['Combo reaction: Error 404 inside a glitch field', 'Reazione combo: Error 404 dentro un campo glitch'],
  w_pull: ['Target pull (speed)', 'Trascinamento (velocità)'], w_combo: ['Contact combo (damage on arrival)', "Combo a contatto (danno all'arrivo)"], w_ck: ['Collision knockback', 'Spinta da collisione'], w_al: ['Automatic spike reload (0 = off, 1 = on)', 'Ricarica automatica della spike (0 = no, 1 = sì)'],
  w_dur: ['Tether / field time', 'Durata cavo / campo'], w_bug: ['Random party event (% chance)', 'Evento party casuale (% probabilità)'], w_tog: ['Dynamic display: alt switches mode', 'Display dinamico: il secondario cambia modalità'],
  w_sound: ['Sound', 'Suono'], w_sw: ['Tone', 'Timbro'], w_sf0: ['Start pitch', 'Tono iniziale'], w_sf1: ['End pitch', 'Tono finale'], w_sd: ['Length', 'Durata'], w_sn: ['Noise', 'Rumore'], w_hear: ['Listen', 'Ascolta'],
  w_chain: ['Lightning jumps to more enemies', 'Il fulmine salta su altri nemici'], w_pc: ['Perfect charge bonus (0 = off, 1 = on)', 'Bonus carica perfetta (0 = no, 1 = sì)'],
  w_sub: ['Globes released on impact', 'Globi rilasciati all’impatto'], w_cap: ['Damage limit per player, whole shot', 'Limite di danno per giocatore, intero colpo'], w_cr: ['Chain reaction reach', 'Raggio della reazione a catena'],
  w_am2: ['Special-fire rounds (own ammo)', 'Colpi del fuoco speciale (munizioni proprie)'], w_cd2: ['Special-fire cooldown', 'Attesa del fuoco speciale'], w_en: ['Energy per damage point', 'Energia per punto di danno'], w_ocT: ['Overcharge duration', 'Durata Overcharge'], w_ocB: ['Overcharge damage bonus', 'Bonus danno Overcharge'],
  w_chg: ['Charge time (hold, then release)', 'Tempo di carica (tieni premuto, poi rilascia)'], w_heat: ['Heat per shot (0 = never overheats)', 'Calore per colpo (0 = non si surriscalda)'], w_cool: ['Cooling speed', 'Velocità di raffreddamento'],
  w_random: ['Random Weapon', 'Arma Casuale'], w_range: ['Test range', 'Poligono di prova'], w_mine: ['My weapons', 'Le mie armi'], w_hue: ['Colour', 'Colore'], w_base: ['Start from', 'Parti da'],
  ps0: ['Ball', 'Palla'], ps1: ['Rocket', 'Razzo'], ps2: ['Grenade', 'Granata'], ps3: ['Duck', 'Anatra'], ps4: ['Plasma', 'Plasma'], ps5: ['Disc', 'Disco'], ps6: ['Vortex', 'Vortice'], ps7: ['Star', 'Stella'], ps8: ['Spike', 'Spike'], ps9: ['Device', 'Dispositivo'], ps10: ['Sound wave', 'Onda sonora'], ps11: ['Angry face', 'Faccia arrabbiata'],
  // weapon editor (we_*): part names, shapes, effect and tone presets, recipes, readout
  we_part0: ['Scope', 'Mirino'], we_part1: ['Stock', 'Calcio'], we_part2: ['Magazine', 'Caricatore'], we_part3: ['Drum', 'Tamburo'], we_part4: ['Fins', 'Alette'], we_part5: ['Tanks', 'Bombole'],
  we_part6: ['Muzzle ring', 'Anello di volata'], we_part7: ['Antenna', 'Antenna'], we_part8: ['Coils', 'Bobine'], we_part9: ['Stripe', 'Striscia'], we_part10: ['Spike', 'Punta'], we_part11: ['Duck mascot', 'Paperella'],
  we_body10: ['Harpoon gun', 'Lancia-arpioni'], we_body11: ['Data device', 'Dispositivo dati'], we_body12: ['Volt rifle', 'Fucile Volt'], we_fx8: ['Digital explosion', 'Esplosione digitale'], we_body8: ['Redline', 'Redline'], we_body9: ['Arc crossbow', 'Balestra ad arco'], we_body0: ['Pistol', 'Pistola'], we_body1: ['Rifle', 'Fucile'], we_body2: ['Compact', 'Compatta'], we_body3: ['Double barrel', 'Doppia canna'], we_body4: ['Long barrel', 'Canna lunga'], we_body5: ['Tube', 'Tubo'], we_body6: ['Blob', 'Bolla'], we_body7: ['Horn', 'Tromba'],
  we_fx0: ['Sparks', 'Scintille'], we_fx1: ['Confetti', 'Coriandoli'], we_fx2: ['Flash', 'Lampo'], we_fx3: ['Smoke', 'Fumo'], we_fx4: ['Colour burst', 'Scoppio colorato'], we_fx5: ['Embers', 'Braci'], we_fx6: ['Shock', 'Scossa'], we_fx7: ['Void', 'Vuoto'],
  we_sw0: ['Smooth', 'Morbido'], we_sw1: ['Beep', 'Bip'], we_sw2: ['Buzz', 'Ronzio'], we_sw3: ['Flute', 'Flauto'], we_sw4: ['Bang', 'Botto'],
  we_rec0: ['Rocket shotgun', 'Fucile a razzetti'], we_rec1: ['Bouncy pistol', 'Pistola rimbalzina'], we_rec2: ['Backflip cannon', 'Cannone a rinculo'], we_rec3: ['Enemy magnet', 'Calamita nemici'], we_rec4: ['Duck machine gun', 'Mitraglia-anatre'], we_rec5: ['Slow giant rifle', 'Fucile lumaca'],
  we_ideas: ['Ideas and recipes', 'Idee e ricette'], we_behave: ['Behaviour', 'Comportamento'], we_reach: ['Reach', 'Portata'], we_new: ['My Weapon', 'La mia arma'], we_dup: ['Duplicate', 'Duplica'],
  we_full: ['Your weapon list is full (24). Delete one first.', 'La lista armi è piena (24). Eliminane una prima.'], we_badfile: ['That file is not a weapon.', 'Quel file non è un\'arma.'], we_loaded: ['Weapon loaded', 'Arma caricata'],
  we_dps: ['Damage/s', 'Danno/s'], we_clip: ['Clip lasts', 'Caricatore dura'], we_rng: ['Range', 'Gittata'], we_r0: ['short', 'corta'], we_r1: ['medium', 'media'], we_r2: ['long', 'lunga'],
  we_budget: ['power limit lowered damage from %a to %b', 'il limite di potenza ha ridotto il danno da %a a %b'],
};

let L = 0;
export const langs = ['en', 'it'];
export function setLang(l) { L = l === 'it' ? 1 : 0; document.documentElement.lang = langs[L]; }
export const lang = () => langs[L];
/** Translate a key; unknown keys are returned unchanged so plain text passes through. */
export function t(k, a, b, n) {
  const e = STR[k];
  let s = e ? e[L] : k;
  if (a != null) s = s.replace('%a', a);
  if (b != null) s = s.replace('%b', b);
  if (n != null) s = s.replace('%n', n);
  return s;
}

const KEY = 'floppyfrag1';
const DEF = {
  name: '', lang: '', preset: -1, hue: -1, tut: false,
  sens: 1, invertY: false, fov: 95, assist: 1, autofire: false, autoSprint: false, autoSwitch: false,
  shake: 1, flash: true, motion: false, colorblind: 0, uiScale: 1, sndVis: false, traj: true, quips: 2,
  cross: { shape: 0, size: 1, col: '#ffffff' },
  vol: { master: 0.8, sfx: 0.9, music: 0.45 },
  gfx: 1, dynRes: true, power: false, diag: false,
  touch: { lefty: false, size: 1, pos: {} },
  server: '', weapons: [], maps: [], last: { map: 0, mode: 0, bots: 5, skill: 1, adaptive: true, mods: 0, time: 5 },
};
/** The three play styles. Applied on first run and from Settings. */
export const PRESETS = [
  { assist: 2, autofire: true, autoSprint: true, autoSwitch: true, sndVis: true, skill: 0, adaptive: true },
  { assist: 1, autofire: false, autoSprint: false, autoSwitch: false, sndVis: false, traj: true, skill: 2, adaptive: true },
  { assist: 0, autofire: false, autoSprint: false, autoSwitch: false, sndVis: false, traj: true, skill: 3, adaptive: false },
];
export function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { /* storage unavailable (private mode) */ }
  const set = { ...DEF, ...s };
  for (const k of ['cross', 'vol', 'touch', 'last']) set[k] = { ...DEF[k], ...(s[k] || {}) };
  if (!set.lang) set.lang = (navigator.language || 'en').slice(0, 2) === 'it' ? 'it' : 'en';
  if (set.hue < 0) set.hue = (Math.random() * 360) | 0;
  return set;
}
export function saveSettings(set) {
  try { localStorage.setItem(KEY, JSON.stringify(set)); } catch (e) { /* ignore: quota or private mode */ }
}
export function applyPreset(set, i) {
  const p = PRESETS[i];
  set.preset = i;
  for (const k of ['assist', 'autofire', 'autoSprint', 'autoSwitch', 'sndVis']) set[k] = p[k];
  set.last.skill = p.skill; set.last.adaptive = p.adaptive;
}
