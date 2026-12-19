# Kindlebrain

Personal, text-only chat for a Kindle Paperwhite. The droplet calls OpenAI Chat Completions or Anthropic Messages. Only the admin page uses JavaScript (to reveal a newly typed key).

## Install on a DigitalOcean droplet

Use a fresh Ubuntu droplet with [Docker Engine and Compose v2](https://docs.docker.com/engine/install/ubuntu/), Git and OpenSSL. Point a DNS A record at the droplet. Allow inbound TCP 80 and 443 for Caddy and restrict SSH to trusted addresses. Leave port 3000 closed. Replace the hostname below. Run once in a fresh checkout.

```sh
git clone https://github.com/laffan/kindlebrain.git
cd kindlebrain
sudo install -d -m 700 -o 1000 -g 1000 data
umask 077
(
  set -C
  {
    echo DOMAIN=chat.example.com
    echo ADMIN_PASSWORD=$(openssl rand -hex 20)
    echo CHAT_PASSWORD=$(openssl rand -hex 10)
    echo SECRET=$(openssl rand -hex 32)
  } > .env
)
sudo docker compose up -d
sudo docker compose ps
```

Read the passwords privately from .env. Keep that file secure and back up SECRET separately. Losing it prevents recovery of saved keys. Never regenerate it over an existing installation. Caddy obtains an HTTPS certificate automatically. Check `sudo docker compose logs proxy` if HTTPS fails.

1. On a computer open **https://chat.example.com/admin** with ADMIN_PASSWORD and press Enter. Save a key and exact text model ID for one or both providers. Choose a model available to your account from [OpenAI](https://platform.openai.com/docs/models) (Chat Completions compatible) or [Anthropic](https://platform.claude.com/docs/en/about-claude/models/overview) (Messages compatible). API billing is separate from consumer subscriptions. Set spending alerts or limits. Sign out.
2. On the Kindle connect to Wi-Fi, enable cookies, open **https://chat.example.com/** and enter CHAT_PASSWORD. Press Enter or Go to sign in. Select a model and send a short message. For slow replies tap **Check for answer**. Refreshing the resulting GET page does not send another prompt. Requests time out after 90 seconds. A failed request may still incur charges.
3. Ask a follow-up, then tap **+** for a new conversation or **Chats** to reopen one. Switching models keeps your chat. The new provider receives up to five previous exchanges. A divider marks the change. Only the latest six exchanges appear, newest first.

## Browser considerations

[Earlier browser reports](https://blog.the-ebook-reader.com/2020/01/24/why-does-the-web-browser-still-suck-on-kindles/) describe crashes and incomplete pages. [Testing during the 5.16.4 rollout](https://blog.the-ebook-reader.com/2023/11/07/new-improved-web-browser-now-available-on-some-kindles/) found different browser versions and a limited-memory warning. JavaScript behavior varies. The chat uses native HTML forms, plain links, full page loads and high contrast text. No scripts, streaming, custom fonts or external assets are needed. If HTTPS fails, check the clock and update firmware. Keep HTTPS enabled. Older devices may lack compatible TLS or certificates.

## Operations

Single process, single trusted household. Everyone with the chat password shares one history. After each successful reply, the app saves the 20 most recently answered chats (up to six exchanges each) in `data/chats.enc` using AES-256-GCM. This uses the existing data directory and SECRET. No database or new setup is needed. Back up the data directory and keep SECRET separately. Older entries beyond these limits are discarded. Empty chats, drafts and pending requests are not written to disk. Sign-out, expiry (24 hours for chat, 15 minutes for admin) and restart end sessions but retain saved chats. To clear all history, stop the app and remove only the chat history file before restarting. Chats held in memory by an earlier app version cannot be recovered after upgrade.

Restart after password changes with `sudo docker compose up -d --force-recreate`. Twenty failed logins lock new logins until the next minute window. Keys are encrypted with AES-256-GCM under data/. Anyone with droplet access to both the file and SECRET can recover them. Removing a key locally does not revoke it at the provider. Prompts and replies are subject to the provider's data policies.

Run `node --test test.mjs` on Node 24. Tests simulate both APIs without sending data or spending credits. For local development only, export the three secrets and run `LOCAL=1 node server.mjs` at http://127.0.0.1:3000 (disables Secure cookies).
