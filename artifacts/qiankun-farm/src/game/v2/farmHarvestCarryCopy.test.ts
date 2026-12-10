import {describe,expect,it} from "vitest";
import {formatHarvestCarry} from "./farmHarvestCarryCopy";

describe("harvest carry receipt copy",()=>{
  it("explains the next harvest when accumulated fractions earn another whole crop",()=>{
    expect(formatHarvestCarry({landId:1,cropHundredths:1848,carryIn:96,carryOut:44,creditedQuantity:19}))
      .toBe("第 1 田入庫 19 株（上次餘額 0.96，留存 0.44 株）");
  });
  it("shows that first fractions are not discarded",()=>{
    expect(formatHarvestCarry({landId:1,cropHundredths:1848,carryIn:0,carryOut:48,creditedQuantity:18}))
      .toBe("第 1 田入庫 18 株（留存 0.48 株）");
  });
});
