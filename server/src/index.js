// SyncWatch Backend - Entry Point

require("dotenv").config();
const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");

const { connectDB } = require("./config/db");
const { registerSocketHandlers } = require("./socket/socketHandler");
const roomController = require("./controllers/roomController");

// Initialize Express App
const app = express();
const server = http.createServer(app);

// CORS Configurations
const corsOptions = {
  origin: "*", // Allow all origins for the Chrome Extension
  methods: ["GET", "POST"],
  credentials: true
};

app.use(cors(corsOptions));
app.use(express.json());

// API Routes
app.get("/api/rooms/:roomId", roomController.verifyRoomExists);
app.get("/api/health", roomController.getSystemStats);

// Fallback index route
app.get("/", (req, res) => {
  res.send("<h1>SyncWatch Server Active</h1><p>Real-time Teleparty-style sync API</p>");
});

// Initialize Socket.IO
const io = new Server(server, {
  cors: corsOptions,
  pingTimeout: 60000,
  pingInterval: 25000
});

// Bind Socket.IO Handlers
registerSocketHandlers(io);

// Start Server
const PORT = process.env.PORT || 5000;

const startServer = async () => {
  // Connect to MongoDB (will fallback to memory if fails)
  await connectDB();

  server.listen(PORT, () => {
    console.log(`🚀 [SyncWatch Server] running on port ${PORT}`);
  });
};

// Handle process termination gracefully
process.on("SIGTERM", () => {
  console.log("SIGTERM received. Shutting down server...");
  server.close(() => {
    console.log("Server closed.");
    process.exit(0);
  });
});

startServer();

// Export server instance for integration testing
module.exports = server;
