# Capture only the test browser's client area, including Chrome's toolbar and
# side panel. PrintWindow never samples the desktop or overlapping windows.
param([int] $BrowserId, [int] $Width, [int] $Height, [string] $Path)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class BrowserWindow {
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string name, IntPtr title);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out int processId);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect bounds);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    public struct Rect { public int Left, Top, Right, Bottom; }
}
'@
[void][BrowserWindow]::SetProcessDPIAware()
# A transient tooltip can be reported as MainWindowHandle.
$window = [IntPtr]::Zero
$owner = 0
$rect = New-Object BrowserWindow+Rect
do {
    $window = [BrowserWindow]::FindWindowEx([IntPtr]::Zero, $window, 'Chrome_WidgetWin_1', [IntPtr]::Zero)
    if ($window -eq [IntPtr]::Zero) { throw "No ${Width}x${Height} Chrome window for process $BrowserId" }
    [void][BrowserWindow]::GetWindowThreadProcessId($window, [ref] $owner)
} until ($owner -eq $BrowserId -and [BrowserWindow]::GetClientRect($window, [ref] $rect) -and
    $rect.Right -eq $Width -and $rect.Bottom -eq $Height)
$bitmap = [System.Drawing.Bitmap]::new($Width, $Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$dc = $graphics.GetHdc()
try {
    # PW_CLIENTONLY | PW_RENDERFULLCONTENT
    if (![BrowserWindow]::PrintWindow($window, $dc, 3)) { throw 'Could not capture Chrome' }
} finally {
    $graphics.ReleaseHdc($dc)
    $graphics.Dispose()
}
try {
    $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
    $bitmap.Dispose()
}
