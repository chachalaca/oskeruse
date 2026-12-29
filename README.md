# Oskeruše – katalog stromů a výsadeb

Aplikace (PWA) pro evidenci oskeruší Českého středohoří a jejich výsadeb. Spojuje dřívější
`oskerusovy-katalog-ceske-stredohori.html` a `oskerusovy-sad-kostalov.html` do jedné aplikace.

- **Data jsou ve složce na disku**, kterou mezi sebou sdílíte přes **Syncthing**. Žádný server ani cloud.
- Aplikace složku čte a zapisuje přímo (File System Access API) – **úpravy jen v Chrome nebo Edge** na počítači.
  Safari a Firefox umí katalog jen prohlížet („Otevřít jen pro čtení…“).
- Funguje offline (kromě mapových podkladů a zjišťování stanovištních údajů z online služeb).

## Struktura složky katalogu

```
katalog/                     ← tuto složku sdílí Syncthing
  oskeruse.json              značka složky katalogu
  stromy/<id>.json           jeden soubor = jeden strom
  sady/<id>.json             jeden soubor = jedna výsadba (řady, pozice, genotypy)
  foto/<id stromu>/<id>.webp     fotografie (max. 2048 px)
  foto/<id stromu>/<id>.t.webp   náhled (400 px)
```

- **Názvy stromu:** `short` = **Název** (lokalita [část] číslo, jedinečný – např. „Berberk XI“), `subname` = nepovinný
  **doplňující název** („Ohnivka“, „matka Kodlova“, „sestra II“, „v zahradě u chaty“), `name` = dlouhý název
  „Oskeruše {Název} – {doplňující}“ (skládá se sám, jen pro vyhledávání a export), `formerNames` = dřívější názvy
  (vyhledávají se). Katalog ukazuje Název a doplňující název. Pravidla a nástroj: `tools/normalize-names.mjs`.
- Každý záznam má časy změn jednotlivých polí (`_ts`) a krátkou historii změn (kdo, kdy, která pole).
- Když dva lidé upraví tentýž strom bez synchronizace, Syncthing vytvoří konfliktní kopii
  (`…sync-conflict-….json`). Aplikace ji **sloučí automaticky** – u každého pole vyhraje novější změna,
  měření a fotky se spojí, smazané položky se nevrátí. Nesloučitelné kopie ukáže v záložce *Kontrola dat*.
- Strom se obvykle jen **vyřadí z evidence** (`archived`); úplné smazání (i s fotkami) je ve formuláři stromu
  a přes Syncthing se rozšíří na ostatní počítače.
- Stanovištní údaje (terén DMR 5G, horizont, půda, geologie, BPEJ, klima, katastr) se zjistí při prvním
  otevření detailu stromu a **uloží se do souboru stromu** – ostatní je pak mají bez dalších dotazů.

## Pro uživatele: první spuštění

1. Nainstalujte **Syncthing** a připojte se ke sdílené složce katalogu (návod níže).
2. Otevřete aplikaci v Chrome/Edge – buď z adresy (GitHub Pages), nebo soubor `index.html` z rozbalené
   složky aplikace.
3. Vyplňte své jméno a klikněte na **Vybrat složku katalogu…** → vyberte sdílenou složku → **Povolit**
   (v nainstalované aplikaci zvolte „Povolit při každé návštěvě“).
