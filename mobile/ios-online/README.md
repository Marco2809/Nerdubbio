# Nerdubbio per iPhone

Il progetto online usa Capacitor e apre la web app di Nerdubbio su HTTPS. La demo locale in `mobile/ios` rimane indipendente. La versione online richiede una connessione e offre un pulsante per riprovare.

## Prova in Xcode

1. Dalla radice del repository esegui `npm ci --prefix mobile` con Node 24.
2. Apri `mobile/ios-online/App.xcodeproj` in Xcode e attendi la risoluzione dei pacchetti Swift. La verifica online usa il Mac standard con macOS 26. Il controllo separato della demo usa Xcode 27.
3. Scegli lo schema App e un simulatore iPhone. Avvia e controlla la schermata di accesso.
4. Prova Annulla e poi Accedi con Google. Verifica il ritorno a Nerdubbio e la sessione. Verifica anche l’accesso tramite email.
5. Crea una stanza di coppia e verifica la condivisione su un dispositivo con WhatsApp. In assenza di rete riapri l’app e prova Riprova.

Il client OAuth iOS è registrato per `app.nerdubbio`. Gli identificativi pubblici e lo schema di ritorno sono in Info.plist. La pagina di accesso usa il canale NerdubbioGoogle e invia il token al backend Nerdubbio esistente. Nessuna chiave privata è necessaria per compilare il simulatore.

GitHub Actions compila l'app e salva una schermata di avvio e una build per il simulatore. Per un iPhone fisico serve la firma in Xcode. TestFlight e le notifiche native tramite APNs richiedono la configurazione Apple. Per provare gli avvisi web usa la versione installata da Safari.
