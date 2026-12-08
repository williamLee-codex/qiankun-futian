// @vitest-environment jsdom
import { render, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { FarmActiveTalismans } from "./FarmActiveTalismans";
import { getFarmV2Land } from "./canonicalLandData";
const art = {protection:"/proof/protect.png",double:"/proof/double.png"};
const now = Date.parse("2026-12-08T07:00:00Z");
it("shows only active effects in order with one field per line, then removes expired or used effects", () => {
  const ui = render(<FarmActiveTalismans art={art} clock={now} effects={{protectionExpiresAt:"2026-12-08T07:59:59Z",doubleLandIds:[4,2,2]}}/>);
  const get = within(ui.container);
  expect(get.getAllByRole("img").map(n=>n.getAttribute("src"))).toEqual([art.protection,art.double]);
  expect(get.getByText("59:59")).toBeTruthy();
  expect(get.getAllByRole("listitem").map(n=>n.textContent)).toEqual([getFarmV2Land(2).landName,getFarmV2Land(4).landName]);
  expect(get.queryByRole("progressbar")).toBeNull();
  ui.rerender(<FarmActiveTalismans art={art} clock={now+3_600_000} effects={{protectionExpiresAt:"2026-12-08T07:59:59Z",doubleLandIds:[4]}}/>);
  expect(get.getAllByRole("img").map(n=>n.getAttribute("src"))).toEqual([art.double]);
  expect(get.queryByText(getFarmV2Land(2).landName)).toBeNull();
  expect(get.getByText(getFarmV2Land(4).landName)).toBeTruthy();
  ui.rerender(<FarmActiveTalismans art={art} clock={now+3_600_000} effects={{protectionExpiresAt:null,doubleLandIds:[]}}/>);
  expect(ui.container.textContent).toBe("");
});
