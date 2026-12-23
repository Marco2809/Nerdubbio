import { Link, useCanGoBack } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { BackButton } from "@/components/nerdubbio/AppShell";
import { Wordmark } from "@/components/nerdubbio/Wordmark";

/** In cima alle pagine pubbliche: «Indietro» per chi arriva dall'app, il marchio per chi arriva da fuori. */
export function BackOrHome({ home = "/" }: { home?: "/" | "/app" }) {
  const canGoBack = useCanGoBack();
  // Il server non conosce la cronologia: si decide solo dopo il primo disegno.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  if (ready && canGoBack) return <BackButton fallback={home} />;
  return (
    <Link to={home} className="inline-flex min-h-11 items-center">
      <Wordmark withIcon />
    </Link>
  );
}
