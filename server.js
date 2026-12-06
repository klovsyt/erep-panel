const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(__dirname));

let tasks = [];

function extractBattleId(input) {
  if (!input) return null;
  const match = String(input).match(/battlefield\/(\d+)/i);
  if (match) return match[1];
  const digitsOnly = String(input).trim();
  return /^\d+$/.test(digitsOnly) ? digitsOnly : null;
}

// Panelden yeni savaş emri oluşturma
app.post("/api/tasks", (req, res) => {
  const { battleUrl, side, front, energyMode, boosters, account } = req.body;
  const battleId = extractBattleId(battleUrl);

  if (!battleId) {
    return res.status(400).json({ error: "Geçerli bir savaş linki veya ID girilmedi." });
  }
  if (!["invader", "defender"].includes(side)) {
    return res.status(400).json({ error: "Geçersiz taraf seçimi." });
  }
  if (!["ground", "air"].includes(front)) {
    return res.status(400).json({ error: "Geçersiz cephe seçimi." });
  }
  if (!["all_energy", "max"].includes(energyMode)) {
    return res.status(400).json({ error: "Geçersiz enerji seçimi." });
  }

  const task = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    battleUrl: String(battleUrl).trim(),
    battleId,
    side,
    front,
    energyMode,
    weapon: front === "ground" ? "q7" : "none",
    boosters: Array.isArray(boosters) ? boosters : [],
    account: (account || "all").trim(),
    status: "pending",
    message: "Bekliyor",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  tasks.unshift(task);
  tasks = tasks.slice(0, 100);
  res.json({ ok: true, task });
});

// Paneldeki emirleri listeleme
app.get("/api/tasks", (req, res) => {
  res.json({ tasks });
});

// Tampermonkey scriptinin sıradaki bekleyen emri alması
app.get("/api/worker/next", (req, res) => {
  const account = String(req.query.account || "").trim();
  const nextTask = tasks.find(
    (t) =>
      t.status === "pending" &&
      (t.account === "all" || !account || t.account === account)
  );

  if (!nextTask) {
    return res.json({ task: null });
  }

  nextTask.status = "running";
  nextTask.message = account ? `Çalışıyor (${account})` : "Çalışıyor";
  nextTask.updatedAt = new Date().toISOString();
  res.json({ task: nextTask });
});

// Tampermonkey scriptinin sonucu bildirmesi
app.post("/api/worker/tasks/:id/report", (req, res) => {
  const task = tasks.find((t) => t.id === req.params.id);
  if (!task) {
    return res.status(404).json({ error: "Emir bulunamadı." });
  }

  const { status, message } = req.body;
  if (["succeeded", "failed"].includes(status)) {
    task.status = status;
  }
  if (message) {
    task.message = String(message);
  }
  task.updatedAt = new Date().toISOString();
  res.json({ ok: true, task });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`Panel sunucusu çalışıyor: http://localhost:${PORT}`);
});