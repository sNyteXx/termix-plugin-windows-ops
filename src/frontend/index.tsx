import { useEffect, useRef, useState } from "react";
import { MonitorCog } from "lucide-react";
import {
  usePermission,
  useTranslation,
  useHosts,
  type TermixApp,
} from "@termix-ssh/plugin-sdk/frontend";
import { LoadingState, SelectField } from "@termix-ssh/plugin-sdk/ui";
import type { Query } from "../backend/types.js";
import {
  compare,
  snapshot,
  type Row,
  type Snapshot,
  type Result,
} from "./report";
type Entry = Omit<Query, "script">;
const tabs = ["ad", "rds", "hyperv", "print", "files", "maintenance"];
const field = "flex min-w-0 flex-col gap-1 text-sm font-medium";
const control =
  "rounded-md border bg-background px-3 py-2 text-sm text-foreground";
const primary =
  "rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50";
function Table({ rows }: { rows: Row[] }) {
  const { t } = useTranslation();
  if (!rows.length)
    return <p className="p-3 text-muted-foreground">{t("empty")}</p>;
  const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  return (
    <div className="overflow-auto rounded-md border">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {cols.map((c) => (
              <th scope="col" className="px-3 py-2 font-medium" key={c}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr className="border-t hover:bg-muted/40" key={i}>
              {cols.map((c) => (
                <td
                  className="max-w-md break-words px-3 py-2 align-top"
                  key={c}
                >
                  {r[c] == null ? "—" : String(r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
type HostResult = { host: string; result?: Result };
export function WindowsOps({
  app,
  isVisible,
}: {
  app: TermixApp;
  isVisible: boolean;
}) {
  const { t } = useTranslation();
  const allowed = usePermission("read");
  const { hosts: allHosts, loaded } = useHosts();
  const hosts = allHosts
    .filter(
      (x) =>
        !x.tags?.includes("lifecycle:retired") &&
        (x.protocolAuth?.winrm ||
          x.tags?.some((tag) =>
            ["role:rdsh", "os:windows", "access:winrm"].includes(tag),
          )),
    )
    .sort((a, b) => (a.name || a.ip).localeCompare(b.name || b.ip));
  const [entries, setEntries] = useState<Entry[]>([]);
  const [tab, setTab] = useState("ad");
  const [host, setHost] = useState("");
  const [selected, setSelected] = useState("");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [results, setResults] = useState<HostResult[]>([]);
  const [before, setBefore] = useState<Snapshot>();
  const [report, setReport] = useState<ReturnType<typeof compare>>();
  const [filter, setFilter] = useState("");
  const [opened, setOpened] = useState(isVisible);
  const mounted = useRef(false);
  useEffect(() => {
    if (isVisible) setOpened(true);
  }, [isVisible]);
  useEffect(() => {
    if (!opened || !allowed) return;
    mounted.current = true;
    let active = true;
    app.api
      .get<{ queries: Entry[] }>("/catalog")
      .then((c) => {
        if (!active) return;
        if (!Array.isArray(c.data.queries) || !c.data.queries.length)
          throw new Error();
        setEntries(c.data.queries);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [app, allowed, opened]);
  const choices = entries.filter((q) => q.id.startsWith(tab + "-"));
  const entry = choices.find((q) => q.id === selected) ?? choices[0];
  const farm = hosts.filter((h) => h.tags?.includes("role:rdsh"));
  const multi = entry?.id === "rds-sessions" && farm.length > 0;
  const targets =
    host === "farm" && multi
      ? farm
      : hosts.filter((h) => String(h.id) === host);
  const snap = entry?.id === "maintenance-snapshot";
  function reset() {
    setFilter("");
    setResults([]);
    setConfirm(false);
  }
  async function run(after = false) {
    if (!entry || busy || !targets.length || (snap && before && !after)) return;
    if (entry.action && !confirm) {
      setConfirm(true);
      return;
    }
    setBusy(true);
    reset();
    if (after) setReport(undefined);
    try {
      for (const h of targets) {
        if (!mounted.current) break;
        const id = Number(h.id);
        try {
          const { data } = await app.api.post<Result>("/query", {
            hostId: id,
            query: entry.id,
            value,
            ...(entry.action
              ? { confirm: [id, entry.id, value].join("/") }
              : {}),
          });
          if (snap) {
            const current = snapshot(id, data);
            if (after && before) setReport(compare(before, current));
            else {
              setBefore(current);
              setReport(undefined);
            }
          }
          setResults((prev) => [
            ...prev,
            { host: h.name || h.ip, result: data },
          ]);
        } catch {
          setResults((prev) => [...prev, { host: h.name || h.ip }]);
        }
      }
    } finally {
      setBusy(false);
    }
  }
  if (!allowed || failed)
    return (
      <p role="alert" className="p-5">
        {t(allowed ? "loadError" : "denied")}
      </p>
    );
  if (!entry || !loaded) return <LoadingState compact label={t("loading")} />;
  return (
    <section className="h-full min-w-0 space-y-4 overflow-auto p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{t("plugin.name")}</h2>
        <span className="text-xs text-muted-foreground">
          {t(entries.some((q) => q.action) ? "interactive" : "readOnly")}
        </span>
      </header>
      <nav aria-label={t("tools")} className="flex flex-wrap gap-1 border-b">
        {tabs.map((id) => (
          <button
            type="button"
            className={
              "border-b-2 px-3 py-2 text-sm " +
              (id === tab
                ? "border-primary font-semibold text-primary"
                : "border-transparent text-muted-foreground")
            }
            key={id}
            disabled={busy}
            aria-pressed={id === tab}
            onClick={() => {
              setTab(id);
              reset();
              setSelected("");
              setValue("");
              setHost(
                id === "maintenance" && before ? String(before.hostId) : "",
              );
            }}
          >
            {t("tabs." + id)}
          </button>
        ))}
      </nav>
      <p className="text-sm text-muted-foreground">{t("hint." + tab)}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!confirm) void run();
        }}
        className="space-y-3"
      >
        <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">
          <SelectField
            label={t("task")}
            value={entry.id}
            disabled={busy}
            options={choices.map((q) => ({
              value: q.id,
              label: (q.action ? "⚠ " : "") + t("queries." + q.id),
            }))}
            onChange={(v) => {
              reset();
              setSelected(v);
              setValue("");
              if (host === "farm") setHost("");
            }}
          />
          <SelectField
            label={t("host")}
            placeholder={t("choose")}
            value={host}
            disabled={busy || (tab === "maintenance" && !!before)}
            options={[
              ...(multi
                ? [
                    {
                      value: "farm",
                      label: t("farm") + " (" + farm.length + ")",
                    },
                  ]
                : []),
              ...hosts.map((h) => ({
                value: String(h.id),
                label: (h.name || h.ip) + " · #" + h.id,
              })),
            ]}
            onChange={(v) => {
              reset();
              setHost(v);
              setValue("");
            }}
          />
          {entry.input && (
            <label className={field}>
              {t("inputs." + entry.id)} {entry.optional && t("optional")}
              <input
                className={control}
                maxLength={650}
                value={value}
                required={!entry.optional}
                onChange={(e) => {
                  reset();
                  setValue(e.target.value);
                }}
              />
            </label>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <button
              className={primary}
              type="submit"
              disabled={!targets.length || confirm || (snap && !!before)}
            >
              {t(entry.action ? "review" : snap ? "capture" : "read")}
            </button>
            {snap && before?.hostId === Number(host) && (
              <button
                type="button"
                className={primary}
                onClick={() => void run(true)}
              >
                {t("compare")}
              </button>
            )}
          </div>
        </fieldset>
        {confirm && (
          <div
            role="alert"
            className="space-y-3 rounded-md border border-destructive p-4"
          >
            <p className="font-semibold">
              {t("queries." + entry.id)} · {targets[0]?.name} (#{host})
            </p>
            <p className="break-all">{value}</p>
            <p>{t("warning")}</p>
            <button
              type="button"
              className={control}
              onClick={() => setConfirm(false)}
            >
              {t("cancel")}
            </button>{" "}
            <button
              className="rounded bg-destructive px-3 py-2 text-destructive-foreground"
              type="button"
              onClick={() => void run()}
            >
              {t("confirm")}
            </button>
          </div>
        )}
      </form>
      {busy && <LoadingState compact label={t("loading")} />}
      {tab === "maintenance" && before && (
        <aside className="space-y-2 rounded-md border p-3 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <strong>
              {t("baseline")} · {before.summary.Computer} · {before.at}
            </strong>
            <button
              type="button"
              disabled={busy}
              className={control}
              onClick={() => {
                setBefore(undefined);
                setReport(undefined);
              }}
            >
              {t("clear")}
            </button>
          </div>
          <Table
            rows={
              report ? [before.summary, report.after.summary] : [before.summary]
            }
          />
          {report && (
            <>
              <p>
                {t("restarted")} · {t(report.restarted ? "yes" : "no")} ·{" "}
                {report.after.at}
              </p>
              <h3 className="font-medium">
                {t("missing")} ({report.missing.length})
              </h3>
              <Table rows={report.missing} />
              <h3 className="font-medium">
                {t("started")} ({report.started.length})
              </h3>
              <Table rows={report.started} />
              <details>
                <summary className="cursor-pointer text-primary">
                  {t("report")}
                </summary>
                <textarea
                  readOnly
                  aria-label={t("report")}
                  rows={8}
                  onFocus={(e) => e.target.select()}
                  className="mt-2 w-full bg-background font-mono text-xs"
                  value={JSON.stringify(report, null, 2)}
                />
              </details>
            </>
          )}
        </aside>
      )}
      {!!results.length && (
        <div aria-live="polite" className="space-y-3">
          <label className={field}>
            {t("filter")}
            <input
              className={control}
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
          {results.map(({ host: label, result }, i) => (
            <article key={i} className="space-y-2">
              <h3 className="text-sm font-semibold">
                {label}{" "}
                {result && "· " + result.rows.length + (result.more ? "+" : "")}
              </h3>
              {result ? (
                <>
                  <Table
                    rows={result.rows.filter((r) =>
                      Object.values(r).some((v) =>
                        String(v ?? "")
                          .toLowerCase()
                          .includes(filter.toLowerCase()),
                      ),
                    )}
                  />
                  {result.more && <p>{t("limited")}</p>}
                </>
              ) : (
                <p role="alert" className="text-destructive">
                  {t(entry.action ? "unknownOutcome" : "error")}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
export function activate(app: TermixApp) {
  const id = "windows-ops",
    titleKey = "plugin.name",
    icon = MonitorCog;
  app.registerTab(
    id,
    ({ isVisible }) => <WindowsOps app={app} isVisible={isVisible} />,
    {
      titleKey,
      icon,
      hostless: true,
      singleton: true,
    },
  );
  app.registerRailItem({
    id,
    titleKey,
    icon,
    kind: "tab",
    permission: "read",
    promotable: true,
  });
  app.registerPaletteEntry({
    id,
    titleKey,
    icon,
    scope: "global",
    keywords: [
      "AD",
      "RDS",
      "WTS",
      "Hyper-V",
      "SMB",
      "FSLogix",
      "Print",
      "Maintenance",
    ],
    run: (shell) => shell.openSingletonTab(id),
  });
}
