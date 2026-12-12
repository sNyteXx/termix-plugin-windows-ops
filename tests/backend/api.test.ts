import express from "express";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import type { PluginContext } from "@termix-ssh/plugin-sdk/backend";
import { activate, queries } from "../../src/backend/index.js";
import en from "../../locales/en.json";
import de from "../../locales/translated/de_DE.json";

it("keeps all query IDs unique and labels translated", () => {
  expect(new Set(queries.map((q) => q.id)).size).toBe(queries.length);
  for (const q of queries)
    for (const locale of [en, de]) {
      expect(Object.hasOwn(locale.queries, q.id), q.id).toBe(true);
      if (q.input) expect(Object.hasOwn(locale.inputs, q.id), q.id).toBe(true);
    }
});

it("checks host permission and exact consent before running catalog scripts, never emits raw errors", async () => {
  const app = express();
  app.use(express.json());
  const run = vi
    .fn()
    .mockResolvedValue({ state: "completed", errors: [], output: "[]" });
  let enabled = false,
    api = false,
    manage = true;
  const ctx = {
    http: { router: () => app },
    rbac: {
      has: async () => manage,
      require: () => (_req: unknown, _res: unknown, next: () => void) => next(),
    },
    hosts: {
      checkAccess: async (id: number, level: string) => ({
        hasAccess: id === 1 || (id === 2 && level === "connect"),
      }),
    },
    settings: { get: async () => enabled },
    audit: { record: async () => {} },
    services: { get: async () => ({ run }) },
  };
  app.use((req, _res, next) => {
    if (api) Object.assign(req, { apiKeyId: 12 });
    next();
  });
  await activate(ctx as unknown as PluginContext);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const post = (body: unknown) =>
      fetch(url + "/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const read = { hostId: 1, query: "files-shares" };
    const write = {
      hostId: 1,
      query: "rds-logoff",
      value: "9 LAB\\alex",
      confirm: "1/rds-logoff/9 LAB\\alex",
    };
    const catalog = await (await fetch(url + "/catalog")).json();
    expect(
      catalog.queries.some(
        (q: Record<string, unknown>) => q.action || q.script,
      ),
    ).toBe(false);
    expect((await post({ ...read, query: "unknown" })).status).toBe(400);
    expect((await post({ ...read, script: "arbitrary" })).status).toBe(400);
    expect((await post({ ...read, hostId: 3 })).status).toBe(404);
    expect((await post(write)).status).toBe(403);
    enabled = true;
    api = true;
    expect((await post(write)).status).toBe(403);
    api = false;
    manage = false;
    expect((await post(write)).status).toBe(403);
    manage = true;
    expect((await post({ ...write, value: "other" })).status).toBe(403);
    expect(
      (
        await post({
          ...write,
          hostId: 2,
          confirm: write.confirm.replace("1/", "2/"),
        })
      ).status,
    ).toBe(404);
    expect(run).not.toHaveBeenCalled();
    expect((await post(write)).status).toBe(200);
    expect(
      (await post({ ...read, query: "files-open", value: "'; throw 'hello" }))
        .status,
    ).toBe(200);
    expect(run.mock.calls.at(-1)?.[1]).not.toContain("throw 'hello");
    run.mockResolvedValueOnce({
      state: "completed",
      errors: ["secret"],
      output: "[]",
    });
    const failed = await post(read);
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("secret");
    run.mockRejectedValueOnce(new Error("secret"));
    expect((await post(read)).status).toBe(502);
    run.mockResolvedValueOnce({
      state: "completed",
      errors: [],
      output: JSON.stringify(Array(251).fill({ a: 1 })),
    });
    const reply = await (await post(read)).json();
    expect(reply.more).toBe(true);
    expect(reply.rows).toHaveLength(250);
  } finally {
    server.close();
  }
});
