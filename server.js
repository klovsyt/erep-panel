const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

const rootIndexPath = path.join(__dirname, "index.html");
const publicDir = path.join(__dirname, "public");
const publicIndexPath = path.join(publicDir, "index.html");

function resolveIndexHtml() {
  if (fs.existsSync(rootIndexPath)) return rootIndexPath;
  if (fs.existsSync(publicIndexPath)) return publicIndexPath;
  return null;
}

if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
}
app.use(express.static(__dirname));

const KNOWN_ACCOUNTS = [
  "Mamado",
  "Yedek Subay",
  "Tifonus",
  "Agabelle",
  "Muygunol",
  "Carter",
  "Asfaloth",
  "Serhat",
  "Lorekoviç"
];

let tasks = [];

function normalizeText(val) {
  return String(val || "").trim();
}

function normalizeKey(val) {
  return normalizeText(val).toLocaleLowerCase("tr");
}

function parseBattleId(battleUrl) {
  const raw = normalizeText(battleUrl);
  if (/^\d+$/.test(raw)) return raw;
  const match = raw.match(/\/military\/battlefield\/(\d+)/i) || raw.match(/(\d+)/);
  return match ? match[1] : null;
}

function parseAccountList(accountInput) {
  if (Array.isArray(accountInput)) {
    return [...new Set(accountInput.map(normalizeText).filter(Boolean))];
  }
  const str = normalizeText(accountInput);
  if (!str) return [];
  if (normalizeKey(str) === "all" || normalizeKey(str) === "tümü" || normalizeKey(str) === "tumu") {
    return [...KNOWN_ACCOUNTS];
  }
  return [...new Set(str.split(",").map(normalizeText).filter(Boolean))];
}

function createSingleTask({ battleId, battleUrl, side, front, energyMode, boosters, account, groupId }) {
  const weapon = front === "air" ? "none" : "q7";
  return {
    id: crypto.randomUUID(),
    groupId: groupId || null,
    battleId,
    battleUrl: normalizeText(battleUrl),
    side: side === "defender" ? "defender" : "invader",
    front: front === "air" ? "air" : "ground",
    weapon,
    energyMode: energyMode === "max" ? "max" : "all_energy",
    boosters: Array.isArray(boosters) ? boosters.map(String) : [],
    account: normalizeText(account),
    status: "pending",
    message: "Kuyrukta bekliyor",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

app.get("/api/tasks", (req, res) => {
  res.json({ tasks });
});

app.post("/api/tasks", (req, res) => {
  const { battleUrl, side, front, energyMode, boosters, account } = req.body || {};
  const battleId = parseBattleId(battleUrl);

  if (!battleId) {
    return res.status(400).json({ error: "Geçerli bir savaş linki veya savaş ID girin." });
  }

  const targetAccounts = parseAccountList(account);
  const groupId = targetAccounts.length > 1 ? crypto.randomUUID() : null;
  const createdTasks = [];

  if (targetAccounts.length > 0) {
    for (const acc of targetAccounts) {
      const task = createSingleTask({
        battleId,
        battleUrl,
        side,
        front,
        energyMode,
        boosters,
        account: acc,
        groupId
      });
      tasks.unshift(task);
      createdTasks.push(task);
    }
  } else {
    const task = createSingleTask({
      battleId,
      battleUrl,
      side,
      front,
      energyMode,
      boosters,
      account: "",
      groupId: null
    });
    tasks.unshift(task);
    createdTasks.push(task);
  }

  return res.status(201).json({
    task: createdTasks[0],
    tasks: createdTasks,
    count: createdTasks.length
  });
});

app.get("/api/worker/next", (req, res) => {
  const workerAccountKey = normalizeKey(req.query.account);

  const nextTask = [...tasks]
    .reverse()
    .find((t) => {
      if (t.status !== "pending") return false;
      const taskAccountKey = normalizeKey(t.account);

      if (taskAccountKey) {
        return workerAccountKey && workerAccountKey === taskAccountKey;
      }

      return true;
    });

  if (!nextTask) {
    return res.json({ task: null });
  }

  nextTask.status = "running";
  nextTask.message = workerAccountKey
    ? `${normalizeText(req.query.account)} hesabında çalışıyor`
    : "İşlem başlatıldı";
  nextTask.updatedAt = new Date().toISOString();

  return res.json({ task: nextTask });
});

app.post("/api/worker/tasks/:id/report", (req, res) => {
  const { id } = req.params;
  const { status, message } = req.body || {};
  const task = tasks.find((t) => String(t.id) === String(id));

  if (!task) {
    return res.status(404).json({ error: "Görev bulunamadı." });
  }

  if (task.status !== "cancelled") {
    if (status === "succeeded" || status === "failed" || status === "running" || status === "pending") {
      task.status = status;
    }
    if (typeof message === "string" && message.trim()) {
      task.message = message.trim();
    }
    task.updatedAt = new Date().toISOString();
  }

  return res.json({ ok: true, task });
});

app.post("/api/tasks/:id/cancel", (req, res) => {
  const { id } = req.params;
  const task = tasks.find((t) => String(t.id) === String(id));

  if (!task) {
    return res.status(404).json({ error: "Emir bulunamadı." });
  }

  task.status = "cancelled";
  task.message = "Kullanıcı tarafından iptal edildi";
  task.updatedAt = new Date().toISOString();

  return res.json({ ok: true, task });
});

app.delete("/api/tasks/:id", (req, res) => {
  const { id } = req.params;
  const beforeLen = tasks.length;
  tasks = tasks.filter((t) => String(t.id) !== String(id));

  if (tasks.length === beforeLen) {
    return res.status(404).json({ error: "Emir bulunamadı." });
  }

  return res.json({ ok: true });
});

app.post("/api/tasks/clear-history", (req, res) => {
  tasks = tasks.filter((t) => t.status === "pending" || t.status === "running");
  return res.json({ ok: true, remaining: tasks.length });
});

app.get("*", (req, res) => {
  const indexPath = resolveIndexHtml();
  if (indexPath) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send("index.html bulunamadı.");
  }
});

app.listen(PORT, () => {
  console.log(`Erep Savaş Kontrol Paneli çalışıyor: http://localhost:${PORT}`);
});
