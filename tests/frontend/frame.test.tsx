import { it, expect, vi } from "vitest";
import { checkFrameViews, renderWithApp } from "@termix-ssh/plugin-sdk/testing";
import { within, fireEvent, waitFor } from "@testing-library/react";
import type { PluginApiClient } from "@termix-ssh/plugin-sdk/frontend";
import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import manifest from "../../manifest.json";
import locales from "../../locales/en.json";
import * as plugin from "../../src/frontend/index";
it("runs a before/after comparison in the Termix frame", async () => {
  const get = vi.fn().mockResolvedValue({
    data: {
      queries: [
        { id: "ad-users", input: "Name" },
        { id: "maintenance-snapshot" },
      ],
    },
  });
  const post = vi
    .fn()
    .mockResolvedValueOnce({
      data: {
        rows: [
          { Name: "@system", Computer: "BOX", BootTime: "A" },
          { Name: "Spooler" },
        ],
        more: false,
      },
    })
    .mockResolvedValue({
      data: {
        rows: [{ Name: "@system", Computer: "BOX", BootTime: "B" }],
        more: false,
      },
    });
  const opts = {
    pluginId: manifest.id,
    isAdmin: true,
    locales,
    permissions: ["windows-ops.read"],
    manifest: manifest as PluginManifest,
    hosts: [{ id: "1", name: "Box", ip: "192.0.2.1", tags: ["os:windows"] }],
    api: { get, post } as unknown as PluginApiClient,
  };
  const frame = await checkFrameViews(plugin, {
    ...opts,
    manifest,
    respond: () => ({ queries: [{ id: "ad-users", input: "Name" }] }),
  });
  expect(frame.problems).toEqual([]);
  expect(frame.errors).toEqual([]);
  expect(frame.refused).toEqual([]);
  const app = await renderWithApp(plugin, opts);
  try {
    const view = within(app.renderTab("windows-ops"));
    fireEvent.click(await view.findByText(locales.tabs.maintenance));
    const save = view.getByText(locales.capture);
    fireEvent.keyDown(view.getAllByRole("combobox")[1], { key: "b" });
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
    fireEvent.click(save);
    fireEvent.click(await view.findByText(locales.compare));
    expect(await view.findByText(locales.missing + " (1)")).toBeTruthy();
    expect(post).toHaveBeenCalledTimes(2);
  } finally {
    await app.deactivate();
  }
});
