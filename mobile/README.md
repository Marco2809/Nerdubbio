# Nerdubbio Demo

Demo locale del Nerdacolo per Android e iOS, con identificativo provvisorio `app.nerdubbio.demo`. Condivide quiz, stili e motore con il sito. Il catalogo dimostrativo contiene anche quattro titoli inventati per provare il limite di 90 minuti. Non richiede login e non contatta il backend. I verdetti recenti restano sul dispositivo.

## Provarla

L'APK di debug è in [android/app/build/outputs/apk/debug/app-debug.apk](android/app/build/outputs/apk/debug/app-debug.apk). Dalla home si possono provare entrambi i percorsi.

- **Per me** apre il quiz. Scegli un film, chiedi di ridere e seleziona «Massimo 90 minuti». «Un altro titolo» cambia il film. Con «Cambia risposta» e «Indietro» si può provare l'horror con lo stesso limite.
- **In due** apre la serata sullo stesso telefono. Scegli «Film», «Risate» e «90′». Dai due sì e tocca «Nascondi i voti». Passa il telefono. Se la seconda persona sceglie «Passo» sul primo titolo e «Mi va» sul secondo, solo il secondo compare nel verdetto. Tornando alla home si chiude la sessione locale.

La demo non apre WhatsApp. Il percorso su due telefoni è nella [web app](../api/README-duo.md).

Per riprodurre le build, usare Node 24, npm e i due lockfile. Eseguire i comandi dalla radice di Nerdubbio. Le dipendenze Vite, Tailwind e React vengono dal progetto principale. Capacitor 9.2.1 ha dipendenze separate nella cartella mobile.

```sh
npm ci
npm ci --prefix mobile
node scripts/test-nerdacolo.mjs
node node_modules/typescript/bin/tsc --noEmit -p mobile
npm run sync --prefix mobile
```

Il comando di sincronizzazione rigenera `mobile/dist` e copia gli asset nei due progetti nativi. Per la sola anteprima dopo la build, da `mobile` eseguire `node ../node_modules/vite/bin/vite.js preview --host 127.0.0.1`. I file si servono dalla radice del server locale.

## Android

Usare l'SDK Android 37 e il JDK di Android Studio. Impostare JAVA_HOME e ANDROID_HOME secondo la propria installazione. Su Windows, dopo la sincronizzazione, dalla radice del progetto:

```powershell
Set-Location mobile/android
./gradlew.bat assembleDebug
```

L'APK è firmato per il debug. Verificati compilazione, firma, installazione e avvio a freddo su emulatore API 37 in sola lettura. Il manifest risultante non richiede Internet. I passaggi del quiz sono stati provati nell'anteprima browser a 390 × 844. Non è stato eseguito un test su un telefono fisico.

## iOS

Su Windows sono stati generati il progetto Xcode e il pacchetto Swift locale, con copia degli asset web e controllo dell'identificativo. La compilazione richiede [macOS e Xcode 27 o successivo](https://capacitorjs.com/docs/ios). Dopo le installazioni da radice:

```sh
npm run check:ios --prefix mobile
```

Il comando rigenera la demo, sincronizza iOS e compila per simulatore senza firma. Il [workflow GitHub Actions](../.github/workflows/ios-demo.yml) esegue queste verifiche sul [runner Xcode 27](https://github.com/actions/runner-images/issues/15397) quando viene avviato manualmente. Non è stato inviato a GitHub né eseguito da Windows. Non produce un IPA firmato. Le risorse grafiche native iOS sono ancora quelle del modello Capacitor.

## Cosa resta fuori

Libreria cloud, autenticazione, catalogo in tempo reale, gruppi, notifiche e acquisti non sono collegati. Prima di distribuirla serve integrare i servizi, verificare i dispositivi reali, configurare identità definitive, grafica, firma e controlli degli store. Il [piano prodotto](../reports/Nerdubbio-piano-prodotto-2026-12.md) descrive le priorità.
