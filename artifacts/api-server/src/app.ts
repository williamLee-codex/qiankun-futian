import { farmV2ErrorDiagnostic } from "./lib/farm-v2-error-diagnostic";
import express, { type Express, type ErrorRequestHandler } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import {requireFarmV2LaunchIdentity} from "./middlewares/farm-v2-launch-auth";
import {createFarmTerraceFixedPreviewRead} from "./routes/farm-v2-terrace-fixed-preview";
import {createFixed664PreviewReadPool} from "../../../lib/db/src/fixed664-preview-pool";
import { logger } from "./lib/logger";
import { requestDeadline } from "./lib/farm-v2-request-deadline";

const app: Express = express();
app.use(requestDeadline());

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use((req, res, next) => {
  const origin = req.header("origin");
  if (
    process.env.NODE_ENV === "production" &&
    origin &&
    origin !== process.env.FARM_V2_ALLOWED_ORIGIN
  ) {
    res.status(403).json({ error: "FARM_ORIGIN_NOT_ALLOWED" });
    return;
  }
  next();
});
app.use(
  cors({
    origin:
      process.env.NODE_ENV === "production"
        ? process.env.FARM_V2_ALLOWED_ORIGIN || false
        : true,
    credentials: false,
  }),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

if(process.env.VERCEL_ENV==="preview"&&process.env.VERCEL_PROJECT_ID==="prj_yHLoOaazys2QKouxgRwWox4czYRy"&&process.env.VERCEL_GIT_COMMIT_REF==="xiaowei/farm-v2-oh-fixed664-native-read-preview-20261217") {
  const host=process.env.VERCEL_URL??"",buildSha=process.env.VERCEL_GIT_COMMIT_SHA??"";
  const pool=(/^farm-v2-integration-release-c6f3778-[a-z0-9]+\.vercel\.app$/.test(host)&&/^[a-f0-9]{40}$/.test(buildSha))
    ? createFixed664PreviewReadPool(process.env) : null;
  const route="/api/farm/v2/terrace/fixed-grid";
  if(!pool)app.get(route,(_req,res)=>{res.setHeader("Cache-Control","private, no-store");res.status(404).json({error:"FARM_TERRACE_GRID_DISABLED"});});
  else app.get(route,requireFarmV2LaunchIdentity,createFarmTerraceFixedPreviewRead({host,buildSha,branch:"xiaowei/farm-v2-oh-fixed664-native-read-preview-20261217"},
    (sql,args)=>pool.query(sql,args)));
}
app.use("/api", router);
// Unexpected driver/runtime errors must not expose connection details.
app.use(((error, _req, res, _next) => {
  logger.error({ code: "FARM_API_INTERNAL_ERROR", ...farmV2ErrorDiagnostic(error) });
  if (!res.headersSent) res.status(503).json({ error: "FARM_API_UNAVAILABLE" });
}) as ErrorRequestHandler);

export default app;
