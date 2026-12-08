import type {Plot} from "../types";

type DoubleHarvestPlot = Pick<Plot,"id" | "unlocked" | "state" | "plantCount">;

/** Plot IDs in the UI are 0-based; the effect and all API IDs are 1-based. */
export function farmDoubleHarvestEligibleLandIds(plots:readonly DoubleHarvestPlot[], activeLandIds:readonly number[] = []): number[] {
  return plots.filter(plot=>Number.isInteger(plot.id) && plot.id>=0 && plot.id<5 &&
    plot.unlocked && plot.plantCount>0 && (plot.state==="ready" || plot.state==="growing") &&
    !activeLandIds.includes(plot.id+1))
    .map(plot=>plot.id+1).sort((a,b)=>a-b);
}
