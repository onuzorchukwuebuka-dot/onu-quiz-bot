const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require("@whiskeysockets/baileys");
const pino = require("pino");
const fs = require("fs");

const OWNERS = ["2348020866172", "2349161724037"];
const CATS = ["acad","cnc","currencies","food","gaming","geo","gk","history","lit","movie1","music","sports"];
const MENU = "📁 Folders: acad, cnc, currencies, food, gaming, geo, gk, history, lit, movie1, music, sports\n\nUsage: onu non <folder> [number] [simple/normal/hard]\nMixed: e.g. onu non <folder, folder, folder> [number] [simple/normal/hard]";
const MAP = {
  acad:{otdb:17,trivia:"science"}, gaming:{otdb:15}, geo:{otdb:22,trivia:"geography"},
  gk:{otdb:9,trivia:"general_knowledge"}, history:{otdb:23,trivia:"history"},
  lit:{otdb:10,trivia:"arts_and_literature"}, movie1:{otdb:11,trivia:"film_and_tv"},
  music:{otdb:12,trivia:"music"}, sports:{otdb:21,trivia:"sport_and_leisure"},
  food:{trivia:"food_and_drink"}
};
const DIFF = { simple:"easy", normal:"medium", hard:"hard" };
const STREAK = {
3:"🔥 @P 3 in a row! You must be a god.",4:"🔥 @P 4 in a row! Such weak opponents you've got.",
5:"🔥 @P 5 in a row! Are the rest of you even trying?",6:"🔥 @P 6 in a row! This is no longer a quiz, this is a massacre.",
7:"🔥 @P 7 in a row! Somebody check if this person is human.",8:"🔥 @P 8 in a row! The whole group is just watching you play.",
9:"🔥 @P 9 in a row! Bow down, your king/queen has arrived.",10:"👑 @P 10 in a row! UNTOUCHABLE. UNSTOPPABLE. UNREAL.",
11:"👑 @P 11 in a row! At this point, just give them the crown.",12:"👑 @P 12 in a row! Everybody else should just go home.",
13:"👑 @P 13 in a row! This is bullying now.",14:"👑 @P 14 in a row! Legend status confirmed."};

