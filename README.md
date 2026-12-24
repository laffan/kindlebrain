# Kindlebrain

Personal, text-only chat for a Kindle Paperwhite. The droplet calls OpenAI Chat Completions or Anthropic Messages. Only the admin dashboard uses JavaScript.

## Install on a DigitalOcean droplet

Use Ubuntu with Python 3.9+, Git and [Docker Engine and Compose v2](https://docs.docker.com/engine/install/ubuntu/). For a shared droplet use Docker Engine 28+ for loopback port isolation. Keep port 3000 closed publicly. Allow HTTPS and restrict SSH to trusted addresses.

### Existing host web server and a folder

Example URL **https://dev.example.com/kindle/**. If the hostname already points directly to this droplet, Porkbun needs no change. Otherwise in Porkbun DNS add an A record with host `dev` and the droplet's public IPv4. The script assumes one direct IPv4, without AAAA or CDN records. DNS only selects the host. The web server routes the folder. Only share a hostname with trusted apps. Scripts on the same origin can access signed-in pages, including admin. Use a dedicated hostname if testing untrusted code.

Replace the sample hostname and IP. The first run checks DNS, Docker, Compose and local TCP bind availability without installing. The second generates private settings and starts only the app on loopback. It leaves existing web servers, firewalls and DNS untouched.

```sh
git clone https://github.com/laffan/kindlebrain.git
cd kindlebrain
sudo python3 setup.py dev.example.com 192.0.2.10 --folder /kindle
sudo python3 setup.py dev.example.com 192.0.2.10 --folder /kindle --install
```

For host Nginx add these locations inside the existing HTTPS server block. Preserve the prefix by omitting a trailing slash on the upstream. Validate with `sudo nginx -t` before reloading Nginx.

```nginx
location = /kindle { return 302 /kindle/; }
location ^~ /kindle/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

For host Caddy use `reverse_proxy /kindle/* 127.0.0.1:3000` inside the existing site block. Open **https://dev.example.com/kindle/** and **https://dev.example.com/kindle/admin** from another network to verify public routing and TLS. Local checks cannot confirm external firewall rules. A containerized proxy needs its own network configuration.

### Dedicated hostname with free ports

In a fresh checkout omit `--folder /kindle` from both commands and use your dedicated hostname. This checks local ports 80 and 443 and starts bundled Caddy for automatic HTTPS. Allow inbound TCP 80 and 443. Use `--behind-proxy` instead for root hosting behind your own HTTPS server. The script refuses to replace existing settings or stored chats. For an installed app use `sudo docker compose ps` and `sudo docker compose up -d` from the project directory.

### First login

Adjust the example URLs below to include your chosen folder.

Read the passwords privately from .env. Keep that file secure and back up SECRET separately. Losing it prevents recovery of saved keys. Never regenerate it over an existing installation. For bundled Caddy, check `sudo docker compose logs proxy` if HTTPS fails.

1. On a computer open **https://chat.example.com/admin** with ADMIN_PASSWORD and press Enter. Save a key and exact text model ID for one or both providers. Choose a model available to your account from [OpenAI](https://platform.openai.com/docs/models) (Chat Completions compatible) or [Anthropic](https://platform.claude.com/docs/en/about-claude/models/overview) (Messages compatible). API billing is separate from consumer subscriptions. Set spending alerts or limits. Sign out.
2. On the Kindle connect to Wi-Fi, enable cookies, open **https://chat.example.com/** and enter CHAT_PASSWORD. Press Enter or Go to sign in. Select a model and send a short message. For slow replies tap **Check for answer**. Refreshing the resulting GET page does not send another prompt. Requests time out after 90 seconds. A failed request may still incur charges.
3. Ask a follow-up, then tap **+** for a new conversation or **Chats** to reopen one. Switching models keeps your chat. The new provider receives up to five previous exchanges. A divider marks the change. Only the latest six exchanges appear, newest first.

## Managing chats

Open the admin page in a modern browser and choose **Chats**. Search across saved questions, replies, titles, models and providers. Select a conversation to read its retained exchanges in chronological order. Refresh to pick up changes from another device.

- **Export text** and **Export JSON** download the selected chat. **Export all JSON** includes every retained chat, even when search is active. Downloads are unencrypted. Keep them private.
- **Delete** asks for confirmation before removing a conversation from the shared file and active server sessions. Refresh any open pages to clear their displayed copies. This does not erase prior downloads, backups or provider records.
- **Models** opens the provider settings. Stored API keys are never sent to the browser.

For an existing deployment, run `git pull --ff-only` and `sudo docker compose up -d --force-recreate app` in the checkout to include the dashboard module. This ends active sessions and keeps saved data.

## Next

The **Next** tab shows your [What Next](https://github.com/laffan/what-next) lists. The sidebar holds Inbox, Today, Upcoming, Anytime, Someday, then projects grouped by area. Tap one to see its open to-dos. Add a to-do at the top of any list except Upcoming. Tap the square to complete a to-do. Tap its title to edit the title, notes, when or deadline.

On the What Next server create a token with `sudo whatnext token Kindlebrain read,add,edit`. Add `WHATNEXT_URL` (such as `https://todo.example.com`) and `WHATNEXT_TOKEN` to `.env`, then run `sudo docker compose up -d --force-recreate app`. The droplet calls the What Next API. The token never reaches the Kindle. Without both settings the tab explains what to add. A token without `edit` can list and add but not edit or complete.

## Browser considerations

[Earlier browser reports](https://blog.the-ebook-reader.com/2020/01/24/why-does-the-web-browser-still-suck-on-kindles/) describe crashes and incomplete pages. [Testing during the 5.16.4 rollout](https://blog.the-ebook-reader.com/2023/11/07/new-improved-web-browser-now-available-on-some-kindles/) found different browser versions and a limited-memory warning. JavaScript behavior varies. The chat uses native HTML forms, plain links, full page loads and high contrast text. No scripts, streaming, custom fonts or external assets are needed. If HTTPS fails, check the clock and update firmware. Keep HTTPS enabled. Older devices may lack compatible TLS or certificates.

## Operations

Single process, single trusted household. Everyone with the chat password shares one history. After each successful reply, the app saves the 20 most recently answered chats (up to six exchanges each) in `data/chats.enc` using AES-256-GCM. This uses the existing data directory and SECRET. No database or new setup is needed. Back up the data directory and keep SECRET separately. Older entries beyond these limits are discarded. Empty chats, drafts and pending requests are not written to disk. Sign-out, expiry (24 hours for chat, 15 minutes for admin) and restart end sessions but retain saved chats. To clear all history, stop the app and remove only the chat history file before restarting. Chats held in memory by an earlier app version cannot be recovered after upgrade.

Restart after password changes with `sudo docker compose up -d --force-recreate`. Twenty failed logins lock new logins until the next minute window. Keys are encrypted with AES-256-GCM under data/. Anyone with droplet access to both the file and SECRET can recover them. Removing a key locally does not revoke it at the provider. Prompts and replies are subject to the provider's data policies.

Run `node --test test.mjs` on Node 24. Tests simulate both APIs without sending data or spending credits. For local development only, export the three secrets and run `LOCAL=1 node server.mjs` at http://127.0.0.1:3000 (disables Secure cookies).
