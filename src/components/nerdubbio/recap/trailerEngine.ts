// Motore del trailer: disegna su un canvas il fotogramma al secondo t. La storia sta nel copione
// (campo "trailer" del racconto), qui c'è solo come si vede. Lo stesso disegno serve per la
// riproduzione e per il video da condividere, che usa solo carte e testi.
import type { TrailerScene, TrailerScript } from "@/lib/php/recap-client";

const IMG = "https://image.tmdb.org/t/p";
const W = 1080;
const NIGHT = "#120a24";
const YELLOW = "#ffd84d";
const PAPER = "#f6f1ff";
const DISPLAY = '"Sofia Sans Extra Condensed", "Arial Narrow", sans-serif';

type Point = [number, number];
type Pic = HTMLImageElement | HTMLCanvasElement;

export interface Trailer {
  duration: number;
  /** Secondo in cui comincia ogni scena. */
  starts: number[];
  /** Secondo in cui comincia ogni atto, più la fine: sono i pezzi della barra. */
  acts: number[];
  /** Fotogramma da mostrare prima di partire. */
  cover: number;
  resize(width: number, height: number): void;
  draw(t: number): void;
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const easeOut = (k: number) => 1 - Math.pow(2, -10 * clamp(k));
const smooth = (k: number) => {
  const c = clamp(k);
  return c * c * (3 - 2 * c);
};

/** Indice dell'ultimo inizio già passato. */
export function sceneAt(starts: number[], t: number): number {
  let i = starts.length - 1;
  while (i > 0 && starts[i]! > t + 1e-6) i--;
  return i;
}

function sheet(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas non disponibile");
  return [canvas, ctx];
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous"; // serve per leggere i pixel dei ritratti e per registrare
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`immagine non caricata: ${src}`));
    img.src = src;
  });
}

/** Le locandine non esistono sempre a 1920: in quel caso vale l'originale. */
const loadShot = (file: string) =>
  load(`${IMG}/w1920/${file}`).catch(() => load(`${IMG}/original/${file}`));

/** Ritratti di provenienza diversa: stesso taglio e stessi colori, così sembrano un mazzo solo. */
function duotone(img: HTMLImageElement): HTMLCanvasElement {
  const [canvas, x] = sheet(600, 800);
  const s = Math.max(600 / img.width, 800 / img.height);
  x.drawImage(img, (600 - img.width * s) / 2, 0, img.width * s, img.height * s);
  const data = x.getImageData(0, 0, 600, 800);
  const p = data.data;
  const count = new Uint32Array(256);
  for (let i = 0; i < p.length; i += 4) {
    p[i] = p[i]! * 0.3 + p[i + 1]! * 0.59 + p[i + 2]! * 0.11;
    count[p[i]!]!++;
  }
  // Livelli: si ignora il 2% più scuro e il 3% più chiaro.
  let lo = 0;
  let hi = 255;
  let sum = 0;
  while (lo < 254 && (sum += count[lo]!) < 9600) lo++;
  sum = 0;
  while (hi > lo + 1 && (sum += count[hi]!) < 14400) hi--;
  const dark = [20, 10, 42];
  const mid = [124, 84, 214];
  const light = [255, 240, 214];
  for (let i = 0; i < p.length; i += 4) {
    let l = clamp((p[i]! - lo) / (hi - lo));
    l = l * l * (3 - 2 * l) * 0.55 + l * 0.45;
    const [u, v, q] = l < 0.5 ? [dark, mid, l * 2] : [mid, light, l * 2 - 1];
    for (let j = 0; j < 3; j++) p[i + j] = mix(u[j]!, v[j]!, q);
  }
  x.putImageData(data, 0, 0);
  return canvas;
}

/** Una locandina al formato delle carte, con i suoi colori. */
function poster(img: HTMLImageElement): HTMLCanvasElement {
  const [canvas, x] = sheet(600, 800);
  const s = Math.max(600 / img.width, 800 / img.height);
  x.imageSmoothingQuality = "high";
  x.drawImage(
    img,
    (600 - img.width * s) / 2,
    (800 - img.height * s) / 2,
    img.width * s,
    img.height * s,
  );
  return canvas;
}

