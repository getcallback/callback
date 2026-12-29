# Installs Callback on Windows, or updates it if it is already here:
#
#   irm https://raw.githubusercontent.com/getcallback/callback/main/install.ps1 | iex
#
#   1. Gets the newest release with git, into the folder callback in your user folder (or the folder in CALLBACK_DIR).
#   2. Finds Node.js. If there is none, asks to download it from nodejs.org and keeps it inside that folder.
#   3. Runs setup.mjs, which does the rest. One download goes outside that folder without asking: the Chromium
#      browser, into the folder Playwright shares between programs. It asks before it changes anything else.
#
# To remove it: powershell -ExecutionPolicy Bypass -File $HOME\callback\install.ps1 --uninstall
# Only plain letters in this file: the PowerShell that comes with Windows reads others wrong. install.sh is the same for a Mac and Linux.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # its bar makes a download many times slower
$Repo = 'getcallback/callback'
$NodeFrom = 'https://nodejs.org/dist/latest-v24.x' # gets security fixes until 2028

function Test-Callback($Folder) { (Test-Path -LiteralPath "$Folder\setup.mjs") -and (Test-Path -LiteralPath "$Folder\agent\work.mjs") }

function Get-Yes($Question, $Flags) {
  if ($Flags -contains '--yes') { return $true }
  if ([Console]::IsInputRedirected) { return $false }
  (Read-Host "$Question [Y/n]") -notmatch '^\s*n'
}

function Find-Git {
  $found = Get-Command git -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { return $true }
  # Installed a moment ago, and this window does not know yet.
  foreach ($folder in "$env:ProgramFiles\Git\cmd", "$env:LOCALAPPDATA\Programs\Git\cmd") {
    if (Test-Path -LiteralPath "$folder\git.exe") { $env:Path += ";$folder"; return $true }
  }
  $false
}

function Install-Git($Flags) {
  if (Find-Git) { return }
  $byHand = "Install it from https://git-scm.com/download/win, then run the same line again."
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw "Callback needs git. $byHand" }
  if (-not (Get-Yes 'Callback needs git, and I cannot find it here. May I ask Windows to install it? It is one more download, so all of this takes a little longer.' $Flags)) { throw "Callback needs git. $byHand" }
  & winget install --id Git.Git --exact --source winget | Out-Host
  if (-not (Find-Git)) { throw "Windows did not install git. $byHand" }
}

function Test-Node($Exe) {
  if (-not $Exe -or -not (Test-Path -LiteralPath $Exe)) { return $false }
  # setup.mjs starts npm through the Node that it came with.
  if (-not (Test-Path -LiteralPath (Join-Path (Split-Path $Exe) 'node_modules\npm\bin\npm-cli.js'))) { return $false }
  & $Exe -e 'const [a, b] = process.versions.node.split(''.'').map(Number); process.exit((a === 22 && b >= 19) || (a === 23 && b >= 4) || a > 23 ? 0 : 1)' | Out-Null
  $LASTEXITCODE -eq 0
}

# The newest Node.js for this kind of computer: its checksum, and the name of its file.
function Get-Newest($Kind) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $line = (Invoke-WebRequest -UseBasicParsing "$NodeFrom/SHASUMS256.txt").Content -split "`n" | Where-Object { $_.Trim().EndsWith("-$Kind.zip") } | Select-Object -First 1
  $line.Trim() -split '\s+'
}

