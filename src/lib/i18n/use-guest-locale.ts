import { useCallback, useEffect, useState } from "react";
import { getApiLocale, setApiLocale } from "@/lib/php/api-errors";
import type { Locale } from "./types";

/** La lingua di chi non è ancora entrato: l'ultima scelta qui, oppure quella del browser. */
export function useGuestLocale(): [Locale, (locale: Locale) => void] {
  // Il server non conosce il dispositivo: si parte uguali e si corregge dopo il montaggio.
  const [locale, setLocale] = useState<Locale>("it");
  useEffect(() => setLocale(getApiLocale()), []);
  const choose = useCallback((next: Locale) => {
    setApiLocale(next);
    setLocale(next);
  }, []);
  return [locale, choose];
}
