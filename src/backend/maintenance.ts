import { wts } from "./rds.js";
import type { Query } from "./types.js";

const computer = `
if (!$env:COMPUTERNAME -or !$value.Equals($env:COMPUTERNAME, [StringComparison]::OrdinalIgnoreCase)) { throw 'Computer name mismatch.' }
`;

const state =
  wts +
  String.raw`
function Get-UserCount {
  @([TermixRds]::List() | Where-Object { $_.Id -gt 0 -and ($_.User -or $_.State -in 0,4) }).Count
}
$rebootPending = (Test-Path -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') -or
  (Test-Path -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired')
`;

const idle =
  state +
  `
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'An elevated account is required.'
}
if (Get-ScheduledTask | Where-Object { $_.TaskName -eq 'Termix-WU-Install' -or ($_.TaskName -like 'Termix-WU-*' -and $_.State -in 'Queued','Running') }) { throw 'An update job is still active.' }
if ((Get-UserCount) -ne 0) { throw 'Users are still signed in.' }
`;

const logons = String.raw`
function Get-Logons {
  $config = Get-CimInstance -Namespace root\cimv2\TerminalServices -ClassName Win32_TerminalServiceSetting
  if ($config.TerminalServerMode -ne 1) { throw 'An RD Session Host is required.' }
  $config
}
$settings = Get-Logons
`;

function setDrain(from: number, to: number) {
  return (
    computer +
    logons +
    `
if ($settings.Logons -ne '0' -or $settings.SessionBrokerDrainMode -ne ${from}) {
  throw 'Unexpected logon mode. Check the current setting before proceeding.'
}
Set-CimInstance -InputObject $settings -Property @{ SessionBrokerDrainMode = [uint32]${to} }
$updated = Get-Logons
if ($updated.SessionBrokerDrainMode -ne ${to}) { throw 'Logon mode change was not verified.' }
[pscustomobject]@{ Computer = $env:COMPUTERNAME; DrainMode = $updated.SessionBrokerDrainMode }
`
  );
}

// Only the confirmed, local worker may refresh the server's update catalog.
const catalog = String.raw`
$session = New-Object -ComObject Microsoft.Update.Session
$search = $session.CreateUpdateSearcher()
$search.Online = $false
$criteria = "IsInstalled=0 and IsHidden=0 and Type='Software' and DeploymentAction='Installation' and IsAssigned=1"
function Read-Updates($filter) {
  $result = $search.Search($filter)
  if ($result.ResultCode -ne 2) { throw 'Windows Update search incomplete.' }
  $result.Updates
}
function Blocked-By($update) {
  if ($update.EulaAccepted -ne $true) { return 'License approval required' }
  if ($update.InstallationBehavior.CanRequestUserInput -ne $false) { return 'Interactive installation required' }
}
function Get-ApprovedUpdate {
  $updates = @(Read-Updates "$criteria and UpdateID='$id' and RevisionNumber=$revision")
  if ($updates.Count -ne 1 -or $updates[0].Identity.UpdateID -ne $id -or $updates[0].Identity.RevisionNumber -ne $revision) {
    throw 'Update changed. Refresh pending updates.'
  }
  $reason = Blocked-By $updates[0]
  if ($reason) { throw $reason }
  $updates[0]
}
`;

const scheduler = String.raw`
$scheduler = New-Object -ComObject Schedule.Service
$scheduler.Connect()
$folder = $scheduler.GetFolder('\')
$name = 'Termix-WU-Install'
`;

const history = String.raw`
function Read-History {
  $count = [math]::Min(100, $search.GetTotalHistoryCount())
  if ($count -gt 0) {
    $search.QueryHistory(0, $count) | ForEach-Object {
      [pscustomobject]@{
        Time = $_.Date.ToUniversalTime().ToString('u')
        Title = $_.Title
        Operation = @('Unknown','Install','Uninstall')[$_.Operation]
        Result = @('Not started','In progress','Succeeded','Succeeded with errors','Failed','Aborted')[$_.ResultCode]
        UpdateID = $_.UpdateIdentity.UpdateID
        Revision = $_.UpdateIdentity.RevisionNumber
        Job = if ($_.ClientApplicationID -match '^Termix-WU-[0-9a-f]{32}$') { $_.ClientApplicationID }
      }
    }
  }
}
`;