/** Sfocatura senza ctx.filter, che Safari non ha. */
function blur(img: Pic): HTMLCanvasElement {
  const [small, a] = sheet(27, 48);
  a.imageSmoothingQuality = "high";
  const s = Math.max(27 / img.width, 48 / img.height);
  const [w, h] = [img.width * s, img.height * s];
  a.drawImage(img, (27 - w) / 2, (48 - h) / 2, w, h);
  const [canvas, x] = sheet(270, 480);
  x.imageSmoothingQuality = "high";
  let n = 0;
  for (let i = -4; i <= 4; i++)
    for (let j = -4; j <= 4; j++) {
      x.globalAlpha = 1 / ++n;
      x.drawImage(small, i * 3 - 14, j * 3 - 14, 298, 508);
    }
  return canvas;
}

function box(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
}

function cardBack(c: CanvasRenderingContext2D, logo: Pic, w: number, h: number) {
  box(c, -w / 2, -h / 2, w, h, w * 0.07);
  c.fillStyle = "#6b3fe0";
  c.fill();
  box(c, -w / 2 + w * 0.05, -h / 2 + w * 0.05, w * 0.9, h - w * 0.1, w * 0.045);
  c.strokeStyle = YELLOW;
  c.lineWidth = w * 0.012;
  c.stroke();
  c.drawImage(logo, -w * 0.24, -w * 0.24, w * 0.48, w * 0.48);
}

/** Al posto delle scene ufficiali: un tavolo di carte coperte. */
function cardTable(logo: Pic): HTMLCanvasElement {
  const [canvas, x] = sheet(W, 1920);
  x.fillStyle = "#1b1230";
  x.fillRect(0, 0, W, 1920);
  x.translate(W / 2, 960);
  x.rotate(-0.2);
  for (let r = -3; r <= 3; r++)
    for (let k = -2; k <= 2; k++) {
      x.save();
      x.translate(k * 370 + (r % 2) * 185, r * 480);
      cardBack(x, logo, 330, 440);
      x.restore();
    }
  return canvas;
}

/** Al posto dei ritratti: l'iniziale del personaggio. */
function letterCard(name: string): HTMLCanvasElement {
  const [canvas, x] = sheet(600, 800);
  x.fillStyle = PAPER;
  x.fillRect(0, 0, 600, 800);
  x.fillStyle = "#6b3fe0";
  x.font = `800 760px ${DISPLAY}`;
  x.textAlign = "center";
  x.fillText(name[0] ?? "", 300, 660);
  return canvas;
}

