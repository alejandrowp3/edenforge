# Backup key custody for Windows. The key never appears in Git, logs or command history.
#   backup-key.ps1 init            Generate 32 random bytes and store them encrypted for this Windows user
#   backup-key.ps1 reveal          Print the key once, after you type REVEAL (run in your OWN terminal,
#                                  then copy it into your password manager and clear the screen)
#   backup-key.ps1 run <cmd> ...   Run a command with EDENFORGE_BACKUP_KEY set for that process only
# Storage: %USERPROFILE%\.edenforge\backup-key.dpapi (Windows DPAPI: only this user on this machine
# can decrypt it). Keep a second copy in a password manager, because losing this machine loses the key
# and every backup encrypted with it.
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet("init", "reveal", "run")][string]$Action,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:USERPROFILE ".edenforge"
$file = Join-Path $dir "backup-key.dpapi"

function Read-Key {
  if (-not (Test-Path $file)) { throw "No key found. Run: backup-key.ps1 init" }
  $secure = Get-Content $file | ConvertTo-SecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

switch ($Action) {
  "init" {
    if (Test-Path $file) { throw "A key already exists at $file. Refusing to overwrite it." }
    New-Item -ItemType Directory -Force -Path $dir, (Join-Path $dir "backups") | Out-Null
    # Restrict the folder to the current user.
    icacls $dir /inheritance:r /grant:r "$($env:USERNAME):(OI)(CI)F" | Out-Null
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $key = [Convert]::ToBase64String($bytes)
    ConvertTo-SecureString $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content $file
    $key = $null; [Array]::Clear($bytes, 0, $bytes.Length)
    Write-Host "Key stored (encrypted for this Windows user) at $file"
    Write-Host "Next: run 'backup-key.ps1 reveal' in your own terminal and save a copy in your password manager."
  }
  "reveal" {
    $answer = Read-Host "This prints the backup key. Type REVEAL to continue"
    if ($answer -ne "REVEAL") { throw "Cancelled." }
    Write-Host (Read-Key)
  }
  "run" {
    if (-not $Rest -or $Rest.Count -eq 0) { throw "Usage: backup-key.ps1 run <command> [args]" }
    $env:EDENFORGE_BACKUP_KEY = Read-Key
    try {
      $cmdArgs = @($Rest | Select-Object -Skip 1)
      & $Rest[0] @cmdArgs
      exit $LASTEXITCODE
    } finally { Remove-Item Env:\EDENFORGE_BACKUP_KEY -ErrorAction SilentlyContinue }
  }
}
