$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class FgWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int maxCount);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("kernel32.dll")] public static extern uint GetTickCount();
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
}
"@
$handle = [FgWin]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 1024
[void][FgWin]::GetWindowText($handle, $sb, 1024)
$processId = [uint32]0
[void][FgWin]::GetWindowThreadProcessId($handle, [ref]$processId)
$info = New-Object FgWin+LASTINPUTINFO
$info.cbSize = [uint32][System.Runtime.InteropServices.Marshal]::SizeOf($info)
[void][FgWin]::GetLastInputInfo([ref]$info)
$idle = [math]::Round(([FgWin]::GetTickCount() - $info.dwTime) / 1000)
$title = $sb.ToString()
$processName = ''
if ($processId -gt 0) {
  $p = Get-Process -Id $processId
  if ($p) { $processName = $p.ProcessName }
}
# 顺便把当前开着的进程名（去重）带回去，用来算「软件单纯打开的时间」
$procs = @(Get-Process | ForEach-Object { $_.ProcessName } | Sort-Object -Unique)
[pscustomobject]@{ title = $title; process = $processName; idleSeconds = $idle; procs = $procs } | ConvertTo-Json -Compress
