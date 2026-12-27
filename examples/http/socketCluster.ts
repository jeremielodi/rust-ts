import pg from "pg";
import { createAdapter } from "@socket.io/postgres-adapter";
// Run with CHAT_TOKEN set to a temporary secret for this demo.
import express from "express";
import { Server } from "socket.io";

interface Post {
  room: string;
  text: string;
}

const pool = new pg.Pool({ connectionString: process.argv[2] });
const app = express();
app.get("/health", (req, res) => res.send("ready"));
const server = app.listen(Number(process.argv[3]) as int, () => console.log("listening"));
const io = new Server(server);

io.adapter(createAdapter(pool));
io.use((socket, next) => {
  const expected = process.env.CHAT_TOKEN ?? "";
  const token = socket.handshake.auth.token ?? "";
  if (expected === "" || token !== expected) {
    return next(new Error("unauthorized"));
  }
  next();
});

io.on("connection", socket => {
  socket.emit("welcome", socket.id);
  socket.on("join", (room: string) => {
    socket.join(room);
    socket.emit("joined", room);
  });
  socket.on("post", (post: Post) => {
    io.to(post.room).emit("message", { from: socket.id, text: post.text });
  });
  socket.on("leave", (room: string) => {
    socket.leave(room);
    socket.emit("left", room);
  });
  socket.on("echo", (text: string) => {
    socket.emit("reply", text);
  });
  socket.on("notice", (text: string) => {
    io.emit("notice", text);
  });
  socket.on("typing", (room: string) => {
    socket.to(room).emit("typing", socket.id);
  });
  socket.on("disconnect", () => {
    console.log("disconnected");
  });
});
