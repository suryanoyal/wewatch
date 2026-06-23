# SyncWatch: Real-Time Watch Party Sync System

SyncWatch is a production-ready Chrome Extension and Node.js backend system that synchronizes video playback across multiple users in real-time. It supports YouTube, JioHotstar, JioCinema, SonyLIV, Zee5, MX Player, and general HTML5 players. 

---

## Key Features

1. **Collaborative Gating:** Mode select supports Collaborative (everyone controls), Host-Only (only room creator controls), and Voting (51% approvals needed).
2. **Conflict Resolution:** Authored via *Last Action Wins* comparisons matching server-side timestamps.
3. **Anti-Loop Lock:** Prevents infinite feedback triggers between synched clients using transient locks.
4. **Drift Alignment:** Periodically polls state (every 5 seconds) and corrects drifts >500ms immediately via seeks, or corrects drifts 100ms-500ms smoothly by micro-adjusting speed (+/-0.05x).
5. **Built-in Chat & Typings:** Dynamic message logging, typing indications, presence updates.
6. **WebRTC Voice Chat:** Decentralized mesh P2P voice room with Push-to-Talk and noise suppression.

---

## Folder Structure

```text
syncwatch/
├── extension/                 # Chrome Extension Manifest V3
│   ├── manifest.json          # Entry point configs
│   ├── background/
│   │   └── background.js      # Status badge controls, link captures
│   ├── content/
│   │   ├── content.css        # In-video notifications & votes styling
│   │   ├── content.js         # Injected orchestrator and messages
│   │   ├── videoDetector.js   # Largest-video locator, SPA observers
│   │   └── syncEngine.js      # Event listeners, loop locks, drift checks
│   ├── popup/
│   │   ├── popup.html         # Netflix-inspired glassmorphism view
│   │   ├── popup.css          # Dark-theme popup dashboard
│   │   └── popup.js           # UI logic, chat routing, WebRTC toggles
│   ├── options/
│   │   ├── options.html       # Options layout
│   │   ├── options.css        # Options styling
│   │   └── options.js         # Settings manager
│   └── services/
│       ├── socket.io.min.js   # Client Socket.IO dependency (v4.7.5)
│       ├── socket.js          # WebSockets wrapper, reconnect states
│       └── rtc.js             # WebRTC mesh connections
└── server/                    # Node.js backend
    ├── package.json           # Node configuration manifest
    ├── Dockerfile             # Production container definition
    ├── docker-compose.yml     # Local multi-service config (App + DB)
    └── src/
        ├── index.js           # App entry point
        ├── config/
        │   └── db.js          # MongoDB client connector
        ├── models/
        │   ├── User.js        # User model
        │   ├── Room.js        # Room playback and member model
        │   └── Message.js     # Chat message model
        ├── controllers/
        │   └── roomController.js # Room REST controller
        ├── services/
        │   └── syncService.js # Memory fallback, Last Action checks, votes
        └── socket/
            └── socketHandler.js # Real-time socket events manager
```

---

## Installation & Setup

### 1. Prerequisite Environments
- **Node.js** (v18.0.0 or higher)
- **MongoDB** (optional; server falls back to Memory-Only mode automatically if omitted)

### 2. Run Backend Server Locally
Navigate to the `server` directory:
```bash
cd server
```

Copy the environment file and configure variables:
```bash
cp .env.example .env
```
*(Optionally change the `MONGODB_URI` if running a local MongoDB instance. If running without a database, leave it blank, and the server will launch in **Memory-Only Mode**.)*

Install dependencies and start development server:
```bash
npm install
npm run dev
```
The server will start listening on `http://localhost:5000`.

### 3. Run Backend Server via Docker
If you have Docker installed, you can spin up the server and MongoDB in containers:
```bash
docker-compose up --build
```
This binds the web application to `http://localhost:5000` and creates an isolated database container.

### 4. Install the Chrome Extension
1. Open Google Chrome.
2. Navigate to `chrome://extensions/`.
3. Enable **Developer mode** (top-right toggle switch).
4. Click **Load unpacked** (top-left button).
5. Select the `extension/` directory from this project workspace.
6. The SyncWatch icon will appear in your extensions list.

---

## Running Automated Tests
The server module comes with integration tests validating synchronization events, socket connectivity, last-action conflict checks, and vote tallies using Jest:
```bash
cd server
npm install
npm run test
```

---

## Production Deployments

### 1. Deploying to Railway
1. Sign up on [Railway.app](https://railway.app).
2. Click **New Project** and connect your GitHub repository containing the codebase.
3. Select the `server` folder root as the deploy target (Railway will automatically read the `Dockerfile` inside the server folder).
4. Add a **MongoDB** plugin database inside your Railway workspace.
5. In the Server service, add the following variables under **Variables**:
   - `PORT` = `5000`
   - `NODE_ENV` = `production`
   - `MONGODB_URI` = `${{MongoDB.MONGODB_URL}}` (Railway references this automatically)
6. Redeploy the service. Copy the public domain generated by Railway (e.g. `https://syncwatch-production.up.railway.app`).
7. Update the **Server URL** in the Extension settings page to your Railway URL!

### 2. Deploying to Render
1. Sign up on [Render.com](https://render.com).
2. Create a new **Web Service**. Connect your repository.
3. Set the following settings:
   - **Root Directory**: `server`
   - **Environment**: `Docker`
4. Under **Environment Variables**, add:
   - `PORT` = `10000` (Render default or custom)
   - `NODE_ENV` = `production`
   - `MONGODB_URI` = *(Add your MongoDB Altas connection string)*
5. Render will build and deploy the container. Use the provided HTTPS link inside the extension settings.

### 3. Deploying to AWS
You can host SyncWatch on **AWS App Runner** or **AWS ECS (Elastic Container Service)**:

#### Option A: AWS App Runner (Recommended, Serverless Container)
1. Push your server image to **Amazon ECR (Elastic Container Registry)**:
   ```bash
   aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin <YOUR_AWS_ACCOUNT_ID>.dkr.ecr.us-east-1.amazonaws.com
   docker build -t syncwatch-server ./server
   docker tag syncwatch-server:latest <YOUR_AWS_ACCOUNT_ID>.dkr.ecr.us-east-1.amazonaws.com/syncwatch-server:latest
   docker push <YOUR_AWS_ACCOUNT_ID>.dkr.ecr.us-east-1.amazonaws.com/syncwatch-server:latest
   ```
2. Go to the AWS App Runner console, click **Create service**.
3. Choose **Container registry**, select your ECR image (`syncwatch-server:latest`).
4. Under **Deployment settings**, choose **Automatic** if you want automatic redeploys on push.
5. Under **Configuration**, set port to `5000` and add environment variables (`MONGODB_URI`).
6. Deploy. AWS App Runner will provision SSL and expose an HTTPS url.

---

## Development Calibrations & Configurations

You can adjust internal settings by opening the extension **Options** page (`chrome-extension://<EXTENSION_ID>/options/options.html`):
- **Drift Correction Threshold**: Default is `500ms`. If latency demands tighter bounds, reduce it.
- **State Check Interval**: Controls frequency at which clients query state from server. Default is `5s`.
- **In-Video Overlays**: Toggle presence notifications and vote prompts on/off.
