export type Row = Record<string, string | number | boolean | null>;
export type Result = { rows: Row[]; more: boolean };
export type Snapshot = {
  at: string;
  hostId: number;
  summary: Row;
  services: Row[];
};

export function snapshot(hostId: number, result: Result): Snapshot {
  const summary = result.rows.find((r) => r.Name === "@system");
  if (!summary || !summary.Computer || !summary.BootTime || result.more)
    throw new Error("Incomplete snapshot");
  return {
    hostId,
    at: new Date().toISOString(),
    summary,
    services: result.rows.filter((r) => r.Name !== "@system"),
  };
}
export function compare(before: Snapshot, after: Snapshot) {
  if (
    before.hostId !== after.hostId ||
    before.summary.Computer !== after.summary.Computer
  )
    throw new Error("Host changed");
  const current = new Set(after.services.map((r) => r.Name));
  const previous = new Set(before.services.map((r) => r.Name));
  return {
    before,
    after,
    restarted: before.summary.BootTime !== after.summary.BootTime,
    missing: before.services.filter((r) => !current.has(r.Name)),
    started: after.services.filter((r) => !previous.has(r.Name)),
  };
}
