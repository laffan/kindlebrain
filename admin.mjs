// This script runs only on the authenticated admin page.
function manage(chats, showModels) {
  const get = (id) => document.getElementById(id);
  const element = (tag, text) => {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
  };
  function tab(models) {
    get("models").hidden = !models;
    get("library").hidden = models;
    get("history").ariaPressed = String(!models);
    get("settings").ariaPressed = String(models);
  }
  get("history").onclick = () => tab(false);
  get("settings").onclick = () => tab(true);
  tab(
    showModels ||
      (!chats.length && !document.querySelector("button[value=remove]")),
  );
  document.querySelectorAll("#models input[name=token]").forEach((input) => {
    const toggle = element("button", "Show key");
    toggle.type = "button";
    toggle.onclick = () => {
      input.type = input.type === "password" ? "text" : "password";
      toggle.textContent = input.type === "password" ? "Show key" : "Hide key";
    };
    input.parentElement.after(toggle);
  });
  document.querySelectorAll("button[value=remove]").forEach((button) => {
    button.onclick = () => confirm("Remove the saved key for this provider?");
  });
  let selected = chats[0];
  function draw() {
    const q = get("search").value.trim().toLowerCase();
    const results = chats.filter((c) =>
      [
        c.title,
        ...c.turns.flatMap((t) => [t.prompt, t.content, t.provider, t.model]),
      ].some((v) => v.toLowerCase().includes(q)),
    );
    if (!results.includes(selected)) selected = results[0];
    const list = get("list");
    list.replaceChildren();
    get("detail").hidden = !selected;
    get("empty").hidden = !!selected;
    get("empty").textContent = chats.length
      ? "No matching conversations."
      : "Saved chats will appear here after the first reply.";
    for (const chat of results) {
      const button = element("button", chat.title);
      const count = chat.turns.length;
      button.append(
        element(
          "small",
          chat.provider +
            "  ·  " +
            count +
            (count === 1 ? " reply" : " replies"),
        ),
      );
      button.ariaPressed = String(chat === selected);
      button.onclick = () => {
        selected = chat;
        draw();
      };
      list.append(button);
    }
    if (!selected) return;
    get("title").textContent = selected.title;
    const turns = get("turns");
    turns.replaceChildren();
    for (const t of selected.turns) {
      turns.append(
        element("small", "You"),
        element("blockquote", t.prompt),
        element("small", t.provider + "  /  " + t.model),
        element("p", t.content),
      );
    }
  }
  get("search").oninput = draw;
  draw();
  function download(items, name, plain = false) {
    const value = plain
      ? items[0].turns
          .map(
            (t) =>
              "You\n" +
              t.prompt +
              "\n\n" +
              t.provider +
              " (" +
              t.model +
              ")\n" +
              t.content,
          )
          .join("\n\n")
      : JSON.stringify(
          items.map(({ title, turns }) => ({ title, turns })),
          null,
          2,
        );
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([value], {
        type: plain ? "text/plain;charset=utf-8" : "application/json",
      }),
    );
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  get("all").disabled = !chats.length;
  get("all").onclick = () => download(chats, "kindlebrain.json");
  get("json").onclick = () => download([selected], "conversation.json");
  get("text").onclick = () => download([selected], "conversation.txt", true);
  get("delete").onclick = () => {
    get("target").value = selected.key;
    get("subject").textContent = selected.title;
    get("confirm").showModal();
  };
  get("cancel").onclick = () => get("confirm").close();
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
}

export function dashboard(chats, settings, models) {
  const data = JSON.stringify(chats).replaceAll("<", "\\u003c");
  return `<style>
*{box-sizing:border-box}
body{margin:0;background:#f6f6f0;color:#1a302b;font:16px/1.55 system-ui,sans-serif}
main,header{max-width:1160px;padding:0 4%;margin:auto}
header,.row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{padding-block:22px;border-bottom:1px solid #ccd4cc}
strong{font: bold 26px Georgia,serif;margin-right:auto;letter-spacing:-1px}
button,input{font:inherit;border:1px solid #cad3cc;border-radius:7px;background:white;color:inherit;padding:9px 14px}
button{cursor:pointer;font-weight:600;font-size:14px}
button:hover{border-color:#286658}
button[aria-pressed=true],button[value=save]{background:#164e41;color:white;border-color:#164e41}
button:disabled{opacity:.5}
h1,h2{font:normal 32px/1.2 Georgia,serif;margin:0 auto 0 0;overflow-wrap:anywhere}
h2{font-size:25px;margin-bottom:18px}
main{padding-block:30px}
.grid{display:grid;grid-template-columns:31% minmax(0,1fr);gap:22px;margin-top:24px}
article,fieldset,dialog{background:#fff;border:1px solid #d7ded7;border-radius:14px;padding:28px;min-width:0}
dialog{max-width:min(440px,94vw);color:inherit}
dialog::backdrop{background:#13272488}
input{width:100%}
#list{max-height:68vh;overflow:auto;margin-top:12px}
#list button{width:100%;text-align:left;padding:16px;margin-bottom:7px;overflow-wrap:anywhere}
small{display:block;font:600 12px/1.6 system-ui;letter-spacing:.04em;opacity:.8;margin-top:8px;overflow-wrap:anywhere}
#turns{margin-top:22px;border-top:1px solid #d7ded7}
#turns small{margin-top:22px;color:#175347}
#turns p,blockquote{font:19px/1.6 Georgia,serif;white-space:pre-wrap;margin:6px 0 20px;overflow-wrap:anywhere}
blockquote{background:#f2f5ef;border-radius:8px;padding:10px 16px}
#subject{overflow-wrap:anywhere}
.danger,button[value=remove]{color:#9c3328}
#delete{margin-left:auto}
fieldset{margin:24px 0}
legend{font-weight:bold}
label{display:block;margin:12px 0}
@media(max-width:690px){.grid{display:block}#list{max-height:190px}article{margin-top:14px;padding:16px}strong{width:100%}button{padding:8px 10px}}
</style>
<header><strong>Kindlebrain</strong><button id="history">Chats</button><button id="settings">Models</button><form method="post"><button name="action" value="logout">Sign out</button></form></header>
<main>
<section id="library"><div class="row"><h1>Conversations · ${chats.length}</h1><button id="all">Export all JSON</button></div>
<div class="grid"><aside><input id="search" type="search" placeholder="Search chats…" aria-label="Search chats"><div id="list"></div></aside>
<article id="empty"></article>
<article id="detail"><h2 id="title"></h2><div class="row"><button id="text">Export text</button><button id="json">Export JSON</button><button class="danger" id="delete">Delete</button></div>
<div id="turns"></div></article></div></section>
<section id="models">${settings}</section>
<dialog id="confirm"><form method="post"><h2>Delete this chat?</h2><b id="subject"></b>
<p>This removes the conversation from saved history and active sessions. You cannot undo this.</p>
<input type="hidden" id="target" name="target"><button type="button" id="cancel" autofocus>Cancel</button>
<button class="danger" name="action" value="delete">Delete chat</button></form></dialog>
</main><script>(${manage.toString()})(${data},${models})</script>`;
}
