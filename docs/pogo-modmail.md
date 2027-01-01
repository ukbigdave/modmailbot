# PoGo log server setup

Use one SSH session as David. Run each block separately and check its result before continuing. This rollout covers ModMailPoGo on 8890. Use an existing test thread with a harmless local attachment for account checks.

### 1. Check the live process and checkout

**david@**
```bash
cd /srv/bots/ModMailPoGo
bpm2 list
sudo ss -ltnp '( sport = :80 or sport = :443 or sport = :8890 )'
sudo -Hu botuser git status --short --branch
sudo -Hu botuser find /srv/bots -type f -path '*/config/settings.json' -print
```

Identify the PoGo PM2 name or numeric ID and the support-bot settings path. In the PoGo Discord server, use support-bot's `/settings view` to check the server ID and the Staff and Admin groups. If another service owns 80 or 443, resolve that before installing Caddy. If the checkout has local tracked edits, preserve them before switching branches.

**david@**
```bash
read -rp 'PoGo PM2 name or ID: ' pogo_pm2
pogo_pid=$(bpm2 pid "$pogo_pm2")
sudo readlink -f "/proc/$pogo_pid/cwd"
```

Check the result is `/srv/bots/ModMailPoGo`. The instructions assume PM2 starts the existing bot from this directory and the domain points to this VPS.

### 2. Register DNS and the OAuth callback

In Cloudflare DNS for `trainerhq.cc`, add an **A** record named **pogo** with the VPS public IPv4 address. Choose **DNS only** and **Auto** TTL. Add an AAAA record only if the VPS accepts public IPv6 on 80 and 443. In the existing TrainerHQ Discord application's OAuth2 settings, add this exact redirect and save changes. Retain the website's existing redirects.

```text
https://pogo.trainerhq.cc/oauth/discord/callback
```

**david@**
```bash
getent ahosts pogo.trainerhq.cc
```

Check the returned addresses are the ones intended for this server.

### 3. Install Caddy and allow HTTPS

**david@**
```bash
sudo apt-get update && sudo apt-get install -y caddy
```

**david@**
```bash
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw status
```

If a Vultr firewall group is attached, permit inbound TCP 80 and 443 there as well. Stage the Caddy site in a separate file until the local auth check passes.

**david@**
```bash
sudo install -d -m 755 /etc/caddy/sites
sudo tee /etc/caddy/sites/pogo-modmail.caddy >/dev/null <<'CADDY'
pogo.trainerhq.cc {
    reverse_proxy 127.0.0.1:8890
}
CADDY
```

### 4. Install the PoGo production branch

**david@**
```bash
cd /srv/bots/ModMailPoGo &&
sudo -Hu botuser git fetch origin refs/heads/production/pogo:refs/remotes/origin/production/pogo &&
sudo -Hu botuser git merge-base --is-ancestor HEAD origin/production/pogo &&
sudo -Hu botuser git switch production/pogo &&
sudo -Hu botuser git merge --ff-only origin/production/pogo &&
sudo -Hu botuser npm ci --omit=dev --no-audit --no-fund
```

Run this only in a deployment window with the botuser Node environment available. The ancestry check stops the block if the production branch is missing any commits from the live checkout. Leave the local snippets.csv in place.

### 5. Configure the PoGo instance privately

This block adds the settings to modmail's local `.env` file. The existing config loader reads it at startup. It prompts privately for the Discord client secret and generates the signing secret on the VPS. The public client ID is on the TrainerHQ application's General Information page. Input the PoGo guild ID from `/settings view`. Use the absolute path of support-bot's settings file from step 1.

