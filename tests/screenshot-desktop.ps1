# Run the headed browser on a temporary desktop so it cannot take keyboard
# focus from another app. Never switch the user's desktop.
param([string] $Node, [switch] $Store)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class ScreenshotDesktop {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo {
        public int size;
        public string reserved, desktop, title;
        public int x, y, width, height, columns, rows, attributes, flags;
        public short showWindow, reservedBytes;
        public IntPtr reservedData, stdin, stdout, stderr;
    }
    struct ProcessInfo {
        public IntPtr process, thread;
        public int processId, threadId;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, uint flags, uint access, IntPtr security);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string exe, string args, IntPtr process, IntPtr thread,
        bool inherit, uint flags, IntPtr env, string cwd, ref StartupInfo startup, out ProcessInfo child);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr handle, out uint code);

    public static int Run(string node, string cwd, bool store) {
        var startup = new StartupInfo {
            size = Marshal.SizeOf(typeof(StartupInfo)),
            desktop = "SnapScrape-" + Guid.NewGuid().ToString("N")
        };
        var desktop = CreateDesktop(startup.desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x1ff, IntPtr.Zero);
        if (desktop == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            var args = "node tests/screenshots.mjs --on-desktop" + (store ? " --store" : "");
            ProcessInfo child;
            if (!CreateProcess(node, args, IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, cwd, ref startup, out child))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            CloseHandle(child.thread);
            try {
                uint code;
                if (WaitForSingleObject(child.process, uint.MaxValue) != 0 || !GetExitCodeProcess(child.process, out code))
                    throw new Win32Exception(Marshal.GetLastWin32Error());
                return (int)code;
            } finally {
                CloseHandle(child.process);
            }
        } finally {
            CloseDesktop(desktop);
        }
    }
}
'@
exit [ScreenshotDesktop]::Run($Node, $PWD.Path, $Store.IsPresent)
