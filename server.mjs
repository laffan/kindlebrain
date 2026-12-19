import { dashboard } from "./admin.mjs";
import { dirname, join } from "node:path";
import { createServer } from "node:http";
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";

const {
  ADMIN_PASSWORD,
  CHAT_PASSWORD,
  SECRET,
  DATA = "./keys.enc",
  LOCAL,
  BASE_PATH = "",
} = process.env;
if (
  ![ADMIN_PASSWORD, CHAT_PASSWORD, SECRET].every((x) => x?.length >= 16) ||
  ADMIN_PASSWORD === CHAT_PASSWORD ||
  !/^[a-f0-9]{64}$/i.test(SECRET)
)
  throw Error(
    "Set distinct passwords (16+ characters) and a 32-byte hex SECRET",
  );
if (BASE_PATH && !/^\/[A-Za-z0-9_-]+$/.test(BASE_PATH))
  throw Error("Use a single folder like /kindle without a trailing slash");
const key = Buffer.from(SECRET, "hex");
function load(file, fallback) {
  if (!existsSync(file)) return fallback;
  const b = readFileSync(file);
  const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]));
}
let config = load(DATA, {});
function save(file, next) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(JSON.stringify(next)), c.final()]);
  writeFileSync(file + ".tmp", Buffer.concat([iv, c.getAuthTag(), body]), {
    mode: 0o600,
  });
  renameSync(file + ".tmp", file);
}

const historyFile = join(dirname(DATA), "chats.enc");
let savedChats = load(historyFile, []);
function remember(chat) {
  const next = [
    chat,
    ...savedChats.filter((item) => item.key !== chat.key),
  ].slice(0, 20);
  persist(next);
}
function persist(next) {
  // Keep draft text, in-flight requests and errors out of durable history.
  save(historyFile, snapshot(next));
  savedChats = next;
}
function snapshot(next) {
  return next.map(({ key, title, turns }) => ({
    key,
    title,
    turns,
    provider: turns.at(-1).provider,
  }));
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
      .join("")
  );
}
function newChat(provider) {
  return { key: id(), provider, turns: [] };
}

function chat(s) {
  const current = s.chats[0];
  const tabs = `<nav><form method="post">
 <button name="action" value="new" aria-label="New chat">+</button><button name="action" value="current" class="${s.list ? "" : "active"}">Current chat</button><button name="action" value="list" class="${s.list ? "active" : ""}">Chats</button><button name="action" value="logout">Sign out</button>
 </form></nav>`;
  if (s.list)
    return (
      tabs +
      '<form method="post"><div class="index">' +
      s.chats
        .map(
          (c) =>
            `<button name="open" value="${c.key}"><small>${c === current ? "Current · " : ""}${c.turns.length} ${c.turns.length === 1 ? "reply" : "replies"}${c.pending ? " · Waiting" : ""}</small>${esc(c.title || c.draft || "New chat").slice(0, 160)}</button>`,
        )
        .join("") +
      "</div></form>"
    );

  const options = providers.filter((p) => config[p]);
  const composer = current.pending
    ? '<p>Waiting for a reply. <a href="./">Check for answer</a></p>'
    : !options.length
      ? "<p>Set up a model at /admin on your computer.</p>"
      : (current.error
          ? "<p>Request failed. Check the model, key and quota before retrying.</p>"
          : "") +
        `<form method="post"><div class="compose">
 <textarea aria-label="Message" placeholder="Write a message…" name="prompt" rows="2" maxlength="4000" required>${esc(current.draft || "")}</textarea>
 <select name="provider" aria-label="Model">${options.map((p) => `<option value="${p}" ${current.provider === p ? "selected" : ""}>${esc(config[p].model)} · ${p}</option>`).join("")}</select><button name="action" value="send">Send</button>
 </div></form>`;
  const turns = current.turns
    .map(
      (t) => `
 <section>${t.changed ? `<div class="switch"><span>${esc(t.model)}</span></div>` : ""}
 <div class="question">${esc(t.prompt)}</div>
 <small>${esc(t.provider)}</small><div class="answer">${esc(t.content)}</div>
 </section>`,
    )
    .reverse();
  const warning = current.unsaved
    ? "<p>Could not save the latest reply to disk. Check available storage and file permissions.</p>"
    : "";
  return tabs + warning + composer + turns.join("");
}

