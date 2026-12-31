/* Nexus Solaire — outils communs : authentification HA + écran de réglages.
 * Aucune donnée personnelle ici. La config de chaque page est rangée dans Home
 * Assistant et partagée par tous les appareils ; le navigateur en garde une copie
 * pour s'afficher tout de suite, même si Home Assistant ne répond pas encore. */
(function () {
  "use strict";
  const NX = (window.NX = {});
  const PAGE = (location.pathname.split("/").pop() || "page").replace(/\.html$/, "");
  const KEY = "nx_cfg:" + PAGE;
  const ATTENTE = "nx_cfg_attente:" + PAGE;   // modifié ici, pas encore envoyé à Home Assistant
  const ENT = /^[a-z_]+\.[a-z0-9_]+$/;

  NX.wsUrl = () => (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/api/websocket";

  /* Jeton : 1) jeton longue durée saisi à la main, 2) session HA déjà ouverte
   * dans ce navigateur (même origine), rafraîchie si besoin, 3) saisie. */
  NX.getToken = async function (silencieux) {
    let manual = "";
    try { manual = localStorage.getItem("ha_token") || ""; } catch (e) {}
    if (manual) return manual;
    try {
      const t = JSON.parse(localStorage.getItem("hassTokens"));
      if (t && t.access_token) {
        if (t.expires && Date.now() > t.expires - 30000 && t.refresh_token) {
          const r = await fetch("/auth/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: t.refresh_token,
              client_id: t.clientId || location.origin + "/"
            })
          });
          if (r.ok) {
            const n = await r.json();
            t.access_token = n.access_token;
            t.expires = Date.now() + n.expires_in * 1000;
            localStorage.setItem("hassTokens", JSON.stringify(t));
          }
        }
        return t.access_token;
      }
    } catch (e) {}
    if (silencieux) return "";
    let k = window.prompt("Jeton d'accès longue durée Home Assistant (Profil → Sécurité) :");
    k = (k || "").trim();
    if (k) { try { localStorage.setItem("ha_token", k); } catch (e) {} }
    return k;
  };

  /* Une commande WebSocket, sur une connexion à part de celle de la page. */
  NX.call = async function (msg) {
    const jeton = await NX.getToken(true);
    if (!jeton) throw Error("pas de session");
    return new Promise((ok, ko) => {
      const s = new WebSocket(NX.wsUrl());
      const fin = (f, v) => { clearTimeout(delai); s.onclose = null; try { s.close(); } catch (e) {} f(v); };
      const delai = setTimeout(() => fin(ko, Error("Home Assistant ne répond pas")), 10000);
      s.onclose = () => fin(ko, Error("connexion coupée"));
      s.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.type === "auth_required") s.send(JSON.stringify({ type: "auth", access_token: jeton }));
        else if (m.type === "auth_invalid") fin(ko, Error("jeton refusé"));
        else if (m.type === "auth_ok") s.send(JSON.stringify(Object.assign({ id: 1 }, msg)));
        else if (m.type === "result") m.success ? fin(ok, m.result) : fin(ko, Error((m.error || {}).code || "erreur"));
      };
    });
  };

  const lire = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const poser = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };
  const lireCfg = () => { try { return JSON.parse(lire(KEY)); } catch (e) { return null; } };
  // Même texte pour deux configs identiques, quel que soit l'ordre des clés.
  const texte = v => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x)
    ? Object.keys(x).sort().reduce((o, c) => { o[c] = x[c]; return o; }, {}) : x);
  const envoyer = (data, siAbsent) => NX.call({ type: "nexus_solaire/reglages_ecrire", page: PAGE, data: data, si_absent: !!siAbsent });

  /* Met d'accord cet appareil et Home Assistant. */
  async function synchroniser() {
    const ici = lireCfg();
    if (ici && lire(ATTENTE)) { await envoyer(ici); poser(ATTENTE, null); return; }
    let la = (await NX.call({ type: "nexus_solaire/reglages_lire", page: PAGE })).data;
    if (!la) {
      if (!ici) return;
      // Première fois depuis la version 1.1 : les réglages de cet appareil servent à tous.
      if ((await envoyer(ici, true)).ecrit) return;
      la = (await NX.call({ type: "nexus_solaire/reglages_lire", page: PAGE })).data;
    }
    if (lire(ATTENTE) || texte(la) === texte(ici)) return;
    const ov = document.getElementById("nx-ov");
    if (ov && ov.style.display === "block") return;   // réglages en cours de saisie : on ne coupe pas
    if (ici && !lire("nx_cfg_avant:" + PAGE)) poser("nx_cfg_avant:" + PAGE, JSON.stringify(ici));
    poser(KEY, JSON.stringify(la));
    if (texte(lireCfg()) === texte(la)) location.reload();
  }
  NX.sync = () => synchroniser().then(() => { NX.partage = true; }, () => { NX.partage = false; });

  /* Production du mois en cours, d'après les statistiques d'un ou plusieurs capteurs d'énergie
   * (remis à zéro chaque jour ou non) :
   * { avant: total des jours finis (kWh), jours: [kWh par jour fini], jour: aujourd'hui } */
  NX.mois = async function (capteurs) {
    const ids = [].concat(capteurs), n = new Date();
    const minuit = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    const demander = (debut, period) => NX.call({
      type: "recorder/statistics_during_period", start_time: debut.toISOString(),
      statistic_ids: ids, period: period, types: ["change"], units: { energy: "kWh" }
    });
    const mois = await demander(new Date(n.getFullYear(), n.getMonth(), 1), "day");
    const auj = await demander(minuit, "5minute");
    const parJour = {};
    let jour = null;
    ids.forEach(id => {
      (mois[id] || []).forEach(x => {
        if (x.change != null && x.start < minuit.getTime()) parJour[x.start] = (parJour[x.start] || 0) + x.change;
      });
      (auj[id] || []).forEach(x => { if (x.change != null) jour = (jour || 0) + x.change; });
    });
    const jours = Object.values(parJour);
    if (!jours.length && jour == null) return null;
    return { avant: jours.reduce((a, b) => a + b, 0), jours: jours, jour: jour };
  };

  /* Ce que l'utilisateur a déjà choisi dans le tableau Énergie de Home Assistant.
   * etats : { entity_id: état }. Puissances : réseau > 0 = achat, batterie > 0 = décharge. */
  NX.energie = async function (etats) {
    const sources = (await NX.call({ type: "energy/get_prefs" })).energy_sources || [];
    let reg = [];
    const noms = {};
    try {
      reg = (await NX.call({ type: "config/entity_registry/list_for_display" })).entities || [];
      (await NX.call({ type: "config/device_registry/list" })).forEach(d => { noms[d.id] = d.name_by_user || d.name; });
    } catch (e) {}
    const appareil = {}; reg.forEach(e => { appareil[e.ei] = e.di; });
    const existe = id => (id && etats[id] ? id : "");
    // Le seul capteur de ce genre sur le même appareil ; s'il y en a plusieurs, on ne devine pas.
    const voisin = (id, genre, unites) => {
      const d = appareil[id];
      if (!d) return "";
      const l = reg.filter(e => {
        const a = e.di === d && etats[e.ei] && etats[e.ei].attributes;
        return a && a.device_class === genre && unites.includes(a.unit_of_measurement);
      });
      return l.length === 1 ? l[0].ei : "";
    };
    const nom = (s, id, defaut) => s.name || noms[appareil[id]] || (etats[id] && etats[id].attributes.friendly_name) || defaut;
    const r = { solaires: [], batteries: [], reseau: "", achat: "", surplus: "", tarif: "" };
    sources.forEach(s => {
      if (s.type === "solar") {
        r.solaires.push({ n: nom(s, s.stat_energy_from, "Installation " + (r.solaires.length + 1)),
          e: s.stat_energy_from, w: existe(s.stat_rate) || voisin(s.stat_energy_from, "power", ["W", "kW"]) });
      } else if (s.type === "battery") {
        const e = s.stat_energy_from || s.stat_energy_to;
        r.batteries.push({ n: nom(s, e, "Batterie " + (r.batteries.length + 1)),
          soc: voisin(e, "battery", ["%"]), pow: existe(s.stat_rate), temp: voisin(e, "temperature", ["°C"]) });
      } else if (s.type === "grid") {
        const de = (s.flow_from || [s])[0] || {}, vers = (s.flow_to || [s])[0] || {}, p = (s.power || [s])[0] || {};
        r.achat = r.achat || de.stat_energy_from || "";
        r.surplus = r.surplus || vers.stat_energy_to || "";
        r.reseau = r.reseau || existe(p.stat_rate);
        r.tarif = r.tarif || existe(de.entity_energy_price);
      }
    });
    return r;
  };

  NX.loadConfig = function (defaults) {
    const saved = lireCfg();
    NX.first = !saved;
    NX.defaults = defaults;
    NX.pret = NX.sync();
    setInterval(NX.sync, 300000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) NX.sync(); });
    return Object.assign({}, defaults, saved || {});
  };

  const CSS = `
#nx-gear{position:fixed;right:12px;bottom:12px;width:48px;height:48px;border-radius:50%;border:1px solid #5b7a99;
 background:rgba(10,16,28,.88);color:#e8f4ff;font-size:24px;cursor:pointer;z-index:9998;opacity:.75}
#nx-gear:hover,#nx-gear:focus{opacity:1}
#nx-ov{position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:9999;display:none;overflow-y:auto;padding:16px;
 font-family:system-ui,Segoe UI,sans-serif;color:#e8f4ff}
#nx-box{max-width:760px;margin:0 auto;background:#0e1626;border:1px solid #3b5b7a;border-radius:16px;padding:20px}
#nx-box h2{font-size:20px;margin-bottom:6px}
#nx-box p{font-size:14px;color:#a9bdd1;margin-bottom:14px;line-height:1.4}
#nx-box label{display:block;font-size:14px;font-weight:700;margin:14px 0 4px}
#nx-box input,#nx-box textarea{width:100%;min-height:48px;padding:10px 12px;font-size:16px;color:#fff;background:#060b14;
 border:1px solid #4a6a8a;border-radius:10px;font-family:ui-monospace,Consolas,monospace}
#nx-box textarea{min-height:140px}
#nx-box .nx-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}
#nx-box button{min-height:48px;padding:0 20px;font-size:15px;font-weight:800;border:none;border-radius:12px;cursor:pointer;
 background:#2a3b52;color:#fff}
#nx-box button.pri{background:#00c8d6;color:#03222a}
#nx-box .nx-trouve{border-color:#5dffae;box-shadow:0 0 0 1px #5dffae}
#nx-box #nx-info{font-size:15px;color:#5dffae;margin:12px 0 0;line-height:1.4}
#nx-err{color:#ff8aa0;font-size:14px;margin-top:10px;min-height:18px}
`;

  /* opts : { cfg, labels:{CLE:'Libellé'}, etats:()=>({id:état}), title,
   *          deduire:(tableau Énergie)=>({CLE:valeur}) (facultatif) } */
  NX.initSettings = function (opts) {
    const defaults = NX.defaults || {};
    const labels = opts.labels || {};
    const st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);

    const gear = document.createElement("button");
    gear.id = "nx-gear"; gear.type = "button"; gear.textContent = "⚙";
    gear.setAttribute("aria-label", "Réglages des capteurs");
    document.body.appendChild(gear);

    const ov = document.createElement("div"); ov.id = "nx-ov";
    const box = document.createElement("div"); box.id = "nx-box"; ov.appendChild(box);
    document.body.appendChild(ov);
    const dl = document.createElement("datalist"); dl.id = "nx-ents"; document.body.appendChild(dl);

    const fields = {};
    /* Remplit l'écran d'après le tableau Énergie. Rien n'est enregistré sans l'accord de l'utilisateur. */
    async function proposer(premier) {
      const info = document.getElementById("nx-info");
      info.textContent = "Lecture de ton tableau Énergie…";
      let part = {};
      try {
        for (let i = 0; i < 16 && !Object.keys(opts.etats()).length; i++) await new Promise(r => setTimeout(r, 500));
        part = opts.deduire(await NX.energie(opts.etats()));
      } catch (e) {}
      const cles = Object.keys(part).filter(k => fields[k] && part[k] !== "" && part[k] != null && !(Array.isArray(part[k]) && !part[k].length));
      if (!cles.length) {
        info.textContent = premier ? "" : "Rien à reprendre : ton tableau Énergie est vide ou ne contient pas ces capteurs.";
        return;
      }
      if (premier) Object.keys(defaults).forEach(k => {   // on retire les exemples qui n'existent pas chez toi
        if (typeof defaults[k] === "string" && ENT.test(defaults[k]) && fields[k].value === defaults[k] && !opts.etats()[defaults[k]]) fields[k].value = "";
        if (Array.isArray(part[k]) && !part[k].length) fields[k].value = "[]";
      });
      cles.forEach(k => {
        fields[k].value = typeof part[k] === "object" ? JSON.stringify(part[k], null, 2) : part[k];
        fields[k].classList.add("nx-trouve");
      });
      info.textContent = "✔ Trouvé dans ton tableau Énergie (en vert) : " + cles.map(k => (labels[k] || k).replace(/ \(.*/, "")).join(", ") + ". Vérifie, puis appuie sur Enregistrer.";
    }
    function build() {
      box.textContent = "";
      const h = document.createElement("h2"); h.textContent = opts.title || "Réglages"; box.appendChild(h);
      const p = document.createElement("p");
      p.textContent = "Choisis tes propres capteurs Home Assistant (la liste se complète pendant la frappe). " +
        (NX.partage === false
          ? "Home Assistant ne répond pas encore : les réglages restent sur cet appareil et seront partagés dès que possible."
          : "Les réglages sont rangés dans Home Assistant : fais-les une seule fois, tous tes appareils les reprennent.");
      box.appendChild(p);
      if (opts.deduire) {
        const b = document.createElement("button"); b.type = "button"; b.textContent = "Reprendre mon tableau Énergie";
        b.onclick = () => proposer(false); box.appendChild(b);
      }
      const info = document.createElement("p"); info.id = "nx-info"; info.setAttribute("aria-live", "polite"); box.appendChild(info);
      Object.keys(defaults).forEach(k => {
        const v = opts.cfg[k], d = defaults[k];
        const lab = document.createElement("label"); lab.textContent = labels[k] || k; box.appendChild(lab);
        let el;
        if (d !== null && typeof d === "object") {
          el = document.createElement("textarea"); el.value = JSON.stringify(v, null, 2); el.dataset.json = "1";
        } else {
          el = document.createElement("input");
          el.type = typeof d === "number" ? "number" : "text";
          if (typeof d === "number") el.step = "any";
          if (typeof d === "string" && ENT.test(d)) el.setAttribute("list", "nx-ents");
          el.value = v == null ? "" : v;
        }
        lab.htmlFor = el.id = "nx-f-" + k; fields[k] = el; box.appendChild(el);
      });
      const l2 = document.createElement("label"); l2.textContent = "Config complète (JSON) — copier / coller pour transférer"; box.appendChild(l2);
      const ta = document.createElement("textarea"); ta.id = "nx-json"; ta.value = JSON.stringify(opts.cfg, null, 2); box.appendChild(ta);
      const err = document.createElement("div"); err.id = "nx-err"; box.appendChild(err);
      const row = document.createElement("div"); row.className = "nx-row"; box.appendChild(row);
      const mk = (txt, cls, fn) => { const b = document.createElement("button"); b.type = "button"; b.textContent = txt; if (cls) b.className = cls; b.onclick = fn; row.appendChild(b); };
      mk("Enregistrer", "pri", save);
      mk("Appliquer le JSON", "", () => {
        try { persist(JSON.parse(ta.value)); } catch (e) { err.textContent = "JSON invalide : " + e.message; }
      });
      mk("Valeurs par défaut", "", () => {
        if (window.confirm("Remettre les valeurs par défaut sur tous tes appareils ?")) persist({});
      });
      mk("Fermer", "", () => { ov.style.display = "none"; });
    }
    async function persist(obj) {
      const out = {};
      Object.keys(defaults).forEach(k => { if (obj[k] !== undefined) out[k] = obj[k]; });
      poser(KEY, JSON.stringify(out));
      poser(ATTENTE, "1");
      try { await envoyer(out); poser(ATTENTE, null); } catch (e) {}   // sinon : renvoyé au prochain passage
      location.reload();
    }
    function save() {
      const out = {}, err = document.getElementById("nx-err");
      for (const k of Object.keys(defaults)) {
        const el = fields[k], d = defaults[k];
        if (el.dataset.json) {
          try { out[k] = JSON.parse(el.value); } catch (e) { err.textContent = (labels[k] || k) + " : JSON invalide"; return; }
        } else if (typeof d === "number") {
          const n = parseFloat(String(el.value).replace(",", "."));
          out[k] = isNaN(n) ? d : n;
        } else out[k] = el.value.trim();
      }
      persist(out);
    }
    function open() {
      dl.textContent = "";
      Object.keys(opts.etats()).sort().forEach(id => {
        const o = document.createElement("option"); o.value = id; dl.appendChild(o);
      });
      build(); ov.style.display = "block";
      if (NX.first && opts.deduire) proposer(true);
    }
    gear.addEventListener("click", open);
    if (NX.first) NX.pret.then(() => setTimeout(open, 2500));   // premier lancement : on guide l'utilisateur
  };
})();
