(function () {
  "use strict";
  var form = document.getElementById("kf-pro-order");
  var message = document.getElementById("po-message");
  var submit = document.getElementById("po-submit");
  function show(text, ok) {
    if (!message) return;
    message.hidden = false;
    message.textContent = text;
    message.className = "msg " + (ok ? "ok" : "err");
  }
  if (form) {
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var data = new FormData(form);
      var payload = {
        name: String(data.get("name") || ""),
        contact: String(data.get("contact") || ""),
        service: String(data.get("service") || ""),
        budget: String(data.get("budget") || "a_discuter"),
        brief: String(data.get("brief") || ""),
        website: String(data.get("website") || "")
      };
      if (submit) { submit.disabled = true; submit.textContent = "Envoi…"; }
      fetch("/api/pro-orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        .then(function (response) { return response.json().catch(function () { return {}; }).then(function (body) { return { status: response.status, body: body }; }); })
        .then(function (result) {
          if (result.status === 201 && result.body && result.body.ok) {
            form.reset();
            show("Merci ! Votre demande a bien été envoyée. Nous vous recontacterons rapidement.", true);
          } else {
            show((result.body && result.body.error) || "Votre demande n’a pas pu être envoyée. Réessayez dans un moment.", false);
          }
        })
        .catch(function () { show("Connexion impossible. Vérifiez votre réseau puis réessayez.", false); })
        .then(function () { if (submit) { submit.disabled = false; submit.textContent = "Envoyer ma demande"; } });
    });
  }
  fetch("/api/monetization-config", { credentials: "omit" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (config) {
    var link = document.getElementById("kf-pro-whatsapp");
    var wrap = document.getElementById("kf-pro-whatsapp-wrap");
    if (!link || !wrap || !config) return;
    if (config.proWhatsapp && /^\d{8,15}$/.test(config.proWhatsapp)) {
      link.href = "https://wa.me/" + config.proWhatsapp + "?text=" + encodeURIComponent("Bonjour Kam Focus, je souhaite commander une création pro.");
      wrap.hidden = false;
    } else {
      wrap.hidden = true;
    }
  }).catch(function () { /* le bouton reste masqué si la configuration est indisponible */ });
})();
