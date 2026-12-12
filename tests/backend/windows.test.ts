import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { queries as ad } from "../../src/backend/ad.js";
import { queries as files } from "../../src/backend/files.js";
import { queries as hyperv } from "../../src/backend/hyperv.js";
import { queries as print } from "../../src/backend/print.js";
import { queries as rds } from "../../src/backend/rds.js";

const queries = [...ad, ...files, ...hyperv, ...print, ...rds];

it("exposes only the intended, targeted writes", () => {
  expect(new Set(queries.map((q) => q.id)).size).toBe(queries.length);
  const writes = queries.filter((q) => q.action);
  expect(writes.map((q) => q.id).sort()).toEqual([
    "hyperv-checkpoint",
    "hyperv-shutdown",
    "hyperv-start",
    "rds-disconnect",
    "rds-logoff",
    "rds-message",
  ]);
  for (const q of writes) {
    expect(q.input).toBeTruthy();
    expect(q.optional).not.toBe(true);
    expect(q.script).not.toMatch(/-Force\b|-TurnOff\b|Invoke-Expression/i);
  }
  for (const q of queries.filter((q) => !q.action)) {
    expect(q.script).not.toMatch(
      /(?:Start|Stop|Checkpoint)-VM\b|WTS(?:Logoff|Disconnect)Session|WTSSendMessage/,
    );
  }
});

const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];
const hasPowerShell = spawnSync("pwsh", [...args, "exit 0"]).status === 0;
it.skipIf(!hasPowerShell)(
  "parses scripts and exercises guards against simulated Windows data",
  () => {
    const script = String.raw`
$ErrorActionPreference = 'Stop'
$commands = @{}
foreach ($q in ([console]::In.ReadToEnd() | ConvertFrom-Json)) {
  $commands[$q.id] = [scriptblock]::Create($q.script)
}
function Get-ADUser { [pscustomobject]@{ SID=@{AccountDomainSid=@{Value="S-1-5-21-1"}}; PrimaryGroupID=513; MemberOf=@("CN=Staff") } }
function Get-ADGroup($Identity) { [pscustomobject]@{ Name=$Identity } }
$value='demo'
$groups=@(& $commands['ad-memberships'])
if ($groups.Count -ne 2 -or $groups[0].Name -ne 'S-1-5-21-1-513' -or !$groups[0].Primary -or $groups[1].Name -ne 'CN=Staff' -or $groups[1].Primary) { throw 'User group resolution failed.' }
function Expect-Rejection($query, $value, $expected) {
  try { & $commands[$query] }
  catch {
    if ($_.Exception.Message -like $expected) { return }
    throw
  }
  throw "Expected $query to reject its input."
}
function Get-ADUser { throw 'Unexpected directory request' }
Expect-Rejection 'ad-users' '*)(objectClass=*' 'Enter a name*'
function Get-SmbShare { [pscustomobject]@{ Name='Reports'; Path='\\remote\share' } }
Expect-Rejection 'files-ntfs' '*' 'Expected one exact*'
Expect-Rejection 'files-ntfs' 'Reports' 'Expected a local disk*'
function Get-Printer { [pscustomobject]@{ Name='Office' } }
function Get-PrintJob {
  [pscustomobject]@{ ID=1; JobStatus='Printing'; SubmittedTime=(Get-Date).AddMinutes(-25) }
  [pscustomobject]@{ ID=2; JobStatus='Printing'; SubmittedTime=(Get-Date) }
}
$value = 'Office'
$jobs = @(& $commands['print-jobs'])
if ($jobs.Count -ne 2 -or !$jobs[0].Check -or $jobs[1].Check) { throw 'Wrong stalled job' }
function Get-VM { [pscustomobject]@{ Id=$id; State='Off' } }
function Stop-VM { throw 'Unexpected VM shutdown' }
Expect-Rejection 'hyperv-shutdown' '12345678-1234-1234-1234-123456789012' 'VM must be running*'
function Get-Session { [pscustomobject]@{ Target='3 LAB\user'; State='Active'; Station='RDP-Tcp#1' } }
$target = $commands['rds-logoff'].Ast.Find({
  param($node)
  $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-Target'
}, $true)
. ([scriptblock]::Create($target.Extent.Text))
if ((Get-Target '3 LAB\user' 'Active').State -ne 'Active') { throw 'Missing active session' }
$commands['target'] = { Get-Target $value 'Disconnected' }
Expect-Rejection 'target' '3 LAB\user' 'Session or state changed*'
$commands['target'] = { Get-Target $value 'Active' }
Expect-Rejection 'target' '3 LAB\other' 'Session or state changed*'
`;
    const result = spawnSync("pwsh", [...args, script], {
      input: JSON.stringify(queries),
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status, result.stderr).toBe(0);
  },
  15000,
);
