<#
.SYNOPSIS
  BigPicture pull-based continuous deployment agent (Windows + Docker Desktop).

.DESCRIPTION
  Run every couple of minutes by the "BigPicture AutoDeploy" scheduled task
  (see install-autodeploy.ps1). Each run:
    1. git fetch the deploy clone ($Root\src) - an isolated clone, never your dev folder.
    2. Exit quietly if origin/main is already deployed (or already failed).
    3. If the new commits only touch docs, samples or deploy/, record the SHA (no rebuild).
    4. Wait until the "CI" GitHub Actions workflow (ci.yml) has succeeded for that SHA.
    5. Back up PostgreSQL (pg_dump) and the uploaded-files volume, tag the running
       image as bigpicture:rollback, check out the commit and run
       `docker compose -f docker-compose.prod.yml up -d --build`.
    6. Health-check the app container and http://localhost:3050/api/health.
       On failure: restore the previous code + image, restart it, and remember the
       bad SHA so it is not retried until a newer commit arrives.

  Only outbound calls (GitHub), so it works behind the Cloudflare Tunnel unchanged.
  Served publicly at https://bigpicture.appitome.au (afterclass tunnel -> localhost:3050).

.PARAMETER SkipCiGate
  Deploy without waiting for CI (manual emergency use).
.PARAMETER Force
  Redeploy origin/main even if it is already deployed or previously failed.
#>
[CmdletBinding()]
param(
    [string]$Root        = 'C:\docker\bigpicture',
    [string]$Repo        = 'dawood-myob/BigPicture',
    [string]$Branch      = 'main',
    [string]$Workflow    = 'ci.yml',
    [string]$HealthUrl   = 'http://localhost:3050/api/health',
    [string]$Project     = 'bigpicture',
    [string]$Image       = 'bigpicture:latest',
    [int]   $KeepBackups = 10,
    [int]   $HealthTimeoutSec = 240,
    [switch]$SkipCiGate,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$src      = Join-Path $Root 'src'
$envFile  = Join-Path $Root 'config\.env.production'
$compose  = Join-Path $src  'docker-compose.prod.yml'
$stateDir = Join-Path $Root 'state'
$backups  = Join-Path $Root 'backups'
$logFile  = Join-Path $stateDir 'autodeploy.log'
$deployedFile = Join-Path $stateDir 'deployed.sha'
$failedFile   = Join-Path $stateDir 'failed.sha'
$pendingFile  = Join-Path $stateDir 'pending.sha'
foreach ($d in @($stateDir, $backups)) { if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d | Out-Null } }

# Commits that only touch these paths do not need a rebuild.
$NoRebuildPatterns = @('\.md$', '^samples/', '^deploy/', '^\.github/copilot-instructions', '^\.vscode/', '^\.editorconfig$', '^\.prettier')

function Write-Log([string]$msg, [string]$level = 'INFO') {
    $line = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $level, $msg
    Add-Content -Path $logFile -Value $line -Encoding UTF8
    Write-Host $line
    if ((Get-Item $logFile).Length -gt 2MB) {
        Get-Content $logFile -Tail 4000 | Set-Content "$logFile.tmp" -Encoding UTF8
        Move-Item "$logFile.tmp" $logFile -Force
    }
}

