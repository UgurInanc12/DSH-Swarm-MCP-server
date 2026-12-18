# Save the one-time token copied via the DSH owner UI in the Windows user context.
$ErrorActionPreference='Stop'
$token=Get-Clipboard -Raw
if ($token -cnotmatch '^dshmcp_[0-9a-f]{8}_[a-zA-Z0-9_-]{43}$') { throw 'Copy the token using DSH Settings first.' }
$dir=Join-Path $env:LOCALAPPDATA 'DshSwarm'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$path=Join-Path $dir 'codex.dpapi'
$secure=ConvertTo-SecureString $token -AsPlainText -Force
ConvertFrom-SecureString $secure | Set-Content -LiteralPath $path
if ((Get-Clipboard -Raw) -ceq $token) { Set-Clipboard -Value '' }
$secure.Dispose()
$token=$null