# Downloads it into the folder node.new, and tries it there.
function Get-Node($Folder, $Kind) {
  Write-Host 'Downloading Node.js'
  $new = "$Folder\.callback\node.new"
  Remove-Item -LiteralPath $new -Recurse -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force $new | Out-Null
  try {
    $sum, $file = Get-Newest $Kind
    Invoke-WebRequest -UseBasicParsing "$NodeFrom/$file" -OutFile "$new\$file"
  } catch { throw 'I could not get Node.js from nodejs.org. Check your connection, then run the same line again.' }
  if ((Get-FileHash -LiteralPath "$new\$file" -Algorithm SHA256).Hash -ne $sum) { throw 'The Node.js download does not match the checksum nodejs.org publishes, so I did not use it. Run the same line again.' }
  & "$env:SystemRoot\System32\tar.exe" -xf "$new\$file" -C $new --strip-components 1
  Remove-Item -LiteralPath "$new\$file"
  if (-not (Test-Node "$new\node.exe")) { throw 'The Node.js from nodejs.org does not run on this computer. Install Node.js 22.19 or later yourself, then run the same line again.' }
}

# The Node.js I downloaded gets no security fixes by itself. When anything goes wrong, the one that is here goes on.
function Update-Node($Folder, $Flags) {
  if ($Flags -notcontains '--update') { return }
  $own = "$Folder\.callback\node"
  $kind = "win-$(& "$own\node.exe" -p 'process.arch')"
  try { $sum, $file = Get-Newest $kind } catch { return }
  if ($file -like "*-$(& "$own\node.exe" -p 'process.version')-*") { return }
  try {
    Get-Node $Folder $kind
    # Callback may be running on it. Windows lets a program that runs take another name, but not go away. The npm beside it works with every Node.js 24.
    Remove-Item -LiteralPath "$own\node.old.exe" -Force -ErrorAction SilentlyContinue
    Move-Item -LiteralPath "$own\node.exe" "$own\node.old.exe"
    try { Move-Item -LiteralPath "$Folder\.callback\node.new\node.exe" "$own\node.exe" } catch { Move-Item -LiteralPath "$own\node.old.exe" "$own\node.exe"; throw }
    Remove-Item -LiteralPath "$Folder\.callback\node.new" -Recurse -Force -ErrorAction SilentlyContinue
  } catch { Write-Host 'I could not get the newer Node.js, so I use the one that is here.' }
}

function Install-Node($Folder, $Flags) {
  $processor = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  $kind = @{ AMD64 = 'win-x64'; ARM64 = 'win-arm64' }[$processor]
  if (-not $kind) { throw "nodejs.org has no Node.js for this kind of computer ($processor). Callback needs Windows with 64 bits." }
  if (-not (Get-Yes "Callback needs Node.js 22.19 or later, and I cannot find it here. May I download it from nodejs.org? It is about 40 MB and stays inside $Folder." $Flags)) { throw 'Install Node.js from https://nodejs.org, then run the same line again.' }
  Get-Node $Folder $kind
  Remove-Item -LiteralPath "$Folder\.callback\node" -Recurse -Force -ErrorAction SilentlyContinue
  Move-Item -LiteralPath "$Folder\.callback\node.new" "$Folder\.callback\node"
}

