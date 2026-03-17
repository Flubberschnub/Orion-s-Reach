[CmdletBinding()]
param(
    [switch]$NoBuild,
    [switch]$ShowLogs
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$composeArgs = @(
    "-f", "docker-compose.yml",
    "-f", "docker-compose.cloudflare.yml"
)

Push-Location $repoRoot
try {
    if (-not (Test-Path ".env")) {
        Write-Warning "No .env file found at $repoRoot. Copy .env.example to .env before running this script."
    }

    Write-Host "Stopping Cloudflare stack..." -ForegroundColor Cyan
    & docker compose @composeArgs down --remove-orphans
    if ($LASTEXITCODE -ne 0) {
        throw "docker compose down failed with exit code $LASTEXITCODE."
    }

    $upArgs = @("compose") + $composeArgs + @("up")
    if (-not $NoBuild) {
        $upArgs += "--build"
    }
    $upArgs += "-d"

    Write-Host "Starting Cloudflare stack..." -ForegroundColor Cyan
    & docker @upArgs
    if ($LASTEXITCODE -ne 0) {
        throw "docker compose up failed with exit code $LASTEXITCODE."
    }

    Write-Host "Current container status:" -ForegroundColor Green
    & docker compose @composeArgs ps

    if ($ShowLogs) {
        Write-Host "Recent logs:" -ForegroundColor Green
        & docker compose @composeArgs logs --tail=80
    }
}
finally {
    Pop-Location
}
