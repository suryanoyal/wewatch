document.addEventListener("DOMContentLoaded", () => {
  const serverUrlInput = document.getElementById("server-url");
  const driftThresholdInput = document.getElementById("drift-threshold");
  const syncIntervalInput = document.getElementById("sync-interval");
  const enableOverlaysCheckbox = document.getElementById("enable-overlays");
  const autoJoinCheckbox = document.getElementById("auto-join-links");
  
  const btnSave = document.getElementById("btn-save");
  const btnReset = document.getElementById("btn-reset");
  const toast = document.getElementById("toast");

  // Load saved options
  function restoreOptions() {
    chrome.storage.local.get(
      {
        serverUrl: "http://localhost:5000",
        driftThreshold: 500,
        syncInterval: 5,
        notifications: true,
        autoJoin: true
      },
      (items) => {
        serverUrlInput.value = items.serverUrl;
        driftThresholdInput.value = items.driftThreshold;
        syncIntervalInput.value = items.syncInterval;
        enableOverlaysCheckbox.checked = items.notifications;
        autoJoinCheckbox.checked = items.autoJoin;
      }
    );
  }

  // Save options
  function saveOptions() {
    const serverUrl = serverUrlInput.value.trim() || "http://localhost:5000";
    const driftThreshold = parseInt(driftThresholdInput.value) || 500;
    const syncInterval = parseInt(syncIntervalInput.value) || 5;
    const notifications = enableOverlaysCheckbox.checked;
    const autoJoin = autoJoinCheckbox.checked;

    chrome.storage.local.set(
      {
        serverUrl,
        driftThreshold,
        syncInterval,
        notifications,
        autoJoin
      },
      () => {
        showToast("Settings saved successfully!");
      }
    );
  }

  // Reset to default settings
  function resetOptions() {
    if (confirm("Are you sure you want to reset all preferences to their defaults?")) {
      serverUrlInput.value = "http://localhost:5000";
      driftThresholdInput.value = "500";
      syncIntervalInput.value = "5";
      enableOverlaysCheckbox.checked = true;
      autoJoinCheckbox.checked = true;
      saveOptions();
    }
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.remove("hidden");
    
    setTimeout(() => {
      toast.classList.add("hidden");
    }, 3000);
  }

  btnSave.addEventListener("click", saveOptions);
  btnReset.addEventListener("click", resetOptions);

  restoreOptions();
});
