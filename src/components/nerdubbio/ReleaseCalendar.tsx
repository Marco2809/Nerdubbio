import { Link } from "@tanstack/react-router";
import type { CalendarDayGroup, CalendarEvent } from "@/lib/release-calendar";
import { useReturnPath } from "@/lib/media-nav";
import { localeToBcp47, useI18n } from "@/lib/i18n";
import { Poster } from "./Cards";
import { PremiereReminderButton } from "./PremiereReminderButton";

export type CalendarMode = "all" | "series" | "cinema";

type Props = {
  days: CalendarDayGroup[];
  loading?: boolean;
  mode: CalendarMode;
  hasLibraryShows: boolean;
};

/** Le prossime quattro settimane, giorno per giorno. */
export function ReleaseCalendar({ days, loading, mode, hasLibraryShows }: Props) {
  const { t, locale } = useI18n();
  const bcp47 = localeToBcp47(locale);

  if (loading) {
    return (
      <p role="status" className="my-8 text-muted-foreground">
        {t("common.loading")}
      </p>
    );
  }
  if (days.length === 0) {
    return (
      <p className="my-8 text-muted-foreground">
        {mode === "cinema"
          ? t("calendar.emptyCinema")
          : t(hasLibraryShows ? "calendar.emptyPeriod" : "calendar.emptyShows")}
      </p>
    );
  }
  return (
    <section className="mb-9">
      {days.map((day) => {
        const [y, m, d] = day.date.split("-").map(Number);
        const date = new Date(y!, m! - 1, d!);
        return (
          <div key={day.date} className="day">
            <time dateTime={day.date} aria-label={day.label}>
              {date.toLocaleDateString(bcp47, { weekday: "short" })}
              <b>{d}</b>
              {date.toLocaleDateString(bcp47, { month: "short" })}
            </time>
            <div className="min-w-0">
              {day.events.map((ev) => (
                <CalendarEventRow key={ev.id} ev={ev} />
              ))}
            </div>
          </div>
        );
      })}
    </section>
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
          <span className="mt-0.5 block text-sm text-muted-foreground">
            {[ev.subtitle, ev.providers[0]?.name].filter(Boolean).join(", ")}
          </span>
        </span>
      </Link>
      <PremiereReminderButton
        compact
        id={ev.reminder.id}
        tmdbId={ev.tmdbId}
        title={ev.title}
        label={ev.subtitle}
        airDate={ev.date}
        href={ev.reminder.href}
      />
    </div>
  );
}
