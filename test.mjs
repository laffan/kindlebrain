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

test("Next tab lists, adds, edits and completes What Next to-dos", async (t) => {
  Object.assign(process.env, {
    WHATNEXT_URL: "https://todo.example.com/",
    WHATNEXT_TOKEN: "todo-token",
  });
  const { server: app } = await import("./server.mjs?next");
  delete process.env.WHATNEXT_URL;
  delete process.env.WHATNEXT_TOKEN;
  app.listen(0, "127.0.0.1");
  await new Promise((resolve) => app.once("listening", resolve));
  t.after(() => app.close());
  const url = "http://127.0.0.1:" + app.address().port + "/";
  const http = fetch;
  const calls = [];
  const todo = {
    id: "t-1",
    type: "todo",
    title: "<b>Call</b>",
    notes: "",
    when: "today",
    deadline: null,
  };
  t.mock.method(globalThis, "fetch", async (to, opts) => {
    calls.push([to, opts.method, opts.headers, opts.body]);
    if (to.endsWith("/overview"))
      return Response.json({
        counts: { inbox: 0, today: 1, upcoming: 0, anytime: 0, someday: 0 },
        areas: [{ id: "a-1", title: "Home" }],
        projects: [{ id: "p-1", title: "Garden", area: "Home", open_todos: 2 }],
      });
    if (to.includes("/items/")) return Response.json(todo);
    if (opts.method === "PATCH" && JSON.parse(opts.body).deadline === "soon")
      return Response.json(
        { error: { message: "The deadline must be a date." } },
        { status: 400 },
      );
    return Response.json({ items: [todo] });
  });
  let cookie = "",
    csrf = "";
  const page = async (data, status = data ? 303 : 200) => {
    const r = await http(url, {
      method: data ? "POST" : "GET",
      redirect: "manual",
      headers: { cookie },
      body: data ? new URLSearchParams({ csrf, ...data }) : undefined,
    });
    assert.equal(r.status, status);
    cookie = r.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const html = await r.text();
    csrf = html.match(/name="csrf" value="([^"]+)/)?.[1] || csrf;
    assert.doesNotMatch(html, /<script|todo-token/i);
    return html;
  };
  await page({ password: chat });
  await page();
  await page({ action: "next" });
  const list = await page();
  assert.match(list, /value="next" class="active"/);
  assert.match(list, /value="a:a-1"[^]*Garden <small>2<\/small>/);
  assert.match(list, /&lt;b&gt;Call&lt;\/b&gt;/);
  assert.equal(calls[1][0], "https://todo.example.com/api/v1/lists/today");
  assert.equal(calls[1][2].Authorization, "Bearer todo-token");
  await page({ place: "../admin" }, 400);
  await page({ place: "p:p-1" });
  assert.match(await page(), /<h2>Garden<\/h2>/);
  assert.equal(calls.at(-1)[0].split("v1")[1], "/todos?project=p-1");
  await page({ action: "add", title: "Water roses" });
  assert.deepEqual(JSON.parse(calls.at(-1)[3]), {
    title: "Water roses",
    project: "p-1",
  });
  await page();
  await page({ item: "t-1" });
  assert.match(await page(), /Edit to-do[^]*value="today"/);
  const edit = { title: "Call", notes: "Ask", when: "today", deadline: "" };
  await page({ action: "update", ...edit, deadline: "soon" });
  assert.match(await page(), /The deadline must be a date\.[^]*Edit to-do/);
  await page({ action: "update", ...edit });
  assert.deepEqual(JSON.parse(calls.at(-1)[3]), {
    title: "Call",
    notes: "Ask",
    deadline: null,
  });
  assert.match(calls.at(-1)[0], /\/todos\/t-1$/);
  assert.doesNotMatch(await page(), /Edit to-do/);
  await page({ done: "t-1" });
  assert.match(calls.at(-1)[0], /\/todos\/t-1\/complete$/);
  await page();
  await page({ action: "current" });
  assert.match(await page(), /Write a message/);
});
