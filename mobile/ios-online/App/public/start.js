const retry = document.getElementById("retry");
if (location.hash === "#offline") {
  document.getElementById("status").textContent =
    "Connessione a Nerdubbio non riuscita. Controlla la rete e riprova.";
  retry.hidden = false;
} else {
  location.replace(retry.href);
}
