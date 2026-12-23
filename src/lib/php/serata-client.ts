import type { DuoCard } from "@/lib/recommendation/duo";
import { getToken } from "./client";

export type NightCard = DuoCard & { by: string };
export type NightRoom = {
  code: string;
  expires: number;
  phase: "lobby" | "hand" | "vote" | "end";
  round: number;
  plays: number;
  /** Almeno un televisore ha mostrato questa serata. */
  tv: boolean;
  players: { id: number; name: string; done: boolean }[];
  table: NightCard[];
  result: { order: number[]; tally: [number, number, number][]; win: boolean } | null;
  me: { id: number; left: number; done: boolean; hand: DuoCard[] } | null;
};

export const NIGHT_CODE = /^[A-HJKMNP-Z]{7}$/;
export const NIGHT_CARDS = 24;

/** Quanto dura lo svelamento sulla TV (tempi di public/tv/tv.js): prima, il telefono non anticipa. */
export const revealMs = (cards: number) => 3500 + cards * 800;

export class NightError extends Error {}

type Action = "state" | "open" | "join" | "kick" | "deal" | "play" | "vote" | "next" | "close";
const HOST: Action[] = ["open", "kick", "deal", "next", "close"];

export async function nightApi(
  action: Action,
  code: string,
  data: Record<string, unknown> = {},
): Promise<NightRoom | null> {
  // Gli ospiti non mandano mai le credenziali dell'account: basta la ricevuta del telefono.
  const token = HOST.includes(action) ? getToken() : null;
  const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
  const res = await fetch(`${base}/api/serata.php?action=${action}`, {
    method: "POST",
    credentials: "omit",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ code, receipt: receipt(code), ...data }),
  });
  if (!res.ok) {
    const body: { error?: string } = await res.json().catch(() => ({}));
    throw new NightError(body.error ?? "error");
  }
  return ((await res.json()) as { room: NightRoom | null }).room;
}

const KEY = "nb_serata";
let memory: { code: string; receipt: string } | null = null;

/** L'ultima serata di questo telefono: resta anche se l'app viene chiusa a metà partita. */
export function lastNight(): { code: string; receipt: string } | null {
  try {
    memory = JSON.parse(localStorage.getItem(KEY) ?? "null") ?? memory;
  } catch {
    /* memoria del browser disattivata: vale quella della pagina */
  }
  return memory;
}

function receipt(code: string): string {
  const last = lastNight();
  if (last?.code === code) return last.receipt;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  memory = {
    code,
    receipt: Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join(""),
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    /* come sopra */
  }
  return memory.receipt;
}
