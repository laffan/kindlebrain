import { createServer } from "node:http";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";

const {
  ADMIN_PASSWORD,
  CHAT_PASSWORD,
  SECRET,
  DATA = "./keys.enc",
  LOCAL,
} = process.env;
if (
  ![ADMIN_PASSWORD, CHAT_PASSWORD, SECRET].every((x) => x?.length >= 16) ||
  ADMIN_PASSWORD === CHAT_PASSWORD ||
  !/^[a-f0-9]{64}$/i.test(SECRET)
)
  throw Error(
    "Set distinct passwords (16+ characters) and a 32-byte hex SECRET",
  );
const key = Buffer.from(SECRET, "hex");
function load() {
  if (!existsSync(DATA)) return {};
  const b = readFileSync(DATA);
  const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]));
}
let config = load();
function save(next) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(JSON.stringify(next)), c.final()]);
  writeFileSync(DATA + ".tmp", Buffer.concat([iv, c.getAuthTag(), body]), {
    mode: 0o600,
  });
  renameSync(DATA + ".tmp", DATA);
  config = next;
}

const providers = ["OpenAI", "Anthropic"];
async function answer(provider, { model, token }, messages) {
  const claude = provider === "Anthropic";
  const response = await fetch(
    claude
      ? "https://api.anthropic.com/v1/messages"
      : "https://api.openai.com/v1/chat/completions",
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(90000),
      headers: {
        "Content-Type": "application/json",
        ...(claude
          ? { "x-api-key": token, "anthropic-version": "2023-06-01" }
          : { Authorization: "Bearer " + token }),
      },
      body: JSON.stringify({
        model,
        messages,
        ...(claude
          ? { max_tokens: 1200 }
          : { max_completion_tokens: 1800, store: false }),
      }),
    },
  );
  if (!response.ok) throw Error();
  const data = await response.json();
  const value = claude
    ? data.content
        .filter((x) => x.type === "text")
        .map((x) => x.text)
        .join("\n")
    : data.choices[0].message.content;
  if (typeof value !== "string" || !value.trim()) throw Error();
  return value;
}
const esc = (x) =>
  String(x)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const id = () => randomBytes(24).toString("hex");
const sessions = new Map();
let failures = 0;
setInterval(() => {
  failures = 0;
  for (const [k, s] of sessions) if (s.until < Date.now()) sessions.delete(k);
}, 60000).unref();

function settings(note) {
  return (
    `<h2>Model settings</h2><p>${esc(note)}</p>
  <p>Use a text model ID from your provider. Leave the key blank to keep it.</p>` +
    providers
      .map(
        (
          p,
        ) => `<fieldset><legend>${p} · ${config[p] ? "Key saved" : "No key"}</legend>
  <form method="post"><input type="hidden" name="provider" value="${p}">
  <label>Model ID<input name="model" value="${esc(config[p]?.model || "")}"></label>
  <label>API key<input name="token" type="password" autocomplete="off"></label>
  <button name="action" value="save">Save</button>
  ${config[p] ? '<button name="action" value="remove">Remove key</button>' : ""}</form></fieldset>`,
      )
      .join("") +
    `<script>document.querySelectorAll('input[type=password]').forEach(input=>{
    const toggle=document.createElement('button')
    toggle.type='button'
    toggle.textContent='Show key'
    toggle.onclick=()=>{
      input.type=input.type==='password'?'text':'password'
      toggle.textContent=input.type==='password'?'Show key':'Hide key'
    }
    input.parentElement.after(toggle)
  })</script>`
  );
}
function chat(s) {
  const options = providers.filter((p) => config[p]);
  const history = s.history
    .slice()
    .reverse()
    .map(
      (m) =>
        `<div class="turn"><b>${m.role === "user" ? "You" : esc(s.provider)}</b><div>${esc(m.content)}</div></div>`,
    );
  return (
    (s.pending
      ? '<p>Waiting for a reply. <a href="/">Check for answer</a></p>'
      : "") +
    (s.error
      ? "<p>Request failed or returned no text. Check the model, key and quota before retrying.</p>"
      : "") +
    (history.shift() || "") +
    (s.pending
      ? ""
      : !options.length
        ? "<p>Set up a model at /admin on your computer.</p>"
        : `<form method="post"><label>Message<textarea rows="3" maxlength="4000" name="prompt">${esc(s.draft || "")}</textarea></label>
    <select name="provider" aria-label="Model">${options.map((p) => `<option value="${p}" ${p === s.provider ? "selected" : ""}>${p} · ${esc(config[p].model)}</option>`).join("")}</select>
    <button name="action" value="send">Send</button></form>
    <p>Changing provider or model starts a new chat.</p>
    <form method="post"><button name="action" value="clear">New chat</button></form>`) +
    history.join("")
  );
}

