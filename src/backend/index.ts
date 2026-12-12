import type { Request, Router } from "express";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import { queries as ad } from "./ad.js";
import { queries as rds } from "./rds.js";
import { queries as files } from "./files.js";
import { queries as print } from "./print.js";
import { queries as hyperv } from "./hyperv.js";
import { queries as maintenance } from "./maintenance.js";
import type { Query } from "./types.js";

export const queries = [
  ...ad,
  ...rds,
  ...hyperv,
  ...print,
  ...files,
  ...maintenance,
];
interface WinRM {
  run(
    hostId: number,
    script: string,
    options: { timeoutSec: number },
  ): Promise<{
    state: string;
    output: string;
    errors: string[];
    truncated: boolean;
  }>;
}

function limit(q: Query) {
  return q.id === "maintenance-snapshot" ? 2000 : 250;
}
export function scriptFor(query: Query, value: string) {
  const encoded = Buffer.from(value, "utf8").toString("base64");
  return `$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$value=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))
$rows=@(& {
${query.script}
} | Select-Object -First ${limit(query) + 1})
ConvertTo-Json -InputObject $rows -Compress -Depth 4`;
}

export async function activate(ctx: PluginContext) {
  const router = ctx.http.router<Router>();
  router.use(ctx.rbac.require("read") as never);
  const changesEnabled = async (req: Request) =>
    (req as Request & { apiKeyId?: unknown }).apiKeyId == null &&
    (await ctx.settings.get("allowChanges")) === true &&
    (await ctx.rbac.has("manage"));
  /**
   * @openapi
   * /plugin-api/windows-ops/catalog:
   *   get:
   *     summary: List available Windows queries and input requirements
   *     responses:
   *       200:
   *         description: Query metadata without scripts and effective change policy
   *       403:
   *         description: Permission denied
   */
  router.get("/catalog", async (req, res) => {
    const changes = await changesEnabled(req);
    res.json({
      changes,
      queries: queries
        .filter((q) => !q.action || changes)
        .map(({ script, ...metadata }) => metadata),
    });
  });
  /**
   * @openapi
   * /plugin-api/windows-ops/query:
   *   post:
   *     summary: Run a catalog query on one saved Windows host
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [hostId, query]
   *             properties:
   *               hostId:
   *                 type: integer
   *               query:
   *                 type: string
   *               value:
   *                 type: string
   *               confirm:
   *                 type: string
   *     responses:
   *       200:
   *         description: Rows and a flag indicating that more results exist
   *       400:
   *         description: Unknown query or invalid input
   *       403:
   *         description: Permission denied or change not confirmed
   *       404:
   *         description: Host unavailable
   *       502:
   *         description: The remote query could not be completed
   */
  router.post("/query", async (req, res) => {
    const { hostId, query, value = "", confirm } = req.body ?? {};
    const q = queries.find((item) => item.id === query);
    if (
      Object.keys(req.body ?? {}).some(
        (k) => !["hostId", "query", "value", "confirm"].includes(k),
      ) ||
      !Number.isSafeInteger(hostId) ||
      hostId <= 0 ||
      !q ||
      typeof value !== "string" ||
      value.length > 650 ||
      /[\x00-\x1f]/.test(value) ||
      (!q.input && value !== "") ||
      (q.input && !q.optional && !value.trim())
    ) {
      res.status(400).json({ error: "input" });
      return;
    }
    try {
      if (
        q.action &&
        (!(await changesEnabled(req)) ||
          confirm !== [hostId, query, value].join("/"))
      ) {
        res.status(403).json({ error: "confirmation" });
        return;
      }
      if (
        !(await ctx.hosts.checkAccess(hostId, q.action ? "manage" : "connect"))
          .hasAccess
      ) {
        res.status(404).json({ error: "host" });
        return;
      }
      const winrm = await ctx.services.get<WinRM>("winrm.run");
      if (q.action)
        await ctx.audit.record({
          action: "windows_change_requested",
          resourceType: "host",
          resourceId: String(hostId),
          details: q.id,
          success: true,
        });
      const result = await winrm.run(hostId, scriptFor(q, value), {
        timeoutSec: q.action ? 100 : 45,
      });
      if (
        result.state !== "completed" ||
        result.errors.length ||
        result.truncated
      ) {
        res
          .status(502)
          .json({ error: result.truncated ? "truncated" : "remote" });
        return;
      }
      const rows: unknown = JSON.parse(result.output);
      if (
        !Array.isArray(rows) ||
        !rows.every((r) => r && typeof r === "object" && !Array.isArray(r))
      )
        throw new Error();
      res.json({ rows: rows.slice(0, limit(q)), more: rows.length > limit(q) });
    } catch {
      res.status(502).json({ error: "unavailable" });
    }
  });
}
