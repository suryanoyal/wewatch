// SyncWatch Backend - Room Controller

const syncService = require("../services/syncService");

const verifyRoomExists = async (req, res) => {
  try {
    const roomId = req.params.roomId?.toUpperCase();
    if (!roomId || roomId.length !== 8) {
      return res.status(400).json({ success: false, error: "Room code must be exactly 8 characters." });
    }

    const room = await syncService.getRoom(roomId);
    if (!room) {
      return res.status(404).json({ success: false, exists: false, error: "Room not found." });
    }

    return res.status(200).json({
      success: true,
      exists: true,
      room: {
        roomId: room.roomId,
        roomMode: room.roomMode,
        participantCount: room.participants.length
      }
    });
  } catch (error) {
    console.error("Room validation API error:", error);
    return res.status(500).json({ success: false, error: "Internal server error." });
  }
};

const getSystemStats = async (req, res) => {
  return res.status(200).json({
    success: true,
    serverTime: new Date(),
    uptime: process.uptime()
  });
};

module.exports = {
  verifyRoomExists,
  getSystemStats
};
