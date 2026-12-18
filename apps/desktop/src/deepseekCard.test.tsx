import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProviderInfo } from "@thingmaker/contracts";
import { DeepseekCard } from "./components/DeepseekCard";
import { api } from "./ipc";
import { useStore } from "./store";

const info = { provider: "deepseek", label: "DeepSeek" } as ProviderInfo;
const money = { currency: "USD", total: 7.5, granted: 0, toppedUp: 7.5, available: true, spent: 2.5, held: 10, usedFraction: 0.25 };

beforeEach(() => {
  useStore.setState({ loadProviders: vi.fn(async () => undefined), loadProviderModels: vi.fn(async () => []) });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("asks for a key when there is none and keeps it in a password field", async () => {
  vi.spyOn(api, "deepseekKeyStatus").mockResolvedValue({ available: true, stored: false });
  render(<DeepseekCard info={info} />);
  await act(async () => {});
  const field = screen.getByLabelText("DeepSeek API key") as HTMLInputElement;
  expect(field.type).toBe("password");
  expect(screen.getByText("No API key")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Save key" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Remove key" })).toBeNull();
});

it("sends the key once, clears the field, and then shows the money left", async () => {
  vi.spyOn(api, "deepseekKeyStatus").mockResolvedValue({ available: true, stored: false });
  const save = vi.spyOn(api, "deepseekKeySet").mockResolvedValue({ available: true, stored: true, endsWith: "ab12" });
  vi.spyOn(api, "deepseekBalance").mockResolvedValue(money);
  render(<DeepseekCard info={info} />);
  await act(async () => {});
  const field = screen.getByLabelText("DeepSeek API key") as HTMLInputElement;
  fireEvent.change(field, { target: { value: "  sk-typed-key \n" } });
  fireEvent.click(screen.getByRole("button", { name: "Save key" }));
  await waitFor(() => expect(save).toHaveBeenCalledWith("sk-typed-key"));
  await waitFor(() => expect(screen.getByText("API key saved")).toBeTruthy());
  expect(field.value).toBe("");
  expect(screen.getByText(/Key ending in ab12/)).toBeTruthy();
  await waitFor(() => expect(screen.getByText(/\$7\.50 left of \$10\.00 · \$2\.50 spent/)).toBeTruthy());
  expect(screen.getByText("75%")).toBeTruthy();
  expect(useStore.getState().loadProviders).toHaveBeenCalled();
  expect(useStore.getState().loadProviderModels).toHaveBeenCalledWith("deepseek", true);
});

it("shows what DeepSeek said when it refuses the key, and stores nothing", async () => {
  vi.spyOn(api, "deepseekKeyStatus").mockResolvedValue({ available: true, stored: false });
  vi.spyOn(api, "deepseekKeySet").mockRejectedValue({ message: "DeepSeek did not accept this API key." });
  render(<DeepseekCard info={info} />);
  await act(async () => {});
  fireEvent.change(screen.getByLabelText("DeepSeek API key"), { target: { value: "sk-wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "Save key" }));
  await waitFor(() => expect(screen.getByText("DeepSeek did not accept this API key.")).toBeTruthy());
  expect(screen.getByText("No API key")).toBeTruthy();
});
