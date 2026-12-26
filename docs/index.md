---
title: Windows Operations
order: 1
---

# Windows Operations

Install and enable WinRM PowerShell 0.3 or later and test the saved login on a Windows host. Grant access only to trusted Windows administrators. The underlying winrm.run permission can execute arbitrary scripts.

Open Windows Operations from the rail. Select a tool, a saved host and a lookup. To search the farm, tag session hosts with `role:rdsh` and choose all session hosts for a session lookup. Results are limited to 250 rows per host. A service snapshot supports up to 1,999 services. Incomplete snapshots never become a baseline. A failed host is reported separately.

The catalog loads the first time you view the tab. Only a submitted lookup contacts Windows. Closing the tab stops a farm lookup before the next host. A request already sent can still finish.

Changing a host requires a separate install-wide switch, the manage permission, host management access and interactive confirmation. Keep changes disabled on read-only deployments. Never repeat a timed-out action before checking its effect.

Keep the tab open during maintenance. The baseline stays in the tab and pins the maintenance view to that host until cleared. Run the same task after maintenance and use **Compare with baseline**. Select the JSON report text and copy it to your change record. Treat all results as private.

For API clients, GET `/plugin-api/windows-ops/catalog` lists the permitted queries. POST `{"hostId":1,"query":"files-shares"}` to `/plugin-api/windows-ops/query` with your own host ID. A lookup can include a string `value` as indicated by the catalog. Check the `more` flag before treating the returned `rows` as complete.
