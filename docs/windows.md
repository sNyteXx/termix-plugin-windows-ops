---
title: Windows server tools
order: 2
---

# Windows server tools

Choose the Windows host that runs the role. Its saved WinRM account must have the
required Windows permissions. Each action affects one host. If a request times out,
check the current state before retrying.

## Active Directory

Use a domain controller with the Active Directory PowerShell module. A remote
management host may hit the WinRM second-hop restriction. The user lookup reads direct
memberships from the directory and resolves the primary group separately.
Nested memberships are not expanded.

Search users by the beginning of a display name, account or email address.
Search groups by name or account prefix. For members or memberships, copy
the exact `sAMAccountName`. Group members are direct members. Search accepts
letters, digits, spaces, periods, underscores, hyphens and `@`. Password expiry
uses the computed directory attribute and displays UTC times.

## Remote Desktop Services

The session table uses the Windows WTS API. It requires PowerShell to allow
`Add-Type` and the account to have permission to query sessions.
Copy the **Target** column, for example `3 LAB\alex`. To send a message,
enter `3 LAB\alex | Maintenance starts in 10 minutes`. Messages are limited
to 500 characters and one active session.

Disconnect keeps the user's applications running. **Signing out a disconnected
session closes applications and can discard unsaved work.** Confirm the user
has saved their work first. Each request checks the session ID, account and
state again. The console is excluded from session actions. Refresh to verify
the result.

The FSLogix search covers the latest 500 critical, error and warning events
in enabled Admin and Operational logs from the last seven days. The optional
filter matches message text. Displayed messages are limited to 1,000 characters.

## Hyper-V

Select a Hyper-V host with the Hyper-V PowerShell module. Copy the full **VMID**
from the virtual machine table. You can start a powered-off VM, request a
graceful shutdown of a running VM, or create a timestamped checkpoint.
Shutdown requires responsive guest integration services. Check available disk
space and checkpoint policy before creating a checkpoint. Remove old
checkpoints through Hyper-V Manager when no longer needed.

## Print server

Use a host with PrintManagement. Filter jobs by exact printer name or leave
the filter empty for all queues. **Check** flags jobs at least 15 minutes old
or reporting a problem such as a paused queue or missing paper. A flagged job
may still be progressing. These queries leave the spooler and jobs untouched.

## File server

Use a host with SmbShare. Copy the share name for SMB permissions or
the NTFS access rules on its local root. A name must resolve to one share.
The two views report separate access rules. Calculating effective access
also requires the user's groups. Search open handles by part of a path,
user or client name. **Locks** is the SMB lock count on each handle.
Open files can still block access with a zero lock count due to sharing modes.

## Maintenance

1. Capture the system and running services before maintenance. The snapshot
   checks the Windows Update and Component Based Servicing reboot markers.
   The WTS count includes disconnected sessions. Use an elevated host account
   with access to all sessions.
2. On an RD Session Host, verify the logon mode. Drain allows reconnections
   and blocks new logons until you explicitly reopen the host. Existing
   drain-until-restart settings and disabled logons are left alone.
3. Wait for all users to sign out. Review assigned **software** updates from
   the last local Windows Update scan. Refresh Windows Update on the server
   first if the cache is stale. Use the complete **Target** from one row to
   queue that specific update and revision.
4. Copy the returned **Job** and check **Recent update history**. It shows
   the current task and the latest 100 Windows Update operations. Verify
   an **Install** row with that job, update ID, revision and **Succeeded**.
   A task marked **Ready** or **Running** is still pending. If the task
   disappears without a matching result, check the host's Windows Update
   and Task Scheduler logs before taking further action.
5. If required, request a restart using the computer name from the snapshot.
   This checks for signed-in users and active Termix update jobs again. A
   restart can interrupt WinRM before a reply arrives. Reconnect, compare
   the boot time and running services, and verify any missing services.
   Reopen the drained RDS host when it is ready.

[Windows Update Agent restricts remote installation](https://learn.microsoft.com/en-us/windows/win32/wua_sdk/using-wua-from-a-remote-computer).
After confirmation, Windows Task Scheduler runs the fixed installer locally as
Local System. The one-time `Termix-WU-Install` task allows access only to
SYSTEM and administrators. An existing task of that name blocks registration.
The task has a two-minute start window and a two-hour execution limit. It
deletes itself on completion or error. If interrupted, Task Scheduler is
configured to remove it two hours after the start window closes.

The worker refreshes the configured Windows Update source and checks that
the exact update and revision are still assigned for installation. It requires
an accepted license and support for unattended installation. It checks for
pending restarts and signed-in users before downloading and again before
installation. It requests no
restart and installs no PowerShell modules. Windows policies and other
management tools can still schedule their own restarts.
