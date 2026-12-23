# Nerdacolo di coppia

## Attivazione web

1. Applica [schema-phase21-nerdacolo-duo.sql](schema-phase21-nerdacolo-duo.sql) nel database MySQL dell’app con la tabella `users` già presente. La nuova tabella non modifica i gruppi esistenti. Usa lo stesso set di caratteri e la stessa collation di `users.id`.
2. Distribuisci [duo.php](duo.php) e [lib/duo.php](lib/duo.php) insieme alle librerie PHP esistenti. Servono PHP 8.1 o successivo, PDO MySQL e mbstring. Usa il medesimo backend per chi invita e chi apre il link.
3. Compila il sito con `npm run build` e pubblicalo su HTTPS. Verifica che il dominio pubblico della web app serva anche `/invito` senza autenticazione. Il link usa il dominio aperto da chi invita. Un URL su localhost resta locale.
4. Prova con due browser e un account di test su un ambiente accessibile a entrambi. Prima di aprire WhatsApp puoi usare «Copia link». Nessun messaggio parte in automatico. Controlla che l’indirizzo ricevuto includa il frammento dopo il cancelletto.

## Funzionamento

Dalla home dopo l’accesso, «In due» apre `/coppia`. Si scelgono film o serie, durata e atmosfera. Le disponibilità sono quelle italiane dei servizi di chi ospita, con verifica della prima stagione per le serie. Se il profilo non ha servizi selezionati vengono considerati tutti i servizi streaming italiani trovati. I dati provengono da TMDB e JustWatch.

Il primo partecipante conferma i voti su un massimo di cinque titoli. «Passo» è un veto. «Mi va» vale un punto, «Lo adoro» due. A parità prevale l’ordine del Nerdacolo. Il risultato include solo i titoli scelti da entrambi, fino a tre. Se non ce ne sono, chi invita può chiudere e ripartire.

Un profilo può avere un invito attivo per volta, valido per due ore. Chiunque abbia il link può leggere le proposte e il primo ospite a confermare occupa il posto. La ricevuta resta nella scheda dell’ospite e permette di ricaricare il risultato. Una scheda nuova o un altro browser potrebbero richiedere un nuovo invito. Le anteprime non consumano l’invito. La pagina di attesa controlla il voto ogni cinque secondi quando è visibile.

L’API condivide soltanto le schede e il verdetto. Le schede arrivano dal client autenticato e vanno trattate come contenuto fornito dall’utente. Il server valida formato e campi, senza ricontrollare il catalogo TMDB. Il primo voto viene eliminato alla conferma dell’ospite, il secondo è usato solo per calcolare il risultato. La revoca elimina la riga. Alla scadenza il link è subito inutilizzabile, le righe scadute vengono eliminate alla successiva creazione. Per cancellarle anche nei periodi di inattività si può pianificare `DELETE FROM nerdacolo_duo WHERE expires_at <= UNIX_TIMESTAMP()`.

## Verifica ripetibile

Dalla radice esegui `php scripts/test-duo.php` con PDO SQLite e `node scripts/test-nerdacolo.mjs` dopo `npm ci`. I test sono locali. La [demo Capacitor](../mobile/README.md) riproduce le regole del voto sullo stesso telefono.
