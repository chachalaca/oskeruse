// Cloudflare Worker: stahování souborů z Telegramu pro prohlížeč.
// Telegram u souborů (api.telegram.org/file/…) neposílá hlavičku Access-Control-Allow-Origin, takže je stránka
// v prohlížeči nemůže přečíst. Tahle proxy soubor stáhne a předá dál i s hlavičkou. Nic neukládá, soubory jsou
// šifrované (vidí jen šifrovaná data). Odpovídá jen na stahování souborů jednoho bota – BOT_ID nahraďte číslem
// před dvojtečkou v tokenu bota. Nasazení: dash.cloudflare.com → Workers & Pages → Create → Worker → Edit code.
const BOT_ID = "BOT_ID";
export default {
  async fetch(req) {
    const cors = { "Access-Control-Allow-Origin": "*" };
    const path = new URL(req.url).pathname;
    if (req.method !== "GET" || !new RegExp(`^/file/bot${BOT_ID}:[\\w-]+/[\\w./-]+$`).test(path))
      return new Response("Not found", { status: 404, headers: cors });
    const r = await fetch("https://api.telegram.org" + path);
    return new Response(r.body, { status: r.status, headers: { ...cors, "Content-Type": "application/octet-stream", "Cache-Control": "no-store" } });
  },
};
