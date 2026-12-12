import type { Query } from "./types.js";

// WTS supplies the full account name and numeric state even on localized hosts.
export const wts = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class TermixRds {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct Session {
        public int Environment, State, Id;
        public string Station, Host, User, Domain, Farm;
    }
    [DllImport("wtsapi32.dll", ExactSpelling = true, SetLastError = true)]
    static extern bool WTSEnumerateSessionsExW(IntPtr server, ref int level, int filter, out IntPtr buffer, out int count);
    [DllImport("wtsapi32.dll", ExactSpelling = true)]
    static extern bool WTSFreeMemoryExW(int type, IntPtr buffer, int count);
    public static Session[] List() {
        int level = 1, count;
        IntPtr buffer;
        if (!WTSEnumerateSessionsExW(IntPtr.Zero, ref level, 0, out buffer, out count))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        try {
            var result = new Session[count];
            int size = Marshal.SizeOf(typeof(Session));
            for (int i = 0; i < count; i++)
                result[i] = (Session)Marshal.PtrToStructure(IntPtr.Add(buffer, i * size), typeof(Session));
            return result;
        } finally {
            WTSFreeMemoryExW(2, buffer, count);
        }
    }
}
'@
`;

const sessions =
  wts +
  String.raw`
function Get-Session {
  foreach ($s in [TermixRds]::List()) {
    if (!$s.User -or $s.Id -le 0 -or $s.State -notin 0,4) { continue }
    $account = if ($s.Domain) { $s.Domain + '\' + $s.User } else { $s.User }
    [pscustomobject]@{
      User = $account
      Id = $s.Id
      State = if ($s.State -eq 0) { 'Active' } else { 'Disconnected' }
      Station = $s.Station
      Target = "$($s.Id) $account"
    }
  }
}
`;

const action =
  sessions +
  String.raw`
Add-Type -Name Wts -Namespace Termix -MemberDefinition @'
[DllImport("wtsapi32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
public static extern bool WTSSendMessageW(IntPtr server, int id, string title, int titleBytes, string text, int textBytes, int style, int seconds, out int response, bool wait);
[DllImport("wtsapi32.dll", ExactSpelling = true)]
public static extern bool WTSDisconnectSession(IntPtr server, int id, bool wait);
[DllImport("wtsapi32.dll", ExactSpelling = true)]
public static extern bool WTSLogoffSession(IntPtr server, int id, bool wait);
'@
function Get-Target($target, $state) {
  $matchesFound = @(Get-Session | Where-Object {
    $_.Target.Equals($target, [StringComparison]::OrdinalIgnoreCase) -and $_.Station -ne 'Console' -and $_.State -eq $state
  })
  if ($matchesFound.Count -ne 1) { throw 'Session or state changed. Refresh sessions and verify the target.' }
  $matchesFound[0]
}
`;

export const queries: Query[] = [
  {
    id: "rds-sessions",
    title: "Active and disconnected sessions",
    input: "User contains",
    optional: true,
    script:
      sessions +
      `Get-Session | Where-Object { !$value -or $_.User.IndexOf($value, [StringComparison]::OrdinalIgnoreCase) -ge 0 }`,
  },
  {
    id: "rds-fslogix",
    title: "Recent FSLogix warnings and errors",
    input: "Message contains",
    optional: true,
    script: `
$logs = @(Get-WinEvent -ListLog '*FSLogix*' | Where-Object { $_.IsEnabled -and $_.LogName -match '/(Admin|Operational)$' })
if (!$logs.Count) { throw 'No enabled FSLogix logs found.' }
try {
  Get-WinEvent -FilterHashtable @{LogName=$logs.LogName; Level=1,2,3; StartTime=(Get-Date).AddDays(-7)} -MaxEvents 500 |
    Where-Object { !$value -or ([string]$_.Message).IndexOf($value, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
    Select-Object @{n='Time';e={$_.TimeCreated.ToUniversalTime().ToString('u')}}, LogName, Id, LevelDisplayName,
      @{n='Message';e={([string]$_.Message).Substring(0, [math]::Min(1000, ([string]$_.Message).Length))}}
} catch {
  if ($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*') { throw }
}`,
  },
  {
    id: "rds-message",
    title: "Message one active session",
    input: "Target | Message",
    action: true,
    script:
      action +
      String.raw`
$parts = $value -split '\|', 2
if ($parts.Count -ne 2 -or !$parts[1].Trim() -or $parts[1].Length -gt 500 -or $parts[1] -match '[\x00-\x1f]') { throw 'Enter Target | Message (up to 500 characters).' }
$text = $parts[1].Trim()
$title = 'Termix'
$reply = 0
$s = Get-Target $parts[0].Trim() 'Active'
if (![Termix.Wts]::WTSSendMessageW([IntPtr]::Zero, $s.Id, $title, $title.Length * 2, $text, $text.Length * 2, 0, 60, [ref]$reply, $false)) { throw 'Windows rejected the message.' }
[pscustomobject]@{ Target = $s.Target; Sent = $true }`,
  },
  {
    id: "rds-disconnect",
    title: "Disconnect an active session",
    input: "Target from the sessions table",
    action: true,
    script:
      action +
      `
$s = Get-Target $value 'Active'
if (![Termix.Wts]::WTSDisconnectSession([IntPtr]::Zero, $s.Id, $false)) { throw 'Disconnect failed.' }
[pscustomobject]@{ Target = $s.Target; DisconnectRequested = $true }`,
  },
  {
    id: "rds-logoff",
    title: "Sign out a disconnected session (unsaved work will be lost)",
    input: "Target from the sessions table",
    action: true,
    script:
      action +
      `
$s = Get-Target $value 'Disconnected'
if (![Termix.Wts]::WTSLogoffSession([IntPtr]::Zero, $s.Id, $false)) { throw 'Sign-out failed.' }
[pscustomobject]@{ Target = $s.Target; SignOutRequested = $true }`,
  },
];
