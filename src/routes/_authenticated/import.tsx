import { createFileRoute, redirect } from "@tanstack/react-router";

/** Vecchio indirizzo: l'importazione vera è /da-tvtime. */
export const Route = createFileRoute("/_authenticated/import")({
  beforeLoad: () => {
    throw redirect({ to: "/da-tvtime", replace: true });
  },
});
