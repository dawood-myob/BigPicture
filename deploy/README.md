# BigPicture CI/CD (bigpicture.appitome.au)

```
 git push main ──► GitHub Actions "CI" (ci.yml)          Home PC (Docker Desktop)
                   ci:    lint, format, typecheck,        Scheduled task "BigPicture AutoDeploy" (every 2 min)
                          test (Postgres + Redis), build    git fetch  C:\docker\bigpicture\src
                   image: prod stack up + /api/health     ├─ only docs/samples/deploy changed? → record, done
                          │                               ├─ CI success for that SHA?  no → wait / skip
                          └──── status (public API) ─────►├─ pg_dump + volume backups → backups\
                                                          ├─ tag bigpicture:latest → bigpicture:rollback
                                                          ├─ docker compose -f docker-compose.prod.yml up -d --build
                                                          └─ healthy? yes → done | no → roll back
 Browser ──► Cloudflare ──► cloudflared ("afterclass" tunnel) ──► localhost:3050 ──► app container
```

Same pattern as Cortexa (MyMDEditor `web/deploy`): CI in GitHub Actions plus a pull agent on the PC.
Outbound only, so it works behind the Cloudflare Tunnel; tests gate every deploy; data is backed up
first; rollback is automatic; no secrets are stored in GitHub.

## Layout on the PC

| Path                                                 | What                                                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `C:\docker\bigpicture\src`                           | Deploy clone of the repo. Don't edit here; your dev folder stays separate.          |
| `C:\docker\bigpicture\config\.env.production`        | Live settings and secrets (generated once by the installer, readable only by you).  |
| `C:\docker\bigpicture\bin\bigpicture-autodeploy.ps1` | Installed copy of the agent. Code in a fetched commit is never run as the deployer. |
| `C:\docker\bigpicture\state\autodeploy.log`          | Deploy log. `deployed.sha`, `failed.sha` and `pending.sha` hold state.              |
| `C:\docker\bigpicture\backups`                       | `pg_dump` and volume backups taken before each deploy (last 10 of each kept).       |

Cloudflare: the `afterclass` tunnel routes `bigpicture.appitome.au` → `http://localhost:3050`.
The app is published on `127.0.0.1:3050` only.

## Install / reinstall

```powershell
cd C:\Users\proda\source\repos\BigPicture\deploy   # or wherever your dev clone is
powershell -ExecutionPolicy Bypass -File .\install-autodeploy.ps1 -DeployNow
```

The first run generates `config\.env.production` with random secrets. Sign in at
https://bigpicture.appitome.au as `admin` with the `ADMIN_PASSWORD` from that file; you must change it.
**Back up `BP_SECRET_KEY`** somewhere safe: losing it makes every stored AI key unreadable.

The task runs as your user while you're logged in, which matches Docker Desktop.

## Everyday use

- **Ship:** merge or push to `main`. Watch the Actions tab, then `Get-Content C:\docker\bigpicture\state\autodeploy.log -Tail 20`.
- **Deploy now:** `Start-ScheduledTask 'BigPicture AutoDeploy'`
- **Emergency deploy without CI:** `powershell -File C:\docker\bigpicture\bin\bigpicture-autodeploy.ps1 -SkipCiGate -Force`
- **Pause deploys:** `Disable-ScheduledTask 'BigPicture AutoDeploy'` (resume with `Enable-ScheduledTask`).
- **CI failed?** The agent keeps checking: re-run the failed jobs on GitHub (or push a fix) and it deploys once CI is green.
- **Deploy failed its health check?** It rolls back, and that commit is skipped until a newer one lands on `main`. Fix forward, or use `-Force` to retry.
- **Change live settings:** edit `C:\docker\bigpicture\config\.env.production`, then run the agent with `-Force`.
- **Update the agent itself:** edit `deploy/bigpicture-autodeploy.ps1`, then re-run `install-autodeploy.ps1`.
- **Logs:** `docker compose -p bigpicture logs -f app`

## Restore after a bad migration

Migrations only move forward, so an automatic rollback to the previous image can fail if the new
commit changed the schema. Restore the database backup taken just before that deploy:

```powershell
function bpc { docker compose -p bigpicture -f C:\docker\bigpicture\src\docker-compose.prod.yml --env-file C:\docker\bigpicture\config\.env.production @args }
bpc stop app
$pg = bpc ps -q postgres
docker cp C:\docker\bigpicture\backups\postgres-<timestamp>-pre-<sha>.dump "${pg}:/tmp/restore.dump"
bpc exec -T postgres pg_restore -U bigpicture -d bigpicture --clean --if-exists /tmp/restore.dump
bpc up -d --no-build
```

Uploaded sketches: `docker run --rm -v bigpicture_s3-data:/data -v C:\docker\bigpicture\backups:/b alpine sh -c "rm -rf /data/* ; tar xzf /b/<file>.tgz -C /data"` (with the stack stopped).

## Optional

- Set the user env var `BIGPICTURE_GITHUB_TOKEN` (read-only fine-grained token) if you hit GitHub's anonymous API limit of 60 requests/hour. The agent only calls the API while a new commit is waiting.
- Branch protection on `main` requiring the "CI" checks keeps broken PRs from merging in the first place.
