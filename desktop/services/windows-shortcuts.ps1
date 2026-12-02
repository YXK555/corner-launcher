$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ProgressPreference = 'SilentlyContinue'

# This fixed script only receives JSON data on stdin. Never evaluate a path as code.
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$response = switch ($request.operation) {
  'roots' {
    $folders = @(@{ folder = 'DesktopDirectory'; source = 'desktop' }, @{ folder = 'CommonDesktopDirectory'; source = 'desktop' }, @{ folder = 'Programs'; source = 'startmenu' }, @{ folder = 'CommonPrograms'; source = 'startmenu' })
    $locations = @($folders | ForEach-Object { $folderPath = [Environment]::GetFolderPath($_.folder); if ($folderPath) { @{ path = $folderPath; source = $_.source } } })
    $paths = @($locations | ForEach-Object { $_.path } | Select-Object -Unique)
    @{ paths = $paths; locations = $locations }
  }
  'resolve' {
    $wsh = New-Object -ComObject WScript.Shell
    $items = @()
    foreach ($itemPath in @($request.paths)) {
      $item = @{ path = [string]$itemPath; exists = $false; resolvedTarget = ''; arguments = ''; workingDirectory = ''; iconLocation = ''; error = $false }
      if (Test-Path -LiteralPath $itemPath -PathType Leaf) {
        $item.exists = $true
        try {
          $link = $wsh.CreateShortcut([string]$itemPath)
          $item.resolvedTarget = [string]$link.TargetPath
          $item.arguments = [string]$link.Arguments
          $item.workingDirectory = [string]$link.WorkingDirectory
          $item.iconLocation = [string]$link.IconLocation
          [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($link)
        } catch { $item.error = $true }
      }
      $items += $item
    }
    [void][Runtime.InteropServices.Marshal]::FinalReleaseComObject($wsh)
    @{ items = $items }
  }
  'icons' {
    Add-Type -AssemblyName System.Drawing
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ShortcutIconResource {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, EntryPoint = "SHDefExtractIconW")]
    public static extern int ExtractIcon(string file, int index, uint flags, out IntPtr large, IntPtr small, uint size);
    [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr handle);
}
'@
    $items = @()
    foreach ($resource in @($request.items)) {
      $item = @{ path = [string]$resource.path; index = [int]$resource.index }
      $large = [IntPtr]::Zero
      $icon = $null; $bitmap = $null; $stream = $null
      try {
        if (Test-Path -LiteralPath $resource.path -PathType Leaf) {
          # Request the embedded high-resolution frame, not the 32 px system large icon.
          $result = [ShortcutIconResource]::ExtractIcon([string]$resource.path, [int]$resource.index, 0, [ref]$large, [IntPtr]::Zero, 256)
          if ($result -eq 0 -and $large -ne [IntPtr]::Zero) {
            $icon = [Drawing.Icon]::FromHandle($large)
            $bitmap = $icon.ToBitmap()
            $stream = [IO.MemoryStream]::new()
            $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
            # Keep detailed images below the existing 200 KB data-URL persistence limit.
            if ($stream.Length -gt 149000) {
              $scaled = [Drawing.Bitmap]::new($bitmap, [Drawing.Size]::new(192, 192))
              $bitmap.Dispose(); $bitmap = $scaled; $stream.SetLength(0)
              $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
            }
            $item.icon = 'data:image/png;base64,' + [Convert]::ToBase64String($stream.ToArray())
          }
        }
      } catch { }
      finally {
        if ($stream) { $stream.Dispose() }
        if ($bitmap) { $bitmap.Dispose() }
        if ($icon) { $icon.Dispose() }
        if ($large -ne [IntPtr]::Zero) { [void][ShortcutIconResource]::DestroyIcon($large) }
      }
      $items += $item
    }
    @{ items = $items }
  }
  'installed' {
    $items = @()
    $registryRoots = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths', 'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths')
    foreach ($root in $registryRoots) {
      if (Test-Path -LiteralPath $root) {
        foreach ($key in @(Get-ChildItem -LiteralPath $root -ErrorAction SilentlyContinue | Select-Object -First 2000)) {
          try {
            $exe = [string]$key.GetValue('')
            if ($exe) { $items += @{ name = [IO.Path]::GetFileNameWithoutExtension($key.PSChildName); path = [Environment]::ExpandEnvironmentVariables($exe.Trim('"')) } }
          } catch { }
        }
      }
    }
    $programRoots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Programs' })) | Where-Object { $_ } | Select-Object -Unique
    @{ items = @($items); programRoots = @($programRoots) }
  }
  'elevate' {
    # The application remains unelevated; Windows prompts for this one launch.
    Start-Process -FilePath ([string]$request.path) -Verb RunAs -ErrorAction Stop
    @{ launched = $true }
  }
  default { throw 'Unsupported native operation.' }
}
[Console]::Out.Write(($response | ConvertTo-Json -Depth 8 -Compress))