**david@**
```bash
cd /srv/bots/ModMailPoGo
sudo -Hu botuser python3 - <<'PY'
import getpass, json, os, pathlib, re, secrets, tempfile
from subprocess import run

def prompt(label):
    with open("/dev/tty", "w") as out:
        print(label + ": ", end="", file=out, flush=True)
    with open("/dev/tty") as inp:
        return inp.readline().strip()

config = pathlib.Path(".env")
if config.is_symlink() or run(["git", "ls-files", "--error-unmatch", ".env"], capture_output=True).returncode == 0:
    raise SystemExit("Review the existing .env file before proceeding.")
old = config.read_text() if config.exists() else ""
if re.search(r"^\s*(?:export\s+)?MM_(?:HOST|PORT|URL|LOG_LOGIN[^=]*)\s*=", old, re.M):
    raise SystemExit("Existing web settings in .env need review before proceeding.")
client = prompt("Discord application client ID")
guild = prompt("PoGo guild ID")
settings = pathlib.Path(prompt("Absolute path to support-bot config/settings.json"))
if not all(re.fullmatch(r"[0-9]{17,20}", value) for value in (client, guild)):
    raise SystemExit("Check the client and guild IDs.")
if not settings.is_absolute() or not re.fullmatch(r"[\w./-]+", str(settings)):
    raise SystemExit("Use the absolute settings.json path under /srv/bots.")
data = json.loads(settings.read_text())
roles = data.get("guilds", {}).get(guild, {}).get("roles", {})
if data.get("version") != 1 or not all(isinstance(roles.get(k), list) for k in ("staff", "admin")) or not (roles["staff"] or roles["admin"]):
    raise SystemExit("Check PoGo Staff and Admin in /settings view before proceeding.")
secret = getpass.getpass("Discord OAuth client secret (hidden): ")
if not re.fullmatch(r"[a-zA-Z0-9_-]+", secret):
    raise SystemExit("Check the Discord client secret.")
values = {
    "MM_HOST": "127.0.0.1", "MM_PORT": "8890", "MM_URL": "https://pogo.trainerhq.cc",
    "MM_LOG_LOGIN__CLIENT_ID": client, "MM_LOG_LOGIN__CLIENT_SECRET": secret,
    "MM_LOG_LOGIN__SESSION_SECRET": secrets.token_hex(32), "MM_LOG_LOGIN__GUILD_ID": guild,
    "MM_LOG_LOGIN__SETTINGS_FILE": str(settings), "MM_LOG_LOGIN__LOG_PATH": "pogo-modmail",
}
with tempfile.NamedTemporaryFile("w", dir=".", prefix=".env.", delete=False) as f:
    f.write(old + "\n" + "".join(f"{k}={v}\n" for k, v in values.items()))
os.replace(f.name, config)
PY
```

### 6. Restart just PoGo and verify its listener

**david@**
```bash
bpm2 restart "$pogo_pm2"
```

**david@**
```bash
bpm2 list
sudo ss -ltnp '( sport = :8890 )'
curl -sS -o /dev/null -w 'Log %{http_code}\n' http://127.0.0.1:8890/pogo-modmail/login-check
curl -sS -o /dev/null -w 'Attachment %{http_code}\n' http://127.0.0.1:8890/attachments/1/login-check.txt
```

Continue once PoGo stays online, its only listener on 8890 is `127.0.0.1:8890`, and **both checks return 302**. If a check fails, leave the Caddy site staged and inspect the PoGo startup status. Old public IP-and-port links stop reaching PoGo as soon as the loopback bind takes effect.

**david@**
```bash
bpm2 save
```

### 7. Activate Caddy

If Caddy already serves other sites, check that this hostname and file are not already included by an existing wildcard import. On a standard Ubuntu package installation, add the staged import once, validate and reload.

**david@**
```bash
sudo cp -a /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.before-pogo.$(date +%s)"
sudo grep -Fxq 'import /etc/caddy/sites/pogo-modmail.caddy' /etc/caddy/Caddyfile ||
  printf '\nimport /etc/caddy/sites/pogo-modmail.caddy\n' | sudo tee -a /etc/caddy/Caddyfile >/dev/null
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

**david@**
```bash
curl -sS -o /dev/null -w 'HTTPS log %{http_code}\n' https://pogo.trainerhq.cc/pogo-modmail/login-check
```

Look for **302** with a valid certificate. Allow time for Caddy's initial certificate issuance.

### 8. Check real Discord accounts before closing the port

1. Use `!logs` for the test thread. Open its new HTTPS link in a fresh browser session. Sign in as PoGo Staff or Admin. Check that the original thread opens and that its local test attachment downloads.
2. In a separate private browser session, use an account outside both groups. Check the same log and direct attachment URL. Both should show **403 Forbidden**.
3. Using a test member whose only qualifying role can safely be removed, open the log, remove that role in Discord and refresh the page in the same session. Check for **403** and restore the test role. A fresh request is needed to test revocation.
4. Open the same thread on the HTTPS host under `/logs/<thread-id>` and check that it also requires sign-in in a fresh browser.

### 9. Close PoGo's public firewall rule

Only after confirming the account checks, inspect the rules. The deletion below assumes the stated `ALLOW 8890/tcp` rule. If the rule differs, identify the matching PoGo rule first.

**david@**
```bash
sudo ufw status numbered
```

**david@**
```bash
sudo ufw delete allow 8890/tcp && sudo ufw status
```

From a device off the VPS, confirm the old PoGo IP-and-port URL fails and the new HTTPS link still works. Port 8895 belongs to the deferred rollout.
