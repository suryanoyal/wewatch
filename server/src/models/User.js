const mongoose = require("mongoose");

const UserSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    trim: true
  },
  avatar: {
    type: String,
    default: "🦊"
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 86400 // TTL index: auto delete records older than 24 hours
  }
});

// Export model safely if DB mode active
module.exports = mongoose.models.User || mongoose.model("User", UserSchema);
