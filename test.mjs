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
  const manager = client("/admin", restarted);
  await manager({ password: admin });
  const dashboard = await manager();
  assert.doesNotMatch(dashboard, /hidden-token|<script>bad/);
  const target = dashboard.match(/"key":"([a-f0-9]+)"/)[1];
  await fresh();
  await fresh({ action: "delete", target }, 400);
  await manager({ action: "delete", target, csrf: "wrong" }, 403);
  await manager({ action: "delete", target });
  assert.doesNotMatch(await fresh(), /Claude reply/);
  const { server: clean } = await import("./server.mjs?clean");
  clean.listen(0, "127.0.0.1");
  await new Promise((resolve) => clean.once("listening", resolve));
  t.after(() => clean.close());
  const afterDelete = client("/", clean);
  await afterDelete({ password: chat });
  assert.doesNotMatch(await afterDelete(), /Claude reply/);
});

test("folder redirects, login, cookie paths and isolation from site root", async (t) => {
  process.env.BASE_PATH = "/kindle";
  const { server: app } = await import("./server.mjs?folder");
  delete process.env.BASE_PATH;
  app.listen(0, "127.0.0.1");
  await new Promise((resolve) => app.once("listening", resolve));
  t.after(() => app.close());
  const url = "http://127.0.0.1:" + app.address().port;
  assert.equal((await fetch(url + "/")).status, 404);
  assert.equal(
    (await fetch(url + "/kindle", { redirect: "manual" })).headers.get(
      "location",
    ),
    "/kindle/",
  );
  for (const [path, password] of [
    ["/kindle/", chat],
    ["/kindle/admin", admin],
  ]) {
    const r = await fetch(url + path, {
      method: "POST",
      body: new URLSearchParams({ password }),
      redirect: "manual",
    });
    assert.equal(r.headers.get("location"), path);
    const cookie = r.headers.get("set-cookie");
    assert.ok(cookie.includes("Path=" + path + ";"));
    const page = await fetch(url + path, {
      headers: { cookie: cookie.split(";")[0] },
    });
    assert.match(
      await page.text(),
      password === chat ? /Current chat/ : /Model settings/,
    );
  }
});
