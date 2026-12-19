import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
const DATA = mkdtempSync("/tmp/kb-") + "/keys";
const admin = "a".repeat(20),
  chat = "b".repeat(20);
Object.assign(process.env, {
  DATA,
  SECRET: "ca".repeat(32),
  ADMIN_PASSWORD: admin,
  CHAT_PASSWORD: chat,
});
const { server } = await import("./server.mjs");
test("login, encrypted settings and script-free multi-turn chat", async (t) => {
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const http = fetch;
  let calls = [];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    calls.push([url, opts.headers, JSON.parse(opts.body)]);
    return Response.json(
      url.includes("anthropic")
        ? { content: [{ type: "text", text: "Claude reply" }] }
        : { choices: [{ message: { content: "<script>bad</script>" } }] },
    );
  });
  function client(path, instance = server) {
    let cookie = "",
      csrf = "";
    return async (data, status = data ? 303 : 200) => {
      const r = await http(
        "http://127.0.0.1:" + instance.address().port + path,
        {
          method: data ? "POST" : "GET",
          redirect: "manual",
          headers: { cookie },
          body: data ? new URLSearchParams({ csrf, ...data }) : undefined,
        },
      );
      assert.equal(r.status, status);
      cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie;
      const html = await r.text();
      csrf = html.match(/name="csrf" value="([^"]+)/)?.[1] || csrf;
      if (path === "/") assert.doesNotMatch(html, /<script/i);
      return html;
    };
  }
  const a = client("/admin"),
    c = client("/");
  await a({ password: chat }, 403);
  await a({ password: admin });
  await a();
  await a({ action: "remove", provider: "OpenAI", csrf: "wrong" }, 403);
  for (const provider of ["OpenAI", "Anthropic"]) {
    await a({ provider, model: "demo", token: "hidden-token", action: "save" });
    assert.doesNotMatch(await a(), /hidden-token/);
  }
  assert.ok(!readFileSync(DATA).includes("hidden-token"));
  await c({ password: chat });
  await c();
  const msg = { action: "send", provider: "OpenAI", prompt: "Hello" };
  await c(msg);
  assert.match(await c(), /&lt;script&gt;/);
  await c(msg);
  await c();
  assert.equal(calls[1][2].messages.length, 3);
  assert.equal(calls[0][1].Authorization, "Bearer hidden-token");
  await c({ ...msg, provider: "Anthropic" });
  assert.match(await c(), /Claude reply/);
  assert.equal(calls[2][2].messages.length, 5);
  assert.equal(calls[2][1]["x-api-key"], "hidden-token");
  const switched = await c();
  assert.match(switched, /class="switch"/);
  assert.match(
    switched,
    /<textarea[^]*<section>[^]*Claude reply[^]*&lt;script&gt;/,
  );
  await c({ action: "new" });
  assert.doesNotMatch(await c(), /Claude reply/);
  await c({ action: "list" });
  const list = await c();
  assert.match(list, /Hello/);
  await c({ open: [...list.matchAll(/name="open" value="([^"]+)"/g)][1][1] });
  assert.match(await c(), /Claude reply/);

  assert.ok(
    !readFileSync(DATA.replace(/keys$/, "chats.enc")).includes("Claude reply"),
  );
  await c({ action: "logout" });
  assert.doesNotMatch(await c(), /Claude reply/);
  await c({ password: chat });
  assert.match(await c(), /Claude reply/);
  const { server: restarted } = await import("./server.mjs?restart");
  restarted.listen(0, "127.0.0.1");
  await new Promise((resolve) => restarted.once("listening", resolve));
  t.after(() => restarted.close());
  const fresh = client("/", restarted);
  assert.doesNotMatch(await fresh(), /Claude reply/);
  await fresh({ password: chat });
  assert.match(await fresh(), /Claude reply/);
  await fresh(msg);
  assert.equal(calls.at(-1)[2].messages.length, 7);
});
