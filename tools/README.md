# Nástroje pro katalog

Všechny nástroje pracují přímo se složkou katalogu (`--catalog data`) přes stejný kód jako aplikace
(`src/core/*`), takže výsledek je totožný s tím, co by se uložilo v aplikaci, a Syncthing ho rozešle ostatním.
Skoro všechny mají `--dry-run`, který jen vypíše, co by se stalo – použijte ho vždy jako první.
Podklady (fotky, exporty chatu, tabulky přiřazení) patří do složky `imports/` (není v gitu, obsahuje i polohy stromů).

| Nástroj | K čemu |
|---|---|
| `import-legacy.mjs` | jednorázový převod původního HTML katalogu do prázdné složky |
| `import-photos.mjs` | fotky ke stromům – podle inv. č. na začátku názvu souboru, nebo podle tabulky `--map` (druh strom / plody / semena) |
| `whatsapp-chat.mjs` | z exportu chatu WhatsApp návrh tabulky fotka → strom pro `import-photos --map` |
| `import-fruitobs.mjs` | pozorování plodů (hmotnost, rozměry, cukernatost) z tabulky |
| `import-review.mjs` | nejisté fotky a otázky do seznamu **Ke kontrole** (záložka Kontrola dat) |
| `fill-site.mjs` | hromadně doplní stanovištní údaje (výchozí klima a horizont) |
| `normalize-names.mjs` | návrh sjednocení názvů stromů (dlouhý / krátký / doplňující název, jedinečná čísla) – tabulka ke kontrole `imports/prejmenovani.csv`, nic nezapisuje |
| `threat-notes.mjs` | ohrožení převzaté z poznámek: hodnocení připravená po přečtení poznámek (`--from imports/….json`) uloží jako pozorování; nejdřív `--dry-run`, před zápisem záloha |
| `telegram-setup.mjs` | výměna dat s telefony přes Telegram: z `$TELEGRAM_TOKEN` najde skupinu bota a zapíše `telegram.json` do katalogu, `--proxy` = adresa Cloudflare Workeru (`telegram-proxy.js`) pro stahování souborů (token se nevypisuje; klíč se při opakování ponechá) |

## Nový export chatu „Oskeruše, plody“

1. Rozbalte export do `imports/WhatsApp Chat – …/` (soubor `_chat.txt` + fotky).
2. Návrh přiřazení:
   `node tools/whatsapp-chat.mjs --chat "imports/WhatsApp Chat – …/_chat.txt" --catalog data --out imports/…/fotky.csv`
   Strom se odhadne z čísla na začátku zprávy, ze zprávy hned vedle a ze série fotek po sobě (u posledního exportu
   68 ze 70 odhadů správně). Zbytek je potřeba doplnit ručně: štítky na talířích a sáčcích („320 konec IX“,
   „B IV 35“ = Berberk IV), názvy míst ve zprávách. Vyplňte `strom_id` (nebo inv. č.), `druh` (plody / strom)
   a `jistota` (vysoká / střední / nízká).
3. Import: `node tools/import-photos.mjs --catalog data --photos "imports/WhatsApp Chat – …" --map imports/…/fotky.csv --min střední --dry-run`,
   pak bez `--dry-run`. Opakované spuštění nic nezdvojí.
4. Nejisté fotky (jistota nízká, nebo strom nejde určit) do seznamu Ke kontrole – tabulka se sloupci
   `soubor;druh;nadpis;popis;kandidati;autor;datum;zdroj`:
   `node tools/import-review.mjs --catalog data --list imports/ke-kontrole/….csv --photos-root imports`
5. Váhy a rozměry z fotek: zapište do tabulky ve formátu `imports/pozorovani-plodu.csv`
   (`strom;datum;autor;hmotnost_g;pocet_vazenych;sirka_cm;delka_cm;pocet_merenych;cukr_bx;poznamka;foto`) a
   `node tools/import-fruitobs.mjs --catalog data --list … --dry-run`. Sloupec `foto` = původní název souboru,
   pozorování pak v detailu odkazuje na fotku. Stejná pozorování se podruhé nepřidají.

### Jak se odečítaly rozměry a váhy z fotek
- **Váha:** číslo na displeji / počet plodů na váze (počet ze sáčku, nebo spočítaný na fotce).
- **Rozměry:** měřítko (pravítko, metr) → pixely na cm; u každého plodu šířka (menší rozměr) a délka (větší),
  odečtené z mřížky přes fotku. Plody leží nad pravítkem, takže vycházejí spíš o 3–5 % větší; přesnost ±1–2 mm.
  Plody fotografované od stopky nebo kalichu mají jen šířku.
- **Talíř bez pravítka:** bílý vlnitý talíř má průměr 19,4 cm (medián 29 fotek, kde je i pravítko); šířka talíře
  se dopočítá proložením elipsy okrajem.
- Odečtené pixely jsou archivované v `imports/mereni-z-fotek/` (kvůli kontrole nebo přepočtu).

## Stanovištní údaje
`node tools/fill-site.mjs --catalog data --parts clim,hor` doplní klima (Open-Meteo, jeden dotaz na bod mřížky
modelu cca 8 × 11 km, teplota přepočtená na výšku stromu) a horizont (jedna dlaždice DMR 5G 4,2 × 4,2 km na strom).
Totéž dělá tlačítko „Doplnit chybějící“ v Poznatcích. `--redo` zjistí údaje znovu i tam, kde už jsou.
