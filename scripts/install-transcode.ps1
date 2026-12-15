param(
    [string]$Version = '__SHUMAI_CLI_VERSION__',
    [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Shumai\bin'),
    [switch]$NoModifyPath,
    [ValidateSet('Ask', 'Daemon', 'Foreground', 'InstallOnly')]
    [string]$Mode = 'Ask'
)

function Initialize-ShumaiMediaTools {
    $packages = [ordered]@{
        'ImageMagick.Q16-HDRI' = @('magick')
        'oschwartz10612.Poppler' = @('pdftoppm')
        'OliverBetz.ExifTool' = @('exiftool')
    }
    foreach ($id in $packages.Keys) {
        $missing = @($packages[$id] | Where-Object { !(Get-Command $_ -CommandType Application -ErrorAction SilentlyContinue) })
        if (!$missing.Count) { continue }
        if (Get-Command winget -CommandType Application -ErrorAction SilentlyContinue) {
            Write-Output "Installing $id for $($missing -join ', ')"
            & winget install --id $id --exact --source winget
            if ($LASTEXITCODE -ne 0) { Write-Warning "WinGet returned $LASTEXITCODE for $id." }
            # Keep custom shell paths and pick up additions made by the installer.
            foreach ($scope in @('Machine', 'User')) {
                foreach ($entry in ([Environment]::GetEnvironmentVariable('Path', $scope) -split ';')) {
                    if ($entry -and ($env:Path -split ';') -notcontains $entry) { $env:Path += ";$entry" }
                }
            }
        }
        foreach ($tool in $missing) {
            if (!(Get-Command $tool -CommandType Application -ErrorAction SilentlyContinue)) {
                Write-Warning "Missing $tool. Install $id and add $tool to PATH."
            }
        }
    }
    if (!(Get-Command dcraw_emu -CommandType Application -ErrorAction SilentlyContinue)) {
        Write-Warning 'For RAW files without embedded previews, install LibRaw and add dcraw_emu.exe to PATH.'
    }
    foreach ($encoder in @('h264_nvenc', 'h264_qsv', 'h264_amf')) {
        & (Join-Path $temporary 'ffmpeg.exe') -nostdin -loglevel quiet -f lavfi -i color=size=1280x720:duration=1 -c:v $encoder -f null -
        if ($LASTEXITCODE -eq 0) {
            Write-Output "Hardware encoding works with $encoder. Select Auto Detect in Shumai."
            return
        }
    }
    Write-Warning 'No working H.264 hardware encoder detected. Software encoding is available.'
}

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Version = $Version -replace '^v', ''
if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)?$') {
    throw 'Use a release installer or pass -Version X.Y.Z'
}
if (-not [IO.Path]::IsPathRooted($InstallDir)) { throw '-InstallDir must be an absolute path' }
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Use install-transcode.sh on macOS or Linux' }
# Read the native OS architecture from the machine environment, avoiding both
# process emulation and PSReadLine's conflicting RuntimeInformation type on PS 5.1.
$architecture = [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE', 'Machine')
if (!$architecture) { $architecture = $env:PROCESSOR_ARCHITEW6432 }
if (!$architecture) { $architecture = $env:PROCESSOR_ARCHITECTURE }
$architecture = "$architecture".ToLowerInvariant()
switch ($architecture) {
    'arm64' { $arch = 'arm64' }
    'amd64' { $arch = 'x64' }
    'x64' { $arch = 'x64' }
    default { throw "Unsupported CPU architecture: $architecture" }
}
$runtime = Join-Path $InstallDir '.shumai-transcode'
$destination = Join-Path $InstallDir 'shumai-transcode.cmd'
if (Test-Path -LiteralPath (Join-Path $InstallDir 'shumai-transcode.exe')) {
    throw 'An existing shumai-transcode.exe would shadow the launcher. Move it first or choose -InstallDir.'
}
if ((Test-Path -LiteralPath $runtime) -and ((Get-Item -LiteralPath $runtime -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw 'Refusing to install into a linked runtime directory'
}
$marker = Join-Path $InstallDir '.shumai-transcode-install'
if (Test-Path -LiteralPath $destination) {
    if ((Get-Item -LiteralPath $destination).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Refusing to replace a linked installation' }
    if (!(Test-Path -LiteralPath $marker) -or (Get-Content -LiteralPath $marker -Raw).Trim() -ne 'shumai-transcode') {
        throw "Refusing to replace an unmanaged installation at $destination; choose -InstallDir"
    }
}
$temporary = Join-Path ([IO.Path]::GetTempPath()) ([IO.Path]::GetRandomFileName())
$staged = $null
try {
    $null = New-Item -ItemType Directory -Path $temporary
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $base = 'https://github.com/shumaiOne/shumai/releases/download'
    if ($env:SHUMAI_TRANSCODE_RELEASE_BASE_URL) { $base = $env:SHUMAI_TRANSCODE_RELEASE_BASE_URL.TrimEnd('/') }
    $base = "$base/v$Version"
    $archive = "shumai-transcode-v$Version-windows-$arch.zip"
    $manifest = Join-Path $temporary 'checksums.txt'
    $workflowRun = ''
    # WORKFLOW_ARTIFACTS
    if ($workflowRun) {
        Set-Content -LiteralPath $manifest -Value $workflowHashes -Encoding ASCII
    } else {
        Invoke-WebRequest -UseBasicParsing -Uri "$base/checksums.txt" -OutFile $manifest
    }
    $pattern = '^[a-f0-9]{64}  ' + [regex]::Escape($archive) + '$'
    $matchesChecksum = @(Get-Content -LiteralPath $manifest | Where-Object { $_ -cmatch $pattern })
    if ($matchesChecksum.Count -ne 1) { throw "Missing or ambiguous checksum for $archive" }
    $archivePath = Join-Path $temporary $archive
    if ($workflowRun) {
        if (!(Get-Command gh -ErrorAction SilentlyContinue)) { throw 'Install GitHub CLI and run gh auth login first' }
        & gh run download $workflowRun --repo $workflowRepo --name "transcode-windows-$arch" --dir $temporary
        if ($LASTEXITCODE -ne 0) { throw "Could not download from run $workflowRun. Check gh auth status and artifact expiration." }
    } else {
        Invoke-WebRequest -UseBasicParsing -Uri "$base/$archive" -OutFile $archivePath
    }
    function Test-ShumaiDownload([string]$File, [string]$Digest) {
        $hasher = [Security.Cryptography.SHA256]::Create()
        try {
            $stream = [IO.File]::OpenRead($File)
            try { $actual = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
            finally { $stream.Dispose() }
        }
        finally { $hasher.Dispose() }
        if ($actual -cne $Digest) { throw 'Download checksum does not match; existing installation preserved' }
    }
    Test-ShumaiDownload $archivePath ($matchesChecksum[0].Substring(0, 64))
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($archivePath, $temporary)
    $executable = Join-Path $temporary 'shumai-transcode.exe'
    if (!(Test-Path -LiteralPath $executable -PathType Leaf)) { throw 'Archive does not contain the transcoder executable' }
    Push-Location -LiteralPath $temporary
    try { $binaryVersion = & $executable --version } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0 -or "$binaryVersion".Trim() -ne $Version) { throw 'Downloaded transcoder version does not match' }
    $ffVersion = '8.1.2-5'
    if ($arch -eq 'arm64') {
        $build = 'winarm64'
        $digest = 'aebd5b2c3d2839160722051525134f91e8a30cae89779e6e0ed8a485b34dbdc7'
    } else {
        $build = 'win64'
        $digest = '4bb79f3d1e4092404eafe3fb3b0101e196f8eb00355201f60314e5ba21447b82'
    }
    $zip = Join-Path $temporary 'jellyfin.zip'
    $url = "https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v$ffVersion/jellyfin-ffmpeg_${ffVersion}_portable_${build}-clang-gpl.zip"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip
    Test-ShumaiDownload $zip $digest
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $temporary)
    foreach ($tool in @('ffmpeg.exe','ffprobe.exe')) {
        & (Join-Path $temporary $tool) -version | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Cannot run $tool" }
    }
    Write-Output "Verified Jellyfin FFmpeg and FFprobe $ffVersion ($build)"
    Initialize-ShumaiMediaTools
    $null = New-Item -ItemType Directory -Path $runtime -Force
    foreach ($tool in @('ffmpeg.exe', 'ffprobe.exe', 'shumai-transcode.exe')) {
        Copy-Item -LiteralPath (Join-Path $temporary $tool) -Destination $runtime -Force
    }
    $staged = Join-Path $InstallDir ([IO.Path]::GetRandomFileName())
    # Keep Jellyfin off the user's global PATH. Only the worker inherits it.
    $launcher = @'
@echo off
setlocal
set "PATH=%~dp0.shumai-transcode;%PATH%"
"%~dp0.shumai-transcode\shumai-transcode.exe" %*
exit /b %errorlevel%
'@
    Set-Content -LiteralPath $staged -Value $launcher -Encoding ASCII
    Set-Content -LiteralPath $marker -Value 'shumai-transcode' -Encoding ASCII
    # PowerShell 5.1 converts $null to an empty string for string parameters.
    if (Test-Path -LiteralPath $destination) { [IO.File]::Replace($staged, $destination, [NullString]::Value) }
    else { [IO.File]::Move($staged, $destination) }
    $staged = $null
    if (!$NoModifyPath) {
        $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
        if (($userPath -split ';') -notcontains $InstallDir) {
            [Environment]::SetEnvironmentVariable('Path', "$InstallDir;$userPath", 'User')
        }
        Write-Output 'Open a new terminal to use the updated user PATH.'
    }
    Write-Output "Installed shumai-transcode $Version to $destination"
    $resolved = Get-Command shumai-transcode -ErrorAction SilentlyContinue
    if ($resolved -and $resolved.Source -ne $destination) { Write-Output "Your PATH currently selects another installation: $($resolved.Source)" }
}
finally {
    if ($staged -and (Test-Path -LiteralPath $staged)) { Remove-Item -LiteralPath $staged -Force }
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Recurse -Force }
}

if ($Mode -eq 'Ask' -and [Console]::IsInputRedirected) { $Mode = 'InstallOnly' }
while ($Mode -eq 'Ask') {
    Write-Host 'How would you like to run shumai-transcode?'
    Write-Host '  2. Background daemon (no automatic startup)'
    Write-Host '  3. Foreground (default, Ctrl+C to stop)'
    Write-Host '  4. Install only'
    $choice = Read-Host 'Select [2/3/4] (default: 3)'
    switch ($choice) {
        '2' { $Mode = 'Daemon' }
        '3' { $Mode = 'Foreground' }
        ''  { $Mode = 'Foreground' }
        '4' { $Mode = 'InstallOnly' }
        default { Write-Host 'Choose one of the listed numbers.' }
    }
}
switch ($Mode) {
    'Daemon' { & $destination -d }
    'Foreground' { & $destination }
    'InstallOnly' { Write-Output "Installed only. Run $destination from your deployment directory to start." }
}
if ($Mode -ne 'InstallOnly' -and $LASTEXITCODE -ne 0) { throw "Worker exited with code $LASTEXITCODE" }
