import { useEffect, useState } from "react";
import { Bell, CalendarPlus } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  addReminder,
  downloadIcs,
  hasReminder,
  removeReminder,
  requestNotificationPermission,
  type Reminder,
} from "@/lib/reminders";
import { syncReminderToServer, removeReminderFromServer } from "@/lib/push-client";
import { useI18n } from "@/lib/i18n";
import "./tonight.css";

type Props = {
  id: string;
  tmdbId: number;
  title: string;
  label: string;
  airDate: string;
  href: string;
  /** Solo la campanella tonda, per le righe. */
  compact?: boolean;
};

export function PremiereReminderButton({ id, tmdbId, title, label, airDate, href, compact }: Props) {
  const { t } = useI18n();
  const [active, setActive] = useState(false);

  useEffect(() => {
    setActive(hasReminder(id));
  }, [id]);

  const build = (): Reminder => ({
    id,
    tmdbId,
    title,
    label,
    airDate,
    href,
    createdAt: new Date().toISOString(),
  });

  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (active) {
      removeReminder(id);
      removeReminderFromServer(id);
      setActive(false);
      toast.message(t("reminder.removed"), { description: `${title} — ${label}` });
      return;
    }
    const perm = await requestNotificationPermission();
    addReminder(build());
    // Specchio server-side: il cron manda la push il giorno dell'uscita anche
    // ad app chiusa (se l'utente ha attivato le notifiche nelle impostazioni).
    syncReminderToServer(build());
    setActive(true);
    const dateLabel = t("reminder.notifyOn", { date: airDate });
    if (perm === "granted") {
      toast.success(t("reminder.active"), {
        description: t("reminder.activeWithNotify", { date: airDate }),
      });
    } else if (perm === "denied") {
      toast.success(t("reminder.saved"), {
        description: t("reminder.savedNoNotify", { date: airDate }),
        action: { label: t("reminder.calendar"), onClick: () => downloadIcs(build()) },
      });
    } else {
      toast.success(t("reminder.saved"), { description: dateLabel });
    }
  }

  function ics(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    downloadIcs(build());
  }

  if (compact) {
    return (
      <button
        type="button"
        onClick={toggle}
        aria-pressed={active}
        aria-label={`${t("reminder.remindMe")}: ${title}`}
        className={`tick ${active ? "border-primary! text-primary" : ""}`}
      >
        <Bell className={`size-5 ${active ? "fill-current" : ""}`} aria-hidden />
      </button>
    );
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" onClick={toggle} aria-pressed={active} className="pill">
        <Bell className={`size-5 ${active ? "fill-current" : ""}`} aria-hidden />
        {t(active ? "reminder.activeLabel" : "reminder.remindMe")}
      </button>
      <button
        type="button"
        onClick={ics}
        className="pill"
        aria-label={t("reminder.calendarAria")}
      >
        <CalendarPlus className="size-5" aria-hidden /> {t("reminder.calendar")}
      </button>
    </div>
  );
}
