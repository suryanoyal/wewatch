// SyncWatch Backend - Sync Service

const Room = require("../models/Room");
const Message = require("../models/Message");
const { getDBStatus } = require("../config/db");

// In-Memory fallback store
const roomsMemory = {};
const messagesMemory = {};
const activeVotes = {}; // roomId -> voteState

// Helper to generate a random 8-character unique room code
const generateRoomId = () => {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "";
  for (let i = 0; i < 8; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
};

// Retrieve a room by ID
const getRoom = async (roomId) => {
  if (getDBStatus()) {
    try {
      return await Room.findOne({ roomId: roomId });
    } catch (e) {
      console.error("MongoDB getRoom failed, using memory fallback: ", e);
    }
  }
  return roomsMemory[roomId] || null;
};

// Create a new room
const createRoom = async (roomMode = "Collaborative") => {
  let roomId = generateRoomId();
  
  // Ensure uniqueness
  let exists = await getRoom(roomId);
  while (exists) {
    roomId = generateRoomId();
    exists = await getRoom(roomId);
  }

  const roomData = {
    roomId: roomId,
    roomMode: roomMode,
    currentTime: 0,
    playing: false,
    playbackRate: 1.0,
    lastUpdated: new Date(),
    participants: []
  };

  if (getDBStatus()) {
    try {
      const room = new Room(roomData);
      await room.save();
      return room;
    } catch (e) {
      console.error("MongoDB createRoom failed, using memory: ", e);
    }
  }

  roomsMemory[roomId] = roomData;
  return roomData;
};

// Add a participant to a room
const joinRoom = async (roomId, participant) => {
  const room = await getRoom(roomId);
  if (!room) return null;

  // Check if user already exists
  const exists = room.participants.find(p => p.socketId === participant.socketId);
  if (exists) return room;

  // If first user, make them host
  const isHost = room.participants.length === 0;
  
  const pData = {
    socketId: participant.socketId,
    userId: participant.userId || participant.username,
    username: participant.username,
    avatar: participant.avatar || "🦊",
    isHost: isHost,
    isMuted: false,
    isTalking: false,
    isTyping: false
  };

  room.participants.push(pData);
  room.lastUpdated = new Date();

  if (getDBStatus() && typeof room.save === 'function') {
    return await room.save();
  } else {
    roomsMemory[roomId] = room;
    return room;
  }
};

// Remove a participant from a room
const leaveRoom = async (socketId) => {
  if (getDBStatus()) {
    try {
      // Find room containing socketId
      const room = await Room.findOne({ "participants.socketId": socketId });
      if (room) {
        room.participants = room.participants.filter(p => p.socketId !== socketId);
        room.lastUpdated = new Date();
        
        if (room.participants.length === 0) {
          // Delete room if empty
          await Room.deleteOne({ roomId: room.roomId });
          return { roomId: room.roomId, deleted: true };
        } else {
          // Reassign host if the host left
          const hasHost = room.participants.some(p => p.isHost);
          if (!hasHost && room.participants.length > 0) {
            room.participants[0].isHost = true;
          }
          await room.save();
          return { roomId: room.roomId, deleted: false, room };
        }
      }
    } catch (e) {
      console.error("MongoDB leaveRoom failed, using memory: ", e);
    }
  }

  // Fallback memory search
  for (const rId in roomsMemory) {
    const room = roomsMemory[rId];
    const originalLength = room.participants.length;
    room.participants = room.participants.filter(p => p.socketId !== socketId);
    
    if (room.participants.length !== originalLength) {
      room.lastUpdated = new Date();
      if (room.participants.length === 0) {
        delete roomsMemory[rId];
        delete messagesMemory[rId];
        return { roomId: rId, deleted: true };
      } else {
        const hasHost = room.participants.some(p => p.isHost);
        if (!hasHost && room.participants.length > 0) {
          room.participants[0].isHost = true;
        }
        return { roomId: rId, deleted: false, room };
      }
    }
  }

  return null;
};

// Update profile parameters
const updateParticipantProfile = async (roomId, socketId, username, avatar) => {
  const room = await getRoom(roomId);
  if (!room) return null;

  const p = room.participants.find(part => part.socketId === socketId);
  if (p) {
    p.username = username;
    p.avatar = avatar;
    room.lastUpdated = new Date();
    
    if (getDBStatus() && typeof room.save === 'function') {
      return await room.save();
    } else {
      roomsMemory[roomId] = room;
      return room;
    }
  }
  return room;
};

// Update voice states (mute, talking, typing)
const updateParticipantState = async (roomId, socketId, key, value) => {
  const room = await getRoom(roomId);
  if (!room) return null;

  const p = room.participants.find(part => part.socketId === socketId);
  if (p) {
    p[key] = value;
    
    if (getDBStatus() && typeof room.save === 'function') {
      return await room.save();
    } else {
      roomsMemory[roomId] = room;
      return room;
    }
  }
  return room;
};

// Save video playback updates (checks Conflict Resolution: Last Action Wins)
const updateRoomPlayback = async (roomId, action, data, socketId) => {
  const room = await getRoom(roomId);
  if (!room) return null;

  // Enforce Host Mode rules
  if (room.roomMode === "Host") {
    const p = room.participants.find(part => part.socketId === socketId);
    if (!p || !p.isHost) {
      return { success: false, error: "Only the host can modify playback." };
    }
  }

  // Conflict Resolution: Last Action Wins
  const incomingTime = data.timestamp ? new Date(data.timestamp) : new Date();
  const lastUpdatedTime = new Date(room.lastUpdated);

  // If incoming event is older than the current database state, ignore it
  if (incomingTime < lastUpdatedTime) {
    console.log(`[SyncWatch Server] Ignored stale action ${action} in room ${roomId}`);
    return { success: false, stale: true, room };
  }

  // Apply updates
  if (action === "play") {
    room.playing = true;
  } else if (action === "pause") {
    room.playing = false;
  }
  
  if (data.videoTime !== undefined) {
    room.currentTime = data.videoTime;
  }
  if (data.playbackRate !== undefined) {
    room.playbackRate = data.playbackRate;
  }
  
  room.lastUpdated = incomingTime;

  if (getDBStatus() && typeof room.save === 'function') {
    await room.save();
  } else {
    roomsMemory[roomId] = room;
  }

  return { success: true, room };
};

// Add Chat Message
const addChatMessage = async (roomId, messageData) => {
  const msgObj = {
    roomId: roomId,
    userId: messageData.userId,
    username: messageData.username,
    message: messageData.message,
    timestamp: new Date()
  };

  if (getDBStatus()) {
    try {
      const message = new Message(msgObj);
      await message.save();
      return message;
    } catch (e) {
      console.error("MongoDB addChatMessage failed: ", e);
    }
  }

  if (!messagesMemory[roomId]) {
    messagesMemory[roomId] = [];
  }
  messagesMemory[roomId].push(msgObj);
  // Cap history at 100 messages
  if (messagesMemory[roomId].length > 100) {
    messagesMemory[roomId].shift();
  }
  
  return msgObj;
};

// Retrieve room chat logs
const getRoomMessages = async (roomId) => {
  if (getDBStatus()) {
    try {
      return await Message.find({ roomId: roomId }).sort({ timestamp: 1 });
    } catch (e) {
      console.error("MongoDB getRoomMessages failed: ", e);
    }
  }
  return messagesMemory[roomId] || [];
};

// --- ROOM VOTING PROCESSOR ---

const initiateRoomVote = (roomId, initiatorSocketId, initiatorUsername, action, videoTime, playbackRate, onEndCallback) => {
  if (activeVotes[roomId]) {
    return { success: false, error: "A vote is already in progress in this room." };
  }

  const room = roomsMemory[roomId] || null; // standard memory or DB fetch
  // Wait, to keep it sync/simple, let's fetch active participants count
  getRoom(roomId).then(roomData => {
    if (!roomData) return;

    const totalParticipants = roomData.participants.length;
    // Need at least 1 yes vote (the initiator)
    const yesSet = new Set([initiatorSocketId]);
    const noSet = new Set();

    const voteState = {
      voteId: roomId,
      action,
      videoTime,
      playbackRate,
      username: initiatorUsername,
      initiatorSocketId,
      yesVotes: yesSet,
      noVotes: noSet,
      totalParticipants,
      timeLeft: 15,
      timer: null
    };

    activeVotes[roomId] = voteState;

    // Set 15s absolute timeout
    voteState.timer = setTimeout(() => {
      resolveRoomVote(roomId, onEndCallback);
    }, 15000);

    // Initial broadcast details
    onEndCallback("vote-started", {
      action,
      videoTime,
      username: initiatorUsername,
      timeLeft: 15,
      yesVotes: 1,
      totalVotesRequired: Math.ceil(totalParticipants * 0.51)
    });

    // Check if passes immediately (e.g. single user in room)
    checkVoteStatus(roomId, onEndCallback);
  });

  return { success: true };
};

const submitParticipantVote = (roomId, socketId, choice, onEndCallback) => {
  const vote = activeVotes[roomId];
  if (!vote) return { success: false, error: "No active vote found." };

  if (choice === "approve") {
    vote.noVotes.delete(socketId);
    vote.yesVotes.add(socketId);
  } else {
    vote.yesVotes.delete(socketId);
    vote.noVotes.add(socketId);
  }

  // Broadcast progress updates
  onEndCallback("vote-update", {
    yesVotes: vote.yesVotes.size,
    noVotes: vote.noVotes.size,
    totalVotesRequired: Math.ceil(vote.totalParticipants * 0.51)
  });

  // Check if vote passes threshold
  checkVoteStatus(roomId, onEndCallback);
  return { success: true };
};

const checkVoteStatus = (roomId, onEndCallback) => {
  const vote = activeVotes[roomId];
  if (!vote) return;

  const total = vote.totalParticipants;
  const threshold = Math.ceil(total * 0.51);

  if (vote.yesVotes.size >= threshold) {
    // Vote Passed!
    clearTimeout(vote.timer);
    executeVoteAction(roomId, true, onEndCallback);
  } else if (vote.noVotes.size > total - threshold) {
    // Vote Failed!
    clearTimeout(vote.timer);
    executeVoteAction(roomId, false, onEndCallback);
  }
};

const resolveRoomVote = (roomId, onEndCallback) => {
  const vote = activeVotes[roomId];
  if (!vote) return;

  const total = vote.totalParticipants;
  const threshold = Math.ceil(total * 0.51);
  const passed = vote.yesVotes.size >= threshold;

  executeVoteAction(roomId, passed, onEndCallback);
};

const executeVoteAction = (roomId, passed, onEndCallback) => {
  const vote = activeVotes[roomId];
  if (!vote) return;

  delete activeVotes[roomId];

  if (passed) {
    // Save state changes directly to Room state
    updateRoomPlayback(roomId, vote.action, {
      videoTime: vote.videoTime,
      playbackRate: vote.playbackRate,
      timestamp: Date.now()
    }, vote.initiatorSocketId).then(({ room }) => {
      onEndCallback("vote-ended", {
        passed: true,
        action: vote.action,
        videoTime: vote.videoTime,
        playbackRate: vote.playbackRate,
        room
      });
    });
  } else {
    onEndCallback("vote-ended", {
      passed: false
    });
  }
};

module.exports = {
  getRoom,
  createRoom,
  joinRoom,
  leaveRoom,
  updateParticipantProfile,
  updateParticipantState,
  updateRoomPlayback,
  addChatMessage,
  getRoomMessages,
  initiateRoomVote,
  submitParticipantVote
};
