// Falešný Telegram Bot API pro testy – jen metody, které aplikace používá, se stejným chováním:
// getChat vrací nejnovější připnutou zprávu (podle data odeslání) a popis skupiny, bot nevidí vlastní zprávy.
export function fakeTelegram({ token = "123456:TESTtokenTESTtokenTESTtoken", chatId = -1001234567890, title = "Oskeruše terén", rights = true } = {}) {
  const botId = +token.split(":")[0];
  const S = { msgs: new Map(), pins: [], desc: "", files: new Map(), next: 100, calls: [], updates: [] };
  S.updates.push({ update_id: 1, my_chat_member: { chat: { id: chatId, title, type: "supergroup" }, new_chat_member: { status: "administrator" } } });
  const ok = result => ({ status: 200, json: { ok: true, result } });
  const err = (code, description) => ({ status: code, json: { ok: false, error_code: code, description } });
  const chatObj = () => ({ id: chatId, title, type: "supergroup", description: S.desc || undefined,
    pinned_message: S.pins.length ? S.msgs.get([...S.pins].sort((a, b) => S.msgs.get(b).date - S.msgs.get(a).date || b - a)[0]) : undefined });
  async function handle(method, f) {
    S.calls.push(method);
    const needChat = !["getMe", "getUpdates", "getFile"].includes(method);
    if (needChat && String(f.chat_id) !== String(chatId)) return err(400, "Bad Request: chat not found");
    switch (method) {
      case "getMe": return ok({ id: botId, is_bot: true, first_name: "Oskeruše", username: "osk_test_bot" });
      case "getUpdates": return ok(S.updates);
      case "getChat": return ok(chatObj());
      case "getChatMember": return ok(rights ? { status: "administrator", can_pin_messages: true, can_change_info: true, can_delete_messages: true } : { status: "member" });
      case "sendDocument": {
        const doc = f.document, id = S.next++, fid = "FILE" + id + "x" + Math.random().toString(36).slice(2, 10);
        S.files.set(fid, new Uint8Array(await doc.arrayBuffer()));
        const m = { message_id: id, date: Math.floor(Date.now() / 1000) + id / 1000, chat: { id: chatId }, from: { id: botId, is_bot: true },
          caption: f.caption, document: { file_id: fid, file_name: doc.name, file_size: doc.size } };
        S.msgs.set(id, m); return ok(m);
      }
      case "pinChatMessage": if (!rights) return err(400, "Bad Request: not enough rights to manage pinned messages in the chat");
        if (!S.msgs.has(+f.message_id)) return err(400, "Bad Request: message to pin not found");
        if (!S.pins.includes(+f.message_id)) S.pins.push(+f.message_id); return ok(true);
      case "unpinChatMessage": S.pins = S.pins.filter(x => x !== +f.message_id); return ok(true);
      case "setChatDescription": if (!rights) return err(400, "Bad Request: not enough rights to change chat description");
        if (f.description.length > 255) return err(400, "Bad Request: chat description is too long"); S.desc = f.description; return ok(true);
      case "deleteMessage": S.msgs.delete(+f.message_id); S.pins = S.pins.filter(x => x !== +f.message_id); return ok(true);
      case "getFile": return S.files.has(f.file_id) ? ok({ file_id: f.file_id, file_path: "documents/" + f.file_id }) : err(400, "Bad Request: invalid file_id");
    }
    return err(404, "Not Found");
  }
  // fetch(url, init) jako v prohlížeči; vrací Response
  async function fakeFetch(url, init = {}) {
    const u = new URL(url);
    let m = /^\/file\/bot([^/]+)\/documents\/(.+)$/.exec(u.pathname);
    if (m && u.hostname === "api.telegram.org") throw new TypeError("Failed to fetch"); // skutečný Telegram nepošle CORS hlavičku – jen přes proxy
    if (m) { if (m[1] !== token || !S.files.has(m[2])) return new Response("", { status: 404 }); return new Response(S.files.get(m[2])); }
    m = /^\/bot([^/]+)\/(\w+)$/.exec(u.pathname);
    if (!m) return new Response("", { status: 404 });
    if (m[1] !== token) return Response.json({ ok: false, error_code: 401, description: "Unauthorized" }, { status: 401 });
    if (init.body instanceof FormData && init.body.keys().next().done) return new Response("", { status: 400 }); // jako skutečný Telegram
    const f = Object.fromEntries(u.searchParams);
    if (init.body instanceof FormData) for (const [k, v] of init.body) f[k] = v;
    const r = await handle(m[2], f);
    return Response.json(r.json, { status: r.status });
  }
  return { S, token, chatId, title, botId, fetch: fakeFetch, humanPin(text) { const id = S.next++; S.msgs.set(id, { message_id: id, date: Date.now() / 1000 + id / 1000, from: { id: 42, is_bot: false }, text }); S.pins.push(id); return id; } };
}