function Start-Setup($Here, $Flags) {
  # Pasted, this script has no folder of its own. In Callback's folder, that is then the one to update.
  $folder = if ($env:CALLBACK_DIR) { $env:CALLBACK_DIR } elseif (-not $Here -and (Test-Callback $PWD.ProviderPath)) { $PWD.ProviderPath } else { "$HOME\callback" }
  $folder = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($folder) # a short path starts at the folder this window is in
  Install-Git $Flags
  if ($Here -and (Test-Callback $Here)) { $folder = $Here }
  elseif (Test-Callback $folder) { $Flags = @('--update') + $Flags }
  elseif ((Test-Path -LiteralPath $folder) -and (Get-ChildItem -Force -LiteralPath $folder)) { throw "$folder already has something else in it, so I left it alone. To put Callback somewhere else, first run: `$env:CALLBACK_DIR = 'C:\somewhere'" }
  else {
    Write-Host "Getting Callback into $folder, about 25 MB"
    # Beside it, and moved once it is whole: what a power cut leaves is then begun again, and never taken for Callback or for something of theirs.
    # An empty folder makes room for it. One that cannot, or that is a link to another folder, is filled as it is.
    $folder = $folder -replace '[\\/]+$'
    $new = "$folder.callback-unfinished"
    if (Test-Path -LiteralPath $new) { Remove-Item -LiteralPath $new -Recurse -Force }
    if (Test-Path -LiteralPath $folder) {
      if ((Get-Item -Force -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint) { $new = $folder }
      else { try { Remove-Item -LiteralPath $folder -Force } catch { $new = $folder } }
    }
    & git clone --quiet --single-branch --no-checkout "https://github.com/$Repo.git" $new
    # A company can sign every connection itself, with a certificate that only Windows knows. Told so, git asks Windows, here and in every update.
    if ($LASTEXITCODE -ne 0) { & git clone --quiet --single-branch --no-checkout -c http.sslBackend=schannel "https://github.com/$Repo.git" $new }
    if ($LASTEXITCODE -ne 0) {
      # Windows knows the proxy of a company, but git and Node.js only know the one in HTTPS_PROXY.
      $site = [uri]"https://github.com/$Repo"
      $proxy = [Net.WebRequest]::GetSystemWebProxy().GetProxy($site)
      if (-not $env:HTTPS_PROXY -and $proxy -and $proxy.Host -ne $site.Host) { throw "I could not download Callback. This computer reaches the internet through a proxy, and git does not know it. First run: `$env:HTTPS_PROXY = '$($proxy.AbsoluteUri)'`nThen run the same line again." }
      throw "I could not download Callback into $folder. Check your connection, the room on the disk and that you may write there, then run the same line again."
    }
    # The newest release: what reached main after it is not released yet. The whole history comes along, so an update can tell which release goes on from which.
    $release = @(& git -C $new tag --list '--sort=-v:refname' 'v[0-9]*' | Where-Object { $_ -match '^v[0-9]+(\.[0-9]+)*$' })[0]
    if ($release) { & git -C $new reset --quiet --hard $release }
    if (-not $release -or $LASTEXITCODE -ne 0) {
      Remove-Item -LiteralPath $new -Recurse -Force
      throw "I found no release of Callback to install, so I left nothing in $folder. Run the same line again later."
    }
    # A virus scanner may still look into it, and Windows does not move it then.
    for ($try = 1; $new -ne $folder; $try++) {
      try { Move-Item -LiteralPath $new $folder; break } catch {
        if ($try -eq 100) { throw "Windows would not let me move what I downloaded to $folder, because another program looks into it. Run the same line again." }
        Start-Sleep -Milliseconds 100
      }
    }
  }

  $node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 | ForEach-Object { & $_.Source -p 'process.execPath' }
  if (-not (Test-Node $node)) {
    $node = "$folder\.callback\node\node.exe"
    if (Test-Node $node) { Update-Node $folder $Flags } else { Install-Node $folder $Flags }
  }
  # Git that was cut off between two versions can leave setup.mjs without a file it starts with. With those back, it does the rest.
  foreach ($match in Select-String -LiteralPath "$folder\setup.mjs" -Pattern "^import .* from '\./(.+)';$") {
    $file = $match.Matches[0].Groups[1].Value
    if (-not (Test-Path -LiteralPath "$folder\$file")) { & git -C $folder checkout-index -- $file }
  }
  Push-Location -LiteralPath $folder
  try { & $node "$folder\setup.mjs" @Flags } finally { Pop-Location }
  $script:Code = $LASTEXITCODE
  # Windows does not let a program delete itself, so after an uninstall the Node.js in this folder is still here.
  $left = @{ 3 = "$folder\.callback"; 4 = $folder }[$script:Code]
  if ($left) {
    Set-Location $HOME
    Remove-Item -LiteralPath $left -Recurse -Force
    $script:Code = 0
  }
}

$Code = 1
try { Start-Setup $PSScriptRoot @($args) } catch { Write-Host "`n$($_.Exception.Message)`n" -ForegroundColor Red }
if ($PSCommandPath) { exit $Code } # typed into a window, this would close it
