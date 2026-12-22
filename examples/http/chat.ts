// A chat server: Express routes and WebSockets on the same port. The same file
// runs on Node.js (node --import tsx examples/http/chat.ts) and compiles to Axum.
import express from "express";
import { WebSocketServer, WebSocket } from "ws";

const app = express();
let joined = 0;

app.get("/stats", (req, res) => {
  res.json({ joined: joined });
});

const server = app.listen(3000, () => {
  console.log("listening on port 3000");
});
const wss = new WebSocketServer({ server, path: "/chat" });

wss.on("connection", (ws) => {
  joined += 1;
  const id = joined;
  let received = 0;
  ws.send(`welcome ${id}, ${wss.clients.size} online`);

  ws.on("message", (data, isBinary) => {
    received += 1;
    // Binary messages come back unchanged.
    if (isBinary) {
      ws.send(data, { binary: true });
      return;
    }
    const text = data.toString();
    if (text === "bye") {
      ws.close(4000, "see you");
      return;
    }
    // Every other client receives the text.
    wss.clients.forEach((client) => {
      if (client !== ws && client.readyState === WebSocket.OPEN) {
        client.send(`${id}: ${text}`);
      }
    });
    ws.send(`sent ${received}`);
  });

  ws.on("close", (code, reason) => {
    console.log(`close ${id} ${code} [${reason.toString()}] after ${received}, ${wss.clients.size} online`);
  });

  ws.on("error", (err) => {
    console.log(`error ${id}: ${err.message}`);
  });
});
