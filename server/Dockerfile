# Build Stage
FROM node:18-alpine

# Set working directory
WORKDIR /app

# Copy dependency manifests
COPY package*.json ./

# Install production dependencies
RUN npm ci --only=production

# Copy source code
COPY src/ ./src/

# Set Environment defaults
ENV PORT=5000
ENV NODE_ENV=production

# Expose port
EXPOSE 5000

# Start command
CMD ["node", "src/index.js"]
