const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(express.json({ limit: "1mb" }));

// Progress sync: one JSON blob. Mount a Railway Volume at /data and set DATA_DIR=/data
// so progress survives redeploys.
const DIR = process.env.DATA_DIR || path.join(__dirname, "data");
fs.mkdirSync(DIR, { recursive: true });
const FILE = path.join(DIR, "state.json");
const TOKEN = process.env.SYNC_TOKEN || "";

// ---- fixed sign-in (single user, credentials live ONLY in env vars, never in code/git) ----
const crypto = require("crypto");
const APP_PASSWORD = process.env.APP_PASSWORD || "";
const APP_EMAILS = (process.env.APP_EMAIL || "saad@modernice.design,agha.saad22@gmail.com")
  .toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
const SESSION_TOKEN = APP_PASSWORD
  ? crypto.createHash("sha256").update("fahrplan-session:" + APP_PASSWORD).digest("hex")
  : "";

function pwOk(pw) {
  const a = Buffer.from(String(pw)), b = Buffer.from(APP_PASSWORD);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post("/api/auth/login", (req, res) => {
  const email = String((req.body || {}).email || "").toLowerCase().trim();
  const pw = String((req.body || {}).password || "");
  const fail = (code, msg) => setTimeout(() => res.status(code).json({ error: msg }), 700);
  if (!APP_PASSWORD) return fail(503, "APP_PASSWORD ist auf dem Server nicht gesetzt.");
  if (!APP_EMAILS.includes(email) || !pwOk(pw)) return fail(401, "Falsche E-Mail oder falsches Passwort.");
  res.json({ token: SESSION_TOKEN, email });
});

app.get("/api/auth/me", (req, res) => {
  if (SESSION_TOKEN && req.get("x-auth") === SESSION_TOKEN) return res.json({ email: APP_EMAILS[0] });
  res.status(401).json({ error: "not signed in" });
});

function auth(req, res, next) {
  if (APP_PASSWORD) {
    if (req.get("x-auth") === SESSION_TOKEN) return next();
    return res.status(401).json({ error: "sign in required" });
  }
  // APP_PASSWORD unset (local dev): legacy SYNC_TOKEN applies if set, otherwise open.
  if (TOKEN && req.get("x-sync-token") !== TOKEN) return res.status(401).json({ error: "bad token" });
  next();
}

app.get("/api/state", auth, (req, res) => {
  try { res.json(JSON.parse(fs.readFileSync(FILE, "utf8"))); }
  catch (e) { res.json(null); }
});

// Before the first overwrite of each day, snapshot the previous state. Keep 14 days.
const BDIR = path.join(DIR, "backups");
app.put("/api/state", auth, (req, res) => {
  try {
    fs.mkdirSync(BDIR, { recursive: true });
    const snap = path.join(BDIR, "state-" + new Date().toISOString().slice(0, 10) + ".json");
    if (!fs.existsSync(snap) && fs.existsSync(FILE)) fs.copyFileSync(FILE, snap);
    const files = fs.readdirSync(BDIR).filter(f => /^state-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    while (files.length > 14) fs.unlinkSync(path.join(BDIR, files.shift()));
  } catch (e) { console.error("backup", e); }
  fs.writeFileSync(FILE, JSON.stringify(req.body || {}));
  res.json({ ok: true });
});

app.get("/api/backups", auth, (req, res) => {
  try {
    const files = fs.readdirSync(BDIR).filter(f => /^state-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse();
    res.json(files.map(f => ({ name: f, bytes: fs.statSync(path.join(BDIR, f)).size })));
  } catch (e) { res.json([]); }
});

app.post("/api/backups/restore", auth, (req, res) => {
  const name = String((req.body || {}).name || "");
  if (!/^state-\d{4}-\d{2}-\d{2}\.json$/.test(name)) return res.status(400).json({ error: "bad name" });
  const src = path.join(BDIR, name);
  if (!fs.existsSync(src)) return res.status(404).json({ error: "not found" });
  fs.copyFileSync(src, FILE);
  res.json({ ok: true, restored: name });
});

// ---- Web Push: daily reminder with a rotating micro-question ----
const webpush = require("web-push");
const VFILE = path.join(DIR, "vapid.json");
const SFILE = path.join(DIR, "subs.json");
const LFILE = path.join(DIR, "lastpush.json");
let vapid;
try { vapid = JSON.parse(fs.readFileSync(VFILE, "utf8")); }
catch (e) { vapid = webpush.generateVAPIDKeys(); fs.writeFileSync(VFILE, JSON.stringify(vapid)); }
webpush.setVapidDetails("mailto:saad@modernice.design", vapid.publicKey, vapid.privateKey);

const readSubs = () => { try { return JSON.parse(fs.readFileSync(SFILE, "utf8")); } catch (e) { return []; } };

const BANK = [
  { q: "Ich helfe ___ Mann.", o: ["dem", "den"], a: "dem" },
  { q: "Es gibt ___ Problem.", o: ["ein", "einen"], a: "ein" },
  { q: "Ich sehe ___ Hund.", o: ["den", "der"], a: "den" },
  { q: "Das Auto gehört ___ Frau.", o: ["der", "die"], a: "der" },
  { q: "Wie geht es ___?", o: ["dir", "dich"], a: "dir" },
  { q: "Das Geschenk ist für ___ Chef.", o: ["den", "dem"], a: "den" },
  { q: "Ich fahre mit ___ Bus.", o: ["dem", "den"], a: "dem" },
  { q: "Ich gehe in ___ Kino.", o: ["das", "dem"], a: "das" },
  { q: "Ich warte ___ den Bus.", o: ["auf", "für"], a: "auf" },
  { q: "Sie hat Angst ___ Hunden.", o: ["vor", "von"], a: "vor" },
  { q: "Morgen ___ nach Berlin.", o: ["fahre ich", "ich fahre"], a: "fahre ich" },
  { q: "Ich will Deutsch ___.", o: ["lernen", "lerne"], a: "lernen" },
  { q: "…, weil ich krank ___.", o: ["bin", "ist"], a: "bin" },
  { q: "Er ist krank, deshalb ___ er zu Hause.", o: ["bleibt", "er bleibt"], a: "bleibt" },
  { q: "Wir sprechen über ___ Film.", o: ["den", "dem"], a: "den" },
  { q: "Ich habe Pizza ___.", o: ["gemacht", "machte"], a: "gemacht" },
  { q: "Ich ___ nach Hause gegangen.", o: ["bin", "habe"], a: "bin" },
  { q: "Er hat das Buch ___.", o: ["gelesen", "gelest"], a: "gelesen" },
  { q: "Gestern ___ ich krank.", o: ["war", "bin"], a: "war" },
  { q: "Der Film hat mir ___.", o: ["gefallen", "gefällt"], a: "gefallen" },
  { q: "Er ___ gut kochen.", o: ["kann", "kannt"], a: "kann" },
  { q: "Ich ___ gestern nicht kommen.", o: ["konnte", "könnte"], a: "konnte" },
  { q: "Ich stehe um 7 Uhr ___.", o: ["auf", "aus"], a: "auf" },
  { q: "Ich habe ___ Zeit.", o: ["keine", "nicht"], a: "keine" },
  { q: "(du) ___ vorsichtig!", o: ["Sei", "Bist"], a: "Sei" },
  { q: "der klein__ Hund (Nominativ)", o: ["-e", "-en"], a: "-e" },
  { q: "ein gut__ Mann", o: ["-er", "-e"], a: "-er" },
  { q: "Berlin ist größer ___ Hamburg.", o: ["als", "wie"], a: "als" },
  { q: "Der Mann, ___ dort steht…", o: ["der", "den"], a: "der" },
  { q: "Die Frau, ___ ich helfe…", o: ["der", "die"], a: "der" },
  { q: "___ Sie mir bitte helfen?", o: ["Könnten", "Konnten"], a: "Könnten" },
  { q: "Wenn ich reich ___, …", o: ["wäre", "war"], a: "wäre" },
  { q: "Das Haus ___ 1990 gebaut.", o: ["wurde", "wird"], a: "wurde" },
  { q: "Ich versuche, mehr ___ sprechen.", o: ["zu", "für"], a: "zu" },
  { q: "wegen ___ Wetters", o: ["des", "dem"], a: "des" },
  { q: "Ich freue ___ auf morgen.", o: ["mich", "mir"], a: "mich" },
  { q: "Ich weiß nicht, ___ er kommt.", o: ["ob", "wenn"], a: "ob" },
  { q: "___ ich Kind war…", o: ["Als", "Wenn"], a: "Als" },
  { q: "Sehr ___ Damen und Herren,", o: ["geehrte", "liebe"], a: "geehrte" },
  { q: "Ich wasche ___ die Hände.", o: ["mir", "mich"], a: "mir" }
];

function berlinNow() {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hour12: false, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const g = t => parts.find(p => p.type === t).value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, hour: +g("hour") };
}

const PUSH_HOURS = (process.env.PUSH_HOURS || "8,13,18,21").split(",").map(n => +n.trim()).filter(n => !isNaN(n));
const TITLES = ["🇩🇪 Schnelle Frage", "🧠 Zwischendurch-Frage", "⚡ 10 Sekunden Deutsch", "🎯 Mini-Quiz"];

async function sendQuiz(slot, isTest) {
  const day = Math.floor(Date.now() / 864e5);
  const item = BANK[(day * 7 + slot) % BANK.length];
  const payload = JSON.stringify({
    title: isTest ? "🔔 Test: " + TITLES[slot % TITLES.length] : TITLES[slot % TITLES.length],
    body: item.q + "   (" + item.o.join(" / ") + ")",
    o: item.o, a: item.a,
    url: "/?ans=" + encodeURIComponent(item.a)
  });
  const list = readSubs();
  let sent = 0; const dead = [];
  for (const s of list) {
    try { await webpush.sendNotification(s, payload); sent++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint); }
  }
  if (dead.length) fs.writeFileSync(SFILE, JSON.stringify(list.filter(s => !dead.includes(s.endpoint))));
  return { sent, total: list.length, preview: JSON.parse(payload) };
}

app.get("/api/push/key", (req, res) => res.json({ key: vapid.publicKey }));
app.post("/api/push/subscribe", auth, (req, res) => {
  const s = readSubs(); const sub = req.body;
  if (sub && sub.endpoint && !s.some(x => x.endpoint === sub.endpoint)) { s.push(sub); fs.writeFileSync(SFILE, JSON.stringify(s)); }
  res.json({ ok: true, count: readSubs().length });
});
app.post("/api/push/test", auth, async (req, res) => res.json(await sendQuiz(0, true)));

setInterval(async () => {
  try {
    const { date, hour } = berlinNow();
    let last = {}; try { last = JSON.parse(fs.readFileSync(LFILE, "utf8")); } catch (e) {}
    if (last.date !== date) last = { date, sent: [] };
    if (PUSH_HOURS.includes(hour) && !(last.sent || []).includes(hour)) {
      await sendQuiz(PUSH_HOURS.indexOf(hour), false);
      last.sent = (last.sent || []).concat(hour);
      fs.writeFileSync(LFILE, JSON.stringify(last));
    }
  } catch (e) { console.error("push tick", e); }
}, 10 * 60 * 1000);

app.use(express.static(__dirname));
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("Der Fahrplan läuft auf Port", port));
