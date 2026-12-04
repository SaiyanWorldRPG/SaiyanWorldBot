require("dotenv").config();
const { Client, GatewayIntentBits, PermissionsBitField } = require("discord.js");
const axios = require("axios");
const fs = require("fs");

// ===============================
// VARIÁVEIS DE AMBIENTE
// ===============================
const TOKEN = process.env.TOKEN;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const REPO_OWNER = process.env.REPO_OWNER;                   // SaiyanWorldRPG
const REPO_NAME = process.env.REPO_NAME;                     // SaiyanWorld-RankingAPI
const FILE_PATH = process.env.FILE_PATH || "ranking.json";
const RANKING_INBOX_CHANNEL_ID = process.env.RANKING_INBOX_CHANNEL_ID; // ID do canal privado #ranking-inbox
const RANKING_SYNC_KEY = process.env.RANKING_SYNC_KEY || ""; // Mesma chave do RPG Maker XP

const GITHUB_HEADERS = {
  Authorization: `token ${GITHUB_TOKEN}`,
  Accept: "application/vnd.github+json",
  "User-Agent": "SaiyanWorld-DiscordBot"
};

const CACHE_TTL_MS = 30 * 1000;
let cachedRanking = null;
let cachedAt = 0;

// Fila de escrita para evitar conflito de SHA (HTTP 409)
let writeQueue = Promise.resolve();
function enqueueWrite(fn) {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

// ===============================
// GITHUB: LER E SALVAR ranking.json
// ===============================
async function loadRankingFromGitHub() {
  const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${FILE_PATH}`;

  try {
    const response = await axios.get(url, { headers: GITHUB_HEADERS, timeout: 10000 });
    const sha = response.data.sha;
    const content = Buffer.from(response.data.content, "base64").toString("utf8");
    const json = JSON.parse(content);

    if (!json || typeof json !== "object" || typeof json.players !== "object") {
      return { json: { players: {} }, sha };
    }
    return { json, sha };
  } catch (e) {
    if (e.response && e.response.status === 404) {
      return { json: { players: {} }, sha: null };
    }
    console.error("[GitHub] Erro ao carregar ranking:", e.response?.data || e.message);
    throw e;
  }
}

async function saveRankingToGitHub(json, sha) {
  const url = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/contents/${FILE_PATH}`;
  const newContent = Buffer.from(JSON.stringify(json, null, 2), "utf8").toString("base64");

  const body = {
    message: "Atualizar ranking global via Discord",
    content: newContent
  };
  if (sha) body.sha = sha;

  await axios.put(url, body, { headers: GITHUB_HEADERS, timeout: 10000 });
  cachedRanking = json;
  cachedAt = Date.now();
}

async function getRankingCached() {
  const now = Date.now();
  if (cachedRanking && now - cachedAt < CACHE_TTL_MS) {
    return cachedRanking;
  }
  const { json } = await loadRankingFromGitHub();
  cachedRanking = json;
  cachedAt = now;
  return json;
}

// ===============================
// PROCESSAR ENVIO DO JOGO (#ranking-inbox)
// ===============================
async function handleRankingWebhookMessage(message) {
  let payload;
  try {
    payload = JSON.parse(message.content.trim());
  } catch {
    await message.react("❌").catch(() => {});
    return;
  }

  if (RANKING_SYNC_KEY && payload.sync_key !== RANKING_SYNC_KEY) {
    console.warn("[RankingInbox] Chave de sincronização inválida.");
    await message.react("🚫").catch(() => {});
    return;
  }

  const player_id = payload.player_id !== undefined && payload.player_id !== null
    ? String(payload.player_id).trim()
    : "";
  const player_name = payload.player_name !== undefined && payload.player_name !== null
    ? String(payload.player_name).trim().slice(0, 30)
    : "";
  const score = Number(payload.score);
  const outfit = Number.isFinite(Number(payload.outfit))
    ? Math.max(0, Math.floor(Number(payload.outfit)))
    : 0;
  const timestamp = typeof payload.timestamp === "string" && payload.timestamp.trim()
    ? payload.timestamp.trim()
    : new Date().toISOString();

  if (!player_id || !player_name || !Number.isFinite(score) || score < 0) {
    await message.react("❌").catch(() => {});
    return;
  }

  try {
    await enqueueWrite(async () => {
      const { json, sha } = await loadRankingFromGitHub();

      json.players[player_id] = {
        player_id,
        player_name,
        score: Math.floor(score),
        outfit,
        timestamp
      };

      await saveRankingToGitHub(json, sha);
    });

    await message.react("✅").catch(() => {});
  } catch (e) {
    console.error("[RankingInbox] Falha ao gravar no GitHub:", e.response?.data || e.message);
    await message.react("❌").catch(() => {});
  }
}

// ===============================
// CONFIGURAÇÃO DO CLIENT
// ===============================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

let readyLogged = false;
function onReady() {
  if (readyLogged) return;
  readyLogged = true;
  console.log(`Bot online como ${client.user.tag}`);
}

client.once("clientReady", onReady);
client.once("ready", onReady);

function canUseGiveCommand(message) {
  if (!message.guild || !message.member || !message.member.permissions) {
    return false;
  }
  return message.member.permissions.any([
    PermissionsBitField.Flags.Administrator,
    PermissionsBitField.Flags.ManageGuild
  ]);
}

// ===============================
// EVENTO PRINCIPAL DE MENSAGENS
// ===============================
client.on("messageCreate", async (message) => {
  // 1. Intercepta mensagens do webhook no canal privado ANTES de ignorar bots
  if (RANKING_INBOX_CHANNEL_ID && message.channelId === RANKING_INBOX_CHANNEL_ID) {
    if (message.webhookId) {
      await handleRankingWebhookMessage(message);
    }
    return;
  }

  if (message.author.bot) return;

  const content = message.content.trim();

  // ===============================
  // COMANDO !ping
  // ===============================
  if (content === "!ping") {
    return message.reply("Pong!");
  }

  // ===============================
  // COMANDO !give (recompensas)
  // ===============================
  if (content.startsWith("!give")) {
    if (!canUseGiveCommand(message)) {
      return message.reply(
        "Você não tem permissão para usar este comando. É necessário ter permissão de **Administrador** ou **Gerenciar Servidor**."
      );
    }

    const args = content.split(/\s+/);
    if (args.length < 5) {
      return message.reply("Uso correto: `!give <PUBLIC_ID> <tipo> <valor1> <valor2>`");
    }

    const playerId = args[1].trim();
    const type = args[2].toLowerCase();
    const val3 = args[3];
    const qtyOrLevel = parseInt(args[4], 10);

    if (!playerId || Number.isNaN(qtyOrLevel) || qtyOrLevel <= 0) {
      return message.reply("ID ou quantidade/nível inválido.");
    }

    let reward;
    if (type === "item") {
      reward = { type: "item", item: val3.toUpperCase(), qty: qtyOrLevel };
    } else if (type === "pokemon") {
      reward = { type: "pokemon", species: val3.toUpperCase(), level: qtyOrLevel };
    } else {
      return message.reply("Tipo inválido. Use: `item` ou `pokemon`.");
    }

    const filePath = "./rewards.json";
    let data = {};
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, "utf8");
        data = raw.trim() ? JSON.parse(raw) : {};
      }
    } catch (e) {
      console.error("Erro ao ler rewards.json:", e.message);
      data = {};
    }

    if (!Array.isArray(data[playerId])) data[playerId] = [];
    data[playerId].push(reward);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");

    return message.reply(`Recompensa enviada para **${playerId}**!`);
  }

  // ===============================
  // COMANDO !rank (ranking global direto do GitHub)
  // ===============================
  if (content === "!rank") {
    try {
      const data = await getRankingCached();
      const sorted = Object.values(data.players || {})
        .filter((p) => p && typeof p === "object")
        .sort((a, b) => Number(b.score || 0) - Number(a.score || 0));

      if (sorted.length === 0) {
        return message.reply("Ainda não há jogadores no ranking.");
      }

      const top10 = sorted.slice(0, 10);
      let text = "**🏆 RANKING GLOBAL — TOP 10**\n\n";
      top10.forEach((p, i) => {
        const name = p.player_name || "Jogador";
        const id = p.player_id || "-";
        const score = Number(p.score || 0);
        text += `**${i + 1}.** ${name} (\`${id}\`) — **${score}** pontos\n`;
      });

      return message.reply(text);
    } catch (e) {
      console.error("Erro ao buscar ranking:", e.response?.data || e.message);
      return message.reply("Não foi possível carregar o ranking agora.");
    }
  }

  // ===============================
  // COMANDO !me <PUBLIC_ID>
  // ===============================
  if (content.startsWith("!me")) {
    try {
      const args = content.split(/\s+/);
      if (args.length < 2) {
        return message.reply("Uso correto: `!me <PUBLIC_ID>`");
      }

      const playerId = args[1].trim();
      const data = await getRankingCached();
      const sorted = Object.values(data.players || {})
        .filter((p) => p && typeof p === "object")
        .sort((a, b) => Number(b.score || 0) - Number(a.score || 0));

      const rankIndex = sorted.findIndex((p) => String(p.player_id) === playerId);
      if (rankIndex === -1) {
        return message.reply("Jogador não encontrado no ranking.");
      }

      const player = sorted[rankIndex];
      const position = rankIndex + 1;

      return message.reply(
        `Posição no ranking: **#${position}**\nJogador: **${player.player_name}**\nID: \`${player.player_id}\`\nScore: **${Number(player.score || 0)}**`
      );
    } catch (e) {
      console.error("Erro ao buscar ranking:", e.response?.data || e.message);
      return message.reply("Não foi possível carregar seu ranking agora.");
    }
  }
});

client.login(TOKEN);
