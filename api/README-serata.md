# Serata sulla TV

Il televisore apre `/tv` e mostra un codice; chi ha un account lo apre da `/serata`, gli altri entrano inquadrandolo. Ognuno gioca carte dalla propria mano, poi si vota in segreto e la TV svela la carta della serata.

## Pezzi

- `public/tv/`: pagina del televisore. È fuori da React e Tailwind perché i televisori hanno Chromium vecchi (85 sui Samsung 2022). Niente `?.`, `??`, `aspect-ratio`, `inset`. Quando cambia, alzare `?v=` in `index.html`.
- `src/routes/serata.*.tsx`, `src/components/nerdubbio/Night.tsx`: telefono.
- `api/serata.php`, `api/lib/serata.php`, tabella `nerdacolo_room` (`api/schema-phase23-serata.sql`).

## Regole

- `open`, `deal`, `next`, `kick`, `close` richiedono l'account che ha aperto la serata. `state`, `join`, `play`, `vote` no: contano il codice e la ricevuta casuale del telefono, salvata nel database solo come hash.
- Una serata per account, quattro ore, otto persone, 24 carte. Le mani e i voti altrui non escono mai dal server.
- La TV manda `tv: true`: se nessuna lo fa entro pochi secondi, chi invita legge che il codice è sbagliato.
- Due carte a testa in due o tre persone, una da quattro in su.
- Vince la carta con meno «Passo», poi quella con più consensi. Se tutti passano su tutto, nessuna.
- Il telefono mostra il verdetto dopo `revealMs` (`serata-client.ts`), per non anticipare la TV: cambiare insieme i tempi di `reveal` in `tv.js`.

## Prove

`php scripts/test-serata.php` (SQLite in memoria, nessun dato vero).
