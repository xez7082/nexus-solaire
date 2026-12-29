"""Suivi sur 20 ans : base de données locale et enregistrement quotidien automatique.

Tout reste dans Home Assistant (dossier .storage, inclus dans les sauvegardes).
Un enregistrement « suivi » pour les réglages, puis un par année : « suivi_2026 », etc.

Pour chaque jour : p = production, t = dont installation suivie, x = surplus vendu ou offert,
c = acheté au fournisseur, px = prix du kWh, m = 1 si le jour a été corrigé à la main.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta
import logging
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.statistics import statistics_during_period
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.event import async_track_time_change
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

JOURS = 10
PASSAGES = ((8, 40), (14, 10), (23, 50))
NOM = vol.All(str, vol.Match(r"^suivi(_20\d\d)?$"))


def fusionner(
    ancien: dict[str, Any], mesures: dict[str, float], prix: float, a_toit: bool
) -> dict[str, Any]:
    """Complète un jour avec les mesures, sans toucher à une correction manuelle."""
    jour = dict(ancien)
    prod = mesures.get("p")
    if prod is not None and prod >= 0 and not jour.get("m"):
        jour["p"] = round(prod, 2)
        jour["t"] = round(min(max(mesures.get("t") or 0, 0), prod), 2) if a_toit else jour["p"]
        surplus = mesures.get("x") or 0
        # Un surplus plus grand que la production est une erreur de pince : on l'ignore.
        jour["x"] = round(surplus, 3) if 0 <= surplus <= prod else 0
        if prix > 0:
            jour.setdefault("px", prix)
    if (achat := mesures.get("c")) is not None and achat > 0:
        jour["c"] = round(achat, 2)
    return jour


class Suivi:
    """Base du suivi et enregistrement quotidien."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, 1, f"{DOMAIN}.suivi")
        self.base: dict[str, dict[str, Any]] = {}

    async def charger(self) -> None:
        self.base = await self._store.async_load() or {}

    def lire(self, nom: str) -> dict[str, Any]:
        return self.base.get(nom) or {"data": None, "rev": 0}

    async def ecrire(self, nom: str, data: dict[str, Any], rev: int) -> int | None:
        """Écrit si personne n'a modifié entre-temps ; sinon renvoie None."""
        actuel = self.lire(nom)["rev"]
        if rev != actuel:
            return None
        self.base[nom] = {"data": data, "rev": actuel + 1}
        await self._store.async_save(self.base)
        return actuel + 1

    async def enregistrer(self, _now: datetime | None = None) -> int:
        """Relit les derniers jours et complète la base. Renvoie le nombre de jours modifiés."""
        capteurs = (self.lire("suivi")["data"] or {}).get("capteurs") or {}
        production = [c for c in capteurs.get("production") or [] if c]
        if not production:
            return 0
        seuls = {k: capteurs.get(v) for k, v in (("t", "toit"), ("x", "surplus"), ("c", "achat"))}
        ids = set(production) | {v for v in seuls.values() if v}
        debut = dt_util.start_of_local_day() - timedelta(days=JOURS - 1)
        stats = await get_instance(self.hass).async_add_executor_job(
            statistics_during_period,
            self.hass, dt_util.as_utc(debut), None, ids, "hour", {"energy": "kWh"}, {"change"},
        )

        def par_jour(identifiant: str) -> dict[date, float]:
            total: dict[date, float] = {}
            for ligne in stats.get(identifiant, []):
                if (valeur := ligne.get("change")) is None:
                    continue
                jour = dt_util.as_local(dt_util.utc_from_timestamp(ligne["start"])).date()
                total[jour] = total.get(jour, 0) + valeur
            return total

        prods = [par_jour(c) for c in production]
        autres = {k: par_jour(v) for k, v in seuls.items() if v}
        etat = self.hass.states.get(capteurs.get("tarif") or "sensor.inconnu")
        try:
            prix = float(etat.state) if etat else 0.0
        except ValueError:
            prix = 0.0

        maintenant = dt_util.now()
        modifies = 0
        annees: dict[int, dict[str, Any]] = {}
        for i in range(JOURS):
            jour = (debut + timedelta(days=i, hours=12)).date()
            # La journée en cours n'est écrite qu'une fois le soleil couché.
            if jour == maintenant.date() and maintenant.hour < 22:
                continue
            mesures = {k: v[jour] for k, v in autres.items() if jour in v}
            # Un capteur sans donnée ce jour-là : on n'écrit pas un total incomplet.
            if all(jour in p for p in prods):
                mesures["p"] = sum(p[jour] for p in prods)
            jours = annees.setdefault(
                jour.year, dict((self.lire(f"suivi_{jour.year}")["data"] or {}).get("jours") or {})
            )
            cle = jour.strftime("%m-%d")
            ancien = jours.get(cle, {})
            nouveau = fusionner(ancien, mesures, prix, bool(seuls["t"]))
            if nouveau and nouveau != ancien:
                jours[cle] = nouveau
                modifies += 1
        if modifies:
            for annee, jours in annees.items():
                nom = f"suivi_{annee}"
                avant = self.lire(nom)
                await self.ecrire(nom, {**(avant["data"] or {}), "jours": jours}, avant["rev"])
        _LOGGER.debug("Suivi solaire : %s jour(s) mis à jour", modifies)
        return modifies

    @callback
    def programmer(self) -> list:
        """Programme les passages quotidiens."""
        return [
            async_track_time_change(self.hass, self.enregistrer, hour=h, minute=m, second=0)
            for h, m in PASSAGES
        ]


@callback
def enregistrer_commandes(hass: HomeAssistant) -> None:
    """Commandes WebSocket utilisées par la page."""
    for commande in (ws_tout, ws_lire, ws_ecrire, ws_rattraper):
        websocket_api.async_register_command(hass, commande)


def _suivi(hass: HomeAssistant, connection, msg) -> Suivi | None:
    if (suivi := hass.data.get(DOMAIN, {}).get("suivi")) is None:
        connection.send_error(msg["id"], "not_ready", "Nexus Solaire n'est pas chargé")
    return suivi


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/tout"})
@callback
def ws_tout(hass: HomeAssistant, connection, msg) -> None:
    if suivi := _suivi(hass, connection, msg):
        connection.send_result(msg["id"], {k: v["data"] for k, v in suivi.base.items()})


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/lire", vol.Required("nom"): NOM})
@callback
def ws_lire(hass: HomeAssistant, connection, msg) -> None:
    if suivi := _suivi(hass, connection, msg):
        connection.send_result(msg["id"], suivi.lire(msg["nom"]))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/ecrire",
        vol.Required("nom"): NOM,
        vol.Required("data"): dict,
        vol.Required("rev"): int,
    }
)
@websocket_api.async_response
async def ws_ecrire(hass: HomeAssistant, connection, msg) -> None:
    if suivi := _suivi(hass, connection, msg):
        rev = await suivi.ecrire(msg["nom"], msg["data"], msg["rev"])
        connection.send_result(msg["id"], {"rev": rev})


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/rattraper"})
@websocket_api.async_response
async def ws_rattraper(hass: HomeAssistant, connection, msg) -> None:
    if suivi := _suivi(hass, connection, msg):
        connection.send_result(msg["id"], {"jours": await suivi.enregistrer()})