const styles = `
body{max-width:32em;margin:1em auto;padding:0 4%;font:20px/1.48 Georgia,serif;color:black;background:white;word-wrap:break-word}
input,textarea,select,button{font:inherit;border:2px solid black;background:white;color:black;padding:.45em;max-width:100%;margin:.25em 0;box-sizing:border-box;border-radius:0}
textarea,input{display:block;width:100%}
button{background:black;color:white;padding:.45em .8em;cursor:pointer}
fieldset{margin:1em 0}a{color:black}
.login{max-width:16em;margin:25% auto}
.login input{text-align:center;letter-spacing:.2em}
nav{margin-bottom:1.2em}
nav button,.index button,.compose button,select,small,h2,.exit{font: bold 17px Arial,sans-serif}
nav button{width:32%;height:50px;background:white;color:black;margin:0;padding:0}
nav button[value=new]{width:13%;font-size:26px;vertical-align:top}
nav button+button{width:38%;border-left:0;vertical-align:top}
nav button[value=list]{width:21%}
nav button[value=logout]{width:26%;margin-left:2%;border-left:2px solid}
@media(max-width:400px){nav button{font-size:14px}}
nav .active{background:black;color:white}
.question{border-left:4px solid;padding-left:.75em;font-style:italic;margin-bottom:1em;white-space:pre-wrap}
.answer{white-space:pre-wrap}
small,h2{display:block;font-size:14px;text-transform:uppercase;letter-spacing:.12em;margin:0 0 .5em}
.compose{border:2px solid;margin:1.2em 0}
textarea{border:none;border-bottom:2px solid black;margin:0;resize:none}
select,.compose button{height:48px;width:72%;border:0;margin:0;vertical-align:top}
.compose button{width:28%}
.switch{text-align:center;margin:1.6em 0 1em;background:linear-gradient(black,black) center/100% 2px no-repeat;font:bold 16px Arial,sans-serif}
.switch span{background:white;padding:0 .8em}
h2{border-bottom:3px double;padding-bottom:.6em}
section{margin:1em 0}
section+section{border-top:1px solid;padding-top:1em}
.index button{display:block;text-align:left;width:100%;border:none;border-bottom:1px solid;background:white;color:black;font:22px Georgia,serif;padding:.9em 0}
.exit{background:white;color:black;border:0;text-decoration:underline;padding:.65em 0}
`;
export const server = createServer(async (req, res) => {
  const path = req.url,
    admin = path === BASE_PATH + "/admin";
  if (BASE_PATH && path === BASE_PATH && req.method === "GET") {
    res.writeHead(302, { Location: BASE_PATH + "/" });
    return res.end();
  }
  const fail = (code) => {
    res.writeHead(code);
    res.end("Request rejected. Reload the page and try again.");
  };
  if (!admin && path !== BASE_PATH + "/") return fail(404);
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
      const {
        password,
        csrf,
        open,
        target,
        action,
        provider,
        token,
        model,
        prompt,
      } = Object.fromEntries(new URLSearchParams(body));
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
          chats: admin ? [] : savedChats.length ? [...savedChats] : [newChat()],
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
      if (admin && action === "delete") {
        const selected = savedChats.find((c) => c.key === target);
        if (!selected) return fail(404);
        persist(savedChats.filter((c) => c !== selected));
        selected.deleted = true;
        for (const session of sessions.values()) {
          if (session.admin || !session.chats.includes(selected)) continue;
          if (session.chats[0] === selected) session.csrf = id();
          session.chats = session.chats.filter((c) => c !== selected);
          if (!session.chats.length) session.chats = [newChat()];
        }
        s.note = "Conversation deleted.";
        return back();
      }
      if (!admin) {
        if (open) {
          const index = s.chats.findIndex((c) => c.key === open);
          if (index < 0) return fail(400);
          s.chats.unshift(...s.chats.splice(index, 1));
        } else if (action === "new") {
          const current = s.chats[0];
          if (current.turns.length || current.pending || current.draft) {
            s.chats.unshift(newChat(current.provider));
            s.chats.length = Math.min(20, s.chats.length);
          }
        } else if (
          action !== "current" &&
          action !== "list" &&
          action !== "send"
        )
          return fail(400);
        if (open || action !== "send") {
          s.list = !open && action === "list";
          if (s.list) {
            const local = s.chats.filter((c) => !c.turns.length);
            s.chats = [...new Set([s.chats[0], ...local, ...savedChats])].slice(
              0,
              20,
            );
          }
          s.csrf = id();
          return back();
        }
        if (s.list || s.chats[0].pending) return back();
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
        save(DATA, next);
        config = next;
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
        const c = s.chats[0];
        const previous = c.turns.at(-1);
        const changed =
          previous &&
          (provider !== previous.provider || cfg.model !== previous.model);
        s.csrf = id();
        Object.assign(c, {
          provider,
          pending: true,
          error: false,
          draft: prompt,
        });
        const messages = c.turns.slice(-5).flatMap((t) => [
          { role: "user", content: t.prompt },
          { role: "assistant", content: t.content },
        ]);
        messages.push({ role: "user", content: prompt.trim() });
        const job = answer(provider, cfg, messages)
          .then((content) => {
            if (c.deleted) return;
            c.title ||= prompt.trim().slice(0, 80);
            c.turns.push({
              provider,
              model: cfg.model,
              changed,
              prompt: prompt.trim(),
              content,
            });
            c.turns = c.turns.slice(-6);
            c.draft = "";
            try {
              remember(c);
              c.unsaved = false;
            } catch {
              c.unsaved = true;
            }
          })
          .catch(() => {
            c.error = true;
          })
          .finally(() => {
            c.pending = false;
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
      ? admin
        ? dashboard(
            snapshot(savedChats),
            settings(s.note || ""),
            Boolean(s.note && s.note.includes("settings")),
          )
        : chat(s)
      : '<form class="login" method="post"><input aria-label="Password" name="password" type="password" autocomplete="current-password" enterkeyhint="go" required></form>';
    if (s) {
      s.note = "";
      html = html.replaceAll(
        '<form method="post">',
        `<form method="post"><input type="hidden" name="csrf" value="${s.csrf}">`,
      );
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${s ? "Kindlebrain" : ""}</title><style>${admin && s ? "" : styles}</style></head><body>${html}</body></html>`,
    );
  } catch {
    fail(500);
  }
});
if (import.meta.main)
  server.listen(3000, LOCAL === "1" ? "127.0.0.1" : "0.0.0.0");
