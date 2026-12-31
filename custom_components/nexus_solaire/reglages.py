"""Réglages des pages, partagés entre tous les appareils.

Une seule copie par page, rangée dans Home Assistant (dossier .storage, inclus dans les sauvegardes).
Des réglages vides ({}) veulent dire « valeurs par défaut » ; aucun réglage : la page n'a jamais été réglée.
"""
from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.storage import Store

from .const import DOMAIN, PAGES


class Reglages:
    """Réglages de chaque page."""

    def __init__(self, hass: HomeAssistant) -> None:
        self._store: Store[dict[str, Any]] = Store(hass, 1, f"{DOMAIN}.reglages")
        self.base: dict[str, dict[str, Any]] = {}

    async def charger(self) -> None:
        self.base = await self._store.async_load() or {}

    async def ecrire(self, page: str, data: dict[str, Any], si_absent: bool) -> bool:
        """Écrit les réglages. Avec si_absent, ne remplace jamais des réglages existants."""
        if si_absent and page in self.base:
            return False
        self.base[page] = data
        await self._store.async_save(self.base)
        return True


@callback
def enregistrer_commandes(hass: HomeAssistant) -> None:
    """Commandes WebSocket utilisées par les pages."""
    websocket_api.async_register_command(hass, ws_lire)
    websocket_api.async_register_command(hass, ws_ecrire)


def _reglages(hass: HomeAssistant, connection, msg) -> Reglages | None:
    if (reglages := hass.data.get(DOMAIN, {}).get("reglages")) is None:
        connection.send_error(msg["id"], "not_ready", "Nexus Solaire n'est pas chargé")
    return reglages


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/reglages_lire", vol.Required("page"): vol.In(PAGES)}
)
@callback
def ws_lire(hass: HomeAssistant, connection, msg) -> None:
    if reglages := _reglages(hass, connection, msg):
        connection.send_result(msg["id"], {"data": reglages.base.get(msg["page"])})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/reglages_ecrire",
        vol.Required("page"): vol.In(PAGES),
        vol.Required("data"): dict,
        vol.Optional("si_absent", default=False): bool,
    }
)
@websocket_api.async_response
async def ws_ecrire(hass: HomeAssistant, connection, msg) -> None:
    if reglages := _reglages(hass, connection, msg):
        ecrit = await reglages.ecrire(msg["page"], msg["data"], msg["si_absent"])
        connection.send_result(msg["id"], {"ecrit": ecrit})
