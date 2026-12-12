import type { Query } from "./types.js";

export const queries: Query[] = [
  {
    id: "print-printers",
    title: "Printers and queues",
    script: `Get-Printer | Select-Object Name, @{n='Status';e={[string]$_.PrinterStatus}}, JobCount, PortName, DriverName, Shared, ShareName`,
  },
  {
    id: "print-jobs",
    title: "Queued and stalled print jobs",
    input: "Exact printer name",
    optional: true,
    script: `
$printers = @(Get-Printer | Where-Object { !$value -or $_.Name -eq $value })
if ($value -and !$printers.Count) { throw 'Printer not found.' }
foreach ($printer in $printers) {
  Get-PrintJob -PrinterObject $printer | ForEach-Object {
    $age = if ($_.SubmittedTime) { [math]::Floor(((Get-Date) - $_.SubmittedTime).TotalMinutes) }
    [pscustomobject]@{
      Printer = $printer.Name
      Id = $_.ID
      User = $_.UserName
      Status = [string]$_.JobStatus
      AgeMinutes = $age
      Check = ($age -ge 15 -or $_.JobStatus -match 'Error|Offline|Blocked|PaperOut|Paused|UserIntervention')
      PagesPrinted = $_.PagesPrinted
      TotalPages = $_.TotalPages
    }
  }
}`,
  },
  {
    id: "print-drivers",
    title: "Printer drivers",
    script: `Get-PrinterDriver | Select-Object Name, Manufacturer, PrinterEnvironment, MajorVersion, @{n='Version';e={[string]$_.DriverVersion}}`,
  },
];
