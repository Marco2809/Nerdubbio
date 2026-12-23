import type { useI18n } from "@/lib/i18n";

type T = ReturnType<typeof useI18n>["t"];

export function formatWhen(iso: string, t: T, bcp47: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const minutes = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (minutes < 1) return t("comments.now");
  if (minutes < 60) return t("comments.minAgo", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("comments.hoursAgo", { n: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("comments.daysAgo", { n: days });
  return d.toLocaleDateString(bcp47, { day: "numeric", month: "short", year: "numeric" });
}
