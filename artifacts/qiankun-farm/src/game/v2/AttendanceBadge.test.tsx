// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { AttendanceBadge } from "./AttendanceBadge";

afterEach(cleanup);

describe("全勤徽章顯示", () => {
  it("shows the tier image for the cumulative count", () => {
    const { container, getByRole } = render(<AttendanceBadge cumulative={15} />);
    expect(container.querySelector(".attendance-badge__art img")?.getAttribute("src")).toContain("images/farm/badges/badge_purple.webp");
    expect(getByRole("img").getAttribute("aria-label")).toContain("紅星 1");
  });

  it("keeps the stars above the badge and reserves their space", () => {
    const { container } = render(<AttendanceBadge cumulative={10} />);
    const stars = container.querySelector(".attendance-badge__stars") as HTMLElement;
    const art = container.querySelector(".attendance-badge__art") as HTMLElement;
    expect(stars.compareDocumentPosition(art) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stars.style.minHeight).toBeTruthy();
    expect(stars.children.length).toBe(0);
  });

  it("renders red stars before gold stars", () => {
    const { container } = render(<AttendanceBadge cumulative={19} />);
    const sources = Array.from(container.querySelectorAll(".attendance-badge__star")).map(img => img.getAttribute("src") ?? "");
    expect(sources).toHaveLength(5);
    expect(sources[0]).toContain("star_red.webp");
    expect(sources.slice(1).every(src => src.includes("star_gold.webp"))).toBe(true);
  });

  it("uses two star rows at ninety-nine completions", () => {
    const { container } = render(<AttendanceBadge cumulative={99} />);
    expect(container.querySelectorAll(".attendance-badge__row")).toHaveLength(2);
    expect(container.querySelectorAll(".attendance-badge__star")).toHaveLength(13);
  });

  it("shows no badge before the first completion", () => {
    const { container, getByRole } = render(<AttendanceBadge cumulative={0} />);
    expect(container.querySelector(".attendance-badge__art img")).toBeNull();
    expect(getByRole("img").getAttribute("aria-label")).toBe("尚未完成首次全勤");
    expect(container.textContent).toContain("尚未完成首次全勤");
  });
});
