# Windows Operations for Termix

Inspect Active Directory, RDS, Hyper-V, Windows print and file servers, and compare services before and after maintenance in one Termix tab.

Install [WinRM PowerShell](https://github.com/sNyteXx/termix-plugin-winrm) and Windows Operations from the [signed registry](https://github.com/sNyteXx/termix-registry). Requires Termix 26.12.0 or later. [Setup](docs/index.md) · [Windows queries](docs/windows.md)

Changes are off by default. Access is for administrators who already have permission to run arbitrary PowerShell scripts on the selected hosts.

Build with Node 24, `npm ci`, `npm test`, `npm run typecheck`, `npm run build`, `npm run validate` and `npm run pack`. Apache-2.0.