// WUA cannot download or install remotely. Run the fixed script in a local one-shot task.
const worker = String.raw`
$ErrorActionPreference = 'Stop'
${scheduler}
$task = $folder.GetTask($name)
$job = $task.Definition.RegistrationInfo.Source
if ($job -notmatch '\ATermix-WU-[0-9a-f]{32}\z') { throw 'Invalid job identity.' }
try {
  $target = $task.Definition.Data | ConvertFrom-Json
  if ($target.Computer -ne $env:COMPUTERNAME -or $target.Revision -le 0) { throw 'Invalid update target.' }
  $id = [guid]::ParseExact($target.UpdateID, 'D').ToString('D')
  $revision = [int]$target.Revision
${state}
${catalog}
${history}
  $session.ClientApplicationID = $job
  $search.Online = $true
  function Assert-Idle {
    if ($rebootPending -or (New-Object -ComObject Microsoft.Update.SystemInfo).RebootRequired) { throw 'Pending restart.' }
    if ((Get-UserCount) -ne 0) { throw 'Users are still signed in.' }
  }
  function One-Update($update) {
    $list = New-Object -ComObject Microsoft.Update.UpdateColl
    if ($list.Add($update) -ne 0 -or $list.Count -ne 1) { throw 'Invalid update count.' }
    return ,$list
  }
  Assert-Idle
  $update = Get-ApprovedUpdate
  if (!$update.IsDownloaded) {
    $downloader = $session.CreateUpdateDownloader()
    $downloader.Updates = One-Update $update
    Assert-Idle
    $download = $downloader.Download()
    if ($download.ResultCode -ne 2 -or $download.GetUpdateResult(0).ResultCode -ne 2) { throw 'Download failed.' }
    $update = Get-ApprovedUpdate
  }
  if (!$update.IsDownloaded) { throw 'Update content unavailable.' }
  $installer = $session.CreateUpdateInstaller()
  $installer.ClientApplicationID = $job
  $installer.AllowSourcePrompts = $false
  $installer.IsForced = $false
  $installer.Updates = One-Update $update
  if ($installer.IsBusy -or $installer.RebootRequiredBeforeInstallation) { throw 'Windows Update unavailable.' }
  Assert-Idle
  $result = $installer.Install()
  if ($result.ResultCode -ne 2 -or $result.GetUpdateResult(0).ResultCode -ne 2) { throw 'Installation failed.' }
  if (!(Read-History | Where-Object { $_.Job -eq $job -and $_.UpdateID -eq $id -and $_.Revision -eq $revision -and $_.Operation -eq 'Install' -and $_.Result -eq 'Succeeded' })) {
    throw 'Installation not yet confirmed in history.'
  }
} finally {
  if ($folder.GetTask($name).Definition.RegistrationInfo.Source -eq $job) { $folder.DeleteTask($name, 0) }
}
`;

