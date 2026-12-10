# Deploying BigPicture

Target: `https://bigpicture.appitome.au`. This guide is self-contained, so it can be followed on any Linux or Windows host that has Docker, without the development machine.

## What gets deployed

One container image runs the API and serves the web app on port 3000. It needs:

| Service        | Purpose                       | Required?                                                 |
| -------------- | ----------------------------- | --------------------------------------------------------- |
| PostgreSQL 15+ | All data                      | Yes                                                       |
| Redis 7        | Job queue for sketch analysis | Recommended. Required to run more than one app instance   |
| S3-compatible  | Uploaded sketches             | Recommended. Without it, uploads go to the `/data` volume |
| HTTPS proxy    | TLS in front of the app       | Yes. Sign-in cookies are `Secure`                         |

`docker-compose.prod.yml` runs all of these on one host (app, PostgreSQL, Redis, SeaweedFS). To use managed services instead, run only the `app` image and set the variables below.

## 1. Get the code

```sh
git clone https://github.com/dawood-myob/BigPicture.git
cd BigPicture
```

## 2. Configure

```sh
cp .env.production.example .env.production
```

Fill in every blank value (generate secrets with `openssl rand -base64 36`):

| Variable                          | Meaning                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `ADMIN_PASSWORD`                  | Initial platform admin password, 10+ characters, must not contain the username. Changed at first sign-in.          |
| `BP_SECRET_KEY`                   | 32+ characters. Encrypts users' stored AI keys. **Back it up and never change it**, or stored keys are unreadable. |
| `POSTGRES_PASSWORD`               | Database password.                                                                                                 |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | Credentials for the bundled object store.                                                                          |
| `PUBLIC_URL`                      | `https://bigpicture.appitome.au`                                                                                   |

Compose refuses to start if a required value is missing. The app also refuses to start in production without `DATABASE_URL`, `ADMIN_PASSWORD` and `BP_SECRET_KEY`.

## 3. Start

```sh
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml ps          # all services should become healthy
curl http://127.0.0.1:3000/api/health                  # {"status":"ok"}
```

The app listens on `127.0.0.1:3000` only. The database, Redis and storage are not published outside the compose network. Database migrations run automatically at start.

## 4. Put HTTPS in front

Point DNS for `bigpicture.appitome.au` at the host and proxy to `127.0.0.1:3000`. The proxy must pass the original host and protocol (the app runs with `TRUST_PROXY=true`).

Caddy (automatic certificates):

```
bigpicture.appitome.au {
    request_body { max_size 12MB }
    reverse_proxy 127.0.0.1:3000
}
```

nginx:

```
server {
    listen 443 ssl;
    server_name bigpicture.appitome.au;
    # ssl_certificate / ssl_certificate_key ...
    client_max_body_size 12m;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Live collaboration uses WebSockets
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 1h;
    }
}
```

For nginx also add `map $http_upgrade $connection_upgrade { default upgrade; '' close; }` in the `http` block. Caddy needs nothing extra. If WebSockets are blocked, editing still works: the editor falls back to normal autosave, but people no longer see each other's changes live.

Run **one** API instance: the live editing server and the inline queue (when no Redis is set) keep state in memory.

Keep the proxy body limit a little above `MAX_UPLOAD_MB` (default 10).

Proxy **every** path to the app, including `/s/*` (share links), `/embed/*` (iframe embedding) and `/api/docs` (API documentation). Do not add your own `X-Frame-Options` or `frame-ancestors` header at the proxy: the app sets them, and `/embed/*` is deliberately framable. Use `EMBED_ALLOWED_ORIGINS` (for example `https://wiki.example.com,https://intranet.example.com`) to limit who may embed; the default `*` allows any site to frame a link you chose to share.

Webhook integrations call out from the app. Private and loopback targets are refused unless `AI_ALLOW_PRIVATE_ENDPOINTS=true`.

## 5. First use

1. Open `https://bigpicture.appitome.au`, leave **Company** empty, and sign in as `ADMIN_USERNAME` with `ADMIN_PASSWORD`. You are asked to set a new password.
2. Under **Platform**, create a company and its first admin account.
3. Sign in as that company admin, open **AI**, and enter your own access key for Claude, GPT or Microsoft Copilot (Azure OpenAI), then run **Test connection** and make it the default.
4. Upload a sketch under **Sketches**, review anything the AI was unsure about, and create the diagram.

BigPicture supplies no AI keys. Each company stores its own.

## Operations

**Backups.** Back up three things: the PostgreSQL database, the `s3-data` volume (uploaded sketches), and `BP_SECRET_KEY`.

```sh
docker compose -f docker-compose.prod.yml exec -T postgres pg_dump -U bigpicture bigpicture | gzip > bigpicture-$(date +%F).sql.gz
```

Restore into an empty database with `gunzip -c file.sql.gz | docker compose -f docker-compose.prod.yml exec -T postgres psql -U bigpicture bigpicture`.

**Upgrade.**

```sh
git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Migrations are applied automatically and only move forward, so take a backup first.

**Logs.** `docker compose -f docker-compose.prod.yml logs -f app` (structured JSON; AI keys and passwords are never logged).

**Scaling out.** With Redis configured you can run several `app` instances behind the proxy. The in-process queue used without Redis is single-node only.

**Without Docker.** Node 22+ and pnpm 12: `pnpm install && pnpm build`, then run `node apps/api/dist/main.js` with the same environment variables and `WEB_DIST=apps/web/dist`.

## Troubleshooting

| Symptom                                   | Cause and fix                                                                                      |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Sign-in appears to succeed, then loops    | Cookie is `Secure` but the site is served over plain HTTP. Use HTTPS, or test on `localhost`.      |
| `required variable ... is missing`        | A value in `.env.production` is empty. Fill it in.                                                 |
| Uploads fail with 413                     | The proxy body limit is lower than `MAX_UPLOAD_MB`.                                                |
| Sketch stays "queued"                     | App cannot reach Redis (check `REDIS_URL`), or no AI provider is set as default for that company.  |
| "No AI provider is configured" (409)      | A company admin must add a key under **AI**.                                                       |
| Everyone's AI keys stopped working        | `BP_SECRET_KEY` changed. Restore the original or re-enter the keys.                                |
| Real client IPs missing / rate limits odd | The proxy is not sending `X-Forwarded-For`, or `TRUST_PROXY` is not `true`.                        |
| Cannot call a local Ollama or LAN model   | Set `AI_ALLOW_PRIVATE_ENDPOINTS=true` (only if you trust your admins; it relaxes SSRF protection). |

## Not covered here

CI/CD for bigpicture.appitome.au (GitHub Actions + a pull-based deploy agent on the home PC) is described in [deploy/README.md](deploy/README.md). The Cortexa integration is on hold.
