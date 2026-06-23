// SyncWatch - Video Detector

class SyncWatchVideoDetector {
  constructor(options = {}) {
    this.onVideoDetected = options.onVideoDetected || (() => {});
    this.onVideoRemoved = options.onVideoRemoved || (() => {});
    
    this.currentVideo = null;
    this.observer = null;
    this.pollInterval = null;
    
    this.init();
  }

  init() {
    // Start mutation observer to detect player load
    this.observer = new MutationObserver((mutations) => {
      this.scanForVideo();
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    // Fallback polling because some video players initialize without direct DOM changes in body
    this.pollInterval = setInterval(() => {
      this.scanForVideo();
    }, 1500);

    // Initial scan
    this.scanForVideo();
  }

  destroy() {
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  scanForVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (videos.length === 0) {
      if (this.currentVideo) {
        this.currentVideo = null;
        this.onVideoRemoved();
      }
      return;
    }

    // Score and filter each video
    let bestVideo = null;
    let highestScore = -1;

    videos.forEach((video) => {
      // Basic checks: filter out small thumbnails, muted ambient background loops, hover previews
      const rect = video.getBoundingClientRect();
      const area = rect.width * rect.height;

      // Filter out small widgets or pre-loads
      if (rect.width < 160 || rect.height < 120) return;

      // Filter out tiny hidden pre-loaded ad videos or tracking nodes
      if (area < 20000) return;

      // Check if it looks like a YouTube ad or inline preview
      const isYouTubePreview = window.location.hostname.includes("youtube.com") && 
                              (video.closest("ytd-rich-grid-video-renderer") || video.closest("ytd-compact-video-renderer"));
      if (isYouTubePreview) return;

      // Calculate base score
      let score = area;

      // Boost score if actively playing
      if (!video.paused) {
        score += 100000;
      }

      // Boost score based on z-index
      const style = window.getComputedStyle(video);
      const zIndex = parseInt(style.zIndex) || 0;
      score += zIndex * 100;

      // Prefer videos that are visible in the viewport
      const isInViewport = rect.top >= 0 && rect.left >= 0 && 
                           rect.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
                           rect.right <= (window.innerWidth || document.documentElement.clientWidth);
      if (isInViewport) {
        score += 50000;
      }

      // Filter out typical short ads (duration < 35s on streaming sites)
      // Note: Only filter if there are other candidates, or if we have high certainty it is an ad
      const isAdUrl = video.src && (video.src.includes("/ad/") || video.src.includes("/ads/") || video.src.includes("doubleclick"));
      if (isAdUrl) {
        score -= 200000; // Penalize ad links heavily
      }

      if (score > highestScore) {
        highestScore = score;
        bestVideo = video;
      }
    });

    // Trigger state change
    if (bestVideo && bestVideo !== this.currentVideo) {
      this.currentVideo = bestVideo;
      this.onVideoDetected(this.currentVideo);
    } else if (!bestVideo && this.currentVideo) {
      this.currentVideo = null;
      this.onVideoRemoved();
    }
  }
}

// Make globally available
window.SyncWatchVideoDetector = SyncWatchVideoDetector;
