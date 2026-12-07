const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_ALLOWED_CHAT_IDS = String(process.env.TELEGRAM_ALLOWED_CHAT_IDS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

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
  const normalizedUrl =
    normalizeText(battleUrl) || `https://www.erepublik.com/en/military/battlefield/${battleId}`;

  return {
    id: crypto.randomUUID(),
    groupId: groupId || null,
    battleId,
    battleUrl: normalizedUrl,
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

function enqueueTasks({ battleUrl, side, front, energyMode, boosters, account }) {
  const battleId = parseBattleId(battleUrl);
  if (!battleId) {
    return { error: "Geçerli bir savaş linki veya savaş ID girin." };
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

  return {
    task: createdTasks[0],
    tasks: createdTasks,
    count: createdTasks.length
  };
}

app.get("/api/tasks", (req, res) => {
  res.json({ tasks });
});

app.post("/api/tasks", (req, res) => {
  const { battleUrl, side, front, energyMode, boosters, account } = req.body || {};
  const result = enqueueTasks({ battleUrl, side, front, energyMode, boosters, account });

  if (result.error) {
    return res.status(400).json({ error: result.error });
  }

  return res.status(201).json(result);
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

// --- Telegram Bot Entegrasyonu ---
async function sendTelegramMessage(chatId, text) {
  if (!TELEGRAM_BOT_TOKEN || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text })
    });
  } catch (err) {
    console.error("Telegram mesaj gönderme hatası:", err);
  }
}

function isChatAuthorized(chatId, fromId) {
  if (TELEGRAM_ALLOWED_CHAT_IDS.length === 0) return true;
  const ids = [String(chatId || ""), String(fromId || "")].filter(Boolean);
  return ids.some((id) => TELEGRAM_ALLOWED_CHAT_IDS.includes(id));
}

function parseTelegramOrderCommand(text) {
  // Kullanım: /emir <savaş_id_veya_url> <invader|defender> <air|ground> <max|all> <hesap_veya_all>
  const clean = normalizeText(text).replace(/^\/emir(@\w+)?\s*/i, "").trim();
  if (!clean) return null;

  const parts = clean.split(/\s+/);
  if (parts.length < 4) return null;

  const battleUrl = parts[0];
  const sideRaw = normalizeKey(parts[1]);
  const frontRaw = normalizeKey(parts[2]);
  const energyRaw = normalizeKey(parts[3]);
  const account = parts.slice(4).join(" ").trim() || "all";

  const side = sideRaw === "defender" || sideRaw === "savunan" ? "defender" : "invader";
  const front = frontRaw === "air" || frontRaw === "hava" ? "air" : "ground";
  const energyMode = energyRaw === "max" ? "max" : "all_energy";

  return { battleUrl, side, front, energyMode, account, boosters: [] };
}

async function handleTelegramMessage(msg) {
  if (!msg || !msg.text) return;
  const chatId = msg.chat && msg.chat.id;
  const fromId = msg.from && msg.from.id;
  const text = msg.text.trim();

  if (!isChatAuthorized(chatId, fromId)) {
    await sendTelegramMessage(chatId, `Yetkisiz erişim. Chat ID: ${chatId}`);
    return;
  }

  if (/^\/(start|yardim|help)\b/i.test(text)) {
    await sendTelegramMessage(
      chatId,
      [
        "Erep Savaş Kontrol Botu Hazır!",
        `Senin Chat ID'n: ${chatId}`,
        "",
        "Komutlar:",
        "/emir <savaş_id> <invader|defender> <air|ground> <max|all> [hesap|all]",
        "Örnek: /emir 961894 invader air max Mamado",
        "Örnek (tümü): /emir 961894 defender ground max all",
        "/durum - Son emirlerin durumunu listeler",
        "/temizle - Bitmiş emirleri temizler"
      ].join("\n")
    );
    return;
  }

  if (/^\/durum\b/i.test(text)) {
    if (tasks.length === 0) {
      await sendTelegramMessage(chatId, "Kuyrukta veya geçmişte emir bulunmuyor.");
      return;
    }
    const lines = tasks.slice(0, 8).map(
      (t) => `• #${t.battleId} | ${t.account || "tümü"} | ${t.side}/${t.front} (${t.energyMode}) -> ${t.status} (${t.message})`
    );
    await sendTelegramMessage(chatId, "Son Emirler:\n" + lines.join("\n"));
    return;
  }

  if (/^\/temizle\b/i.test(text)) {
    const before = tasks.length;
    tasks = tasks.filter((t) => t.status === "pending" || t.status === "running");
    await sendTelegramMessage(chatId, `Geçmiş temizlendi. Silinen: ${before - tasks.length}, Kalan aktif: ${tasks.length}`);
    return;
  }

  if (/^\/emir\b/i.test(text)) {
    const parsed = parseTelegramOrderCommand(text);
    if (!parsed) {
      await sendTelegramMessage(
        chatId,
        "Format hatalı.\nKullanım: /emir <savaş_id> <invader|defender> <air|ground> <max|all> [hesap|all]"
      );
      return;
    }

    const res = enqueueTasks(parsed);
    if (res.error) {
      await sendTelegramMessage(chatId, `Hata: ${res.error}`);
      return;
    }

    const accSummary = res.tasks.map((t) => t.account || "tümü").join(", ");
    await sendTelegramMessage(
      chatId,
      `Emir kuyruğa eklendi (${res.count} görev)\nSavaş ID: ${res.task.battleId}\nTaraf/Cephe: ${res.task.side} / ${res.task.front}\nEnerji: ${res.task.energyMode}\nHesap(lar): ${accSummary}`
    );
  }
}

async function startTelegramPolling() {
  if (!TELEGRAM_BOT_TOKEN) {
    console.log("TELEGRAM_BOT_TOKEN tanımlı değil; Telegram botu devre dışı.");
    return;
  }

  // Webhook tanımlıysa getUpdates çakışmaması için temizle
  try {
    await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/deleteWebhook`);
  } catch (_) {}

  let offset = 0;
  console.log("Telegram bot polling başlatıldı.");

  while (true) {
    try {
      const resp = await fetch(
        `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getUpdates?timeout=25&offset=${offset}`
      );
      const data = await resp.json();
      if (data && data.ok && Array.isArray(data.result)) {
        for (const update of data.result) {
          offset = Math.max(offset, Number(update.update_id) + 1);
          if (update.message) {
            await handleTelegramMessage(update.message);
          }
        }
      }
    } catch (err) {
      console.error("Telegram polling hatası:", err && err.message ? err.message : err);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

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
  startTelegramPolling();
});
