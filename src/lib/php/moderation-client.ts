import type { QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/php/client";
import type { PublicUser } from "@/lib/php/social-client";

export const REPORT_REASONS = [
  "hate",
  "harassment",
  "sexual",
  "violence",
  "spam",
  "illegal",
  "spoiler",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export type ReportKind = "comment" | "profile";

export interface ModerationItem {
  kind: ReportKind;
  target_id: string;
  author: PublicUser;
  text: string | null;
  image: string | null;
  hidden: boolean;
  since: string;
  suspended: boolean;
  /** Di cosa parla il commento. Il titolo manca se nessuno l'ha in libreria. */
  media: { type: "tv" | "movie"; id: number; title: string | null } | null;
  reports: { reason: ReportReason; note: string | null; snapshot: string | null }[];
}

export interface ModerationQueue {
  items: ModerationItem[];
  suspended: PublicUser[];
}

export type ModerationAction = "keep" | "remove" | "suspend";
type Blocks = { blocked: PublicUser[] };

export const BLOCKS_KEY = ["blocks"] as const;
export const MODERATION_KEY = ["moderation"] as const;

const call = <T>(action: string, body?: unknown) =>
  api<T>(`/api/moderation.php?action=${action}`, body === undefined ? "GET" : "POST", body);

export const moderationApi = {
  acceptTerms: () => call<{ ok: true }>("accept_terms", {}),
  report: (kind: ReportKind, target: string, reason: ReportReason, note: string) =>
    call<{ ok: true }>("report", { kind, target, reason, note }),
  blocks: () => call<Blocks>("blocks"),
  block: (handle: string) => call<Blocks>("block", { handle }),
  unblock: (handle: string) => call<Blocks>("unblock", { handle }),
  queue: () => call<ModerationQueue>("queue"),
  resolve: (kind: ReportKind, targetId: string, action: ModerationAction) =>
    call<ModerationQueue>("resolve", { kind, target_id: targetId, action }),
  restore: (handle: string) => call<ModerationQueue>("restore", { handle }),
};

/** Dopo una segnalazione o un blocco cambia tutto ciò che mostra altre persone. */
export function refreshPeople(qc: QueryClient) {
  for (const key of [
    "media-comments",
    "comment-replies",
    "media-comment-counts",
    "public-profile",
    "social-friends",
    "social-groups",
    "reco-friends",
  ]) {
    void qc.invalidateQueries({ queryKey: [key] });
  }
}