let DB = { sudo:[], off:{}, approved:{}, bannedUsers:[], bannedGroups:[], mode:"public", users:{}, seen:{}, daily:{} };
try { DB = { ...DB, ...JSON.parse(fs.readFileSync("data.json")) }; } catch {}
const save = () => fs.writeFileSync("data.json", JSON.stringify(DB));
const sessions = {}, teams = {};
const started = Date.now();
const num = j => (j || "").split("@")[0].split(":")[0];
const isOwner = j => OWNERS.includes(num(j));
const isSudo = j => isOwner(j) || DB.sudo.includes(num(j));
const clean = s => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/^(the|a|an)\s+/,"").replace(/[^a-z0-9 ]/g,"").trim();
const decode = s => String(s).replace(/&quot;/g,'"').replace(/&#039;|&apos;/g,"'").replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&eacute;/g,"é");
const shuffle = a => a.sort(() => Math.random() - 0.5);
const monthKey = () => new Date().toISOString().slice(0,7);

async function getJSON(url){ const r = await fetch(url); return r.json(); }

async function fetchCat(cat, amount, diff){
  let out = [];
  if (cat === "cnc" || cat === "currencies") {
    const data = await getJSON("https://restcountries.com/v3.1/all?fields=name,capital,currencies");
    for (const c of shuffle(data)) {
      if (cat === "cnc" && c.capital?.[0]) {
        out.push({q:`What is the capital of ${c.name.common}?`, a:c.capital[0], cat});
        out.push({q:`${c.capital[0]} is the capital of which country?`, a:c.name.common, cat});
      }
      if (cat === "currencies" && c.currencies) {
        const cur = Object.values(c.currencies)[0]?.name;
        if (cur) {
          out.push({q:`What is the currency of ${c.name.common}?`, a:cur, cat});
          out.push({q:`Which country uses the ${cur}?`, a:c.name.common, cat});
        }
      }
    }
    return shuffle(out).slice(0, amount);
  }
  const m = MAP[cat];
  if (m.trivia) {
    try {
      const d = await getJSON(`https://the-trivia-api.com/v2/questions?limit=${Math.min(50,amount)}&categories=${m.trivia}&difficulties=${DIFF[diff]}`);
      out.push(...d.map(x => ({q:x.question.text, a:x.correctAnswer, cat})));
    } catch {}
  }
  if (m.otdb) {
    while (out.length < amount) {
      try {
        const need = Math.min(50, amount - out.length);
        const d = await getJSON(`https://opentdb.com/api.php?amount=${need}&category=${m.otdb}&difficulty=${DIFF[diff]}&type=multiple`);
        if (!d.results?.length) break;
        out.push(...d.results.map(x => ({q:decode(x.question), a:decode(x.correct_answer), cat})));
        if (d.results.length < need) break;
      } catch { break; }
    }
  }
  return shuffle(out).slice(0, amount);
}

async function fetchQuestions(cats, total, diff, group){
  let all = [];
  const per = Math.ceil(total / cats.length);
  for (const c of cats) all.push(...await fetchCat(c, per, diff));
  DB.seen[group] = DB.seen[group] || [];
  let fresh = all.filter(x => !DB.seen[group].includes(clean(x.q)));
  if (fresh.length < total) { DB.seen[group] = []; fresh = all; }
  const picked = shuffle(fresh).slice(0, total);
  DB.seen[group].push(...picked.map(x => clean(x.q)));
  save();
  return picked;
}

function userStats(j){
  const id = num(j), mk = monthKey();
  DB.users[id] = DB.users[id] || { total:0, games:0, wins:0, bestStreak:0, cats:{}, months:{} };
  DB.users[id].months[mk] = DB.users[id].months[mk] || { score:0, games:0 };
  return DB.users[id];
}

async function start(){
  const { state, saveCreds } = await useMultiFileAuthState("auth");
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({ version, auth:state, logger:pino({level:"silent"}), printQRInTerminal:false });
  sock.ev.on("creds.update", saveCreds);

  if (!sock.authState.creds.registered && process.env.BOT_NUMBER) {
    setTimeout(async () => {
      const code = await sock.requestPairingCode(process.env.BOT_NUMBER.replace(/\D/g,""));
      console.log("PAIRING CODE:", code);
    }, 3000);
  }

  const send = (jid, text, quoted, mentions=[]) =>
    sock.sendMessage(jid, { text:`*${text}*`, mentions }, quoted ? { quoted } : {});

  async function nextQuestion(group){
    const s = sessions[group];
    if (!s) return;
    if (s.index >= s.questions.length) return endQuiz(group);
    s.current = s.questions[s.index];
    s.answered = false;
    await send(group, s.current.q);
    clearTimeout(s.timer);
    s.timer = setTimeout(async () => {
      if (!sessions[group] || s.answered) return;
      s.answered = true;
      s.streakUser = null; s.streak = 0;
      await send(group, `⏰ Time up! Answer: ${s.current.a}`);
      s.index++; setTimeout(() => nextQuestion(group), 1500);
    }, (s.time || 30) * 1000);
  }

  async function endQuiz(group){
    const s = sessions[group]; if (!s) return;
    clearTimeout(s.timer); delete sessions[group];
    const board = Object.entries(s.scores).sort((a,b)=>b[1]-a[1]);
    if (board[0]) userStats(board[0][0]).wins++;
    for (const id of Object.keys(s.scores)) { const u=userStats(id); u.games++; u.months[monthKey()].games++; }
    save();
    if (!board.length) return send(group, "🏁 Quiz ended. Nobody scored.");
    const lines = board.map(([id,score],i)=>`${i+1}. @${id} (${score})`).join("\n");
    await send(group, `🏁 Quiz finished!\n\n${lines}`, null, board.map(x=>x[0]+"@s.whatsapp.net"));
  }

  sock.ev.on("connection.update", ({connection,lastDisconnect}) => {
    if (connection === "open") console.log("ONU QUIZ BOT CONNECTED");
    if (connection === "close" && lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut) start();
  });

  sock.ev.on("messages.upsert", async ({messages}) => {
    const msg = messages[0];
    if (!msg.message || msg.key.fromMe) return;
    const group = msg.key.remoteJid;
    const sender = msg.key.participant || group;
    const text = (msg.message.conversation || msg.message.extendedTextMessage?.text || "").trim();
    const lower = text.toLowerCase();
    const mentioned = msg.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
    if (!group.endsWith("@g.us")) return;
    if (DB.bannedGroups.includes(group) || DB.bannedUsers.includes(num(sender))) return;
    if (DB.mode === "private" && !DB.approved[group] && !isOwner(sender)) return;

    const s = sessions[group];
    if (s?.current && !s.answered && !lower.startsWith("onu")) {
      if (clean(text) === clean(s.current.a)) {
        s.answered = true; clearTimeout(s.timer);
        const id = num(sender);
        s.scores[id] = (s.scores[id] || 0) + 1;
        const u = userStats(sender); u.total++; u.months[monthKey()].score++;
        u.cats[s.current.cat] = (u.cats[s.current.cat] || 0) + 1;
        if (s.streakUser === id) s.streak++; else { s.streakUser = id; s.streak = 1; }
        u.bestStreak = Math.max(u.bestStreak, s.streak);
        const today = new Date().toISOString().slice(0,10);
        if (DB.daily[id]?.last !== today) {
          const yesterday = new Date(Date.now()-864e5).toISOString().slice(0,10);
          DB.daily[id] = { last:today, count: DB.daily[id]?.last === yesterday ? DB.daily[id].count + 1 : 1 };
        }
        save();
        await send(group, `✅ @${id} correct! Answer: ${s.current.a}`, msg, [sender]);
        if (s.streak >= 3) {
          const line = s.streak >= 15
            ? `☠️ @${id} ${s.streak} in a row! GOD MODE ACTIVATED. Nobody can save you people.`
            : STREAK[s.streak].replace("@P", "@"+id);
          await send(group, line, null, [sender]);
        }
        s.index++; setTimeout(() => nextQuestion(group), 1500);
      }
      return;
    }

    if (lower === "join" && teams[group]?.joining) {
      if (!teams[group].members.includes(num(sender))) teams[group].members.push(num(sender));
      return send(group, `✅ @${num(sender)} joined. ${teams[group].members.length} players ready.`, msg, [sender]);
    }

    if (!lower.startsWith("onu") && !lower.startsWith("add sudo") && !lower.startsWith("del sudo")) return;

    if (lower === "onu off") {
      if (!isOwner(sender)) return;
      DB.off[group] = true; save();
      return send(group, "🔕 Bot is off in this group. Send onu on to turn it back on.", msg);
    }
    if (lower === "onu on") {
      if (!isOwner(sender)) return;
      delete DB.off[group]; save();
      return send(group, "🔔 Bot is on in this group.", msg);
    }
    if (DB.off[group]) return;

    if (lower === "onu" || lower === "onu menu") return send(group, MENU, msg);
    if (lower === "onu ping") return send(group, "🏓 Pong!", msg);
    if (lower === "onu uptime") return send(group, `⏱️ Uptime: ${Math.floor((Date.now()-started)/60000)} minutes`, msg);
    if (lower === "onu stats") return send(group, `📊 Users: ${Object.keys(DB.users).length}\nSudo: ${DB.sudo.length}\nMode: ${DB.mode}`, msg);

    if (lower.startsWith("add sudo") || lower.startsWith("del sudo")) {
      if (!isOwner(sender) || !mentioned[0]) return;
      const id = num(mentioned[0]);
      if (lower.startsWith("add")) { if (!DB.sudo.includes(id)) DB.sudo.push(id); }
      else DB.sudo = DB.sudo.filter(x => x !== id);
      save();
      return send(group, lower.startsWith("add") ? `✅ @${id} is now sudo.` : `❌ @${id} removed from sudo.`, msg, mentioned);
    }

    if (lower === "onu private" && isOwner(sender)) { DB.mode="private"; save(); return send(group,"🔒 Private mode on.",msg); }
    if (lower === "onu public" && isOwner(sender)) { DB.mode="public"; save(); return send(group,"🌍 Public mode on.",msg); }
    if (lower === "onu approve" && isOwner(sender)) { DB.approved[group]=true; save(); return send(group,"✅ Group approved.",msg); }
    if (lower.startsWith("onu ban") && isOwner(sender) && mentioned[0]) { DB.bannedUsers.push(num(mentioned[0])); save(); return send(group,`🚫 @${num(mentioned[0])} banned.`,msg,mentioned); }
    if (lower === "onu bangroup" && isOwner(sender)) { DB.bannedGroups.push(group); save(); return send(group,"🚫 Group banned.",msg); }

    if (lower.startsWith("onu broadcast") && isOwner(sender)) {
      const meta = await sock.groupMetadata(group);
      const ids = meta.participants.map(p=>p.id);
      const body = text.slice(13).trim() || "📢 Broadcast";
      return send(group, body + "\n\n" + ids.map(i=>"@"+num(i)).join(" "), msg, ids);
    }

    if (lower.startsWith("onu profile")) {
      const target = mentioned[0] || sender, id = num(target), u = userStats(target);
      const best = Object.entries(u.cats).sort((a,b)=>b[1]-a[1])[0]?.[0] || "none";
      save();
      return send(group, `👤 @${id}\n🏆 Total score: ${u.total}\n🎮 Games: ${u.games}\n👑 Wins: ${u.wins}\n🔥 Best streak: ${u.bestStreak}\n📁 Best category: ${best}\n📅 Daily streak: ${DB.daily[id]?.count || 0}`, msg, [target]);
    }

    if (lower === "onu month") {
      const mk = monthKey();
      const board = Object.entries(DB.users).map(([id,u])=>[id,u.months[mk]?.score||0,u.months[mk]?.games||0])
        .filter(x=>x[1]>0).sort((a,b)=>b[1]-a[1]).slice(0,20);
      if (!board.length) return send(group,"🏆 No scores this month yet.",msg);
      const medals=["🥇","🥈","🥉"];
      const lines=board.map(([id,score,games],i)=>`${medals[i]||"🏅"} ${i+1}. @${id} (${score}) 🎮 ${games}`).join("\n");
      return send(group,`🏆 Monthly Leaderboard\n\n${lines}`,msg,board.map(x=>x[0]+"@s.whatsapp.net"));
    }

    if (lower === "onu team") {
      if (!isSudo(sender)) return send(group,"Only sudo users can start a quiz.",msg);
      teams[group]={joining:true,members:[]};
      return send(group,"👥 Team mode! Type join to enter.",msg);
    }
    if (/^onu (\d+|\d+(v\d+)+)$/.test(lower)) {
      if (!isSudo(sender)) return send(group,"Only sudo users can start a quiz.",msg);
      const members=shuffle([...(teams[group]?.members||[])]);
      if (members.length<2) return send(group,"👥 Not enough players. Type onu team first.",msg);
      let sizes;
      if (lower.includes("v")) sizes=lower.slice(4).split("v").map(Number);
      else sizes=Array(Number(lower.slice(4))).fill(Math.ceil(members.length/Number(lower.slice(4))));
      let pos=0; const lines=[];
      sizes.forEach((size,i)=>{ const t=members.slice(pos,pos+size); pos+=size; lines.push(`Team ${i+1}: ${t.map(id=>"@"+id).join(" ")}`); });
      teams[group].joining=false;
      return send(group,"👥 Teams:\n"+lines.join("\n"),msg,members.map(id=>id+"@s.whatsapp.net"));
    }

    if (lower === "onu end") {
      if (!isSudo(sender)) return;
      return endQuiz(group);
    }
    if (lower === "onu skip") {
      if (!isSudo(sender) || !s) return;
      clearTimeout(s.timer); s.answered=true;
      await send(group,`⏭️ Skipped. Answer: ${s.current.a}`,msg);
      s.index++; return setTimeout(()=>nextQuestion(group),1000);
    }
    if (lower === "onu hint") {
      if (!s?.current) return;
      const a=s.current.a;
      return send(group,`💡 Hint: ${a[0]}... (${a.replace(/ /g,"").length} letters)`,msg);
    }
    if (lower.startsWith("onu timer")) {
      if (!isSudo(sender)) return;
      const sec=parseInt(lower.split(" ")[2]);
      if (s && sec>=5 && sec<=300) { s.time=sec; return send(group,`⏱️ Timer set to ${sec} seconds.`,msg); }
      return;
    }

    if (lower.startsWith("onu non")) {
      if (!isSudo(sender)) return send(group,"Only sudo users can start a quiz.",msg);
      if (sessions[group]) return send(group,"⚠️ A quiz is already running. Send onu end to stop it.",msg);
      const rest=lower.slice(7).trim();
      const parts=rest.split(/\s+/);
      let diff="normal";
      if (DIFF[parts[parts.length-1]]) diff=parts.pop();
      let total=10;
      if (/^\d+$/.test(parts[parts.length-1])) total=Math.min(200,parseInt(parts.pop()));
      const cats=parts.join(" ").split(",").map(x=>x.trim()).filter(x=>CATS.includes(x));
      if (!cats.length) return send(group,MENU,msg);
      await send(group,`🎮 Starting ${total} questions: ${cats.join(", ")} (${diff})`,msg);
      const questions=await fetchQuestions(cats,total,diff,group);
      if (!questions.length) return send(group,"❌ API returned no questions. Try again.",msg);
      sessions[group]={questions,index:0,scores:{},streak:0,streakUser:null,time:30,current:null};
      return nextQuestion(group);
    }
  });
}
start();