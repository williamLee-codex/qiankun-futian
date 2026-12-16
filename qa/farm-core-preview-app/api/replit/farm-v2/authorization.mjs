import {bindFixtureGate} from "../../../lib/preview-fixture-gate.mjs";
import {makePaidHandler} from "../../../lib/paid-authority.mjs";
export default bindFixtureGate(env=>makePaidHandler("authorization",env));