4. Aplikaci lze nainstalovat: ikona v adresním řádku nebo menu → *Nainstalovat stránku jako aplikaci*
   (jen pokud je otevřená z adresy https://, ne ze souboru).

## Kategorie, vybarvení plodů a lenticely

U stromů s fotkou plodů aplikace sama určí tři údaje: kategorii podle barvy (**Zelenožlutá, Meruňková, Červené líčko**),
**vybarvení** a **výraznost lenticel**, u každého plodu zvlášť: obě na stupnici 0–10, protože přesnější odhad z fotek není. Ukazuje je detail stromu (oddíl Plody), Tabulka, export do CSV a filtry
*Kategorie vybarvení*, *Vybarvení plodů* a *Výraznost lenticel*.

- **Vybarvení** spojuje, jak výrazné barvy plod dosahuje, a jak velkou část slupky pokrývá: do 2 = zelenožlutý, kolem 4 = meruňkový, od 6 převažuje červené líčko,
  10 = celý červený (barva u čísla a v mapě je plynulá, z přesné hodnoty); plod s líčkem je podle velikosti líčka mezi základní barvou a červenou. Všechny dny focení jsou dohromady, každý plod je jedna čárka (datum ukáže najetí na ni); číslo stromu je průměr plodů ± směrodatná odchylka.
  Přezrálé plody se nepočítají, zjevně nezralé (celé zelené u stromu, jehož ostatní plody jsou vybarvené) také ne. Jeden den focení nebo méně než 10 plodů je „orientační“.
- Ke kategorii barvy se podle průměru lenticel přidá „s lenticelami“ (3–4) nebo „s výraznými lenticelami“ (od 5). Filtr kategorie vybírá jen podle barvy.
- **Hmotnost** a objem plodů se v detailu ukazují na křivce rozložení všech stromů katalogu, které údaj mají: čárkovaně průměr, oranžově tento strom (u objemu i rozložení jeho plodů, od 10 plodů; čárka pod osou = jeden plod). U hmotnosti je u stromů s více váženími pod osou každé vážení: čárka = jeden plod, prázdný kroužek = průměr z více plodů najednou. U hmotnosti, rozměrů, vybarvení, lenticel a cukernatosti je percentil mezi stromy katalogu, které údaj mají (50 = uprostřed; ukáže se od 10 stromů).
- **Délka, šířka, šířka u stopky a u kalichu, protažení a zúžení** jsou v tabulce s průměrem, směrodatnou odchylkou a percentilem; kliknutí na řádek otevře pod tabulkou stejný graf (vždy jen jeden, zůstane otevřený i u dalších stromů).
- **Kategorie velikosti**: malé (pod 7), střední, velké (od 12) podle průměrné hmotnosti plodu v g; kde se nevážilo (nebo jen do 4 plodů a změřených je aspoň 10), podle objemu v cm³ odhadnutého z fotek. Je i ve filtrech, v Tabulce (řadí se podle velikosti) a v exportu CSV.
- **Lenticely**: 0 = hladký plod nebo sotva znatelné tečky, 10 = husté a kontrastní tečky. Stromy s výraznými lenticelami mívají průměr nad 4, ostatní kolem 2.
  Rozmazaná nebo vzdálená fotka hodnotu snižuje.
- Podle obou stupnic jde filtrovat, řadit seznam i tabulku a barvit body v mapě. V záložce Měření jsou i u každé fotky zvlášť: u pozorování, ke kterému fotka patří, jinak jako vlastní řádek s datem fotky.
- Počítá se na pozadí z fotek plodů, poprvé pro celý katalog několik minut. Po přidání, smazání, přesunu nebo výměně fotky se strom přepočítá sám.
- Výsledek zůstává v prohlížeči daného počítače, do složky katalogu se nezapisuje.
- Je to odhad. Na neviděných stromech je barva s jistotou od 75 % správně asi v 9 z 10 případů, nejistá (v tabulce s otazníkem) asi v 6 až 7 z 10.
  Výraznost lenticel se mezi dny focení téhož stromu shoduje jen volně, malé rozdíly mezi stromy proto nic neznamenají.
- Obě stupnice se v Přehledu kreslí jako délka plodů: šedá křivka = průměry stromů katalogu, plocha = plody stromu (od 10 plodů; u vybarvení v barvách stupnice), čárka pod stupnicí = jeden plod. Plochy pod křivkou katalogu a stromu jsou stejně velké, jejich výšky tedy jde porovnávat.

## V terénu: telefon (Android i iPhone)

Telefonní prohlížeče neumí pracovat se složkou katalogu, proto má aplikace **terénní režim**, který funguje
bez signálu a s katalogem si vyměňuje data přes soukromou skupinu v Telegramu (zdarma, šifrovaně).
Na počítači k tomu slouží záložka **Z terénu**.

1. **Nastavení (jednou):** v Telegramu napište @BotFather → `/newbot` → dostanete token. Založte skupinu,
   přidejte do ní bota jako **správce** (připínat zprávy, měnit informace o skupině, mazat zprávy) a napište tam
   libovolnou zprávu. Prohlížeč neumí stahovat soubory přímo z Telegramu (chybí hlavička CORS), proto ještě
   zdarma na **dash.cloudflare.com** → Workers & Pages → Create → Worker vložte kód z `tools/telegram-proxy.js`
   (`BOT_ID` = číslo před dvojtečkou v tokenu) – jen předává šifrované soubory. Pak buď v aplikaci: záložka Z terénu → **Nastavit…** → vložit token → Najít skupinu → Uložit,
   nebo `TELEGRAM_TOKEN=… node tools/telegram-setup.mjs --catalog data --proxy https://….workers.dev`. Nastavení (`telegram.json`) je v katalogu,
   Syncthing ho rozešle a platí pro všechny počítače.
2. **Telefon:** terénní aplikace má vlastní adresu **`…/teren/`** (adresa GitHub Pages + `teren/`) a instaluje se
   zvlášť od katalogu. V telefonu ji otevřete – nejdřív vyzve k instalaci (Android: tlačítko Nainstalovat nebo
   menu ⋮ → Nainstalovat aplikaci; iPhone: Safari → Sdílet → Přidat na plochu) – a pak ji otevřete z plochy
   (na iPhonu má aplikace z plochy oddělená data od Safari). Tam **📷 Vyfotit QR kód** z počítače (záložka
   Z terénu → Připojit telefon). Kód jde poslat i zprávou a vložit. Na počítači adresa `teren/` jen upozorní,
   že je pro telefon; stará adresa `?teren` přesměruje.
   Telefon si pak sám stahuje balíček stromů (po změně katalogu je ve skupině obvykle 2 minuty po poslední úpravě, nejpozději do 10 minut).
3. **Přihlášení:** vyfocení QR kódu – kód je osobní, nese i jméno (na počítači se zadá v průvodci, předvyplní se jméno z katalogu). Vpravo nahoře je jméno a **Odhlásit** –
   odhlášení z telefonu smaže připojení, jméno, seznam stromů i neodeslané záznamy (předtím upozorní).
4. Stránky **Stromy** (nejbližší podle GPS, hledání, nahoře **+ Nový strom**; bez lokalit), **Mapa** a **Synchronizace** (kdy se
   naposledy aktualizoval seznam stromů a stav odeslání každého záznamu). V detailu stromu jsou samostatné akce:
   fotka stromu, plodů, semen, obvod kmene, hmotnost plodů, rozměry plodů (jen fotka s pravítkem nebo českou mincí; změří se sama v záložce Z terénu, kde jde výsledek hned opravit, a uloží se s přidáním do katalogu),
   cukernatost (u měření s nepovinnou fotkou), poznámka a **zaniklý strom** (nepovinný komentář a fotka); dále
   odkaz na Mapy.com a **kompas** (šipka a vzdálenost ke stromu; na iPhonu po povolení pohybu a orientace).
   Stromy mají číslo v kolečku barvy podle obvodu (jako v katalogu) a poslední obvod; zaniklé a vyřazené jsou šedé
   se štítkem. Na počítači se strom označí jako zaniklý tlačítkem **🪦 Zaniklý…** v detailu. Nový strom se založí s polohou z GPS, která se během vyplňování sama
   zpřesňuje (vážený průměr měření), a rovnou se k němu dají přidávat údaje.
5. Každé pozorování se **odešle hned po uložení**; bez signálu čeká v telefonu a odešle se samo, jakmile to půjde.
   Počítač s otevřeným katalogem je každé 2 minuty vybere do `prichozi/` (nebo hned tlačítkem Aktualizovat). Seznam
   stromů se do skupiny pošle 2 minuty po poslední úpravě katalogu (při stálých úpravách do 10 minut, po přepnutí jinam za půl minuty) a jen tehdy, když se změnil údaj,
   který telefon ukazuje; změny posílá počítač, kde vznikly, ostatní otevřené po 5 minutách jen ověří, že se to stalo. Otevřený telefon ho kontroluje každou minutu a po návratu do aplikace hned (tlačítka Aktualizovat vždy hned) – přes proxy se stahuje jen nová verze, takže limit Cloudflare je daleko.
6. Na počítači: záložka **Z terénu** – karta pro každý strom (číslo v kolečku, autor, čas, souhrn „Přidá 3 pozorování“).
   Když pozorování dorazí dřív než záznam o založení nového stromu, karta čeká (⏳) a po jeho příchodu se sama doplní.
   Hodnotu pozorování upravíte kliknutím (Enter / kliknutí jinam uloží, Esc zruší; původní hodnota zůstane přeškrtnutá
   s možností **↺ vrátit**), u fotek změníte druh nebo fotku smažete, pozorování zahodíte ✕ (s **Zpět**). U hodnot je
   srovnání s katalogem (poslední obvod, průměry stromu) a upozornění na nepravděpodobné hodnoty. Do katalogu se přidává
   po stromech (**Přidat do katalogu**, **Zahodit**) nebo **Přidat vše do katalogu**; řadit lze podle času, stromu
   a autora, filtr „jen nové stromy“. **Nový strom** z terénu má mapku s okolními stromy, název a navržené inv. č. se
   mění kliknutím; leží-li do 30 m od evidovaného stromu, upozorní a nabídne **Přiřadit ke stromu …** (pozorování
   přejdou k němu, nový strom se nezaloží). Stav zpracování je v `prichozi/zpracovani.json` (sdílí všechny počítače),
   soubory, ve kterých už nic nečeká, se samy přesunou do `prichozi/zpracovano/`.

U balíčku stromů je ve skupině napsáno, které změny si ho vyžádaly: nový balíček se porovná s minulým a ke každému rozdílu
se dohledá úprava a její autor (`packChanges` v `src/core/changes.js`). Zpráva zašifrovaná není, proto jsou v ní stromy jen inventárním
číslem a hodnoty jen u měření a výběrových údajů; u poloh, názvů, poznámek a popisků fotek je jen to, že se změnily. Odeslání se
zapisuje do deníku v katalogu (`balicky/<měsíc>-<počítač>.json`) a je vidět v historii katalogu.

Soubory ve skupině jsou zašifrované klíčem z QR kódu (AES-GCM) – Telegram ani členové skupiny polohy stromů nevidí;
QR kód proto dávejte jen lidem z týmu. Při úniku: v @BotFather `/revoke` (nový token) a
`node tools/telegram-setup.mjs --catalog data --new-key` (nový klíč – telefony pak znovu načtou QR kód).
Ve skupině nepřipínejte vlastní zprávy – připnuté zprávy slouží jako fronta záznamů.

## Pro správce

```bash
npm install
npm run build          # → dist/ (index.html, app.js, app.css, sw.js, manifest, ikony)
npm run serve          # http://localhost:8080 (na localhost jde aplikace i nainstalovat)
npm test               # testy datového modelu, slučování a úložiště (Node)
node test/e2e.mjs data # end-to-end test ve skutečném Chrome nad kopií složky `data` (~2,5 min)
E2E_ONLY=detail,strom node test/e2e.mjs data   # jen vybrané sekce: cache, detail, sady, strom, filtry, poznatky, plan, ohrozeni, kontrola, plody, kategorie, teren
```

`dist/` je hotová aplikace – lze ji zveřejnit na GitHub Pages (workflow `.github/workflows/pages.yml`)
nebo zkopírovat do sdílené složky a otevírat `index.html` přímo ze souboru (funguje bez serveru,
jen se nedá „nainstalovat“ a neaktualizuje se sama). Zveřejňuje se **jen kód, žádná data**.
Pro GitHub Pages doporučuji vlastní doménu hned od začátku – data v prohlížeči (mezipaměť, oprávnění ke složce)
jsou vázaná na adresu, takže pozdější přechod na vlastní server pak znamená jen změnu DNS.

### Převod původních dat

```bash
node tools/import-legacy.mjs --out data \
  --catalog "~/vysadby/oskerusovy-katalog-ceske-stredohori (3).html" \
  --orchard ~/vysadby/kostalov/oskerusovy-sad-kostalov.html \
  --photos ~/Downloads/Fotografie-sad
```

Importuje se jen do prázdné složky.

Další fotky do existujícího katalogu (strom podle inv. č. na začátku názvu souboru, např. `107 Dolní Nezly (2).JPG`;
`98,99,100 …` = fotka ke všem třem stromům; `396 …` = ke všem stromům skupiny 396 A–D). Opakované spuštění nic nezdvojí.
Nejdřív `--dry-run` ukáže přiřazení bez zápisu:

```bash
node tools/import-photos.mjs --catalog data --photos imports/Očíslované --dry-run
```

Když názvy souborů čísla stromů nenesou (např. export chatu z WhatsAppu), přiřazení dodá tabulka `--map`
(CSV se středníky: `soubor`, `strom_id`, `druh`, `jistota`, `autor`, `datum`, `zprava`). Importují se řádky s jistotou
„vysoká“, se `--min střední` i „střední“; druh „strom“ → fotka stromu, ostatní → fotka plodů, popis = zpráva z chatu:

```bash
node tools/import-photos.mjs --catalog data --photos "imports/WhatsApp Chat - Oskeruše, plody" \
  --map "imports/WhatsApp Chat - Oskeruše, plody/fotky-plodu-stromy.csv" --min střední --dry-run
```

Nejisté nebo nepřiřazené fotky a otázky z importů se přidají do seznamu **Ke kontrole** (záložka Kontrola dat), kde je
kdo strom zná přiřadí jedním kliknutím. Seznam je v `ke-kontrole.json` ve složce katalogu, fotky ve `foto/_ke-kontrole/`;
podklad je CSV (`soubor`, `druh`, `nadpis`, `popis`, `kandidati`, `autor`, `datum`, `zdroj`):

```bash
node tools/import-review.mjs --catalog data --list imports/ke-kontrole/ke-kontrole.csv --photos-root imports --dry-run
```

Typ stanoviště (metodika Z. Špíška) popisuje růstové vlastnosti stromu a jeho životní strategii: **S** – solitéra,
**L** – lesní oskeruše, **E** – ekotonový strom (okraje lesa, remízky), **V** – výstavek v lese (cíleně ponechaný při těžbě
nebo uvolňovaný od tlaku okolních stromů). Písmena se kombinují, první je hlavní typ (`LV` lesní výstavek, `SE` solitéra s rysy ekotonu, `EL` ekoton s rysy lesa).
Polykormon / vícekmen (v metodice písmeno P) je samostatný znak `poly` (ano / ne / nezjištěno); zápis s P se při
uložení přesune do něj. Kontrola dat nabízí stromy s vícekmenným měřením, u kterých znak chybí.

Fotka stromu, která podle GPS vznikla víc než 50 m od jeho polohy, má červený štítek se vzdáleností. Kliknutím na něj se dá
**opravit poloha fotky** (převezme polohu stromu, původní zůstane v záznamu a jde vrátit ve velkém zobrazení), fotku **přesunout**
k jinému stromu, nebo **smazat**. Všechny takové fotky jsou v Kontrole dat pod „Fotky u nesprávného stromu?“.

Doba zrání se ukládá strukturovaně v poli `ripe` = `{ from, to }` po třetinách měsíce (index = měsíc × 3 + 0/1/2 pro
začátek / polovinu / konec; „kon. IX. – zač. X.“ = `{ from: 29, to: 30 }`), volný text zůstává v poli `ripening`.
Ve formuláři se vybírá „Zrání od – do“; seznam lze podle zrání řadit i filtrovat.

Obvod kmene se ukládá strojově čitelně (text je jen původní zápis): `stems` – obvody kmenů jednoho stromu v cm,
`eq` – ekvivalentní obvod √(součet čtverců), `members` – u záznamu za skupinu stromů (rodina, sestry) obvody jednotlivých
stromů (stems/eq jsou pak největšího z nich), `sprouts` – kořenové výmladky, `approx` – odhad, `bound: "max"` – horní mez.
Ve formuláři: `170`, `105+97`, `cca 200`, `do 20`, `33; 66; 72+20` (středník odděluje stromy), `190, výmladky 29+37`.
Export CSV má navíc sloupec `mereni_json` se všemi měřeními.

Ručně opravená měření z fotek („Měření plodů“ krok za krokem) se navíc ukládají celá do `mereni/<id fotky>.json` ve složce katalogu: měřítko,
plody i vynechané, obrysy, osy a původní návrh programu. Slouží jako trénovací data pro zlepšení rozpoznávání (popis formátu je
v `src/core/fruit-training.js`) a při dalším otevření fotky se z nich pokračuje.

Hmotnost a rozměry plodů se u stromu ukládají jako pozorování (`fruitObs`: datum, autor, průměrná hmotnost z počtu
vážených plodů, průměrná šířka × délka, poznámka, odkaz na fotku) – v detailu stromu v oddílu „Plody – hmotnost a rozměry“. Id stromů jsou odvozená z obsahu, takže opakovaný import dá stejný výsledek.
Fotky se přiřazují podle inv. č. na začátku názvu souboru (`Stromy/…` = strom, `Plody/…` = plody).
Výsledná složka `data/` je počáteční obsah sdílené složky katalogu – přesuňte ji do Syncthingu.

### Kód

| Soubor | Co dělá |
|---|---|
| `src/core/model.js` | datový model, úpravy s časovými značkami, slučování verzí, kontroly (bez DOM, sdílí Node i prohlížeč) |
| `src/core/repo.js` | úložiště nad složkou: načítání s mezipamětí, zápis (vždy nad aktuální verzí z disku), konflikty, fotky |
| `src/core/idb.js` | mezipaměť načtených souborů a nastavení v IndexedDB |
| `src/core/site.js` | stanovištní údaje z veřejných služeb (ČÚZK, ČGS, MZe, Open-Meteo) |
| `src/ui/catalog.js` | seznam, filtry, mapa (i husté oblasti), oblasti, grafy, tabulka, detail stromu |
| `src/ui/filters.js` | filtry: ~60 kritérií v dialogu (Kde, Strom, Ohrožení, Plody, Stanoviště, Pozorování, Záznamy, Výsadby) s živými počty, i dopočítaná (vzdálenost k nejbližší oskeruši, počet do 1 km, *Vyniká v* = horní desetina stromů s údajem, *Co chybí*), „není“, štítky aktivních filtrů, filtr v adrese (`#…&f=…`), **osobní uložené filtry** v prohlížeči (`localStorage`, výchozí ★) |
| `src/core/clusters.js` | husté oblasti stromů (DBSCAN, obrysy); **oblasti** v katalogu = husté oblasti s výchozím nastavením (5 stromů / 300 m, sloučení pod 400 m), název z nejčastějších míst (≥ 20 % stromů); pole Lokalita zůstává u stromu jako název místa |
| `src/core/threat.js`, `src/ui/threatform.js` | ohrožení stromu: zdravotní stav a vnější rizika (0–3, příčiny, platnost 1–5 let) jako datovaná pozorování, podezření ze stavu a poznámky, přednost starých (≥ 200 cm) a ohrožených pro záložku K návštěvě (vnitřní výpočet, v aplikaci jen důvody) |
| `src/core/visits.js`, `src/ui/plan.js` | záložka K návštěvě: otevřené trasy (bez cesty zpět) s největším ziskem za jednu návštěvu z celého katalogu k dnešnímu dni (zisk = body údajů doplněných pozorováním nanečisto, u starých a ohrožených násobené plynule podle obvodu 100–300 cm a stupně; úkol posoudit ohrožení jen u starých a podezřelých, s velkou vahou jen při známce potíží; jediné nastavení je délka návštěvy; dvě sady po třech trasách – „Největší přínos“ a „Mimo hlavní lokality“ (stromy s málo dalšími v okolí) – a tlačítko na další, názvy podle katastrálních území; trasa a časy jen uvnitř výpočtu, ukazuje se plocha oříznutá na břehu řek a vybrané stromy; heuristika nad vzdušnou čarou, bez přechodu velkých řek), GPX |
| pole `visit` u stromu | společný seznam k návštěvě (`{ note, at }`): plní se v detailu stromu a v záložce K návštěvě, balíčkem jde do telefonů, kde se na něj přepíná pod hledáním; záznam z telefonu pořízený po přidání (i jen „Navštíveno“) strom odebere |
| `src/core/worth.js` | telefon: barvy stromů podle priority návštěvy: vysoká (nejlepších 10 %) a střední (dalších 30 %) podle bodů návštěvy z balíčku, po zápisu se body hned odečtou |
| `src/core/rivers.js` | osy velkých řek (Labe, Ohře, Vltava, Bílina, Ploučnice, Jizera) z OpenStreetMap (ODbL); vytváří `tools/rivers.mjs` |
| `src/ui/orchard.js` | výsadby: plán (jen k prohlížení), genotypy, grafy |
| `tools/README.md` | postup importu (WhatsApp, fotky, pozorování plodů, Ke kontrole) a doplňování stanoviště |
| `src/teren.html`, `src/teren.js`, `src/ui/field.js`, `src/ui/inbox.js`, `src/core/field.js`, `src/core/zip.js` | terénní aplikace pro telefon (adresa teren/, výzva k instalaci), záložka Z terénu (Telegram, zpracování záznamů z terénu), formát balíčku a záznamů, ZIP bez komprese |
| `src/core/tg.js` | výměna dat přes Telegram: šifrování, pozvánka (QR), fronta záznamů v připnutých zprávách, balíček odkazovaný z popisu skupiny (test s falešným Telegramem: `test/fake-telegram.mjs`) |
| `src/core/changes.js`, `src/ui/history.js` | historie celého katalogu (odkaz v Nastavení ⚙): kdo, kdy a co v katalogu změnil, po dnech, s výběrem autora, druhu změny a stromu (z historie záznamů); popis změn u balíčku v Telegramu |
| `src/ui/review.js` | seznam Ke kontrole v záložce Kontrola dat: přiřazení nejistých fotek z importů ke stromům, otázky k údajům |
| `src/ui/insights.js` | záložka Poznatky: přírůstek obvodu a odhad stáří, obnova hustých oblastí, vliv nadmořské výšky, stanoviště × okolí (body v `analyza-okoli.json`), plody (počítá se živě z dat) |
| `src/core/relate.js`, `src/ui/relate.js` | Přehled a grafy → *Souvislosti*: u stromů podle filtru libovolné dva údaje z filtrů jako bodový graf, rozložení po skupinách nebo tabulka podílů, s korelací sítí souvislostí mezi číselnými údaji (korelace aspoň 0,3) a nabídkou nejsilněji souvisejících údajů |
| `src/core/volume-model.js`, `src/ui/insvol.js` | Poznatky → *Na čem závisí objem plodu?*: souvislosti objemu s ostatními údaji a model ze sezóny a nadmořské výšky, vliv obvodu (stáří) s grafem jednotlivých stromů a ověření, jestli jsou velkoplodé stromy častější mezi starými, zkoušený vždy na vynechané lokalitě; bez šířky, délky a hmotnosti, ze kterých se objem počítá |
| `src/core/fruit.js` | vlastnosti plodů vyčtené z poznámek (velikost, tvar, barva, chuť, plodnost, zrání) |
| `src/ui/edit.js`, `photos.js`, `check.js` | formulář stromu, fotky (převod na WebP v prohlížeči), kontrola dat |
| `tools/nodefs.mjs` | rozhraní složky nad `node:fs` – stejný `repo.js` běží v importu i testech |

## Syncthing – nastavení pro skupinu

1. Každý si nainstaluje Syncthing (macOS: aplikace *Syncthing*; Windows: *Syncthing Windows Setup*).
2. Jeden člověk přidá složku `katalog` (*Add Folder*) a nasdílí ji ostatním zařízením (výměna Device ID).
3. Doporučené nastavení složky:
   - *File Versioning* → **Staggered** (každé zařízení si drží starší verze souborů = záloha s historií),
   - typ složky **Send & Receive**.
4. Ideálně jedno zařízení trvale zapnuté (Raspberry Pi, NAS), aby se změny potkaly, i když nejsou všichni online zároveň.
