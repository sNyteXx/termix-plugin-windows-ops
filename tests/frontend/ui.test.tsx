import {
  act,
  render,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TermixApp } from "@termix-ssh/plugin-sdk/frontend";
import { WindowsOps } from "../../src/frontend/index";
vi.mock("@termix-ssh/plugin-sdk/frontend", () => ({
  usePermission: () => true,
  useHosts: () => ({
    loaded: true,
    hosts: ["1", "2", "3"].map((id) => ({
      id,
      name: "W" + id,
      tags: id === "3" ? [] : ["role:rdsh"],
    })),
  }),
  useTranslation: () => ({ t: (s: string) => s }),
}));
vi.mock("@termix-ssh/plugin-sdk/ui", () => ({
  LoadingState: () => null,
  SelectField: ({
    value,
    onChange,
    options,
  }: {
    value: string;
    onChange: (v: string) => void;
    options: { label: string; value: string }[];
  }) => (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" />
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
it("waits for the tab and stops dispatching farm reads when it closes", async () => {
  const get = vi.fn().mockResolvedValue({
    data: { queries: [{ id: "ad-users" }, { id: "rds-sessions" }] },
  });
  let finish!: () => void;
  const first = new Promise<void>((resolve) => (finish = resolve));
  const post = vi.fn(async () => {
    await first;
    return { data: { rows: [] } };
  });
  const app = { api: { get, post } } as unknown as TermixApp;
  const view = render(<WindowsOps app={app} isVisible={false} />);
  expect(get).not.toHaveBeenCalled();
  view.rerender(<WindowsOps app={app} isVisible />);
  fireEvent.click(await screen.findByText("tabs.rds"));
  view.rerender(<WindowsOps app={app} isVisible={false} />);
  view.rerender(<WindowsOps app={app} isVisible />);
  expect(get).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getAllByRole("combobox")[1], {
    target: { value: "farm" },
  });
  fireEvent.click(screen.getByText("read"));
  view.unmount();
  await act(async () => finish());
  expect(post).toHaveBeenCalledTimes(1);
});

it("shows partial farm results and requires a separate click for a single-host action", async () => {
  const post = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue({
      data: { rows: [{ User: "Test User" }], more: false },
    });
  const app = {
    api: {
      post,
      get: async () => ({
        data: {
          queries: [
            { id: "ad-users" },
            { id: "rds-sessions" },
            { id: "rds-message", action: true, input: "Target" },
          ],
        },
      }),
    },
  } as unknown as TermixApp;
  render(<WindowsOps app={app} isVisible />);
  fireEvent.click(await screen.findByText("tabs.rds"));
  const [task, host] = screen.getAllByRole("combobox");
  fireEvent.change(host, { target: { value: "farm" } });
  fireEvent.click(screen.getByText("read"));
  expect(await screen.findByText("Test User")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe("error");
  expect(post).toHaveBeenCalledTimes(2);
  fireEvent.change(task, { target: { value: "rds-message" } });
  fireEvent.change(host, { target: { value: "2" } });
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "Example" },
  });
  fireEvent.click(screen.getByText("review"));
  expect(post).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByText("confirm"));
  await waitFor(() =>
    expect(post).toHaveBeenLastCalledWith("/query", {
      hostId: 2,
      query: "rds-message",
      value: "Example",
      confirm: "2/rds-message/Example",
    }),
  );
});