# Run a native command; returns its output, throws on non-zero exit.
# (PowerShell 5.1 turns native stderr into errors under 'Stop', so relax it here.)
function Invoke-Native([string]$exe, [string[]]$arguments, [switch]$AllowFail) {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
        $out = & $exe @arguments 2>&1 | ForEach-Object { "$_" }
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $old }
    if ($code -ne 0 -and -not $AllowFail) {
        throw "$exe $($arguments -join ' ') failed (exit $code): $(($out | Select-Object -Last 15) -join "`n")"
    }
    return ,$out
}
function Invoke-Git([string[]]$a, [switch]$AllowFail) { Invoke-Native 'git.exe' (@('-C', $src) + $a) -AllowFail:$AllowFail }
function Invoke-Compose([string[]]$a, [switch]$AllowFail) {
    Invoke-Native 'docker' (@('compose', '-p', $Project, '--project-directory', $src, '-f', $compose, '--env-file', $envFile) + $a) -AllowFail:$AllowFail
}
function Read-State([string]$f) { if (Test-Path $f) { (Get-Content $f -Raw).Trim() } else { '' } }
function Get-AppContainer { ((Invoke-Compose @('ps', '-q', 'app') -AllowFail) -join '').Trim() }

function Get-CiConclusion([string]$sha) {
    $uri = "https://api.github.com/repos/$Repo/actions/workflows/$Workflow/runs?head_sha=$sha&event=push&per_page=5"
    $headers = @{ 'User-Agent' = 'bigpicture-autodeploy'; 'Accept' = 'application/vnd.github+json' }
    if ($env:BIGPICTURE_GITHUB_TOKEN) { $headers['Authorization'] = "Bearer $($env:BIGPICTURE_GITHUB_TOKEN)" }
    $resp = Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 30
    $run = $resp.workflow_runs | Sort-Object { [datetime]$_.created_at } -Descending | Select-Object -First 1
    if (-not $run) { return 'missing' }
    if ($run.status -ne 'completed') { return 'running' }
    return [string]$run.conclusion   # success | failure | cancelled | ...
}

function Wait-Healthy {
    $deadline = (Get-Date).AddSeconds($HealthTimeoutSec)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 5
        $id = Get-AppContainer
        if (-not $id) { continue }
        $state = (Invoke-Native 'docker' @('inspect', '--format', '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}', $id) -AllowFail) -join ''
        if ($state -like 'running|healthy*') {
            try {
                $r = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 10
                if ($r.StatusCode -eq 200) { return $true }
            } catch { }
        }
        if ($state -like 'exited*' -or $state -like '*unhealthy') { return $false }
    }
    return $false
}

function Backup-Data([string]$label) {
    $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
    $pg = ((Invoke-Compose @('ps', '-q', 'postgres') -AllowFail) -join '').Trim()
    if (-not $pg) { Write-Log 'No running database yet; skipping backup (first deploy).'; return }

    # pg_dump inside the container, then docker cp (avoids PowerShell 5.1 mangling binary pipes).
    $dumpName = "postgres-$ts-$label.dump"
    Invoke-Compose @('exec', '-T', 'postgres', 'sh', '-c', "pg_dump -U bigpicture -Fc bigpicture > /tmp/bp-backup.dump") | Out-Null
    Invoke-Native 'docker' @('cp', "${pg}:/tmp/bp-backup.dump", (Join-Path $backups $dumpName)) | Out-Null
    Invoke-Compose @('exec', '-T', 'postgres', 'rm', '-f', '/tmp/bp-backup.dump') -AllowFail | Out-Null

    # Uploaded sketches (S3 volume) and app data volume.
    foreach ($vol in @("${Project}_s3-data", "${Project}_app-data")) {
        Invoke-Native 'docker' @('volume', 'inspect', $vol) -AllowFail | Out-Null
        if ($LASTEXITCODE -ne 0) { continue }
        Invoke-Native 'docker' @('run', '--rm', '-v', "${vol}:/data:ro", '-v', "${backups}:/backup", 'alpine', 'tar', 'czf', "/backup/$vol-$ts-$label.tgz", '-C', '/data', '.') | Out-Null
    }
    foreach ($pattern in @('postgres-*.dump', "${Project}_s3-data-*.tgz", "${Project}_app-data-*.tgz")) {
        Get-ChildItem $backups -Filter $pattern | Sort-Object LastWriteTime -Descending | Select-Object -Skip $KeepBackups | Remove-Item -Force
    }
    Write-Log "Backed up database and volumes to backups\ (*-$ts-$label)."
}

# ---- single instance -------------------------------------------------------
$mutex = New-Object System.Threading.Mutex($false, 'Local\BigPictureAutoDeploy')
if (-not $mutex.WaitOne(0)) { Write-Host 'Another deploy is running; exiting.'; exit 0 }

try {
    if (-not (Test-Path (Join-Path $src '.git'))) { throw "Deploy clone not found at $src - run install-autodeploy.ps1 first." }
    if (-not (Test-Path $envFile)) { throw "Settings file not found at $envFile - run install-autodeploy.ps1 first." }

    Invoke-Git @('fetch', '--quiet', 'origin', $Branch) | Out-Null
    $target   = ((Invoke-Git @('rev-parse', "origin/$Branch")) -join '').Trim()
    $deployed = Read-State $deployedFile
    $failed   = Read-State $failedFile
    $short    = $target.Substring(0, 7)

    if (-not $Force) {
        if ($target -eq $deployed) { exit 0 }
        if ($target -eq $failed)   { exit 0 }   # wait for a newer commit
    }

    # Skip the rebuild when only docs / samples / deploy scripts changed.
    if ($deployed -and -not $Force) {
        # Invoke-Git returns the output as ONE array object; ForEach-Object unrolls it into
        # individual file names (without it, every file was matched as a single item).
        $changed = @(Invoke-Git @('diff', '--name-only', $deployed, $target) -AllowFail | ForEach-Object { $_ } | Where-Object { $_ })
        $relevant = @($changed | Where-Object { $f = [string]$_; -not ($NoRebuildPatterns | Where-Object { $f -match $_ }) })
        if ((Read-State $pendingFile) -notlike "*$target") {   # once per commit, not every run while CI is pending
            Write-Log "$short has $($changed.Count) changed files; $($relevant.Count) need a rebuild."
        }
        if ($changed.Count -gt 0 -and $relevant.Count -eq 0) {
            Invoke-Git @('reset', '--quiet', '--hard', $target) | Out-Null
            Set-Content $deployedFile $target
            Write-Log "$short only changes docs/samples/deploy; recorded without redeploying."
            exit 0
        }
    }

    # ---- CI gate -----------------------------------------------------------
    if ($SkipCiGate) {
        Write-Log "$short CI gate skipped by -SkipCiGate." 'WARN'
    } else {
        $ci = Get-CiConclusion $target
        if ($ci -in @('missing', 'running', 'queued')) {
            if ((Read-State $pendingFile) -ne "wait-$target") { Write-Log "$short waiting for CI ($ci)."; Set-Content $pendingFile "wait-$target" }
            exit 0
        }
        if ($ci -ne 'success') {
            # Not marked as failed: a re-run on GitHub can still turn this green, so keep checking.
            if ((Read-State $pendingFile) -ne "ci-$ci-$target") {
                Write-Log "$short CI finished with '$ci'; not deploying. Re-run the workflow on GitHub or push a fix." 'WARN'
                Set-Content $pendingFile "ci-$ci-$target"
            }
            exit 0
        }
        Write-Log "$short CI passed."
    }

    $subject = ((Invoke-Git @('log', '-1', '--format=%s', $target)) -join '').Trim()
    Write-Log "Deploying $short '$subject' (previous: $(if ($deployed) { $deployed.Substring(0,7) } else { 'none' }))."

    Backup-Data "pre-$short"

    # ---- keep current image for rollback ----------------------------------
    $haveRollback = $false
    Invoke-Native 'docker' @('image', 'inspect', $Image) -AllowFail | Out-Null
    if ($LASTEXITCODE -eq 0) { Invoke-Native 'docker' @('tag', $Image, 'bigpicture:rollback') | Out-Null; $haveRollback = $true }

    # ---- deploy ------------------------------------------------------------
    $ok = $false
    try {
        Invoke-Git @('reset', '--quiet', '--hard', $target) | Out-Null
        Invoke-Compose @('up', '-d', '--build', '--remove-orphans') | Out-Null
        $ok = Wait-Healthy
        if (-not $ok) { Write-Log "$short did not become healthy within $HealthTimeoutSec s." 'ERROR' }
    } catch {
        Write-Log "$short deploy failed: $($_.Exception.Message)" 'ERROR'
    }

    if ($ok) {
        Set-Content $deployedFile $target
        Remove-Item $failedFile, $pendingFile -ErrorAction SilentlyContinue
        Invoke-Native 'docker' @('image', 'prune', '-f', '--filter', "label=com.docker.compose.project=$Project") -AllowFail | Out-Null
        Write-Log "Deployed $short successfully; $HealthUrl is healthy."
        exit 0
    }

    # ---- rollback ----------------------------------------------------------
    Set-Content $failedFile $target
    $appId = Get-AppContainer
    if ($appId) {
        $logs = (Invoke-Native 'docker' @('logs', '--tail', '40', $appId) -AllowFail) -join "`n"
        Write-Log "App logs:`n$logs" 'ERROR'
    }
    if ($deployed) { Invoke-Git @('reset', '--quiet', '--hard', $deployed) -AllowFail | Out-Null }
    if ($haveRollback) {
        Invoke-Native 'docker' @('tag', 'bigpicture:rollback', $Image) | Out-Null
        Invoke-Compose @('up', '-d', '--no-build') -AllowFail | Out-Null
        if (Wait-Healthy) { Write-Log "Rolled back to $(if ($deployed) { $deployed.Substring(0,7) } else { 'previous image' }); site is healthy again." 'WARN' }
        else { Write-Log 'Rollback did not become healthy (a new migration may have run) - restore the pre-deploy database backup; see deploy/README.md.' 'ERROR' }
    } else {
        Write-Log 'No previous image to roll back to - manual attention needed.' 'ERROR'
    }
    exit 1
}
catch {
    Write-Log "Agent error: $($_.Exception.Message)" 'ERROR'
    exit 1
}
finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
