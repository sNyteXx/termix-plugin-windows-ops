import type { Query } from "./types.js";

const target = `
$id = [guid]::ParseExact($value, 'D')
$vm = Get-VM -Id $id
if (!$vm -or $vm.Id -ne $id) { throw 'VM not found.' }
`;

export const queries: Query[] = [
  {
    id: "hyperv-vms",
    title: "Virtual machines",
    script: `Get-VM | Select-Object Name, @{n='State';e={[string]$_.State}}, ProcessorCount, CPUUsage,
  @{n='MemoryMiB';e={[math]::Round($_.MemoryAssigned / 1MB)}},
  @{n='Uptime';e={[string]$_.Uptime}}, @{n='VMID';e={[string]$_.Id}}`,
  },
  {
    id: "hyperv-checkpoints",
    title: "Checkpoints",
    script: `Get-VM | Get-VMSnapshot | Select-Object VMName, Name, @{n='Type';e={[string]$_.SnapshotType}},
  @{n='Created';e={$_.CreationTime.ToUniversalTime().ToString('u')}}, @{n='VMID';e={[string]$_.VMId}}`,
  },
  {
    id: "hyperv-replication",
    title: "Replication status",
    script: `Get-VMReplication | Select-Object VMName, PrimaryServer, ReplicaServer,
  @{n='Mode';e={[string]$_.ReplicationMode}}, @{n='State';e={[string]$_.ReplicationState}},
  @{n='Health';e={[string]$_.ReplicationHealth}}`,
  },
  {
    id: "hyperv-start",
    title: "Start a powered-off VM",
    input: "VM ID (GUID)",
    action: true,
    script:
      target +
      `
if ([string]$vm.State -ne 'Off') { throw 'VM must be off.' }
Start-VM -VM $vm -Confirm:$false
[pscustomobject]@{ VM = $vm.Name; Started = $true }`,
  },
  {
    id: "hyperv-shutdown",
    title: "Request guest shutdown",
    input: "VM ID (GUID)",
    action: true,
    script:
      target +
      `
if ([string]$vm.State -ne 'Running') { throw 'VM must be running.' }
Stop-VM -VM $vm -Confirm:$false
[pscustomobject]@{ VM = $vm.Name; ShutdownRequested = $true }`,
  },
  {
    id: "hyperv-checkpoint",
    title: "Create a checkpoint",
    input: "VM ID (GUID)",
    action: true,
    script:
      target +
      `
if ([string]$vm.CheckpointType -eq 'Disabled') { throw 'Checkpoints are disabled.' }
$name = 'Termix-' + [datetime]::UtcNow.ToString('yyyyMMdd-HHmmssZ')
Checkpoint-VM -VM $vm -SnapshotName $name -Confirm:$false
[pscustomobject]@{ VM = $vm.Name; Checkpoint = $name }`,
  },
];
