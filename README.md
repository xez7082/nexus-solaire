# ☀️ Nexus Solaire

[![Rejoindre le Discord Nexus](https://img.shields.io/badge/Discord-Rejoindre-5865F2?logo=discord&logoColor=white)](https://discord.gg/KV7V337FuM)

> 💬 **Une question, une idée, un bug ?** Rejoignez le Discord Nexus : https://discord.gg/KV7V337FuM
>
> ⭐ **Ce projet vous est utile ?** Mettez-lui une étoile, en haut à droite de cette page : cela aide les autres à le trouver.

<img src="img/apercu-centrale.jpg" alt="Centrale solaire : panneaux, batteries, maison et réseau sur un seul écran" width="100%" />

*La centrale : panneaux, batteries, maison et réseau sur un seul écran. Données de démonstration.*

<img src="img/apercu-previsions.jpg" alt="Prévisions solaires : trajectoire du soleil, production prévue et météo" width="100%" />

*Les prévisions : la course du soleil, la production attendue et la météo. Données de démonstration.*

<img src="img/apercu-suivi.jpg" alt="Suivi sur 20 ans : cadrans de production et d'économies, et production mois par mois" width="100%" />

*Le suivi sur 20 ans : production, économies et comparaison des années. Données de démonstration.*

<img src="img/apercu-calendrier.jpg" alt="Calendrier : une case par jour, plus claire quand il y a du soleil" width="100%" />

*Le calendrier : une case par jour, plus claire quand il y a eu du soleil. Données de démonstration.*

Quatre tableaux de bord solaires plein écran (style HUD) pour Home Assistant, pensés pour tablettes murales :

| Page | Contenu |
|---|---|
| **Prévisions solaires** | trajectoire du soleil, azimut/élévation, prévisions Solcast, météo, vent, lune |
| **Centrale solaire** | production par installation, consommation, réseau, parc de batteries, objectif mensuel |
| **Économies solaires** | gains du jour / mois / année, amortissement, date de rentabilité |
| **Suivi sur 20 ans** | chaque journée enregistrée toute seule, calendrier, comparaison des années, remboursement, factures, import et export Excel |

**Tu utilises tes propres capteurs** : rien n'est écrit en dur. Chaque page a un bouton ⚙ qui liste tes entités (dans le suivi : **Données → Mes capteurs**).

## Installation

1. HACS → ⋮ → **Dépôts personnalisés** → colle l'URL de ce dépôt, catégorie **Intégration**.
2. Télécharge **Nexus Solaire**, puis **redémarre** Home Assistant.
3. *Paramètres → Appareils et services → Ajouter une intégration → Nexus Solaire*.
4. Quatre onglets apparaissent dans la barre latérale.

## Suivi sur 20 ans

Ouvre l'onglet **Suivi sur 20 ans**, puis **Données → Mes capteurs** : choisis ta production, et si tu les as, le surplus et l'énergie achetée. C'est tout.

- **Automatique** : la journée est enregistrée chaque soir à 23 h 50. Deux passages le lendemain ajoutent les données qui arrivent en retard, comme celles du Linky. Chaque passage relit les 10 derniers jours : une courte panne se rattrape seule.
- **Une vraie base, chez toi** : les données sont rangées dans Home Assistant et incluses dans ses sauvegardes. Rien n'est envoyé ailleurs.
- **Corrigeable** : un jour corrigé à la main n'est plus jamais modifié automatiquement.
- **Excel** : importe ton ancien suivi (une feuille avec les colonnes `Date` et `Production`), et exporte tout quand tu veux.
- **Remboursement** : indique le prix et la date de ton installation. L'estimation est remplacée par tes vraies mesures au bout d'un an.

Les capteurs doivent être des capteurs d'énergie (Wh ou kWh) avec statistiques, comme ceux du tableau Énergie.

## Configuration des autres pages

Au premier lancement de chaque page, l'écran de réglages s'ouvre tout seul (ensuite : bouton ⚙ en bas à droite).
**Ton tableau Énergie est déjà rempli dans Home Assistant ? Ses capteurs sont repris automatiquement** : panneaux, réseau, batteries et prix du kWh. Vérifie-les, puis clique sur **Enregistrer**. Rien n'est enregistré sans ton accord.
Pour les autres, tape quelques lettres : la liste de **tes** entités se propose. Clique sur **Enregistrer**.

- **Une seule fois pour tous tes appareils** : les réglages sont rangés dans Home Assistant et inclus dans ses sauvegardes. Une tablette déjà allumée les reprend en 5 minutes au plus.
- **Tu viens de la version 1.1 ?** Rien à refaire : les réglages du premier appareil ouvert après la mise à jour servent à tous les autres. Ouvre donc d'abord celui qui est bien réglé.
- À compléter toi-même : la puissance crête de chaque installation (`max`, en W) et la capacité de chaque batterie (`cap`, en Wh).
- La page « Centrale solaire » demande aussi la liste de tes installations (`PLANTS`) et de tes batteries (`CELLS`) en JSON, avec un exemple pré-rempli.

### Capteurs attendus

| Page | Rôle | Unité attendue |
|---|---|---|
| Prévisions | azimut, élévation | ° (intégration *Sun*, active par défaut) |
| Prévisions | pic / total du jour | kW / kWh (intégration *Solcast PV Forecast*) |
| Prévisions | météo, vent, lune | `weather.*`, km/h, `sensor.moon_phase` |
| Centrale | production totale, réseau (positif = achat) | W ou kW |
| Centrale | conso maison, import/export | *facultatif* : calculés depuis la production et le réseau |
| Centrale | énergie des panneaux | kWh ou Wh (les mêmes que dans le tableau Énergie) |
| Centrale | production du jour, du mois, meilleure et pire journée | *facultatif* : calculées depuis l'énergie des panneaux |
| Centrale | objectif du mois | kWh |
| Centrale | gains jour / mois / année | € |
| Centrale | batteries : SOC, puissance, température, énergie stockée | %, W, °C, kWh ou Wh |
| Économies | gains (jour, mois, année, net annuel), tarif | €, €/kWh |

Les capteurs de **gain** sont des capteurs *template* à créer toi-même : voir `examples/template_sensors.yaml`.
Les valeurs d'investissement (coût panneaux/batteries, durées, abonnement) se règlent aussi dans ⚙.

## Authentification et sécurité

Les pages sont servies par Home Assistant lui-même : elles réutilisent la **session déjà ouverte** dans le navigateur
(aucun jeton à saisir). Si l'appareil n'est pas connecté à HA, la page demande un jeton longue durée, gardé localement.

> ⚠️ Ne colle **jamais** de jeton dans un fichier HTML ni dans un dépôt public.

## Dépannage

- *Valeurs « -- »* : l'entité choisie n'existe pas ou n'est pas numérique → vérifie-la dans ⚙.
- *Page vide / 404* : redémarre HA après l'installation, et vérifie que l'intégration est ajoutée.
- *Le suivi reste vide* : vérifie **Mes capteurs**, puis appuie sur **Rattraper**.
- *Réinitialiser une page* : ⚙ → « Valeurs par défaut ».

Licence MIT. Le suivi utilise [SheetJS](https://sheetjs.com) (licence Apache 2.0) pour lire et écrire les fichiers Excel.
