// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FarmWorkshopPanel } from "./FarmWorkshopPanel";
import type { WorkshopWarehouse } from "./workshopRuntime";
afterEach(cleanup);

it("lets an embedded Farm player manage invitations from the real friends panel without changing cave visits", async () => {
  const warehouse = { seeds: {1:0,2:0,3:0,4:0,5:0,6:0}, crops: {1:0,2:0,3:0,4:0,5:0,6:0} } satisfies WorkshopWarehouse;
  const readFriends = vi.fn(async () => ({ friends: [{ id: "friend-id" }] }));
  render(<FarmWorkshopPanel tab="好友" warehouse={warehouse} readFriends={readFriends} busy={false} transact={vi.fn(async () => true)} />);
  const manage = screen.getByRole("link", { name: "管理好友" });
  expect(manage.getAttribute("href")).toBe("/friends/farm-v2");
  expect(manage.getAttribute("target")).toBe("_top");
  fireEvent.click(screen.getByRole("button", { name: "讀取好友" }));
  expect(await screen.findByRole("button", { name: "參觀洞府" })).toBeTruthy();
  expect(readFriends).toHaveBeenCalledTimes(1);
});
