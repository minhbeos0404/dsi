import type { Plugin } from "vite";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Http2SecureServer } from "node:http2";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { DsiRelay, RELAY_PATH } from "./relay";

type RelayServer = HttpServer | Http2SecureServer;

/** Attach the relay to Vite's HTTP server so Codespaces can terminate WSS. */
export function dsiRelayPlugin(): Plugin {
  let attachedServer: RelayServer | null = null;

  const attach = (server: RelayServer | null) => {
    if (!server || attachedServer) return;
    const relay = new DsiRelay();
    const sockets = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
    attachedServer = server;

    const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      const pathname = new URL(request.url ?? "/", "http://relay.local").pathname;
      if (pathname !== RELAY_PATH) return;
      sockets.handleUpgrade(request, socket, head, (webSocket) => relay.handleConnection(webSocket));
    };
    server.on("upgrade", onUpgrade);
    server.on("close", () => {
      server.off("upgrade", onUpgrade);
      relay.close();
      sockets.close();
      if (attachedServer === server) attachedServer = null;
    });
  };

  return {
    name: "dsi-codespace-relay",
    configureServer(server) {
      attach(server.httpServer);
    },
    configurePreviewServer(server) {
      attach(server.httpServer);
    },
  };
}