export const server = createServer(async (req, res) => {
  const path = req.url,
    admin = path === "/admin";
  const fail = (code) => {
    res.writeHead(code);
    res.end("Request rejected. Reload the page and try again.");
  };
  if (!admin && path !== "/") return fail(404);
  const cookie = admin ? "kb_admin" : "kb_chat";
  const sid = (req.headers.cookie || "")
    .split(/; */)
    .find((x) => x.startsWith(cookie + "="))
    ?.slice(cookie.length + 1);
  let s = sessions.get(sid);
  if (s?.admin !== admin || s.until < Date.now()) s = null;
  const setCookie = (value) =>
    res.setHeader(
      "Set-Cookie",
      cookie +
        "=" +
        value +
        "; Path=" +
        path +
        "; HttpOnly; SameSite=Strict" +
        (LOCAL === "1" ? "" : "; Secure"),
    );
  const back = () => {
    res.writeHead(303, { Location: path });
    res.end();
  };
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" +
      (admin ? "; script-src 'unsafe-inline'" : ""),
  );
  try {
    if (req.method === "POST") {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 64000) return fail(413);
      }
      const { password, csrf, action, provider, token, model, prompt } =
        Object.fromEntries(new URLSearchParams(body));
      if (!s) {
        if (!password) return back();
        if (failures >= 20) return fail(429);
        if (password !== (admin ? ADMIN_PASSWORD : CHAT_PASSWORD)) {
          failures++;
          return fail(403);
        }
        const fresh = id();
        sessions.set(fresh, {
          admin,
          csrf: id(),
          history: [],
          until: Date.now() + (admin ? 900000 : 86400000),
        });
        setCookie(fresh);
        return back();
      }
      if (csrf !== s.csrf) return fail(403);
      if (action === "logout") {
        sessions.delete(sid);
        setCookie("");
        return back();
      }
      if (!admin && s.pending) return back();
      if (!admin && action === "clear") {
        Object.assign(s, { history: [], error: false, draft: "" });
        return back();
      }
      if (!providers.includes(provider)) return fail(400);
      if (admin) {
        const next = { ...config };
        if (action === "remove") delete next[provider];
        else {
          const value = token?.trim() || config[provider]?.token;
          if (
            !value ||
            !model?.trim() ||
            model.length > 150 ||
            /\s/.test(value)
          )
            return fail(400);
          next[provider] = { model: model.trim(), token: value };
        }
        save(next);
        s.note = provider + " settings updated.";
      } else {
        const cfg = config[provider];
        if (
          !cfg ||
          action !== "send" ||
          !prompt?.trim() ||
          prompt.length > 4000
        )
          return fail(400);
        if (provider !== s.provider || cfg.model !== s.model) s.history = [];
        Object.assign(s, {
          provider,
          model: cfg.model,
          pending: true,
          error: false,
          draft: prompt,
          csrf: id(),
        });
        const messages = [
          ...s.history.slice(-10),
          { role: "user", content: prompt.trim() },
        ];
        const job = answer(provider, cfg, messages)
          .then((content) => {
            s.history = [...messages, { role: "assistant", content }];
            s.draft = "";
          })
          .catch(() => {
            s.error = true;
          })
          .finally(() => {
            s.pending = false;
          });
        await Promise.race([
          job,
          new Promise((resolve) => setTimeout(resolve, 6000).unref()),
        ]);
      }
      return back();
    }
    if (req.method !== "GET") return fail(405);
    let html = s
      ? (admin ? settings(s.note || "") : chat(s)) +
        '<form method="post"><button name="action" value="logout">Sign out</button></form>'
      : `<form method="post"><label>${admin ? "Admin" : "Chat"} password<input name="password" type="password"></label><button>Sign in</button></form>`;
    if (s) {
      s.note = "";
      html = html.replaceAll(
        '<form method="post">',
        `<form method="post"><input type="hidden" name="csrf" value="${s.csrf}">`,
      );
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kindlebrain</title>
<style>body{max-width:36em;margin:1em auto;padding:0 4%;font:20px/1.45 Georgia,serif;color:black;background:white}h1{font-size:1.35em;border-bottom:3px double}input,textarea,select,button{font:inherit;border:2px solid black;background:white;color:black;padding:.35em;max-width:100%;margin:.25em 0;box-sizing:border-box}textarea,input{display:block;width:100%}button{background:black;color:white;padding:.35em .8em}fieldset,.turn{margin:1em 0}.turn{border-bottom:1px solid;padding-bottom:.7em}.turn div{white-space:pre-wrap;word-wrap:break-word}a{color:black}p{font-size:.88em}</style></head><body><h1>Kindlebrain</h1>${html}</body></html>`);
  } catch {
    fail(500);
  }
});
if (import.meta.main)
  server.listen(3000, LOCAL === "1" ? "127.0.0.1" : "0.0.0.0");
