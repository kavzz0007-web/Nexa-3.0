// =====================================
// NEXA - Smart Personal Companion
// ESP32 BLE service protocol:
// Service UUID:        12345678-1234-1234-1234-1234567890ab
// Write characteristic:12345678-1234-1234-1234-1234567890ac
// Notify characteristic:12345678-1234-1234-1234-1234567890ad
// =====================================

const SERVICE_UUID = "12345678-1234-1234-1234-1234567890ab";
const WRITE_UUID = "12345678-1234-1234-1234-1234567890ac";
const NOTIFY_UUID = "12345678-1234-1234-1234-1234567890ad";

const $ = (id) => document.getElementById(id);

let bleDevice = null;
let writeCharacteristic = null;
let notifyCharacteristic = null;
let editingNoteId = null;
let lastWeather = null;

let notes = loadData("nexa_notes", []);
let reminders = loadData("nexa_reminders", []);
let notifications = loadData("nexa_notifications", []);

const encoder = new TextEncoder();

function loadData(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return Array.isArray(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function saveData(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 2600);
}

// =====================================
// TIME AND DATE
// =====================================

function updateClock() {
  const now = new Date();

  $("clock").textContent = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit"
  });

  $("dateText").textContent = now.toLocaleDateString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric"
  });

  if (writeCharacteristic && $("timeToggle").checked) {
    sendCommand({
      type: "time",
      time: now.toLocaleTimeString([], { hour12: false }),
      date: now.toISOString()
    }, true);
  }
}

updateClock();
setInterval(updateClock, 1000);

// =====================================
// WEATHER
// Uses phone location and Open-Meteo.
// No API key required.
// =====================================

