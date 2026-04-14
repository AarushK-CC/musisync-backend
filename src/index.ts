import cors from "cors";
import express from "express";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { SyncWsServer } from "../ws/WsServer.js";
import { serverConfig } from "./config.js";
import { serverLogger } from "./logger.js";

const app = express();
const port = serverConfig.port;
const host = serverConfig.host;

app.use(
  cors({
    origin: serverConfig.corsOrigin === "*" ? true : serverConfig.corsOrigin
  })
);
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "musisync-server" });
});

const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer, path: serverConfig.wsPath });
const syncServer = new SyncWsServer(wss);
syncServer.start();

httpServer.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    serverLogger.error("server_port_in_use", {
      port,
      host,
      hint: `Port ${port} is already in use. Stop the existing server or start this one with PORT=${port + 1}.`
    });
    process.exit(1);
  }

  serverLogger.error("server_start_failed", {
    port,
    host,
    message: error.message
  });
  process.exit(1);
});

httpServer.listen(port, host, () => {
  serverLogger.info("server_started", { port, host, wsPath: serverConfig.wsPath });
});