export async function createTrailer(
  canvas: HTMLCanvasElement,
  script: TrailerScript,
  { cardsOnly = false, calm = false }: { cardsOnly?: boolean; calm?: boolean } = {},
): Promise<Trailer> {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas non disponibile");
  const c = ctx;
  const beat = script.battuta;
  const tint = script.tinta ?? [44, 24, 92];
  const lang = script.lingua ?? "it";
  let H = 1920;

  const starts: number[] = [];
  let duration = 0;
  for (const s of script.scene) {
    starts.push(duration);
    duration += s.b * beat;
  }
  const acts = [...script.scene.flatMap((s, i) => (s.atto ? [starts[i]!] : [])), duration];
  // Impatti: tremolio e lampo. Le carte che si girano nel mazzo tremano senza lampo.
  const hits = script.scene.flatMap((s, i) => [
    ...(s.colpo !== undefined ? [{ at: starts[i]! + s.colpo * beat, flash: true }] : []),
    ...(s.mazzo ?? []).flatMap(([, out]) =>
      out ? [{ at: starts[i]! + out * beat, flash: false }] : [],
    ),
  ]);

  // --- immagini ---------------------------------------------------------------
  const shots: Record<string, Pic> = {};
  const faces: Record<string, Pic> = {};
  const blurred: Record<string, Pic> = {};
  const [logo] = await Promise.all([
    load("/favicon.svg"),
    document.fonts.load(`800 100px ${DISPLAY}`, "Aè’"),
  ]);
  // Le foto degli episodi stanno su una carta: dietro serve la versione sfocata.
  const stills = new Set(script.scene.flatMap((s) => (s.puntata ? [s.puntata.foto] : [])));
  if (!cardsOnly) {
    const missing: unknown[] = [];
    const skip = (e: unknown) => void missing.push(e);
    await Promise.all(
      [
        ...Object.entries(script.foto).map(async ([k, file]) => {
          if (!file) return;
          shots[k] = await loadShot(file);
          if (k === "locandina" || stills.has(k)) blurred[k] = blur(shots[k]);
        }),
        ...Object.entries(script.volti).map(async ([k, file]) => {
          if (!file) return;
          faces[k] = script.copertine
            ? poster(await load(`${IMG}/w500/${file}`))
            : duotone(await load(`${IMG}/h632/${file}`));
          blurred[k] = blur(faces[k]);
        }),
      ].map((p) => p.catch(skip)),
    );
    // Una o due immagini perse non fermano il trailer; se mancano tutte le scene non c'è rete.
    if (Object.keys(shots).length === 0 && missing.length) throw missing[0];
  }
  // Nel video da condividere, e dove un'immagine non è arrivata, ci sono solo carte.
  const table = cardTable(logo);
  const soft = blur(table);
  const lettered = new Set<string>();
  for (const k of Object.keys(script.foto)) shots[k] ??= table;
  for (const k of Object.keys(script.volti)) {
    if (!faces[k]) {
      faces[k] = letterCard(k);
      lettered.add(k);
    }
    blurred[k] ??= soft;
  }
  blurred.locandina ??= soft;

  let grain: CanvasPattern | null = null;
  if (!calm && !cardsOnly) {
    const [noise, x] = sheet(256, 256);
    const data = x.createImageData(256, 256);
    for (let i = 0; i < data.data.length; i += 4) {
      data.data[i] = data.data[i + 1] = data.data[i + 2] = Math.random() * 255;
      data.data[i + 3] = 255;
    }
    x.putImageData(data, 0, 0);
    grain = c.createPattern(noise, "repeat");
  }

  // --- mattoni del disegno ----------------------------------------------------
  /** Copre il riquadro tenendo al centro il punto f. */
  function cover(
    img: Pic | undefined,
    x: number,
    y: number,
    w: number,
    h: number,
    f: Point,
    z: number,
  ) {
    if (!img) return;
    const s = Math.max(w / img.width, h / img.height) * z;
    const [iw, ih] = [img.width * s, img.height * s];
    c.drawImage(
      img,
      x + clamp(w / 2 - iw * f[0], w - iw, 0),
      y + clamp(h * 0.42 - ih * f[1], h - ih, 0),
      iw,
      ih,
    );
  }

  function shade(y0: number, y1: number, a0: number, a1: number) {
    const g = c.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, `rgba(13,8,24,${a0})`);
    g.addColorStop(1, `rgba(13,8,24,${a1})`);
    c.fillStyle = g;
    c.fillRect(0, y0, W, y1 - y0);
  }

  const setFont = (px: number) => (c.font = `800 ${px}px ${DISPLAY}`);
  /** Corpo più grande con cui tutte le righe stanno nella larghezza. */
  function fit(lines: string[], max: number, width = W - 128) {
    setFont(100);
    return Math.min(max, (width / Math.max(...lines.map((l) => c.measureText(l).width))) * 100);
  }

  /** I titoli lunghi vanno su due righe, spezzati vicino a metà. */
  function split(text: string): string[] {
    if (text.length < 13 || !text.includes(" ")) return [text];
    const cut = [...text.matchAll(/ /g)]
      .map((m) => m.index)
      .reduce((a, b) => (Math.abs(b - text.length / 2) < Math.abs(a - text.length / 2) ? b : a));
    return [text.slice(0, cut), text.slice(cut + 1)];
  }

  /** Una riga che arriva parola per parola. */
  function words(
    text: string,
    x: number,
    y: number,
    px: number,
    dt: number,
    color: string,
    centered: boolean,
  ) {
    setFont(px);
    c.textBaseline = "alphabetic";
    c.textAlign = "left";
    const space = c.measureText(" ").width;
    const list = text.split(" ");
    const widths = list.map((w) => c.measureText(w).width);
    const total = widths.reduce((a, b) => a + b, 0) + space * (list.length - 1);
    let cx = centered ? x - total / 2 : x;
    list.forEach((word, i) => {
      const d = dt - i * 0.07;
      const half = widths[i]! / 2;
      if (d > 0) {
        const s = calm ? 1 : mix(1.32, 1, easeOut(d / 0.42));
        c.save();
        c.globalAlpha *= clamp(d / 0.1);
        c.translate(cx + half, y - px * 0.33);
        c.scale(s, s);
        c.fillStyle = color;
        c.shadowColor = "rgba(13,8,24,.55)";
        c.shadowBlur = 26;
        c.fillText(word, -half, px * 0.33);
        c.restore();
      }
      cx += widths[i]! + space;
    });
  }

  /** Il testo su più righe, senza lasciare l'ultima con una parola sola. */
  const wrapped = new Map<string, string[]>();
  function wrap(text: string, px: number, width: number): string[] {
    const known = wrapped.get(`${px} ${text}`);
    if (known) return known;
    setFont(px);
    const list = text.split(" ");
    const fill = (max: number) => {
      const rows: string[] = [];
      for (const word of list) {
        const row = rows.at(-1);
        if (row !== undefined && c.measureText(`${row} ${word}`).width <= max)
          rows[rows.length - 1] = `${row} ${word}`;
        else rows.push(word);
      }
      return rows;
    };
    // Si stringe finché il numero di righe non cresce: vengono lunghe uguali.
    let best = fill(width);
    for (let w = width - 40; w > width / 2; w -= 40) {
      const rows = fill(w);
      if (rows.length > best.length) break;
      best = rows;
    }
    wrapped.set(`${px} ${text}`, best);
    return best;
  }

  /** turn 0 = dorso, 1 = volto. */
  function card(
    img: Pic | undefined,
    x: number,
    y: number,
    w: number,
    rot: number,
    turn: number,
    s = 1,
    named = false,
  ) {
    const h = (w * 4) / 3;
    const a = Math.cos(turn * Math.PI);
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.scale(s * Math.max(0.02, Math.abs(a)), s);
    c.shadowColor = "rgba(0,0,0,.55)";
    c.shadowBlur = 60;
    c.shadowOffsetY = 24;
    box(c, -w / 2, -h / 2, w, h, w * 0.07);
    c.fillStyle = NIGHT;
    c.fill();
    c.shadowColor = "transparent";
    if (a > 0 || !img) cardBack(c, logo, w, h);
    else {
      c.save();
      box(c, -w / 2, -h / 2, w, h, w * 0.07);
      c.clip();
      c.drawImage(img, -w / 2, -h / 2, w, h);
      if (named) {
        // Il nome giallo cade sul bordo basso: anche sui ritratti chiari deve staccare.
        const g = c.createLinearGradient(0, h * 0.1, 0, h / 2);
        g.addColorStop(0, "rgba(27,18,48,0)");
        g.addColorStop(0.6, "rgba(27,18,48,.8)");
        g.addColorStop(1, "rgba(27,18,48,.92)");
        c.fillStyle = g;
        c.fillRect(-w / 2, 0, w, h / 2);
      }
      c.restore();
      box(c, -w / 2, -h / 2, w, h, w * 0.07);
      c.strokeStyle = "rgba(246,241,255,.9)";
      c.lineWidth = w * 0.014;
      c.stroke();
    }
    c.restore();
  }

  /** Il corpo del racconto: cinque righe al massimo, da leggere senza corsa. */
  const tellSize = () => (H < 2150 ? 90 : 104);

  /** Il racconto della scena a partire da `top`, con sopra il quando in giallo. */
  function tell(s: TrailerScene, top: number, dt: number, centered: boolean) {
    const px = tellSize();
    const x = centered ? W / 2 : 64;
    let y = top;
    if (s.quando) {
      if (dt > 0) words(s.quando, x, (y += 74), fit([s.quando], 74), dt, YELLOW, centered);
      y += 14;
    }
    let before = 0;
    for (const row of wrap(s.t ?? "", px, W - 128)) {
      y += px * 1.06;
      words(row, x, y, px, dt - 0.1 - before * 0.05, PAPER, centered);
      before += row.split(" ").length;
    }
  }

  /** Quanto spazio prende in altezza. */
  const tellHeight = (s: TrailerScene) =>
    wrap(s.t ?? "", tellSize(), W - 128).length * tellSize() * 1.06 + (s.quando ? 88 : 0);

  // --- tipi di scena ----------------------------------------------------------
  function drawFace(name: string, s: TrailerScene, dt: number, k: number) {
    const after = Math.max(0, dt - beat);
    // Sulle locandine c'è già il titolo stampato: la carta sale e il nome va sotto, non sopra.
    const cards = !!script.copertine;
    // Con il racconto sotto, la carta lascia il posto a quattro o cinque righe.
    const w = s.t ? W * (H < 2150 ? 0.54 : 0.62) : cards && H < 2150 ? W * 0.6 : W * 0.72;
    const mid = s.t
      ? Math.max(H * 0.3, w * 0.667 + 215)
      : cards
        ? Math.max(H * 0.35, w * 0.667 + 215)
        : H * 0.37;
    const top = mid + w * 0.667;
    c.globalAlpha = 0.75;
    cover(blurred[name], 0, 0, W, H, [0.5, 0.5], 1.25 + k * 0.1);
    c.globalAlpha = 1;
    shade(0, H, 0.35, 0.92);
    card(
      faces[name],
      W / 2,
      mix(H * 1.25, mid, easeOut(dt / 0.7)),
      w,
      calm ? 0 : mix(0.5, -0.045, easeOut(dt / 0.8)) + after * 0.004,
      smooth((dt - 0.08) / (beat - 0.08)),
      calm ? 1 : 1 + after * 0.012,
      !cards,
    );
    let below = top + 260;
    if (after > 0) {
      const rows = split(name);
      const px = fit(rows, cards ? 190 : s.t ? 260 : 430, W - 150);
      const first = cards ? top + 60 + px * 0.8 : top + px * (0.3 - (rows.length - 1) * 0.52);
      rows.forEach((row, i) => words(row, W / 2, first + i * px * 0.84, px, after, YELLOW, true));
      if (cards || s.t) below = first + (rows.length - 1) * px * 0.84 + 30;
    }
    if (s.t) {
      // Il ruolo sta sotto le code di «y» e «g» del nome.
      if (s.ruolo) {
        below += 100;
        words(s.ruolo, W / 2, below, fit([s.ruolo], 78), after - 0.15, "#cbb8f5", true);
      }
      tell(s, below + 30, after - 0.3, true);
      return;
    }
    const lines = s.r ?? [];
    if (!lines.length) return;
    const px = fit(
      lines.map((l) => l[1]),
      cards ? 130 : 168,
    );
    lines.forEach((l, i) => {
      const d = dt - l[0] * beat;
      if (d > 0) words(l[1], W / 2, below + (i + 1) * px * 0.92, px, d, PAPER, true);
    });
  }

  function drawShot(key: string, s: TrailerScene, dt: number, k: number) {
    const img = shots[key];
    const from = s.f ?? [0.5, 0.5];
    const zoom = s.z ?? [1, 1.08];
    const z = calm ? zoom[0] : mix(zoom[0], zoom[1], k);
    const q = calm ? 0 : smooth(k);
    const f: Point = s.f2 ? [mix(from[0], s.f2[0], q), mix(from[1], s.f2[1], q)] : from;
    if (s.fessure) {
      for (let i = 0; i < 4; i++) {
        const h = H / 4;
        const side = i % 2 ? 1 : -1;
        c.save();
        c.beginPath();
        c.rect(0, i * h, W, h + 1);
        c.clip();
        c.translate(calm ? 0 : side * ((1 - easeOut((dt - i * 0.06) / 0.5)) * W + k * 26), 0);
        cover(img, -40, 0, W + 80, H, f, z);
        c.restore();
      }
    } else if (s.entra === "carta" && dt < 1.15 && !calm) {
      const e = smooth((dt - 0.45) / 0.7);
      const up = easeOut(dt / 0.45);
      const [w, h] = [mix(W * 0.7, W, e), mix(W * 0.93, H, e)];
      c.save();
      c.translate(W / 2, mix(H * 1.4, H / 2, up));
      c.rotate(mix(0.22, -0.05, up) * (1 - e));
      box(c, -w / 2, -h / 2, w, h, 60 * (1 - e));
      c.clip();
      cover(img, -w / 2, -h / 2, w, h, f, z);
      c.restore();
    } else cover(img, 0, 0, W, H, f, z);
    c.save();
    c.globalCompositeOperation = "soft-light";
    c.fillStyle = `rgba(${tint.join()},.18)`;
    c.fillRect(0, 0, W, H);
    c.restore();
    shade(0, H * 0.22, 0.55, 0);
    if (s.t) {
      shade(H * 0.42, H * 0.7, 0, 0.76);
      shade(H * 0.7, H, 0.76, 0.92);
    } else if (s.titolo) shade(0, H, 0.1, 0.85);
    else shade(H * 0.5, H, 0, 0.88);
  }

  function drawEpisode(p: NonNullable<TrailerScene["puntata"]>, dt: number, k: number) {
    const [w, h] = [940, 660];
    const low = H < 2150;
    const y = low ? Math.max(H * 0.31, h / 2 + 235) : H * 0.37; // la carta resta sotto i pulsanti
    c.globalAlpha = 0.7;
    cover(blurred[p.foto] ?? soft, 0, 0, W, H, [0.5, 0.5], 1.2);
    c.globalAlpha = 1;
    shade(0, H, 0.4, 0.94);

    const turn = p.segue ? 1 : smooth((dt - 0.1) / (beat - 0.1));
    const a = Math.cos(turn * Math.PI);
    const up = p.segue ? 1 : easeOut(dt / 0.6);
    c.save();
    c.translate(W / 2, mix(H * 1.2, y, up));
    c.rotate(calm ? 0 : mix(0.3, -0.02, up));
    c.scale(Math.max(0.02, Math.abs(a)), 1);
    c.shadowColor = "rgba(0,0,0,.55)";
    c.shadowBlur = 60;
    c.shadowOffsetY = 24;
    box(c, -w / 2, -h / 2, w, h, 52);
    c.fillStyle = NIGHT;
    c.fill();
    c.shadowColor = "transparent";
    if (a > 0) cardBack(c, logo, w, h);
    else {
      c.save();
      c.clip();
      const z = calm ? 1 : (p.segue ? 1.08 : 1) + k * 0.08;
      c.translate(-w / 2, -h / 2);
      cover(shots[p.foto], 0, 0, w, h, [0.5, 0.42], z);
      c.restore();
      box(c, -w / 2, -h / 2, w, h, 52);
      c.strokeStyle = "rgba(246,241,255,.9)";
      c.lineWidth = 9;
      c.stroke();
    }
    c.restore();

    const top = y + h / 2;
    const label = fit([p.titolo], 150);
    const d = dt - beat;
    if (p.segue || d > 0)
      words(p.titolo, W / 2, top + 60 + label * 0.8, label, p.segue ? 9 : d, YELLOW, true);
    const px = low ? 98 : 112;
    let before = 0;
    wrap(p.testo, px, W - 128).forEach((row, i) => {
      const y = top + 90 + label * 0.8 + (i + 1) * px * 1.06;
      words(row, W / 2, y, px, d - (p.segue ? 0 : 0.25) - before * 0.05, PAPER, true);
      before += row.split(" ").length;
    });
  }

  function drawTitle(lines: string[], s: TrailerScene, dt: number) {
    const px = fit(lines, 520, W - 110);
    lines.forEach((l, i) =>
      words(l, W / 2, H * 0.47 + i * px * 0.82, px, dt - i * 0.12, PAPER, true),
    );
    const below = H * 0.47 + (lines.length - 1) * px * 0.82 + 190;
    if (s.sotto && dt > beat * 2) words(s.sotto, W / 2, below, 150, dt - beat * 2, YELLOW, true);
  }

  function drawNumber(n: NonNullable<TrailerScene["numero"]>, dt: number) {
    cover(blurred.locandina, 0, 0, W, H, [0.5, 0.5], 1.2);
    shade(0, H, 0.25, 0.85);
    const k = calm ? 1 : easeOut(dt / (beat * 3.4));
    const text = Math.round(n.valore * k).toLocaleString(lang);
    // Il corpo si calcola sul numero finale: mentre sale non cambia misura.
    const px = fit([n.valore.toLocaleString(lang)], 640);
    const pop = calm ? 1 : 1 + 0.05 * Math.exp(-7 * Math.abs(dt - beat * 3.4));
    setFont(px);
    c.textAlign = "center";
    c.save();
    c.translate(W / 2, H * 0.45);
    c.scale(pop, pop);
    c.fillStyle = YELLOW;
    c.shadowColor = "rgba(13,8,24,.55)";
    c.shadowBlur = 40;
    c.fillText(text, 0, px * 0.33);
    c.restore();
    const rows = split(n.testo);
    const small = fit(rows, 210);
    rows.forEach((row, i) =>
      words(
        row,
        W / 2,
        H * 0.45 + px * 0.42 + small * (0.95 + i * 0.86),
        small,
        dt - 0.35,
        PAPER,
        true,
      ),
    );
  }

  /** L'anno come 365 carte: una riga per mese, si accendono in ordine. */
  function drawDays(days: number[], s: TrailerScene, dt: number) {
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#1b1230");
    g.addColorStop(1, "#0d0818");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    const [left, step, row] = [128, 29.2, H * 0.046];
    const y0 = H * 0.13;
    const max = Math.max(1, ...days);
    const lit = calm ? days.length : (dt / (s.b * beat * 0.62)) * days.length;
    const date = new Date(days.length === 366 ? 2028 : 2027, 0, 1);
    setFont(46);
    c.textAlign = "left";
    c.fillStyle = "#a996d6";
    for (let m = 0; m < 12; m++) {
      const name = new Date(2027, m, 1).toLocaleDateString(lang, { month: "short" });
      c.fillText(name.replace(".", "").slice(0, 3), 40, y0 + m * row + row / 2 + 16);
    }
    days.forEach((n, i) => {
      const [x, y] = [left + (date.getDate() - 1) * step, y0 + date.getMonth() * row];
      const age = lit - i;
      const on = n > 0 && age > 0;
      const level = on ? 0.35 + 0.65 * Math.sqrt(n / max) : 0;
      const jump = on && !calm ? 1 + 0.9 * Math.exp(-age / 6) : 1;
      const [w, h] = [22 * jump, row * 0.76 * jump];
      box(c, x + 11 - w / 2, y + row / 2 - h / 2, w, h, 5);
      c.fillStyle = on
        ? `rgb(${[107, 63, 224].map((a, j) => Math.round(mix(a, [255, 216, 77][j]!, level * level))).join()})`
        : "#281c45";
      c.fill();
      date.setDate(date.getDate() + 1);
    });
  }

  function drawDeck(deck: [string, number?][], dt: number, heading = "Chi è rimasto") {
    const w = 290;
    const h = (w * 4) / 3;
    const [gx, gy] = [326, h + 92];
    const y0 = Math.max(H / 2 - gy + 40, h / 2 + 434); // sugli schermi bassi il titolo resta sotto i pulsanti
    words(heading, W / 2, y0 - h / 2 - 74, fit([heading], 190), dt - 0.2, PAPER, true);
    deck.forEach(([name, out], i) => {
      const wait = i * 0.11;
      if (dt < wait) return;
      const e = easeOut((dt - wait) / 0.55);
      const x = W / 2 + ((i % 3) - 1) * gx;
      const y = y0 + Math.floor(i / 3) * gy;
      const opened = smooth((dt - 0.9 - wait) / 0.4);
      const turn = out ? opened * (1 - smooth((dt - out * beat) / 0.4)) : opened;
      const rot = calm ? 0 : (1 - e) * 0.8 + (((i * 7) % 5) - 2) * 0.008;
      card(faces[name], mix(W / 2, x, e), mix(H * 1.2, y, e), w, rot, turn);
      // Sulle locandine il titolo c'è già; sotto le altre carte sta in una riga sola.
      if (script.copertine && faces[name] && !lettered.has(name)) return;
      const label = Math.max(38, fit([name], 64, gx - 16));
      setFont(label);
      let shortName = name;
      while (shortName.length > 3 && c.measureText(shortName).width > gx - 16)
        shortName = `${shortName.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
      c.textAlign = "center";
      c.globalAlpha = clamp((dt - 1.1 - wait) / 0.3);
      c.fillStyle = out && dt > out * beat + 0.2 ? "#a996d6" : PAPER;
      c.fillText(shortName, x, y + h / 2 + 62);
      c.globalAlpha = 1;
    });
  }

  function drawEnd(lines: string[], dt: number) {
    const e = easeOut(dt / 0.6);
    // Sugli schermi bassi i pulsanti della fine arrivano a metà: logo e testo stanno più in alto.
    const up = !cardsOnly && H < 2150 ? H * 0.14 : 0;
    cover(blurred.locandina, 0, 0, W, H, [0.5, 0.7], 1.2);
    shade(0, H, 0.7, 0.95);
    c.save();
    c.translate(W / 2, H * 0.3 - up);
    const z = calm ? 1 : mix(1.5, 1, e);
    c.scale(z, z);
    c.globalAlpha = e;
    c.drawImage(logo, -130, -130, 260, 260);
    c.restore();
    const px = fit(lines, 260);
    lines.forEach((l, i) => {
      if (dt > i * 0.3)
        words(l, W / 2, H * 0.5 - up + i * px * 0.88, px, dt - i * 0.3, PAPER, true);
    });
  }

  function drawLines(s: TrailerScene, dt: number) {
    const lines = s.r ?? [];
    if (!lines.length) return;
    const px = fit(
      lines.map((l) => l[1]),
      250,
    );
    const base = s.nero ? H / 2 + 70 : H * 0.885;
    lines.forEach((l, i) => {
      const d = dt - l[0] * beat;
      const y = base - (lines.length - 1 - i) * px * 0.9;
      if (d > 0) words(l[1], s.nero ? W / 2 : 64, y, px, d, l[2] ? YELLOW : PAPER, !!s.nero);
    });
  }

  function drawScene(s: TrailerScene, dt: number) {
    const k = clamp(dt / (s.b * beat));
    c.fillStyle = "#0d0818";
    c.fillRect(0, 0, W, H);
    if (s.volto) return drawFace(s.volto, s, dt, k);
    if (s.foto) drawShot(s.foto, s, dt, k);
    if (s.puntata) return drawEpisode(s.puntata, dt, k);
    if (s.titolo) drawTitle(s.titolo, s, dt);
    if (s.numero) drawNumber(s.numero, dt);
    if (s.giorni) drawDays(s.giorni, s, dt);
    if (s.mazzo) drawDeck(s.mazzo, dt, s.testata);
    if (s.coda) drawEnd(s.coda, dt);
    if (s.t) {
      const high = tellHeight(s);
      tell(s, s.nero ? (H - high) / 2 : H * 0.93 - high, dt - 0.3, !!s.nero);
    }
    drawLines(s, dt);
  }

  return {
    duration,
    starts,
    acts,
    // Dove la schermata iniziale ripete il titolo si mostra solo l’immagine.
    cover: script.copertine || stills.size > 0 ? 0.8 : starts[1]! + 0.29,
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      H = (W * height) / width;
    },
    draw(time) {
      const t = clamp(time, 0, duration - 0.001);
      const i = sceneAt(starts, t);
      const s = script.scene[i]!;
      const dt = t - starts[i]!;
      let shake = 0;
      let zoom = 1;
      let flash = 0;
      for (const h of hits) {
        const d = t - h.at;
        if (d < 0 || d >= 1) continue;
        shake += 20 * Math.exp(-7 * d) * Math.sin(d * 62);
        zoom += 0.05 * Math.exp(-7 * d);
        if (h.flash) flash = Math.max(flash, 0.3 * Math.exp(-14 * d));
      }
      const scale = canvas.width / W;
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.globalAlpha = 1;
      c.imageSmoothingQuality = "high";
      c.save();
      if (!calm) {
        c.translate(W / 2 + shake, H / 2 + shake * 0.6);
        c.scale(zoom, zoom);
        c.translate(-W / 2, -H / 2);
      }
      drawScene(s, dt);
      c.restore();
      if (s.sfuma && dt < 1.2) {
        c.fillStyle = `rgba(13,8,24,${1 - smooth(dt / 1.2)})`;
        c.fillRect(0, 0, W, H);
      }
      if (!calm && flash > 0.01) {
        c.fillStyle = `rgba(255,236,190,${flash})`;
        c.fillRect(0, 0, W, H);
      }
      if (grain) {
        c.save();
        c.globalCompositeOperation = "overlay";
        c.globalAlpha = 0.11;
        c.translate(-Math.random() * 256, -Math.random() * 256);
        c.fillStyle = grain;
        c.fillRect(0, 0, W + 256, H + 256);
        c.restore();
      }
    },
  };
}