async function getWeather() {
  if (!navigator.geolocation) {
    showToast("Location is not supported by this browser.");
    return;
  }

  $("weatherBtn").textContent = "Getting weather...";

  navigator.geolocation.getCurrentPosition(async (position) => {
    try {
      const lat = position.coords.latitude;
      const lon = position.coords.longitude;

      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`;

      const response = await fetch(url);
      if (!response.ok) throw new Error("Weather request failed");

      const data = await response.json();
      const current = data.current;

      const temp = Math.round(current.temperature_2m);
      const condition = weatherDescription(current.weather_code);

      lastWeather = { temperature: temp, condition };

      $("temperature").textContent = `${temp}°C`;
      $("weatherText").textContent = condition;
      $("weatherBtn").textContent = "Refresh weather";

      if (writeCharacteristic && $("weatherToggle").checked) {
        sendCommand({
          type: "weather",
          temperature: temp,
          condition
        });
      }

      showToast("Weather updated ♡");
    } catch (error) {
      $("weatherBtn").textContent = "Try again";
      showToast("Could not load weather. Check your internet.");
      console.error(error);
    }
  }, (error) => {
    $("weatherBtn").textContent = "Try again";
    showToast("Please allow location access for weather.");
    console.error(error);
  }, {
    enableHighAccuracy: false,
    timeout: 15000
  });
}

function weatherDescription(code) {
  if (code === 0) return "Clear sky ☀️";
  if ([1, 2, 3].includes(code)) return "Partly cloudy 🌤️";
  if ([45, 48].includes(code)) return "Foggy 🌫️";
  if ([51, 53, 55, 56, 57].includes(code)) return "Drizzle 🌦️";
  if ([61, 63, 65, 66, 67].includes(code)) return "Rainy 🌧️";
  if ([71, 73, 75, 77].includes(code)) return "Snowy ❄️";
  if ([80, 81, 82].includes(code)) return "Rain showers 🌧️";
  if ([95, 96, 99].includes(code)) return "Thunderstorm ⛈️";
  return "Weather updated";
}

$("weatherBtn").addEventListener("click", getWeather);

// =====================================
// BLUETOOTH CONNECTION
// =====================================

$("connectBtn").addEventListener("click", connectDevice);
$("disconnectBtn").addEventListener("click", disconnectDevice);

async function connectDevice() {
  if (!navigator.bluetooth) {
    showToast("Web Bluetooth is not available. Try Chrome on Android.");
    return;
  }

  try {
    $("connectBtn").textContent = "Connecting...";

    bleDevice = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SERVICE_UUID] }]
    });

    bleDevice.addEventListener("gattserverdisconnected", onDisconnected);

    const server = await bleDevice.gatt.connect();
    const service = await server.getPrimaryService(SERVICE_UUID);

    writeCharacteristic = await service.getCharacteristic(WRITE_UUID);

    try {
      notifyCharacteristic = await service.getCharacteristic(NOTIFY_UUID);
      await notifyCharacteristic.startNotifications();
      notifyCharacteristic.addEventListener(
        "characteristicvaluechanged",
        handleDeviceNotification
      );
    } catch (error) {
      console.warn("Notify characteristic unavailable:", error);
    }

    $("deviceStatus").textContent = "Connected ♡";
    $("deviceHint").textContent = bleDevice.name || "NEXA device";
    $("connectionText").textContent = "Your buddy is online";
    $("connectionDot").classList.add("connected");
    $("connectBtn").textContent = "Connected";
    $("disconnectBtn").disabled = false;

    showToast("NEXA connected successfully!");

    sendCommand({ type: "hello", device: "NEXA" });
    syncCurrentData();
  } catch (error) {
    console.error(error);
    $("connectBtn").textContent = "Connect device";
    showToast(error.message || "Bluetooth connection failed.");
  }
}

function onDisconnected() {
  writeCharacteristic = null;
  notifyCharacteristic = null;

  $("deviceStatus").textContent = "Not connected";
  $("deviceHint").textContent = "Connect your ESP32 to get started.";
  $("connectionText").textContent = "Waiting for connection";
  $("connectionDot").classList.remove("connected");
  $("connectBtn").textContent = "Connect device";
  $("disconnectBtn").disabled = true;

  showToast("NEXA disconnected.");
}

function disconnectDevice() {
  if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  } else {
    onDisconnected();
  }
}

// Send JSON text to the ESP32.
// Each command ends with a newline.
async function sendCommand(command, quiet = false) {
  if (!writeCharacteristic) {
    if (!quiet) showToast("Connect your NEXA device first.");
    return false;
  }

  try {
    const message = JSON.stringify(command) + "\n";
    await writeCharacteristic.writeValue(encoder.encode(message));
    return true;
  } catch (error) {
    console.error("BLE send error:", error);
    if (!quiet) showToast("Could not send command to NEXA.");
    return false;
  }
}

function handleDeviceNotification(event) {
  const value = new TextDecoder().decode(event.target.value);
  console.log("Message from NEXA:", value);

  try {
    const data = JSON.parse(value);
    if (data.type === "status") {
      showToast(data.message || "NEXA is ready.");
    }
  } catch {
    console.log(value);
  }
}

function syncCurrentData() {
  updateClock();

  if (lastWeather && $("weatherToggle").checked) {
    sendCommand({
      type: "weather",
      temperature: lastWeather.temperature,
      condition: lastWeather.condition
    });
  }

  if ($("blinkToggle").checked) {
    sendCommand({ type: "blink", enabled: true });
  }

  sendCommand({ type: "expression", mood: currentMood });
}

// =====================================
// BUDDY EXPRESSIONS
// =====================================

const moods = {
  happy: {
    title: "Feeling happy!",
    description: "Your buddy is ready to spend the day with you.",
    eyes: "● ●",
    mouth: "⌣"
  },
  sad: {
    title: "Feeling a little sad",
    description: "A little hug can make everything better.",
    eyes: "• •",
    mouth: "⌢"
  },
  sleepy: {
    title: "Sleepy time!",
    description: "Your buddy needs a little rest.",
    eyes: "— —",
    mouth: "o"
  },
  excited: {
    title: "Super excited!",
    description: "Your buddy is full of energy today!",
    eyes: "✦ ✦",
    mouth: "ᴗ"
  }
};

let currentMood = "happy";

function setMood(mood) {
  if (!moods[mood]) return;

  currentMood = mood;
  const details = moods[mood];

  $("moodTitle").textContent = details.title;
  $("moodDescription").textContent = details.description;
  $("faceEyes").textContent = details.eyes;
  $("faceMouth").textContent = details.mouth;

  document.querySelectorAll(".expression-btn").forEach(button => {
    button.classList.toggle("active", button.dataset.mood === mood);
  });

  sendCommand({
    type: "expression",
    mood
  });
}

document.querySelectorAll(".expression-btn").forEach(button => {
  button.addEventListener("click", () => {
    setMood(button.dataset.mood);
  });
});

// =====================================
// AUTOMATIC BLINKING
// =====================================

let blinkTimer = null;

function scheduleBlink() {
  clearTimeout(blinkTimer);

  if (!$("blinkToggle").checked) {
    sendCommand({ type: "blink", enabled: false });
    return;
  }

  sendCommand({ type: "blink", enabled: true });

  blinkTimer = setTimeout(() => {
    if (currentMood !== "sleepy") {
      $("faceEyes").textContent = "— —";

      setTimeout(() => {
        $("faceEyes").textContent = moods[currentMood].eyes;
      }, 180);
    }

    scheduleBlink();
  }, 3500 + Math.random() * 2500);
}

$("blinkToggle").addEventListener("change", scheduleBlink);
scheduleBlink();

// =====================================
// PERSONAL NOTES
// =====================================

function renderNotes() {
  $("noteCount").textContent = `${notes.length} notes`;

  if (!notes.length) {
    $("noteList").innerHTML =
      '<div class="empty-state">No notes yet. Add your first note ♡</div>';
    return;
  }

  $("noteList").innerHTML = notes.map(note => `
    <article class="note-item">
      <div class="item-content">
        <h3>${escapeHTML(note.title)}</h3>
        <p>${escapeHTML(note.content)}</p>
      </div>
      <div class="item-actions">
        <button data-action="send" data-id="${note.id}">Send</button>
        <button data-action="edit" data-id="${note.id}">Edit</button>
        <button data-action="delete" data-id="${note.id}">Delete</button>
      </div>
    </article>
  `).join("");
}

$("saveNoteBtn").addEventListener("click", () => {
  const title = $("noteTitle").value.trim();
  const content = $("noteContent").value.trim();

  if (!title || !content) {
    showToast("Please enter a title and note.");
    return;
  }

  if (editingNoteId) {
    notes = notes.map(note =>
      note.id === editingNoteId ? { ...note, title, content } : note
    );
    showToast("Note updated ♡");
  } else {
    notes.unshift({
      id: makeId(),
      title,
      content,
      createdAt: new Date().toISOString()
    });
    showToast("Note saved ♡");
  }

  saveData("nexa_notes", notes);
  clearNoteForm();
  renderNotes();
});

function clearNoteForm() {
  editingNoteId = null;
  $("noteTitle").value = "";
  $("noteContent").value = "";
  $("saveNoteBtn").textContent = "Save note";
  $("cancelEditBtn").hidden = true;
}

$("cancelEditBtn").addEventListener("click", clearNoteForm);

$("noteList").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const note = notes.find(item => item.id === button.dataset.id);
  if (!note) return;

  const action = button.dataset.action;

  if (action === "delete") {
    if (!confirm("Delete this note?")) return;

    notes = notes.filter(item => item.id !== note.id);
    saveData("nexa_notes", notes);
    renderNotes();
    showToast("Note deleted.");
  }

  if (action === "edit") {
    editingNoteId = note.id;
    $("noteTitle").value = note.title;
    $("noteContent").value = note.content;
    $("saveNoteBtn").textContent = "Update note";
    $("cancelEditBtn").hidden = false;
    $("notesSection").scrollIntoView({ behavior: "smooth" });
  }

  if (action === "send") {
    sendCommand({
      type: "note",
      title: note.title,
      text: note.content
    });
  }
});

renderNotes();

// =====================================
// REMINDERS
// =====================================

function renderReminders() {
  $("reminderCount").textContent = `${reminders.length} reminders`;

  if (!reminders.length) {
    $("reminderList").innerHTML =
      '<div class="empty-state">No reminders. Enjoy your peaceful day ♡</div>';
    return;
  }

  $("reminderList").innerHTML = reminders.map(reminder => `
    <article class="reminder-item">
      <div class="item-content">
        <h3>${escapeHTML(reminder.title)}</h3>
        <p>${new Date(reminder.time).toLocaleString()}</p>
        <p>${reminder.done ? "Completed" : "Upcoming"}</p>
      </div>
      <div class="item-actions">
        ${reminder.done ? "" : `<button data-action="done" data-id="${reminder.id}">Done</button>`}
        <button data-action="delete" data-id="${reminder.id}">Delete</button>
      </div>
    </article>
  `).join("");
}

$("addReminderBtn").addEventListener("click", () => {
  const title = $("reminderTitle").value.trim();
  const timeValue = $("reminderDate").value;

  if (!title || !timeValue) {
    showToast("Enter a reminder and choose its date and time.");
    return;
  }

  const time = new Date(timeValue);

  if (Number.isNaN(time.getTime()) || time <= new Date()) {
    showToast("Choose a future date and time.");
    return;
  }

  reminders.push({
    id: makeId(),
    title,
    time: time.toISOString(),
    done: false,
    alerted: false
  });

  saveData("nexa_reminders", reminders);
  $("reminderTitle").value = "";
  $("reminderDate").value = "";

  renderReminders();
  showToast("Reminder added ♡");

  sendCommand({
    type: "reminder",
    title,
    time: time.toISOString()
  });
});

$("reminderList").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const id = button.dataset.id;

  if (button.dataset.action === "done") {
    reminders = reminders.map(item =>
      item.id === id ? { ...item, done: true } : item
    );
  }

  if (button.dataset.action === "delete") {
    reminders = reminders.filter(item => item.id !== id);
  }

  saveData("nexa_reminders", reminders);
  renderReminders();
});

async function checkReminders() {
  const now = Date.now();
  let changed = false;

  for (const reminder of reminders) {
    if (!reminder.done && !reminder.alerted &&
        new Date(reminder.time).getTime() <= now) {

      reminder.alerted = true;
      changed = true;

      showToast("Reminder: " + reminder.title);
      addNotification("NEXA Reminder", reminder.title);

      if ("Notification" in window && Notification.permission === "granted") {
        new Notification("NEXA Reminder", {
          body: reminder.title
        });
      }

      await sendCommand({
        type: "alert",
        title: reminder.title
      }, true);
    }
  }

  if (changed) {
    saveData("nexa_reminders", reminders);
    renderReminders();
  }
}

setInterval(checkReminders, 5000);
renderReminders();

// =====================================
// NOTIFICATION INBOX
// Website cannot read Android notifications.
// A companion app must forward them here or
// directly to the ESP32.
// =====================================

function addNotification(title, body, source = "NEXA") {
  notifications.unshift({
    id: makeId(),
    title,
    body,
    source,
    time: new Date().toISOString()
  });

  notifications = notifications.slice(0, 50);
  saveData("nexa_notifications", notifications);
  renderNotifications();
}

function renderNotifications() {
  if (!notifications.length) {
    $("notificationList").innerHTML =
      '<div class="empty-state">Your notification inbox is empty ♡</div>';
    return;
  }

  $("notificationList").innerHTML = notifications.map(item => `
    <article class="notification-item">
      <div class="item-content">
        <h3>${escapeHTML(item.title)}</h3>
        <p>${escapeHTML(item.body)}</p>
        <p>${escapeHTML(item.source)} · ${new Date(item.time).toLocaleString()}</p>
      </div>
      <div class="item-actions">
        <button data-delete-notification="${item.id}">Delete</button>
      </div>
    </article>
  `).join("");
}

$("notificationList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-delete-notification]");
  if (!button) return;

  notifications = notifications.filter(
    item => item.id !== button.dataset.deleteNotification
  );

  saveData("nexa_notifications", notifications);
  renderNotifications();
});

$("permissionBtn").addEventListener("click", async () => {
  if (!("Notification" in window)) {
    showToast("Browser notifications are not supported.");
    return;
  }

  const permission = await Notification.requestPermission();

  if (permission === "granted") {
    showToast("Browser alerts enabled ♡");
  } else {
    showToast("Notification permission was not granted.");
  }
});

$("demoNotificationBtn").addEventListener("click", () => {
  addNotification(
    "NEXA test notification",
    "Your little buddy is working perfectly!",
    "Test"
  );

  if ("Notification" in window && Notification.permission === "granted") {
    new Notification("NEXA test notification", {
      body: "Your little buddy is working perfectly!"
    });
  }

  sendCommand({
    type: "notification",
    title: "NEXA test",
    text: "Your buddy is working!"
  });

  showToast("Test notification added.");
});

renderNotifications();

// =====================================
// SETTINGS
// =====================================

$("timeToggle").addEventListener("change", () => {
  if ($("timeToggle").checked) {
    updateClock();
  } else {
    sendCommand({ type: "time", enabled: false });
  }
});

$("weatherToggle").addEventListener("change", () => {
  if ($("weatherToggle").checked && lastWeather) {
    sendCommand({
      type: "weather",
      temperature: lastWeather.temperature,
      condition: lastWeather.condition
    });
  }
});

$("blinkToggle").addEventListener("change", scheduleBlink);

// =====================================
// NAVIGATION
// =====================================

document.querySelectorAll(".nav-link").forEach(link => {
  link.addEventListener("click", () => {
    document.querySelectorAll(".nav-link").forEach(item => {
      item.classList.remove("active");
    });

    link.classList.add("active");
  });
});

// =====================================
// BASIC HTML ESCAPING
// Prevents note text being treated as HTML.
// =====================================

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[character]);
}

// =====================================
// OPTIONAL COMPANION APP BRIDGE
// A future Android companion app can call:
// window.NEXA.receivePhoneNotification(
//   "WhatsApp", "New message", "WhatsApp"
// );
// =====================================

window.NEXA = {
  receivePhoneNotification(title, body, source = "Phone") {
    addNotification(title, body, source);

    sendCommand({
      type: "notification",
      title,
      text: body,
      source
    });
  }
};

// Initial setup
$("reminderDate").min = new Date(Date.now() + 60000)
  .toISOString().slice(0, 16);

console.log("NEXA website loaded successfully ♡");
