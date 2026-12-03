# Deploying the private pilot

This guide puts MoveMirror on one small VPS for about 10 invited testers. One Node process serves the built client and the API. Stockfish runs inside the same container. Caddy sits in front and handles HTTPS.

## 1. Create the server

1. In Hetzner Cloud, create a **CX22** server (2 vCPU, 4 GB RAM) with **Ubuntu 24.04**, and add your SSH key.
2. Log in with `ssh root@<server-ip>`, then install Docker:

   ```bash
   curl -fsSL https://get.docker.com | sh
   ```

3. Allow only SSH, HTTP and HTTPS:

   ```bash
   ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable
   ```

## 2. Point the domain

Create an `A` record (and `AAAA` if you use IPv6) for your pilot host name, for example `pilot.example.com`, pointing at the server IP. Caddy needs it to resolve before it can get a certificate.

## 3. Configure and start

```bash
git clone <your repo url> /opt/move-mirror
cd /opt/move-mirror
cp .env.example .env
openssl rand -base64 48          # paste the output into SESSION_SECRET
nano .env                        # set DOMAIN, SESSION_SECRET and ANTHROPIC_API_KEY
mkdir -p data && chown -R 1000:1000 data    # the container runs as the unprivileged "node" user (uid 1000)
docker compose up -d --build
docker compose logs -f app       # "Stockfish ready" and "MoveMirror (pilot)" should appear
```

Check `https://<DOMAIN>/health`. It should return `{"ok":true,"mode":"pilot","engineAvailable":true,...}`.

Optional: load the Lichess puzzle bank on the server (see [daily-training.md](daily-training.md)). Copy `bank.json` to `data/puzzles/bank.json`. Without it, daily sessions use only the tester's own mistakes.

## 4. Invite testers

```bash
docker compose exec app npm run users:add -- --name "Ana" --note "ana@example.com"
```

The list of authorized users lives in `data/users.json` and can be managed in two ways: in the browser at `https://<DOMAIN>/admin/pilot` (section **Authorized users**: add a person with an optional note such as their email, block or allow them, or create a new link), or with the commands below. Only people on that list can enter.

The command prints `https://<DOMAIN>/join/<token>` once. Only a hash of the token is stored, so the link cannot be shown again. If a link is lost or was shared by mistake, create a new one (`users:link`); the old link stops working. Send each tester their own link through a private channel. Opening it sets a session cookie for 60 days. On first access the tester enters their Chess.com and/or Lichess usernames. The app first imports the last 30 days (at most 50 games per account) and analyses them, so the tester can start `/daily` as soon as the first games are ready. The rest of the last 90 days is imported afterwards in the background, and those older games are analysed at low priority, behind other testers' jobs. The home and `/daily` pages show how many games are still waiting.

```bash
docker compose exec app npm run users:list
docker compose exec app npm run users:disable -- --id ana            # revokes access at once
docker compose exec app npm run users:disable -- --id ana --enable
docker compose exec app npm run users:link -- --id ana               # new link, the old one stops working
```

New games arrive on their own: every hour the app checks which users have not been synced for `MOVE_MIRROR_AUTO_SYNC_HOURS` (default 24) and fetches their last 7 days from Chess.com and Lichess, one user at a time. Users can still press **Fetch my latest games** on /daily.

To use the admin panel, put your own user id in `ADMIN_USER_ID` in `.env`. Then run `docker compose up -d`, open your own invitation link, and go to `https://<DOMAIN>/admin/pilot`.

## 5. Backups

`scripts/backup-data.sh` writes `backups/move-mirror-data-<UTC time>.tar.gz`, without the regenerable engine cache, and deletes archives older than 14 days. Run it from cron as root:

```bash
crontab -e
15 3 * * * /opt/move-mirror/scripts/backup-data.sh >> /var/log/move-mirror-backup.log 2>&1
```

The archives stay on the same disk until you add an off-server copy.

### Off-server copy to a Hetzner Storage Box

If `BACKUP_RSYNC_TARGET` is set, the script also copies new archives there with `rsync` over SSH on port 23. The copy is add-only: if `backups/` is emptied on the server (disk failure, a mistake), nothing is deleted on the Storage Box. The remote keeps its own rotation, `REMOTE_KEEP_DAYS` (default 60 days, `0` keeps everything), based on the date in each file name. For extra safety, also turn on automatic snapshots in the Storage Box settings.

1. In Hetzner Console, open **Storage Boxes**, create the smallest one (BX11) in the same location as the server, and open its settings. Turn on **SSH support** (and **External reachability** if the box is in a different network zone). Write down its user and host, for example `u12345` and `u12345.your-storagebox.de`.
2. On the server, as root, create a key used only for backups:

   ```bash
   ssh-keygen -t ed25519 -N "" -f /root/.ssh/movemirror_backup
   ```

