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
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, EntryPoint = "ExtractIconExW")]
    public static extern uint ExtractIconEx(string file, int index, [Out] IntPtr[] large, [Out] IntPtr[] small, uint count);
    [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr handle);
}
'@
    $items = @()
    foreach ($resource in @($request.items)) {
      $item = @{ path = [string]$resource.path; index = [int]$resource.index }
      $large = [IntPtr[]]::new(1); $small = [IntPtr[]]::new(1)
      $icon = $null; $bitmap = $null; $stream = $null
      try {
        if (Test-Path -LiteralPath $resource.path -PathType Leaf) {
          $count = [ShortcutIconResource]::ExtractIconEx([string]$resource.path, [int]$resource.index, $large, $small, 1)
          if ($count -gt 0 -and $large[0] -ne [IntPtr]::Zero) {
            $icon = [Drawing.Icon]::FromHandle($large[0])
            $bitmap = $icon.ToBitmap()
            $stream = [IO.MemoryStream]::new()
            $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
            $item.icon = 'data:image/png;base64,' + [Convert]::ToBase64String($stream.ToArray())
          }
        }
      } catch { }
      finally {
        if ($stream) { $stream.Dispose() }
        if ($bitmap) { $bitmap.Dispose() }
        if ($icon) { $icon.Dispose() }
        if ($large[0] -ne [IntPtr]::Zero) { [void][ShortcutIconResource]::DestroyIcon($large[0]) }
        if ($small[0] -ne [IntPtr]::Zero) { [void][ShortcutIconResource]::DestroyIcon($small[0]) }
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
