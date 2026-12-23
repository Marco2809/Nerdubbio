/* Serata sulla TV: solo da guardare. Mostra il codice, poi segue quello che succede sui telefoni.
   JavaScript semplice (niente ?. o ??) perché gira nei browser dei televisori. */
(function () {
  "use strict";

  var TEXT = {
    it: {
      ask: "Cosa guardiamo stasera?",
      scan: "Inquadra il codice con il telefono e gioca la tua carta.",
      ready: "Inquadra per entrare. Quando ci siete tutti, {name} dà le carte.",
      address: "Oppure apri {url} e scrivi",
      empty: "Chi entra compare qui.",
      play1: "Giocate una carta dal telefono",
      play2: "Giocate due carte dal telefono",
      vote: "Adesso si vota dal telefono",
      choosing: "sceglie",
      played: "ha giocato",
      voting: "vota",
      voted: "ha votato",
      reveal: "E stasera…",
      wins: "Stasera si guarda",
      none: "Nessuna carta vi ha convinto",
      again: "Se volete riprovare, {name} dà un’altra mano.",
      by: "Giocata da {name}",
      episode: "a episodio",
      offline: "Connessione persa, riprovo.",
      pause: "La serata aspetta voi",
      wake: "Nuovo codice",
    },
    en: {
      ask: "What are we watching tonight?",
      scan: "Scan the code with your phone and play your card.",
      ready: "Scan to join. Once everyone is in, {name} deals.",
      address: "Or open {url} and enter",
      empty: "Players show up here.",
      play1: "Play one card from your phone",
      play2: "Play two cards from your phone",
      vote: "Now vote on your phone",
      choosing: "choosing",
      played: "played",
      voting: "voting",
      voted: "voted",
      reveal: "And tonight…",
      wins: "Tonight you’re watching",
      none: "No card won you over",
      again: "Want to try again? {name} can deal another hand.",
      by: "Played by {name}",
      episode: "per episode",
      offline: "Connection lost, retrying.",
      pause: "Movie night is waiting for you",
      wake: "New code",
    },
    es: {
      ask: "¿Qué vemos esta noche?",
      scan: "Escanea el código con el móvil y juega tu carta.",
      ready: "Escanea para entrar. Cuando estéis todos, {name} reparte.",
      address: "O abre {url} y escribe",
      empty: "Quien entra aparece aquí.",
      play1: "Jugad una carta desde el móvil",
      play2: "Jugad dos cartas desde el móvil",
      vote: "Ahora se vota desde el móvil",
      choosing: "elige",
      played: "ha jugado",
      voting: "vota",
      voted: "ha votado",
      reveal: "Y esta noche…",
      wins: "Esta noche toca",
      none: "Ninguna carta os ha convencido",
      again: "Si queréis repetir, {name} reparte otra mano.",
      by: "Jugada por {name}",
      episode: "por episodio",
      offline: "Sin conexión, reintentando.",
      pause: "La noche os espera",
      wake: "Nuevo código",
    },
    fr: {
      ask: "On regarde quoi ce soir ?",
      scan: "Scannez le code avec le téléphone et jouez votre carte.",
      ready: "Scannez pour entrer. Quand tout le monde est là, {name} distribue.",
      address: "Ou ouvrez {url} et saisissez",
      empty: "Les joueurs apparaissent ici.",
      play1: "Jouez une carte depuis le téléphone",
      play2: "Jouez deux cartes depuis le téléphone",
      vote: "Maintenant, votez sur le téléphone",
      choosing: "choisit",
      played: "a joué",
      voting: "vote",
      voted: "a voté",
      reveal: "Et ce soir…",
      wins: "Ce soir, on regarde",
      none: "Aucune carte ne vous a convaincus",
      again: "Pour réessayer, {name} distribue une autre main.",
      by: "Jouée par {name}",
      episode: "par épisode",
      offline: "Connexion perdue, nouvel essai.",
      pause: "La soirée vous attend",
      wake: "Nouveau code",
    },
    de: {
      ask: "Was schauen wir heute Abend?",
      scan: "Code mit dem Handy scannen und deine Karte spielen.",
      ready: "Zum Mitmachen scannen. Sind alle da, gibt {name} die Karten.",
      address: "Oder {url} öffnen und eingeben",
      empty: "Wer mitmacht, erscheint hier.",
      play1: "Spielt eine Karte vom Handy",
      play2: "Spielt zwei Karten vom Handy",
      vote: "Jetzt am Handy abstimmen",
      choosing: "wählt",
      played: "gespielt",
      voting: "stimmt ab",
      voted: "abgestimmt",
      reveal: "Und heute Abend…",
      wins: "Heute Abend läuft",
      none: "Keine Karte hat euch überzeugt",
      again: "Noch ein Versuch? {name} gibt neue Karten.",
      by: "Gespielt von {name}",
      episode: "pro Folge",
      offline: "Verbindung weg, neuer Versuch.",
      pause: "Der Abend wartet auf euch",
      wake: "Neuer Code",
    },
  };
  var lang = (navigator.language || "it").slice(0, 2);
  var words = TEXT[lang] || TEXT.it;
  document.documentElement.lang = TEXT[lang] ? lang : "it";
  function t(key, vars) {
    return words[key].replace(/\{(\w+)\}/g, function (_, k) {
      return vars[k];
    });
  }

  var LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ"; // senza I, L e O
  var IDLE_MS = 30 * 60 * 1000;
  var COLORS = ["#ffd84d", "#6b3fe0", "#bfa3ff", "#74e6b8", "#f6f1ff"];
  var stage = document.getElementById("stage");
  var seats = document.getElementById("seats");
  var offline = document.getElementById("offline");

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) if (arguments[i]) parent.appendChild(arguments[i]);
    return parent;
  }
  function svg(cls, box, paths) {
    var ns = "http://www.w3.org/2000/svg";
    var s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", box);
    s.setAttribute("class", cls);
    s.setAttribute("aria-hidden", "true");
    paths.forEach(function (p) {
      var n = document.createElementNS(ns, "path");
      n.setAttribute("d", p[0]);
      if (p[1]) n.setAttribute("class", p[1]);
      s.appendChild(n);
    });
    return s;
  }
  function point(radius, degrees) {
    var a = (degrees * Math.PI) / 180;
    return (50 + radius * Math.cos(a)).toFixed(1) + " " + (50 + radius * Math.sin(a)).toFixed(1);
  }
  /** Lo stesso d20 di BrandIcon.tsx. */
  function d20() {
    var edges = "M";
    [0, 60, 120, 180, 240, 300].forEach(function (a, i) {
      edges += (i ? "L" : "") + point(45, a);
    });
    edges += "Z";
    var face = [0, 120, 240].map(function (a) {
      [a - 60, a, a + 60].forEach(function (b) {
        edges += "M" + point(27, a) + "L" + point(45, b);
      });
      return point(27, a);
    });
    return svg("d20", "0 0 100 100", [[edges], ["M" + face.join("L") + "Z", "face"]]);
  }
  function back() {
    return add(el("span", "back"), d20());
  }

  /* Codice QR: versione 4, livello L, fino a 78 caratteri. Una sola misura basta per il nostro indirizzo. */
  function qr(text) {
    var N = 33;
    var DATA = 80;
    var ECC = 20;
    if (text.length > 78) return null;
    var bits = "0100" + ("0000000" + text.length.toString(2)).slice(-8);
    for (var i = 0; i < text.length; i++)
      bits += ("0000000" + text.charCodeAt(i).toString(2)).slice(-8);
    bits += "0000";
    var words = [];
    for (i = 0; i < bits.length; i += 8) words.push(parseInt(bits.substr(i, 8), 2));
    for (i = 0; words.length < DATA; i++) words.push(i % 2 ? 17 : 236);

    var exp = [];
    var log = [];
    for (var x = 1, k = 0; k < 255; k++) {
      exp[k] = x;
      log[x] = k;
      x = x < 128 ? x * 2 : (x * 2) ^ 285;
    }
    function mul(a, b) {
      return a && b ? exp[(log[a] + log[b]) % 255] : 0;
    }
    var gen = [1];
    for (k = 0; k < ECC; k++) {
      var next = gen.concat(0);
      for (i = 0; i < gen.length; i++) next[i + 1] ^= mul(gen[i], exp[k]);
      gen = next;
    }
    var rest = words.concat(
      gen.slice(1).map(function () {
        return 0;
      }),
    );
    for (i = 0; i < DATA; i++) {
      var lead = rest[i];
      for (k = 0; k < gen.length; k++) rest[i + k] ^= mul(gen[k], lead);
    }
    words = words.concat(rest.slice(DATA));

    var grid = [];
    for (i = 0; i < N; i++) grid.push([]);
    function box(r, c, size, dark) {
      for (var y = 0; y < size; y++)
        for (var z = 0; z < size; z++)
          if (r + y >= 0 && r + y < N && c + z >= 0 && c + z < N) grid[r + y][c + z] = dark;
    }
    [
      [0, 0],
      [0, N - 7],
      [N - 7, 0],
    ].forEach(function (p) {
      box(p[0] - 1, p[1] - 1, 9, 0);
      box(p[0], p[1], 7, 1);
      box(p[0] + 1, p[1] + 1, 5, 0);
      box(p[0] + 2, p[1] + 2, 3, 1);
    });
    box(24, 24, 5, 1);
    box(25, 25, 3, 0);
    box(26, 26, 1, 1);
    for (i = 8; i < N - 8; i++) grid[6][i] = grid[i][6] = i % 2 ? 0 : 1;

    // Formato: livello L (01), maschera 0. I 15 bit stanno due volte attorno ai tre quadrati.
    var format = 1 << 3;
    var check = format << 10;
    for (i = 14; i >= 10; i--) if ((check >> i) & 1) check ^= 0x537 << (i - 10);
    format = ((format << 10) | check) ^ 0x5412;
    for (i = 0; i < 15; i++) {
      var bit = (format >> i) & 1;
      grid[i < 6 ? i : i < 8 ? i + 1 : N - 15 + i][8] = bit;
      grid[8][i < 8 ? N - 1 - i : i < 9 ? 7 : 14 - i] = bit;
    }
    grid[N - 8][8] = 1;

    var at = 0;
    for (var col = N - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (var step = 0; step < N; step++) {
        var row = ((N - 1 - col - (col < 6 ? 1 : 0)) / 2) % 2 ? step : N - 1 - step;
        for (var side = 0; side < 2; side++) {
          var cc = col - side;
          if (grid[row][cc] !== undefined) continue;
          var value = at < words.length * 8 ? (words[at >> 3] >> (7 - (at & 7))) & 1 : 0;
          at++;
          grid[row][cc] = value ^ ((row + cc) % 2 ? 0 : 1);
        }
      }
    }
    var path = "";
    grid.forEach(function (line, r) {
      line.forEach(function (dark, c) {
        if (dark) path += "M" + c + " " + r + "h1v1h-1z";
      });
    });
    var s = svg("squares", "-2 -2 37 37", [[path]]);
    s.setAttribute("shape-rendering", "crispEdges");
    return s;
  }

  function saved(value) {
    try {
      if (value) localStorage.setItem("nb_tv", value);
      return localStorage.getItem("nb_tv");
    } catch (e) {
      return null;
    }
  }
  function newCode() {
    var random = crypto.getRandomValues(new Uint32Array(5));
    var c = "";
    for (var i = 0; i < 5; i++) c += LETTERS[random[i] % LETTERS.length];
    saved(c);
    return c;
  }

  var code = saved();
  if (!/^[A-HJKMNP-Z]{5}$/.test(code || "")) code = newCode();
  var room = null;
  var scene = "";
  var timers = [];
  var idleSince = Date.now();
  var failures = 0;

  function later(fn, ms) {
    timers.push(setTimeout(fn, ms));
  }
  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function lobby() {
    var link = location.origin + "/serata/" + code;
    var ask = add(
      el("div", "ask"),
      el("h1", "", t("ask")),
      el("p", "lead"),
      el("p", "soft", t("address", { url: location.host + "/serata" })),
      el("p", "code", code),
    );
    var fan = add(el("div", "fan"), back(), back());
    var squares = qr(link);
    if (squares) add(fan, add(el("div", "qr"), squares, d20()));
    add(stage, ask, fan);
  }

  function table() {
    var total = Math.max(
      room.table.length,
      room.phase === "hand" ? room.players.length * room.plays : 0,
    );
    var step = Math.min(35, 174 / total);
    var width = step - 3;
    var box = add(el("div", "table"), el("h2"));
    for (var i = 0; i < total; i++) {
      var slot = el("div", "slot");
      slot.style.width = width + "rem";
      slot.style.height = width * 1.5 + "rem";
      slot.style.marginTop = (48 - width * 1.5) / 2 + "rem";
      add(box, slot);
    }
    add(stage, box);
    center(box.querySelectorAll(".slot"));
  }

  /** Centra i posti; se qualcuno non gioca, i vuoti spariscono e le carte si stringono al centro. */
  function center(slots) {
    var width = parseFloat(slots[0].style.width);
    for (var i = 0; i < slots.length; i++)
      slots[i].style.left = 96 + (i - (slots.length - 1) / 2) * (width + 3) - width / 2 + "rem";
  }

  function facts(card) {
    var out = [];
    if (card.year) out.push(card.year);
    if (card.minutes)
      out.push(card.minutes + " min" + (card.key.indexOf("tv-") ? "" : " " + t("episode")));
    return out.concat(card.services.slice(0, 2)).join(", ");
  }

  /** Mette sul tavolo le carte arrivate dopo l'ultimo sguardo: volano dal posto di chi le ha giocate. */
  function deal(quiet) {
    var slots = stage.querySelectorAll(".slot");
    var wait = 0;
    room.table.forEach(function (c, i) {
      var slot = slots[i];
      if (!slot || slot.className.indexOf("full") > 0) return;
      slot.className += " full";
      var front = el("span", "face-up");
      if (c.image) {
        var img = el("img");
        img.alt = "";
        img.src = c.image;
        img.onerror = function () {
          clear(front);
          add(front, el("span", "name", c.title));
        };
        add(front, img);
      } else add(front, el("span", "name", c.title));
      var card = add(el("div", "card"), add(el("div", "inner"), front, back()));
      card.style.transform = "rotate(" + (((i * 37) % 7) - 3) + "deg)";
      var caption = add(
        el("p", "caption"),
        el("span", "", c.title),
        el("small", "", t("by", { name: c.by })),
      );
      if (quiet) return add(slot, card, caption);
      var from = 0;
      room.players.forEach(function (p, n) {
        if (p.name === c.by)
          from = seats.children[n].getBoundingClientRect().left - slot.getBoundingClientRect().left;
      });
      card.style.setProperty("--from", from + "px");
      card.className = "card down";
      caption.style.opacity = 0;
      later(function () {
        card.className = "card down landing";
        add(slot, card, caption);
      }, wait);
      later(function () {
        card.className = "card";
        caption.style.opacity = "";
      }, wait + 850);
      wait += 350;
    });
  }

  function winner(slot, card) {
    slot.className += " won";
    var one = parseFloat(getComputedStyle(document.documentElement).fontSize);
    var here = slot.getBoundingClientRect();
    var big = (62 * one) / here.height;
    var x = 44 * one - (here.left + here.width / 2);
    var y = stage.getBoundingClientRect().top + 37 * one - (here.top + here.height / 2);
    slot.querySelector(".card").style.transform =
      "translate(" + x + "px," + y + "px) scale(" + big + ") rotate(-3deg)";
    var title = el("h1", "", card.title);
    title.style.fontSize =
      Math.max(card.title.length > 66 ? 8 : 10.5, Math.min(15, 15 - (card.title.length - 16) * 0.22)) + "rem";
    add(
      stage,
      add(
        el("div", "win"),
        el("h2", "", t("wins")),
        title,
        el("p", "", facts(card)),
        el("p", "by", t("by", { name: card.by })),
      ),
    );
    var party = el("div", "confetti");
    for (var i = 0; i < 70; i++) {
      var bit = el("i");
      bit.style.left = Math.random() * 100 + "%";
      bit.style.background = COLORS[i % COLORS.length];
      bit.style.animationDelay = Math.random() * 1.6 + "s";
      add(party, bit);
    }
    add(stage, party);
  }

  /** Le carte se ne vanno dall'ultima alla seconda; resta quella che vince. Tempi noti anche a serata-client.ts. */
  function reveal(quiet) {
    var slots = stage.querySelectorAll(".slot");
    var order = room.result.order.slice().reverse();
    var win = room.result.win ? order.pop() : -1;
    var heading = stage.querySelector("h2");
    heading.textContent = t("reveal");
    order.forEach(function (i, n) {
      later(
        function () {
          slots[i].querySelector(".card").className = "card down";
          slots[i].className += " lost";
        },
        quiet ? 0 : 900 + n * 800,
      );
    });
    later(
      function () {
        heading.textContent = "";
        if (win < 0)
          return void add(
            stage,
            add(
              el("div", "none"),
              el("h1", "", t("none")),
              el("p", "", t("again", { name: room.players[0].name })),
            ),
          );
        winner(slots[win], room.table[win]);
      },
      quiet ? 0 : 1200 + order.length * 800,
    );
  }

  function sit() {
    var old = seats.querySelectorAll(".seat");
    var players = room ? room.players : [];
    var key = players
      .map(function (p) {
        return p.id;
      })
      .join();
    if (seats.getAttribute("data-key") !== key || !seats.firstChild) {
      var known = " " + (seats.getAttribute("data-key") || "").split(",").join(" ") + " ";
      clear(seats);
      players.forEach(function (p) {
        var seat = add(
          el("div", "seat"),
          add(el("span", "chip"), back()),
          add(el("div"), el("b", "", p.name), el("small")),
        );
        seat.style.width = Math.min(34, 174 / players.length) + "rem";
        if (known.indexOf(" " + p.id + " ") >= 0) seat.style.animation = "none";
        add(seats, seat);
      });
      if (!players.length) add(seats, el("p", "", t("empty")));
      seats.className = players.length > 5 ? "many" : "";
      seats.setAttribute("data-key", key);
      old = seats.querySelectorAll(".seat");
    }
    players.forEach(function (p, i) {
      var note = "";
      if (room.phase === "hand") note = t(p.done ? "played" : "choosing");
      if (room.phase === "vote") note = t(p.done ? "voted" : "voting");
      old[i].className = "seat" + (p.done ? " done" : "");
      old[i].querySelector("small").textContent = note;
    });
  }

  function draw() {
    var phase = room ? room.phase : "lobby";
    var place = phase === "lobby" ? "lobby" + code : "table" + room.round;
    var first = scene === "";
    var moved = scene.split(" ")[0] !== place;
    var changed = scene !== place + " " + phase;
    if (moved) {
      timers.forEach(clearTimeout);
      timers = [];
      clear(stage);
      if (phase === "lobby") lobby();
      else table();
    }
    scene = place + " " + phase;
    sit();
    if (phase === "lobby") {
      stage.querySelector(".lead").textContent = room
        ? t("ready", { name: room.players[0].name })
        : t("scan");
      return;
    }
    if (phase !== "hand") stage.querySelector(".table").className = "table closed";
    deal(first);
    if (phase !== "hand") center(stage.querySelectorAll(".slot.full"));
    if (!changed) return;
    if (phase === "hand") stage.querySelector("h2").textContent = t("play" + room.plays);
    if (phase === "vote") stage.querySelector("h2").textContent = t("vote");
    // L'ultima carta può arrivare insieme al verdetto: prima atterra, poi si svela.
    if (phase === "end") reveal(first);
  }

  function pause() {
    clear(stage);
    clear(seats);
    var button = el("button", "", t("wake"));
    button.onclick = function () {
      code = newCode();
      scene = "";
      idleSince = Date.now();
      clear(stage);
      look();
    };
    add(stage, add(el("div", "pause"), el("h1", "", t("pause")), button));
    button.focus();
  }

  function keepAwake() {
    if (navigator.wakeLock && !document.hidden)
      navigator.wakeLock.request("screen").catch(function () {});
  }

  function look() {
    if (document.hidden) return void setTimeout(look, 2000);
    fetch("/api/serata.php?action=state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: code, tv: true }),
    })
      .then(function (r) {
        if (!r.ok) throw new Error("http " + r.status);
        return r.json();
      })
      .then(function (data) {
        failures = 0;
        offline.textContent = "";
        if (data.room && !room) keepAwake();
        if (!data.room && room) {
          // Serata chiusa o scaduta: si riparte con un codice mai usato.
          code = newCode();
          idleSince = Date.now();
        }
        room = data.room;
        if (room) idleSince = Date.now();
        draw();
      })
      .catch(function (e) {
        if (e instanceof TypeError === false && String(e.message).indexOf("http") !== 0)
          console.error(e);
        if (!scene) draw();
        if (++failures > 2) offline.textContent = t("offline");
      })
      .then(function () {
        if (Date.now() - idleSince > IDLE_MS) return pause();
        setTimeout(look, room ? 1500 : 2500);
      });
  }

  function fit() {
    var size = Math.min(window.innerWidth / 192, window.innerHeight / 108);
    document.documentElement.style.fontSize = size + "px";
    // Schermi non 16:9: il palco resta centrato.
    document.body.style.width = size * 192 + "px";
    document.body.style.height = size * 108 + "px";
    document.body.style.margin =
      (window.innerHeight - size * 108) / 2 + "px " + (window.innerWidth - size * 192) / 2 + "px";
  }
  window.addEventListener("resize", fit);
  document.addEventListener("visibilitychange", function () {
    if (room) keepAwake();
  });
  var mark = document.getElementById("mark");
  mark.insertBefore(d20(), mark.firstChild);
  fit();
  look();
})();
