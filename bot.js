require("dotenv").config();
const { Client, GatewayIntentBits, PermissionsBitField } = require("discord.js");
const axios = require("axios");
const fs = require("fs");

// ===============================
// VARIÁVEIS DE AMBIENTE
// ===============================
const TOKEN = process.env.TOKEN;
const RANKING_API_URL =
  process.env.RANKING_API_URL ||
  "https://saiyanworld-rankingapi-production.up.railway.app/api/ranking";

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

function onReady() {
  console.log(`Bot online como ${client.user.tag}`);
}

client.once("clientReady", onReady);
client.once("ready", onReady);

function canUseGiveCommand(message) {
  if (!message.guild || !message.member || !message.member.permissions) {
    return false;
  }
  return message.member.permissions.has([
    PermissionsBitField.Flags.Administrator,
    PermissionsBitField.Flags.ManageGuild
  ]);
}

// ===============================
// EVENTO PRINCIPAL DE COMANDOS
// ===============================
client.on("messageCreate", async (message) => {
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
      reward = {
        type: "item",
        item: val3.toUpperCase(),
        qty: qtyOrLevel
      };
    } else if (type === "pokemon") {
      reward = {
        type: "pokemon",
        species: val3.toUpperCase(),
        level: qtyOrLevel
      };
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

    if (!Array.isArray(data[playerId])) {
      data[playerId] = [];
    }

    data[playerId].push(reward);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");

    return message.reply(`Recompensa enviada para **${playerId}**!`);
  }

  // ===============================
  // COMANDO !rank (ranking global)
  // ===============================
  if (content === "!rank") {
    try {
      const response = await axios.get(RANKING_API_URL, { timeout: 10000 });
      const data = response.data;

      if (!data || !data.players || typeof data.players !== "object") {
        return message.reply("Ainda não há jogadores no ranking.");
      }

      const sorted = Object.values(data.players)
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
      const response = await axios.get(RANKING_API_URL, { timeout: 10000 });
      const data = response.data;

      if (!data || !data.players || typeof data.players !== "object") {
        return message.reply("Ainda não há jogadores no ranking.");
      }

      const sorted = Object.values(data.players)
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

// ===============================
// LOGIN DO BOT
// ===============================
client.login(TOKEN);