export const queries: Query[] = [
  {
    id: "maintenance-snapshot",
    title: "System and running services",
    script:
      state +
      `
$os = Get-CimInstance -ClassName Win32_OperatingSystem
[pscustomobject]@{
  Name = '@system'
  Computer = $env:COMPUTERNAME
  BootTime = $os.LastBootUpTime.ToUniversalTime().ToString('o')
  RebootPending = $rebootPending
  UserSessions = Get-UserCount
}
Get-CimInstance -ClassName Win32_Service -Filter "State='Running'" | Select-Object Name, DisplayName, State, StartMode`,
  },
  {
    id: "maintenance-logons",
    title: "RDS logon mode",
    script:
      logons +
      `
[pscustomobject]@{
  Computer = $env:COMPUTERNAME
  LogonsEnabled = $settings.Logons -eq '0'
  DrainMode = @('Open','Drain until restart','Drain')[$settings.SessionBrokerDrainMode]
}`,
  },
  {
    id: "maintenance-drain",
    title: "Drain an RDS host",
    input: "Computer name",
    action: true,
    script: setDrain(0, 2),
  },
  {
    id: "maintenance-open",
    title: "Reopen a drained RDS host",
    input: "Computer name",
    action: true,
    script: setDrain(2, 0),
  },
  {
    id: "maintenance-updates",
    title: "Pending software updates from the last scan",
    script:
      catalog +
      `
Read-Updates $criteria | ForEach-Object {
  $id = $_.Identity.UpdateID
  $revision = $_.Identity.RevisionNumber
  [pscustomobject]@{
    Title = $_.Title
    UpdateID = $id
    Revision = $revision
    Downloaded = $_.IsDownloaded
    BlockedBy = Blocked-By $_
    Target = "$env:COMPUTERNAME $id $revision"
  }
}`,
  },
  {
    id: "maintenance-install",
    title: "Queue one update without restarting",
    input: "Target from pending updates",
    action: true,
    script:
      String.raw`
$fields = $value -split ' '
if ($fields.Count -ne 3 -or !$env:COMPUTERNAME -or !$fields[0].Equals($env:COMPUTERNAME, [StringComparison]::OrdinalIgnoreCase) -or $fields[2] -notmatch '\A[1-9][0-9]{0,9}\z') {
  throw 'Copy the exact update target from this computer.'
}
$id = [guid]::ParseExact($fields[1], 'D').ToString('D')
$revision = [int]$fields[2]
` +
      catalog +
      idle +
      String.raw`
if ($rebootPending) { throw 'Reboot required before installation.' }
$update = Get-ApprovedUpdate
${scheduler}
$job = 'Termix-WU-' + [guid]::NewGuid().ToString('N')
$definition = $scheduler.NewTask(0)
$definition.RegistrationInfo.Source = $job
$definition.RegistrationInfo.Description = 'Install one approved Windows update without restarting'
$definition.Data = @{ Computer=$env:COMPUTERNAME; UpdateID=$id; Revision=$revision } | ConvertTo-Json -Compress
$definition.Settings.AllowDemandStart = $false
$definition.Settings.StartWhenAvailable = $false
$definition.Settings.MultipleInstances = 2
$definition.Settings.ExecutionTimeLimit = 'PT2H'
$definition.Settings.DeleteExpiredTaskAfter = 'PT2H'
$trigger = $definition.Triggers.Create(1)
$now = Get-Date
$trigger.StartBoundary = $now.AddSeconds(10).ToString('yyyy-MM-ddTHH:mm:sszzz')
$trigger.EndBoundary = $now.AddMinutes(2).ToString('yyyy-MM-ddTHH:mm:sszzz')
$action = $definition.Actions.Create(0)
$action.Path = [IO.Path]::Combine([Environment]::SystemDirectory, 'WindowsPowerShell\v1.0\powershell.exe')
$action.WorkingDirectory = [Environment]::SystemDirectory
$worker = {
${worker}
}
$action.Arguments = '-NoLogo -NoProfile -NonInteractive -EncodedCommand ' + [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($worker.ToString()))
if ((Get-UserCount) -ne 0) { throw 'Users are still signed in.' }
$task = $folder.RegisterTaskDefinition($name, $definition, 2, 'S-1-5-18', $null, 5, 'D:P(A;;FA;;;SY)(A;;FA;;;BA)')
if ($task.Definition.RegistrationInfo.Source -ne $job) { throw 'Update task registration could not be verified.' }
if ($task.State -notin 2,3,4) {
  $folder.DeleteTask($name, 0)
  throw 'Task Scheduler did not accept the requested job.'
}
[pscustomobject]@{ Computer = $env:COMPUTERNAME; UpdateID = $id; Revision = $revision; Job = $job; Task = $name; State = @('Unknown','Disabled','Queued','Ready','Running')[$task.State] }`,
  },
  {
    id: "maintenance-history",
    title: "Recent update history",
    script:
      scheduler +
      history +
      String.raw`
$folder.GetTasks(0) | Where-Object { $_.Name -eq $name -and $_.Definition.RegistrationInfo.Source -match '^Termix-WU-[0-9a-f]{32}$' } | ForEach-Object {
  $target = $_.Definition.Data | ConvertFrom-Json
  [pscustomobject]@{
    Time = if ($_.State -eq 3) { $_.NextRunTime.ToUniversalTime().ToString('u') } else { $_.LastRunTime.ToUniversalTime().ToString('u') }
    Title = 'Termix update task'
    Operation = 'Task'
    Result = @('Unknown','Disabled','Queued','Ready','Running')[$_.State]
    UpdateID = $target.UpdateID
    Revision = $target.Revision
    Job = $_.Definition.RegistrationInfo.Source
  }
}
$search = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher()
Read-History`,
  },
  {
    id: "maintenance-reboot",
    title: "Restart an idle computer",
    input: "Computer name",
    action: true,
    script:
      computer +
      idle +
      `
Restart-Computer -Confirm:$false
[pscustomobject]@{ Computer = $env:COMPUTERNAME; RestartRequested = $true }`,
  },
];
