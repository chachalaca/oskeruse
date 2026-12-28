# Pokyny pro AI agenty (Claude Code, Codex, Cursor …)

Projekt: Oskeruše – PWA katalog (vanilla JS, esbuild) nad složkou `data/` sdílenou Syncthingem. UI je česky.

## Testy: spouštěj jen to, čeho se změna týká

Celý end-to-end test trvá ~2,5 min – **nespouštěj ho po každé drobné změně.** Po změně vyber nejmenší sadu:

| Změněno | Spusť |
|---|---|
| `src/core/*` (model, repo, slučování, tg, field) | `npm test` (unit, pár sekund) |
| `tools/*.mjs` | `--dry-run` nástroje nad kopií dat; unit testy jen pokud nástroj sahá na `src/core` |
| `src/ui/catalog.js`, `util.js` (seznam, detail, hledání) | `E2E_ONLY=detail,strom` |
| `src/ui/history.js`, `src/core/changes.js` (Historie) | `npm test` + `E2E_ONLY=detail` |
| `src/ui/edit.js` (formulář stromu, názvy) | `E2E_ONLY=strom` |
| `src/ui/filters.js`, postranní panel (filtry, uložené filtry) | `E2E_ONLY=filtry` |
| `src/ui/orchard.js` (výsadby) | `E2E_ONLY=sady` |
| `src/ui/insights.js` (tabulka, přehled, poznatky) | `E2E_ONLY=poznatky` |
| `src/core/volume-model.js`, `src/ui/insvol.js` (Poznatky: objem plodu) | `npm test` + `E2E_ONLY=poznatky` |
| `src/core/relate.js`, `src/ui/relate.js` (Přehled a grafy: souvislost dvou údajů) | `npm test` + `E2E_ONLY=poznatky` |
| `src/ui/plan.js`, `src/core/visits.js` (K návštěvě) | `npm test` + `E2E_ONLY=plan` |
| `src/core/threat.js`, `src/ui/threatform.js` (ohrožení, přednost) | `npm test` + `E2E_ONLY=ohrozeni` (formulář v telefonu: `teren`) |
| `src/ui/check.js`, `review.js`, `photos.js` (Kontrola dat, plody) | `E2E_ONLY=kontrola` |
| graf obrysů a plody změřené z fotky (`observations.js`, `fruit.js`) | `npm test` + `E2E_ONLY=plody` |
| měření plodů z fotky (`src/core/fruit-measure.js`, `fruit-training.js`, `locate-model.js`, `outline-model.js`, `stalk-model.js`, `pose-model.js`, `ruler-model.js`, `coin-model.js`, `net.js`, `src/ui/measure.js`, `measure-tool.js`: nové rozměry, ruční oprava, potvrzení v Kontrole dat) | `npm test` + `E2E_ONLY=kontrola` (měření v záložce Z terénu: `teren`) |
| kategorie plodů z fotek (`src/core/category-*.js`, `src/ui/fruitcat.js`, `category-worker.js`) | `npm test` + `E2E_ONLY=kategorie` |
| `src/ui/field.js`, `inbox.js`, `src/core/tg.js`, `field.js`, `worth.js`, `changes.js` (telefon, Z terénu, Telegram) | `npm test` + `E2E_ONLY=teren` |
| načítání, mezipaměť, service worker, `swreg.js` | `E2E_ONLY=cache` |
| jen CSS / texty | sekce, kde se prvek zobrazuje (nebo jen build + snímek) |

Před e2e vždy `npm run build` (test běží nad `dist/`). Příklad:
`npm run build && E2E_ONLY=detail,strom node test/e2e.mjs data`

- Sekce: `cache · detail · sady · strom · filtry · poznatky · plan · ohrozeni · kontrola · plody · kategorie · teren` (seznam v `test/e2e.mjs`); načtení
  katalogu a kontrola hlavičky běží vždy. Více sekcí se odděluje čárkou.
- Celou sadu (bez `E2E_ONLY`) spusť jen při rozsáhlé změně napříč aplikací nebo když o to uživatel požádá.
- V odpovědi uveď, které testy proběhly.
- Nový e2e test zařaď do sekce, ke které patří (blok `if (on("…")) { … }`), ať jde spustit samostatně.

## Data a bezpečnost

- `data/` a `imports/` obsahují citlivé polohy stromů – **nikdy je necommituj**.
- Hromadný zápis do `data/` jen se souhlasem uživatele, přes `src/core/repo.js` (historie změn), se zálohou
  a nejprve `--dry-run`.
- Nástroje a jednorázové úpravy zapisují do historie pod autorem `auto: co úprava dělá` (v historii pak „automatické úpravy“), ne pod jménem člověka.
- Token Telegramu nikdy nevypisuj ani necommituj.
- Commit a push jen na výslovný pokyn.
