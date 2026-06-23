// SyncWatch Backend - Database Connection Manager

const mongoose = require("mongoose");

let isConnected = false;

const connectDB = async () => {
  const mongoUri = process.env.MONGODB_URI;
  
  if (!mongoUri) {
    console.warn("⚠️ [SyncWatch DB] MONGODB_URI is not defined in env. Running in MEMORY-ONLY mode.");
    isConnected = false;
    return false;
  }

  try {
    await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 5000,
      autoIndex: true
    });
    
    isConnected = true;
    console.log("🔋 [SyncWatch DB] MongoDB Connected Successfully.");
    return true;
  } catch (error) {
    console.error("❌ [SyncWatch DB] MongoDB Connection Error:", error.message);
    console.warn("⚠️ [SyncWatch DB] Falling back to MEMORY-ONLY mode for session storage.");
    isConnected = false;
    return false;
  }
};

const getDBStatus = () => isConnected;

module.exports = { connectDB, getDBStatus };
