const mongoose = require("mongoose");

const ParticipantSchema = new mongoose.Schema({
  socketId: { type: String, required: true },
  userId: { type: String, required: true },
  username: { type: String, required: true },
  avatar: { type: String, default: "🦊" },
  isHost: { type: Boolean, default: false },
  isMuted: { type: Boolean, default: false },
  isTalking: { type: Boolean, default: false },
  isTyping: { type: Boolean, default: false }
}, { _id: false });

const RoomSchema = new mongoose.Schema({
  roomId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  roomMode: {
    type: String,
    enum: ["Collaborative", "Host", "Voting"],
    default: "Collaborative"
  },
  currentTime: {
    type: Number,
    default: 0
  },
  playing: {
    type: Boolean,
    default: false
  },
  playbackRate: {
    type: Number,
    default: 1.0
  },
  lastUpdated: {
    type: Date,
    default: Date.now
  },
  participants: [ParticipantSchema],
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 86400 // TTL index: auto delete room after 24h
  }
});

module.exports = mongoose.models.Room || mongoose.model("Room", RoomSchema);
