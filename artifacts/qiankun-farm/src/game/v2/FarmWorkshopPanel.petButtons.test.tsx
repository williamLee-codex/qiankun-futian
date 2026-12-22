// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { FarmWorkshopPanel } from "./FarmWorkshopPanel";
import { createEmptyFarmWarehouse } from "./warehouseRuntime";

afterEach(cleanup);

describe("靈獸取得、購買及餵食文字", () => {
  it("keeps every pet button label in one centred group", () => {
    render(<FarmWorkshopPanel tab="靈寵" warehouse={createEmptyFarmWarehouse()} busy={false} transact={async () => true} />);
    const buttons = Array.from(document.querySelectorAll(
      ".farm-four-pet-acquire, .farm-four-pet-feed, .farm-four-pet-buy-row > button",
    ));
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.querySelector(".farm-four-pet-label")).not.toBeNull();
    }
    expect(document.querySelectorAll(".farm-four-pets").length).toBeGreaterThan(0);
  });
});
