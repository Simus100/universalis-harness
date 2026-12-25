# Verifica delle risorse della dashboard dopo il riavvio — 25/12/2026 alle 20:35:16

  ✔ la dashboard risponde su :8420
  ✔ GET / risponde 200
  ✔ la pagina chiede /dashboard.css
  ✔ la pagina non ha più blocchi <style> inline
  ✔ la pagina chiede /dashboard.js
  ✔ la pagina non ha più script inline
  ✔ GET /dashboard.css risponde 200
  ✔ Content-Type text/css (foglio di stile)
  ✔ Cache-Control: no-store (foglio di stile: una modifica non resta in cache)
  ✔ X-Content-Type-Options: nosniff (foglio di stile)
  ✔ i byte serviti sono quelli di dashboard.css (165368 byte)
  ✔ GET /dashboard.js risponde 200
  ✘ Content-Type sbagliato per /dashboard.js: Content-Type: text/javascript; charset=utf-8
  ✔ Cache-Control: no-store (JavaScript del frontend: una modifica non resta in cache)
  ✔ X-Content-Type-Options: nosniff (JavaScript del frontend)
  ✔ i byte serviti sono quelli di dashboard.js (527732 byte)
  ✔ senza credenziali /dashboard.css non si scarica (401)
  ✔ senza credenziali /dashboard.js non si scarica (401)
  ✔ /api/health dice ok

esito: 18 ok, 1 problemi

PER TORNARE INDIETRO: cd /root/pi-harness && git revert --no-edit HEAD && bash scripts/restart-dashboard.sh
