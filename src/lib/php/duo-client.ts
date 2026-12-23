import { api } from "./client";
import type { DuoCard, DuoSession } from "@/lib/recommendation/duo";

type Response = { session: DuoSession | null };
const endpoint = "/api/duo.php?action=";

export const duoApi = {
  current: () => api<Response>(endpoint + "current", "POST", {}),
  create: (cards: DuoCard[], votes: number[]) =>
    api<Response>(endpoint + "create", "POST", { cards, votes }),
  revoke: (invite: string) => api<Response>(endpoint + "revoke", "POST", { invite }),
  guest: async (invite: string, receipt: string, votes?: number[]): Promise<Response> => {
    // L'ospite non invia credenziali dell'account e il codice non finisce nei log degli URL.
    const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
    const res = await fetch(base + endpoint + (votes ? "vote" : "open"), {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invite, receipt, votes }),
    });
    if (res.status === 410) return { session: null };
    if (!res.ok) throw new Error("duo_guest_error");
    return res.json();
  },
};

// Una sola ricevuta per invito e browser, anche dopo un refresh. Mai nel link.
export function guestReceipt(invite: string) {
  const key = "nb_duo_" + invite;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const fresh = Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) return saved;
    sessionStorage.setItem(key, fresh);
  } catch {
    /* browser con storage disattivato */
  }
  return fresh;
}