3. Install the public key on the Storage Box. The box asks once for its password:

   ```bash
   cat /root/.ssh/movemirror_backup.pub | ssh -p 23 u12345@u12345.your-storagebox.de install-ssh-key
   ```

   Check it with `ssh -p 23 -i /root/.ssh/movemirror_backup u12345@u12345.your-storagebox.de ls`. It should list files without asking for a password.
4. Add the target and key to `/opt/move-mirror/.env`. The script reads them from there, because cron doesn't load `.env`:

   ```bash
   BACKUP_RSYNC_TARGET=u12345@u12345.your-storagebox.de:movemirror
   BACKUP_SSH_KEY=/root/.ssh/movemirror_backup
   ```

5. Run `/opt/move-mirror/scripts/backup-data.sh` once by hand. It should end with `backups mirrored to ...`. The cron line above then does it every night.

To restore from the box, first copy an archive back: `rsync -e "ssh -p 23 -i /root/.ssh/movemirror_backup" u12345@u12345.your-storagebox.de:movemirror/move-mirror-data-<stamp>.tar.gz backups/`. Then follow the steps below.

### Restore

```bash
cd /opt/move-mirror
docker compose stop app
mv data data.broken-$(date +%s)
tar -xzf backups/move-mirror-data-<stamp>.tar.gz      # recreates ./data
chown -R 1000:1000 data
docker compose start app
```

## 6. Alerts

Nothing in the app sends alerts, so set up two free external checks. Both take a few minutes and email you.

1. **The app is up and can coach.** In an uptime service (for example UptimeRobot or Better Stack, free plans), add an HTTP monitor for `https://<DOMAIN>/health?strict=1` every 5 minutes. It answers 503 when Stockfish is down and fails when the server, Caddy or DNS is down. Plain `/health` stays 200 without the engine, because Docker's own health check uses it.
2. **Backups ran.** Create a check at healthchecks.io with a period of 1 day and a grace time of 2 hours, and put its ping URL in `.env` as `BACKUP_PING_URL`. The backup script calls it only after a fully successful run, so a failed or missing backup sends you an email.

Errors that do not take the app down show up in `/admin/pilot`: Claude API errors and failed imports per user (last 7 days), the last automatic games sync, and the texts people send with **Report a problem** (last 14 days). Look at it once a day during the pilot.

## 7. Deleting a tester's data

In `/admin/pilot`, type the person's id next to **Delete data** and press it. That removes them from the list and deletes `data/users/<id>` at once; their link and open sessions stop working. Backups are not edited: the data disappears from the server's archives after 14 days and from the Storage Box after `REMOTE_KEEP_DAYS` (default 60), which is what the onboarding privacy note promises. From the shell: `docker compose exec app npm run users:delete -- --id ana --yes`, then `docker compose restart app`.

## 8. Updates

```bash
cd /opt/move-mirror && git pull && docker compose up -d --build
```

## Running the pilot mode locally

```bash
npm run build
SESSION_SECRET=$(openssl rand -base64 48) COOKIE_SECURE=0 MOVE_MIRROR_MODE=pilot SERVE_STATIC=1 npm run dev:engine
npm run users:add -- --name "Test"      # open the printed http://localhost:8787/join/... link
```

`COOKIE_SECURE=0` is needed only over plain http on localhost. Never set it in production.

To try the whole container setup on your own machine, put `DOMAIN=localhost`, `COOKIE_SECURE=0` and `DATA_PATH=/some/scratch/folder` in `.env`. `DATA_PATH` keeps the test out of the repo's `data/`. Then run `docker compose up -d --build` and open `https://localhost/health`. Caddy uses its own local certificate, so use `curl -k`. Afterwards, run `docker compose down`.

## Limits to keep in mind

- **A small pool of Stockfish engines.** `STOCKFISH_POOL_SIZE` (default 2 in production, 1 locally) starts that many Stockfish processes, each with one search thread and the usual hash, so two analyses run at the same time on a 2-vCPU CX22. If one engine crashes, only the job running on it fails; that engine restarts and the other keeps working. Don't set more engines than vCPUs. Jobs are still served round-robin per user, with at most `ENGINE_MAX_PENDING_PER_USER` (default 8) jobs waiting per user and `ENGINE_MAX_QUEUE` (default 32) in total. Background analysis of older games runs at low priority, behind everyone's normal jobs. If several testers sign up at once, analysis is still slow for everyone. Jobs over the cap return "unverified" and are retried by the next analysis pass.
- **The transfer loop (`/transfer`) is local-only.** It measures the original player's frozen 10+0 baseline. Pilot users get a 404 from `/api/transfer`.
- Data is plain JSON files. That is fine for 10 users, but don't scale this setup much further.
