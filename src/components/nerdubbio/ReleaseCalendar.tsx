import { Link } from "@tanstack/react-router";
import {
  isoDay,
  parseDay,
  type CalendarDayGroup,
  type CalendarEvent,
} from "@/lib/release-calendar";
import { useReturnPath } from "@/lib/media-nav";
import { localeToBcp47, useI18n } from "@/lib/i18n";
import { Poster } from "./Cards";
import { PremiereReminderButton } from "./PremiereReminderButton";

/** Le uscite giorno per giorno: la data a sinistra, i titoli a destra. */
export function ReleaseCalendar({ days }: { days: CalendarDayGroup[] }) {
  const { locale } = useI18n();
  const bcp47 = localeToBcp47(locale);
  const today = isoDay();
  const tomorrow = isoDay(1);
  // Oltre undici mesi il giorno da solo non dice più di che anno si parla.
  const farAway = isoDay(330);

  return days.map((day) => {
    const date = parseDay(day.date);
    const near = day.date === today || day.date === tomorrow;
    return (
      <div key={day.date} className="day">
        <time dateTime={day.date} aria-label={day.label}>
          {near ? (
            <span className="font-semibold text-foreground">{day.label}</span>
          ) : (
            date.toLocaleDateString(bcp47, { weekday: "short" })
          )}
          <b>{date.getDate()}</b>
          {date.toLocaleDateString(bcp47, {
            month: "short",
            ...(day.date > farAway ? { year: "numeric" as const } : {}),
          })}
        </time>
        <div className="min-w-0">
          {day.events.map((ev) => (
            <CalendarEventRow key={ev.id} ev={ev} />
          ))}
        </div>
      </div>
    );
  });
}

export function ReleaseCalendarSkeleton() {
  const { t } = useI18n();
  return (
    <div role="status" className="animate-pulse">
      <span className="sr-only">{t("common.loading")}</span>
      {[0, 1, 2, 3].map((n) => (
        <div key={n} className="day" aria-hidden>
          <span className="mt-2.5 h-14 w-11 rounded-lg bg-surface" />
          <div className="media-row">
            <span className="poster" />
            <span className="grid gap-2">
              <span className="h-4 w-4/5 rounded bg-surface" />
              <span className="h-3.5 w-1/2 rounded bg-surface" />
            </span>
            <span className="size-[50px]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function CalendarEventRow({ ev }: { ev: CalendarEvent }) {
  const from = useReturnPath();
  return (
    <div className="media-row">
      <Link
        to="/media/$type/$id"
        params={{ type: ev.mediaType, id: String(ev.tmdbId) }}
        state={{ from }}
        className="col-span-2 grid grid-cols-subgrid items-center"
      >
        <Poster src={ev.posterUrl} title={ev.title} />
        <span className="min-w-0">
          <span className="line-clamp-2 text-[1.0625rem] font-bold leading-tight break-words">
            {ev.title}
          </span>
          <span className="mt-0.5 block text-sm text-muted-foreground">{ev.what}</span>
          {ev.where && (
            <span className="block text-sm text-muted-foreground first-letter:uppercase">
              {ev.where}
            </span>
          )}
        </span>
      </Link>
      <PremiereReminderButton compact tmdbId={ev.tmdbId} title={ev.title} {...ev.reminder} />
    </div>
  );
}
