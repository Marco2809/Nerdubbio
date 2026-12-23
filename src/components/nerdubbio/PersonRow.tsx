import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type Person = { handle: string; display_name: string | null; avatar_url?: string | null };

export const personName = (p: Person) => p.display_name || p.handle;

export function Avatar({ person, className }: { person: Person; className?: string }) {
  return (
    <span
      className={cn(
        "grid size-12 shrink-0 place-items-center overflow-hidden rounded-full bg-surface-2 text-lg font-bold",
        className,
      )}
    >
      {person.avatar_url ? (
        <img src={person.avatar_url} alt="" className="size-full object-cover" />
      ) : (
        personName(person).charAt(0).toUpperCase()
      )}
    </span>
  );
}

/** Una persona in un elenco: volto, nome, riga sotto. */
export function PersonLabel({ person, note }: { person: Person; note?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <Avatar person={person} />
      <span className="min-w-0">
        <span className="block truncate text-lg leading-tight font-semibold">
          {personName(person)}
        </span>
        <span className="block truncate text-muted-foreground">{note ?? `@${person.handle}`}</span>
      </span>
    </span>
  );
}
