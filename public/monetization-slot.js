(function () {
  "use strict";
  var slots = document.querySelectorAll("[data-kf-monetization]");
  if (!slots.length) return;
  fetch("/api/monetization-config", { credentials: "omit" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (config) {
    if (!config) return;
    var adsense = typeof config.adsenseClientId === "string" && /^ca-pub-\d{16}$/.test(config.adsenseClientId) ? config.adsenseClientId : null;
    if (adsense && !document.getElementById("kf-adsense-script")) {
      var script = document.createElement("script");
      script.id = "kf-adsense-script";
      script.async = true;
      script.crossOrigin = "anonymous";
      script.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(adsense);
      document.head.appendChild(script);
    }
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      if (config.sponsor) {
        var box = document.createElement("aside");
        box.className = "kf-slot";
        box.setAttribute("aria-label", "Sponsorisé");
        var label = document.createElement("small"); label.textContent = "SPONSORISÉ"; box.appendChild(label);
        if (config.sponsor.title) { var h = document.createElement("h3"); h.textContent = config.sponsor.title; box.appendChild(h); }
        if (config.sponsor.text) { var p = document.createElement("p"); p.textContent = config.sponsor.text; box.appendChild(p); }
        var url = config.sponsor.url || "";
        if (/^https:\/\//.test(url) || /^\/(?!\/)/.test(url)) {
          var a = document.createElement("a");
          a.className = "more"; a.href = url; a.rel = "sponsored noopener";
          if (/^https:/.test(url)) a.target = "_blank";
          a.textContent = (config.sponsor.cta || "Découvrir") + " →";
          box.appendChild(a);
        }
        slot.appendChild(box);
      }
      if (adsense) {
        var ins = document.createElement("ins");
        ins.className = "adsbygoogle";
        ins.style.display = "block";
        ins.setAttribute("data-ad-client", adsense);
        ins.setAttribute("data-ad-format", "auto");
        ins.setAttribute("data-full-width-responsive", "true");
        slot.appendChild(ins);
        try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* AdSense indisponible */ }
      }
    }
  }).catch(function () { /* aucune publicité si la configuration est indisponible */ });
})();
