// SyncWatch Backend - Jest Socket Integration Tests

const ioClient = require("socket.io-client");
const http = require("http");
const { Server } = require("socket.io");
const syncService = require("../src/services/syncService");
const { registerSocketHandlers } = require("../src/socket/socketHandler");

describe("SyncWatch Integration Tests", () => {
  let httpServer;
  let ioServer;
  let port;
  let client1;
  let client2;

  // Setup server and sockets before running tests
  beforeAll((done) => {
    httpServer = http.createServer();
    ioServer = new Server(httpServer);
    registerSocketHandlers(ioServer);
    
    httpServer.listen(() => {
      port = httpServer.address().port;
      done();
    });
  });

  afterAll((done) => {
    ioServer.close();
    httpServer.close(done);
  });

  // Connect clients before each test
  beforeEach((done) => {
    let connected = 0;
    const checkConnected = () => {
      connected++;
      if (connected === 2) done();
    };

    client1 = ioClient.connect(`http://localhost:${port}`, {
      transports: ["websocket"],
      auth: { username: "Surya", avatar: "🦊" }
    });
    client1.on("connect", checkConnected);

    client2 = ioClient.connect(`http://localhost:${port}`, {
      transports: ["websocket"],
      auth: { username: "Priya", avatar: "🦄" }
    });
    client2.on("connect", checkConnected);
  });

  // Disconnect clients after each test
  afterEach((done) => {
    if (client1.connected) client1.disconnect();
    if (client2.connected) client2.disconnect();
    done();
  });

  // Test 1: Room Creation
  test("Should create a watch party room and return 8-char code", (done) => {
    client1.emit("create-room", { roomMode: "Collaborative" }, (response) => {
      expect(response.success).toBe(true);
      expect(response.roomId).toHaveLength(8);
      expect(typeof response.roomId).toBe("string");
      done();
    });
  });

  // Test 2: Room Join Handshake
  test("Should allow second client to join room and receive room-state broadcast", (done) => {
    client1.emit("create-room", { roomMode: "Collaborative" }, (createRes) => {
      const roomId = createRes.roomId;
      
      // Client 2 listens to room-state updates
      client1.on("room-state", (state) => {
        if (state.participants.length === 2) {
          expect(state.roomId).toBe(roomId);
          expect(state.participants[0].username).toBe("Surya");
          expect(state.participants[1].username).toBe("Priya");
          done();
        }
      });

      client2.emit("join-room", { roomId }, (joinRes) => {
        expect(joinRes.success).toBe(true);
        expect(joinRes.participants).toHaveLength(2);
      });
    });
  });

  // Test 3: Playback Sync propagation
  test("Should propagate play events from Client 1 to Client 2 in Collaborative Mode", (done) => {
    client1.emit("create-room", { roomMode: "Collaborative" }, (createRes) => {
      const roomId = createRes.roomId;
      
      client2.emit("join-room", { roomId }, () => {
        // Client 2 listens to play triggers
        client2.on("play", (data) => {
          expect(data.videoTime).toBe(120);
          done();
        });

        // Client 1 sends play event
        client1.emit("play", {
          videoTime: 120,
          timestamp: Date.now()
        });
      });
    });
  });

  // Test 4: Conflict Resolution (Last Action Wins)
  test("Should apply newer playback updates and discard stale messages", async () => {
    const room = await syncService.createRoom("Collaborative");
    const roomId = room.roomId;

    // Join Surya
    await syncService.joinRoom(roomId, { socketId: "s1", username: "Surya", avatar: "🦊" });

    const now = Date.now();
    
    // Play at timestamp now
    const playRes = await syncService.updateRoomPlayback(roomId, "play", {
      videoTime: 100,
      timestamp: now
    }, "s1");
    expect(playRes.success).toBe(true);
    expect(playRes.room.playing).toBe(true);

    // Stale pause event at now - 5000ms
    const stalePauseRes = await syncService.updateRoomPlayback(roomId, "pause", {
      videoTime: 95,
      timestamp: now - 5000
    }, "s1");
    
    // Should return stale and not mutate state to paused
    expect(stalePauseRes.success).toBe(false);
    expect(stalePauseRes.stale).toBe(true);
    expect(stalePauseRes.room.playing).toBe(true); // Still playing!
  });

  // Test 5: Voting Mode logic
  test("Should trigger voting mode overlays and execute changes only after 51% approval", (done) => {
    client1.emit("create-room", { roomMode: "Voting" }, (createRes) => {
      const roomId = createRes.roomId;
      
      client2.emit("join-room", { roomId }, () => {
        let voteStartedCount = 0;
        
        // Client 2 listens for vote started
        client2.on("vote-started", (voteData) => {
          voteStartedCount++;
          expect(voteData.action).toBe("pause");
          
          // Submit approval from client 2
          client2.emit("vote-submit", { choice: "approve" });
        });

        // Client 2 listens to final action executed broadcast
        client2.on("pause", (data) => {
          expect(data.videoTime).toBe(350);
          expect(voteStartedCount).toBe(1);
          done();
        });

        // Client 1 requests pause action (triggers vote creation)
        client1.emit("pause", {
          videoTime: 350,
          timestamp: Date.now()
        });
      });
    });
  });

  // Test 6: Get Room State when in a room
  test("Should return the correct room state via get-room-state event", (done) => {
    client1.emit("create-room", { roomMode: "Collaborative" }, (createRes) => {
      const roomId = createRes.roomId;
      
      client2.emit("join-room", { roomId }, () => {
        // Fetch room state from client 2
        client2.emit("get-room-state", {}, (res) => {
          expect(res.success).toBe(true);
          expect(res.state.roomId).toBe(roomId);
          expect(res.state.roomMode).toBe("Collaborative");
          expect(res.state.participants).toHaveLength(2);
          done();
        });
      });
    });
  });

  // Test 7: Get Room State when not in a room
  test("Should return error for get-room-state when client is not in a room", (done) => {
    client1.emit("get-room-state", {}, (res) => {
      expect(res.success).toBe(false);
      expect(res.error).toBe("Not in a room.");
      done();
    });
  });
});
