import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { queries } from "../../src/backend/maintenance.js";
import { wts } from "../../src/backend/rds.js";

it("requires a target and confirmation for every maintenance change", () => {
  const writes = queries.filter((q) => q.action);
  expect(writes.map((q) => q.id).sort()).toEqual([
    "maintenance-drain",
    "maintenance-install",
    "maintenance-open",
    "maintenance-reboot",
  ]);
  for (const q of writes) {
    expect(q.input).toBeTruthy();
    expect(q.optional).not.toBe(true);
    expect(q.script).not.toMatch(
      /-Force\b|-AutoReboot\b|Install-Module|shutdown\.exe|AcceptEula\(|\.IsForced\s*=\s*\$true/i,
    );
  }
});

const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];
const hasPowerShell = spawnSync("pwsh", [...args, "exit 0"]).status === 0;
it.skipIf(!hasPowerShell)(
  "checks the target, sessions, drain state and exact update before changing anything",
  () => {
    const fixtures = queries.map(({ id, script }) => ({
      id,
      script,
      mock: script
        .replaceAll(wts, "")
        .replaceAll("[TermixRds]::List()", "$sessions")
        .replace(/^\$principal = .+$/m, "$principal = $admin")
        .replace("Restart-Computer", "Mock-Restart")
        .replace("Set-CimInstance", "Mock-Set")
        .replaceAll("New-Object -ComObject", "Mock-Com"),
    }));
    const harness = String.raw`
$ErrorActionPreference = 'Stop'
$env:COMPUTERNAME = 'TEST01'
$commands = @{}
foreach ($q in ([console]::In.ReadToEnd() | ConvertFrom-Json)) {
  $null = [scriptblock]::Create($q.script)
  $commands[$q.id] = [scriptblock]::Create($q.mock)
}
function Reject($id, $value, $expected) {
  try { & $commands[$id] }
  catch {
    if ($_.Exception.Message -like $expected) { return }
    throw
  }
  throw "Expected $id to reject the target."
}
function Get-CimInstance($ClassName) {
  switch ($ClassName) {
    'Win32_TerminalServiceSetting' { $config }
    'Win32_OperatingSystem' { [pscustomobject]@{ LastBootUpTime = (Get-Date) } }
    'Win32_Service' { [pscustomobject]@{ Name='Example'; State='Running' } }
  }
}
function Mock-Set($InputObject, $Property) { $InputObject.SessionBrokerDrainMode = $Property.SessionBrokerDrainMode }
function Test-Path { $pending }
function Get-ScheduledTask {}
function Mock-Restart { throw 'Unexpected restart' }
$admin = [pscustomobject]@{}
$admin | Add-Member ScriptMethod IsInRole { $true }
$sessions = @([pscustomobject]@{Id=3; User='user'; State=4})
$pending = $false
$rows = @(& $commands['maintenance-snapshot'])
if ($rows[0].Name -ne '@system' -or $rows[0].UserSessions -ne 1 -or $rows[1].Name -ne 'Example') { throw 'Wrong snapshot' }
Reject 'maintenance-reboot' 'OTHER' 'Computer name mismatch*'
Reject 'maintenance-reboot' 'TEST01' 'Users are still signed in*'
$config = [pscustomobject]@{ TerminalServerMode=0; Logons='0'; SessionBrokerDrainMode=0 }
Reject 'maintenance-drain' 'TEST01' 'An RD Session Host*'
$config.TerminalServerMode = 1
$value = 'TEST01'
if ((& $commands['maintenance-drain']).DrainMode -ne 2) { throw 'Drain failed' }
Reject 'maintenance-drain' 'TEST01' 'Unexpected logon mode*'
if ((& $commands['maintenance-open']).DrainMode -ne 0) { throw 'Reopen failed' }

$guid = '12345678-1234-1234-1234-123456789012'
$identity = [pscustomobject]@{ UpdateID=$guid; RevisionNumber=1 }
$update = [pscustomobject]@{ Identity=$identity; EulaAccepted=$true; IsDownloaded=$false; InstallationBehavior=@{CanRequestUserInput=$false} }
$agent = [pscustomobject]@{ Online=$true; ClientApplicationID=''; IsBusy=$false; IsForced=$false; AllowSourcePrompts=$false; Updates=$null }
$agent | Add-Member ScriptMethod CreateUpdateSearcher { $this }
$agent | Add-Member ScriptMethod CreateUpdateDownloader { $this }
$agent | Add-Member ScriptMethod CreateUpdateInstaller { $this }
$agent | Add-Member ScriptMethod Search {
  if ($args[0] -notlike '*IsAssigned=1*') { throw 'Unapproved search' }
  [pscustomobject]@{ ResultCode=2; Updates=@($update) }
}
$agent | Add-Member ScriptMethod GetTotalHistoryCount { $events.Count }
$agent | Add-Member ScriptMethod QueryHistory { $events }
$outcome = [pscustomobject]@{ ResultCode=2 }
$outcome | Add-Member ScriptMethod GetUpdateResult { $this }
$agent | Add-Member ScriptMethod Download {
  if ($this.Updates.Count -ne 1 -or $this.Updates[0].Identity.UpdateID -ne $guid) { throw 'Wrong download' }
  $update.IsDownloaded = $true
  if ($loginDuringDownload) { $script:sessions = @([pscustomobject]@{Id=5; User='new'; State=0}) }
  $outcome
}
$agent | Add-Member ScriptMethod Install {
  if ($this.IsForced -or $this.Updates.Count -ne 1 -or $this.Updates[0].Identity.UpdateID -ne $guid -or $this.Updates[0].Identity.RevisionNumber -ne 1) { throw 'Unexpected installation' }
  $script:events = @([pscustomobject]@{Date=(Get-Date); Title='Test'; Operation=1; ResultCode=2; UpdateIdentity=$identity; ClientApplicationID=$this.ClientApplicationID})
  $outcome
}
$events = @()
$service = [pscustomobject]@{Task=$null}
$service | Add-Member ScriptMethod Connect {}
$service | Add-Member ScriptMethod GetFolder { $this }
$service | Add-Member ScriptMethod NewTask {
  $triggers = [pscustomobject]@{}
  $triggers | Add-Member ScriptMethod Create { if ($args[0] -ne 1) {throw 'Expected time trigger'}; $script:trigger=@{}; $trigger }
  $actions = [pscustomobject]@{}
  $actions | Add-Member ScriptMethod Create { $script:exec=@{}; $exec }
  [pscustomobject]@{ RegistrationInfo=@{}; Data=''; Settings=@{}; Triggers=$triggers; Actions=$actions }
}
$service | Add-Member ScriptMethod RegisterTaskDefinition {
  param($name,$def,$flags,$user,$password,$logon,$acl)
  if ($flags -ne 2 -or $logon -ne 5 -or $user -ne 'S-1-5-18' -or $acl -ne 'D:P(A;;FA;;;SY)(A;;FA;;;BA)') {throw 'Unsafe registration'}
  if (!$trigger.EndBoundary -or $def.Settings.AllowDemandStart -or $def.Settings.ExecutionTimeLimit -ne 'PT2H' -or !$def.Settings.DeleteExpiredTaskAfter) {throw 'Task not bounded'}
  $this.Task = [pscustomobject]@{Name=$name; Definition=$def; NextRunTime=(Get-Date); State=$taskState}
  $this.Task
}
$service | Add-Member ScriptMethod GetTask { $this.Task }
$service | Add-Member ScriptMethod GetTasks { if ($this.Task) { $this.Task } }
$service | Add-Member ScriptMethod DeleteTask { if ($args[0] -ne $this.Task.Name) { throw 'Wrong cleanup target' }; $this.Task=$null }
function Mock-Com($class) {
  switch ($class) {
    'Schedule.Service' { $service }
    'Microsoft.Update.Session' { $agent }
    'Microsoft.Update.SystemInfo' { [pscustomobject]@{RebootRequired=$false} }
    'Microsoft.Update.UpdateColl' { return ,([System.Collections.ArrayList]::new()) }
    default { throw "Unexpected COM class $class" }
  }
}
$value = (& $commands['maintenance-updates']).Target
Reject 'maintenance-install' "TEST01 $guid 1;other" 'Copy the exact*'
Reject 'maintenance-install' $value 'Users are still signed in*'
$sessions = @()
Reject 'maintenance-install' "TEST01 $guid 2" 'Update changed*'
$pending = $true
Reject 'maintenance-install' $value 'Reboot required*'
$pending = $false
$update.EulaAccepted = $false
Reject 'maintenance-install' $value 'License approval*'
$update.EulaAccepted = $true
$taskState = 1
Reject 'maintenance-install' $value 'Task Scheduler did not accept*'
if ($service.Task) {throw 'Failed registration was not cleaned up'}
$taskState = 3
$task = & $commands['maintenance-install']
if ($task.State -ne 'Ready' -or $task.Job -ne (& $commands['maintenance-history']).Job) { throw 'Missing scheduled job' }
$code = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String(($exec.Arguments -split ' ')[-1]))
if ($code.Contains($guid) -or $code.Contains($env:COMPUTERNAME)) {throw 'Target leaked into command'}
$commands['worker'] = [scriptblock]::Create($code)
$identity.RevisionNumber = 2
Reject 'worker' '' 'Update changed*'
if ($service.Task -or $events.Count -or !$agent.Online) {throw 'Stale assignment was not rejected using current policy'}
$identity.RevisionNumber = 1
$task = & $commands['maintenance-install']
$loginDuringDownload = $true
Reject 'worker' '' 'Users are still signed in*'
if ($service.Task -or $events.Count) { throw 'Cleanup after interruption failed' }
$sessions = @()
$loginDuringDownload = $false
$update.IsDownloaded = $false
$task = & $commands['maintenance-install']
& $commands['worker']
$last = & $commands['maintenance-history']
if ($service.Task -or $last.Job -ne $task.Job -or $last.Result -ne 'Succeeded') {throw 'Wrong task result or cleanup'}
`;
    const result = spawnSync("pwsh", [...args, harness], {
      input: JSON.stringify(fixtures),
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status, result.stderr).toBe(0);
  },
  15000,
);
