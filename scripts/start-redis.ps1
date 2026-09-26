# Starts the local development Redis used for schedules (BullMQ), if it is not running yet.
# Redis is expected at %LOCALAPPDATA%\Programs\redis (portable Windows build); data and config
# live in %LOCALAPPDATA%\Task1\redis. In production use a managed Redis or docker run -p 6379:6379 redis.
$ErrorActionPreference = 'Stop'
$redisDir = Join-Path $env:LOCALAPPDATA 'Programs\redis'
$dataDir = Join-Path $env:LOCALAPPDATA 'Task1\redis'
$cli = Join-Path $redisDir 'redis-cli.exe'
if (-not (Test-Path $cli)) { throw "Redis is not installed in $redisDir" }
try { if ((& $cli ping 2>$null) -eq 'PONG') { 'Redis is already running'; return } } catch { }

New-Item -ItemType Directory -Force $dataDir | Out-Null
$config = Join-Path $dataDir 'redis.conf'
if (-not (Test-Path $config)) {
  # Loopback only, append-only file so queued schedules survive restarts.
  Set-Content -Encoding ascii $config "bind 127.0.0.1`nport 6379`nprotected-mode yes`nappendonly yes`nappendfsync everysec`ndir ./"
}
# This Redis build expects Unix-style paths: run it from the data folder with a relative config path.
Start-Process -FilePath (Join-Path $redisDir 'redis-server.exe') -ArgumentList 'redis.conf' -WorkingDirectory $dataDir -WindowStyle Hidden
Start-Sleep -Seconds 1
if ((& $cli ping) -eq 'PONG') { 'Redis started on 127.0.0.1:6379' } else { throw 'Redis did not start' }