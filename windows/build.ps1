param([string]$Package)
$ErrorActionPreference = 'Stop'
$version = '1.0.4370.26'
$sha = '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$out = Join-Path $PSScriptRoot '..\native'
$temp = Join-Path ([IO.Path]::GetTempPath()) ('cam-sdk-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $out,$temp -Force | Out-Null
try {
    if (!$Package) {
        $Package = Join-Path $temp 'sdk.zip'
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -UseBasicParsing "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$version/microsoft.web.webview2.$version.nupkg" -OutFile $Package
    }
    if ((Get-FileHash -LiteralPath $Package -Algorithm SHA256).Hash -ne $sha) { throw 'WebView2 SDK digest mismatch' }
    Expand-Archive -LiteralPath $Package -DestinationPath "$temp\src"
    foreach ($part in 'Core','WinForms') {
        Copy-Item -LiteralPath "$temp\src\lib\net462\Microsoft.Web.WebView2.$part.dll" -Destination $out -Force
    }
    Copy-Item -LiteralPath "$temp\src\runtimes\win-x86\native\WebView2Loader.dll" -Destination $out -Force
    foreach ($part in 'LICENSE','NOTICE') {
        Copy-Item -LiteralPath "$temp\src\$part.txt" -Destination "$out\WebView2-$part.txt" -Force
    }
    & "$env:SystemRoot\Microsoft.NET\Framework\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x86 /optimize+ /debug- /r:System.Windows.Forms.dll /r:System.Drawing.dll /r:Microsoft.CSharp.dll "/r:$out\Microsoft.Web.WebView2.Core.dll" "/r:$out\Microsoft.Web.WebView2.WinForms.dll" "/out:$out\Claude Code Appearance Manager.exe" "/win32icon:$PSScriptRoot\..\icon.ico" "$PSScriptRoot\Launcher.cs" "$PSScriptRoot\Identity.cs"
    if ($LASTEXITCODE) { throw 'Launcher build failed' }
} finally {
    if ((Split-Path -Leaf $temp) -match '^cam-sdk-[a-f0-9-]{36}$' -and (Resolve-Path $temp).Path -eq [IO.Path]::GetFullPath($temp)) {
        Remove-Item -LiteralPath $temp -Recurse -Force
    }
}
