import type { Query } from "./types.js";

// Restrict search terms to plain text so they cannot change the LDAP filter.
const check = String.raw`
if ($value -notmatch '\A[\p{L}\p{N}_.@-][\p{L}\p{M}\p{N}_.@ -]{0,99}\z') {
  throw 'Enter a name or account without wildcards.'
}
`;

export const queries: Query[] = [
  {
    id: "ad-users",
    title: "Users and password expiry",
    input: "Name, account or email prefix",
    script:
      check +
      `
Get-ADUser -LDAPFilter "(|(sAMAccountName=$value*)(displayName=$value*)(mail=$value*))" -ResultSetSize 251 -Properties DisplayName,Mail,LockedOut,PasswordExpired,PasswordNeverExpires,msDS-UserPasswordExpiryTimeComputed |
  ForEach-Object {
    $expiry = $_.'msDS-UserPasswordExpiryTimeComputed'
    [pscustomobject]@{
      Account = $_.SamAccountName
      Name = $_.DisplayName
      Email = $_.Mail
      Enabled = $_.Enabled
      Locked = $_.LockedOut
      PasswordExpired = $_.PasswordExpired
      PasswordExpires = if ($_.PasswordNeverExpires -or $expiry -eq [long]::MaxValue) { 'Never' }
        elseif ($expiry -eq 0) { 'Change at next sign-in' }
        elseif ($expiry -gt 0) { [datetime]::FromFileTimeUtc($expiry).ToString('u') }
    }
  }`,
  },
  {
    id: "ad-locked",
    title: "Locked user accounts",
    script: `Search-ADAccount -UsersOnly -LockedOut -ResultSetSize 251 |
  Select-Object SamAccountName, Name, Enabled, DistinguishedName`,
  },
  {
    id: "ad-groups",
    title: "Groups",
    input: "Name or account prefix",
    script:
      check +
      `
Get-ADGroup -LDAPFilter "(|(sAMAccountName=$value*)(name=$value*))" -ResultSetSize 251 |
  Select-Object SamAccountName, Name, @{n='Scope';e={[string]$_.GroupScope}}, @{n='Category';e={[string]$_.GroupCategory}}`,
  },
  {
    id: "ad-members",
    title: "Direct group members",
    input: "Group account (sAMAccountName)",
    script:
      check +
      `Get-ADGroupMember -Identity $value | Select-Object SamAccountName, Name, ObjectClass, DistinguishedName`,
  },
  {
    id: "ad-memberships",
    title: "User memberships",
    input: "User account (sAMAccountName)",
    script:
      check +
      `$user = Get-ADUser -Identity $value -Properties MemberOf,PrimaryGroupID
$primary = $user.SID.AccountDomainSid.Value + '-' + $user.PrimaryGroupID
Get-ADGroup -Identity $primary | Select-Object SamAccountName, Name, DistinguishedName, @{n='Primary';e={$true}}
$user.MemberOf | Select-Object -First 250 | ForEach-Object {
  Get-ADGroup -Identity $_ | Select-Object SamAccountName, Name, DistinguishedName, @{n='Primary';e={$false}}
}`,
  },
];
