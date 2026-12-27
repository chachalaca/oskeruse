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
| `measure-photos.mjs` | z nových fotek plodů s pravítkem (bílý talíř nebo papír, 3–8 plodů v řadě) sám odečte nejmenší a největší průměr každého plodu: `--out` připraví návrh, `--apply` ho se zálohou zapíše; výpočet je v `src/core/fruit-measure.js` (fotky z telefonu měří stejným výpočtem aplikace sama při přidání do katalogu), potřebuje ImageMagick; `--redo` navrhne přepočet dřívějších měření novou verzí (ručně opravená nechá být) |
| `fruit-shapes.mjs` | Délka, šířka, šířky ve čtvrtinách, protažení a zúžení plodů změřených z fotek: tabulka CSV a obrázky s rozložením hodnot a obrysů (katalog nemění). `--catalog data --out imports/mereni` |
| `locate-*`, `outline-*`, `stalk-*`, `pose-*`, `ruler-*`, `coin-train.mjs`, `fruit-pool.mjs` | příprava výřezů a učení modelů pro měření plodů z fotky, viz [Modely pro měření plodů](#modely-pro-měření-plodů) (katalog nemění) |
| `photo-dupes.mjs` | odebere stejné a skoro stejné fotky stromu podle připraveného seznamu, se zálohou a přepojením odkazů |
| `import-review.mjs` | nejisté fotky a otázky do seznamu **Ke kontrole** (záložka Kontrola dat) |
| `fill-site.mjs` | hromadně doplní stanovištní údaje (výchozí klima a horizont) |
| `normalize-names.mjs` | návrh sjednocení názvů stromů (dlouhý / krátký / doplňující název, jedinečná čísla) – tabulka ke kontrole `imports/prejmenovani.csv`, nic nezapisuje |
| `threat-notes.mjs` | ohrožení převzaté z poznámek: hodnocení připravená po přečtení poznámek (`--from imports/….json`) uloží jako pozorování; nejdřív `--dry-run`, před zápisem záloha |
| `telegram-setup.mjs` | výměna dat s telefony přes Telegram: z `$TELEGRAM_TOKEN` najde skupinu bota a zapíše `telegram.json` do katalogu, `--proxy` = adresa Cloudflare Workeru (`telegram-proxy.js`) pro stahování souborů (token se nevypisuje; klíč se při opakování ponechá) |

## Modely pro měření plodů

Při měření plodů z fotky pracuje po sobě šest malých naučených modelů (`src/core/*-model.js`, váhy `*-weights.js`, výpočet v prohlížeči bez knihoven):

| Model | Co dělá | Značky k učení | Nástroje |
|---|---|---|---|
| `ruler` | najde na pravítku nebo metru milimetrové rysky, v libovolném směru; přesnou rozteč pak změří výpočet (`findRuler`) | `imports/meritka/znacky.json` | `ruler-train` |
| `coin` | když na fotce pravítko není, najde českou minci; hodnotu vybere člověk | `imports/meritka/znacky.json` (`coin`) | `coin-train` |
| `locate` | najde na fotce jednotlivé plody | `imports/mista/znacky.json` | `locate-train` |
| `outline` | nakreslí obrys plodu | `imports/obrysy/znacky.json` | `outline-crops`, `outline-train` |
| `stalk` | určí, na které straně je stopka a kalich | `imports/stopky/znacky.txt` | `stalk-crops`, `stalk-train` |
| `pose` | vyřadí zakryté plody, plody otočené stopkou nebo kalichem k fotoaparátu a kroužky, ve kterých není celý plod | `imports/polohy/znacky.json` | `fruit-pool`, `pose-crops`, `pose-synth`, `pose-train` |
| `category` | určí kategorii plodů stromu podle barvy a nezávisle na ní výrazné lenticely (v aplikaci na pozadí, `src/ui/fruitcat.js`) | `imports/kategorie-plodu/znacky.json` | `category-train` |

Postup je u všech stejný: nástroj připraví výřezy, plody se ručně označí, `*-train.mjs --work <existující složka>` model naučí a vyzkouší na stromech,
které při učení neviděl, a s `--final src/core/…-weights.js` ho naučí ze všech značek a zapíše váhy do aplikace. Učení je v `*-train.c` (potřebuje `clang`),
čtení fotek potřebuje ImageMagick. Přesné volby jsou nahoře v každém souboru. Složka `imports/` se necommituje; soubory `vyrezy.*` a `umele.*` jdou kdykoli vytvořit znovu, značky ne.

Značky stopek: řádek `číslo stopka kalich`, směr jako na hodinách (12 = nahoru), `c` = míří k fotoaparátu, `-` = není vidět.
Po přidání fotek se čísla výřezů změní, značky je pak potřeba převést podle fotky a polohy plodu.

Výsledky z 27. 12. 2026, vždy na stromech, které model při učení neviděl:

- **ruler** (vždy na typu pravítka, který při učení neviděl): sám přečetl 106 ze 113 pravítek a metrů, spolu s dřívějším pravidlem 111 (samotné dřívější pravidlo 107). S vahami naučenými ze všech značek se přečetly i zbylé dva metry. Vzdálenosti ručně odečtené z centimetrových čísel na 10 fotkách čte s průměrnou chybou 0,7 % (dřívější pravidlo 4,1 %),
  hlavně proto, že počítá s měřítkem, které se na šikmé fotce podél pravítka mění. Na 102 zkoušených fotkách bez pravítka se falešně neozval; nejistá čtení přebírá dřívější pravidlo. Značky `px` jsou z dřívějšího pravidla, takže odchylka od nich není chyba modelu. U zkrouceného metru se fotka odmítne.
- **coin** (vždy na fotce s mincí, kterou při učení neviděl): našel všech 6 mincí a falešně 1 na 210 fotkách bez mince (výsledné váhy 3). Skutečných příkladů je jen 6, zbytek jsou vlepené a nakreslené mince. Měří se největší průměr, takže mírný sklon nevadí.
- **locate**: na fotkách s pravítkem najde 99,3 % plodů (dřívější pravidlo 60 %) a 9 míst navíc (79), bez chyby je 90 z 98 fotek (67); bez pravítka 98,8 % (49 %), bez chyby 60 ze 76 (6).
- **outline**: průměrná odchylka obrysu 1,4 % poloměru (dřívější pravidlo 4,0 %), chyba velikosti přes 5 % u 2,4 % plodů (30 %).
- **stalk**: do 30° od značky 92 % plodů, obráceně 5 % (dřívější pravidlo „užší konec nahoru“ 74 % a 18 %). Pod jistotou 0,7 aplikace osu kreslí čárkovaně a žádá o kontrolu.
- **pose**: kroužky mimo celý plod pozná z 86 %, zakryté plody z 58 % (jen 19 skutečných příkladů, proto pomáhají umělé), plody otočené k fotoaparátu z 49 %; dobrý plod vyřadí asi ve 2 % případů.
- **category**: barva správně u 82 % stromů, u jasně zařazených 93 %, z jediné fotky 72 %; při jistotě aspoň 0,75 (60 % stromů) 91 %. V aplikaci, kde se plody hledají úplně samy a nic není vyřazené ručně, 80 %. Nejslabší je Zelenožlutá, asi polovina jich vyjde jako Meruňková. Výrazné lenticely: „ano“ platí u 93 % (v aplikaci 87 %), „asi ano“ u 55 %, „asi ne“ jsou výrazné u 27 %, „ne“ u 2 %. Značky dělal jeden pohled na fotky, opakované zařazení se shodlo asi u 85 % barev. Není to síť, ale regrese nad změřenou barvou a tečkami; plody a obrysy bere z modelů `locate`, `outline` a `pose`. Vybarvení plodů 0–100 (`fruitScore`, `colourOf`) nemá vlastní model: bere tentýž model barvy na jediném plodu a násobí ho pokrytím slupky. Podle něj Červené líčko od Meruňkové rozliší 0,93, Zelenožlutou od Meruňkové 0,80 (AUC, i na stromech z učení); poloviny dat focení téhož stromu spolu souvisejí s r 0,55. Výraznost lenticel 0–100 (`lenticelScore`, `lenticelsOf`) je stejně tak model lenticel na jediném plodu: na neviděných stromech rozliší výrazné od ostatních 0,90 (AUC, stejně jako model celého stromu), poloviny dat focení r 0,30.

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
