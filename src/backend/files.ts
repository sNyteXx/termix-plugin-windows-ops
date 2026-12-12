import type { Query } from "./types.js";

const share = `
$shares = @(Get-SmbShare | Where-Object { $_.Name -eq $value })
if ($shares.Count -ne 1) { throw 'Expected one exact share name.' }
$share = $shares[0]
`;

export const queries: Query[] = [
  {
    id: "files-shares",
    title: "SMB shares",
    script: `Get-SmbShare | Select-Object Name, ScopeName, Path, Description, CurrentUsers, EncryptData`,
  },
  {
    id: "files-access",
    title: "Share permissions",
    input: "Exact share name",
    script:
      share +
      `Get-SmbShareAccess -InputObject $share | Select-Object AccountName,
  @{n='Type';e={[string]$_.AccessControlType}}, @{n='Right';e={[string]$_.AccessRight}}`,
  },
  {
    id: "files-ntfs",
    title: "NTFS permissions on a share root",
    input: "Exact share name",
    script:
      share +
      String.raw`
if ($share.Path -notmatch '^[A-Za-z]:\\') { throw 'Expected a local disk share.' }
$acl = Get-Acl -LiteralPath $share.Path
$acl.Access | Select-Object @{n='Account';e={[string]$_.IdentityReference}},
  @{n='Rights';e={[string]$_.FileSystemRights}}, @{n='Type';e={[string]$_.AccessControlType}}, IsInherited,
  @{n='Inheritance';e={[string]$_.InheritanceFlags}}, @{n='Propagation';e={[string]$_.PropagationFlags}}`,
  },
  {
    id: "files-open",
    title: "Open files and lock counts",
    input: "File, user or client contains",
    optional: true,
    script: `Get-SmbOpenFile | Where-Object {
  !$value -or ([string]$_.Path).IndexOf($value, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
  ([string]$_.ClientUserName).IndexOf($value, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
  ([string]$_.ClientComputerName).IndexOf($value, [StringComparison]::OrdinalIgnoreCase) -ge 0
} | Select-Object Path, Locks, ClientUserName, ClientComputerName, @{n='FileID';e={[string]$_.FileId}}, @{n='SessionID';e={[string]$_.SessionId}}`,
  },
];
