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

// ---- email sign-in (single owner) ----
// First successful login CLAIMS the account; only emails in ALLOWED_EMAIL may claim it.
const crypto = require("crypto");
const AFILE = path.join(DIR, "auth.json");
const ALLOWED = (process.env.ALLOWED_EMAIL || "saad@modernice.design,agha.saad22@gmail.com")
  .toLowerCase().split(",").map(s => s.trim()).filter(Boolean);

const readAuth = () => { try { return JSON.parse(fs.readFileSync(AFILE, "utf8")); } catch (e) { return null; } };
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 64).toString("hex");

app.post("/api/auth/login", (req, res) => {
  const email = String((req.body || {}).email || "").toLowerCase().trim();
  const pw = String((req.body || {}).password || "");
  const fail = (code, msg) => setTimeout(() => res.status(code).json({ error: msg }), 700);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, "Bitte eine echte E-Mail-Adresse.");
  const acct = readAuth();
  if (!acct) {
    if (!ALLOWED.includes(email)) return fail(403, "Diese E-Mail darf das Konto nicht anlegen.");
    if (pw.length < 8) return fail(400, "Passwort: mindestens 8 Zeichen.");
    const salt = crypto.randomBytes(16).toString("hex");
    const token = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(AFILE, JSON.stringify({ email, salt, hash: hashPw(pw, salt), token }));
    return res.json({ token, email, created: true });
  }
  if (email !== acct.email) return fail(401, "Falsche E-Mail oder falsches Passwort.");
  const h = Buffer.from(hashPw(pw, acct.salt));
  if (h.length !== Buffer.from(acct.hash).length || !crypto.timingSafeEqual(h, Buffer.from(acct.hash)))
    return fail(401, "Falsche E-Mail oder falsches Passwort.");
  res.json({ token: acct.token, email: acct.email });
});

app.get("/api/auth/me", (req, res) => {
  const acct = readAuth();
  if (acct && req.get("x-auth") === acct.token) return res.json({ email: acct.email });
  res.status(401).json({ error: "not signed in" });
});

function auth(req, res, next) {
  const acct = readAuth();
  if (acct) {
    if (req.get("x-auth") === acct.token) return next();
    return res.status(401).json({ error: "sign in required" });
  }
  // No account claimed yet: legacy SYNC_TOKEN applies if set, otherwise open (pre-signup).
  if (TOKEN && req.get("x-sync-token") !== TOKEN) return res.status(401).json({ error: "bad token" });
  next();
}

app.get("/api/state", auth, (req, res) => {
  try { res.json(JSON.parse(fs.readFileSync(FILE, "utf8"))); }
  catch (e) { res.json(null); }
});

app.put("/api/state", auth, (req, res) => {
  fs.writeFileSync(FILE, JSON.stringify(req.body || {}));
  res.json({ ok: true });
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
  { q: "Ich helfe ___ Mann. (dem/den)", a: "dem" },
  { q: "Es gibt ___ Problem. (ein/einen)", a: "ein" },
  { q: "Ich sehe ___ Hund. (der/den)", a: "den" },
  { q: "Das Auto gehört ___ Frau. (der/die)", a: "der" },
  { q: "Wie geht es ___? (dir/dich)", a: "dir" },
  { q: "Das Geschenk ist für ___ Chef. (den/dem)", a: "den" },
  { q: "Ich fahre mit ___ Bus. (dem/den)", a: "dem" },
  { q: "Ich gehe in ___ Kino. (das/dem)", a: "das" },
  { q: "Ich warte ___ den Bus. (auf/für)", a: "auf" },
  { q: "Sie hat Angst ___ Hunden. (vor/von)", a: "vor" },
  { q: "Morgen ___ nach Berlin. (fahre ich/ich fahre)", a: "fahre ich" },
  { q: "Ich will Deutsch ___. (lernen/lerne)", a: "lernen" },
  { q: "…, weil ich krank ___. (bin/ist)", a: "bin" },
  { q: "Zeit vor Ort? 'Ich gehe heute ins Kino.' — richtig? (ja/nein)", a: "ja" },
  { q: "Er ist krank, deshalb ___ er zu Hause. (bleibt/er bleibt)", a: "bleibt" },
  { q: "Ich habe Pizza ___. (gemacht/machte)", a: "gemacht" },
  { q: "Ich ___ nach Hause gegangen. (bin/habe)", a: "bin" },
  { q: "Er hat das Buch ___. (gelesen/gelest)", a: "gelesen" },
  { q: "Gestern ___ ich krank. (war/bin)", a: "war" },
  { q: "Der Film hat mir ___. (gefallen/gefällt)", a: "gefallen" },
  { q: "Er ___ gut kochen. (kann/kannt)", a: "kann" },
  { q: "Ich ___ gestern nicht kommen. (konnte/könnte)", a: "konnte" },
  { q: "Ich stehe um 7 Uhr ___. (auf/aus)", a: "auf" },
  { q: "Ich habe ___ Zeit. (keine/nicht)", a: "keine" },
  { q: "(du) ___ vorsichtig! (Sei/Bist)", a: "Sei" },
  { q: "der klein___ Hund (Nom.) (-e/-en)", a: "-e" },
  { q: "ein gut___ Mann (-er/-e)", a: "-er" },
  { q: "Berlin ist größer ___ Hamburg. (als/wie)", a: "als" },
  { q: "Der Mann, ___ dort steht… (der/den)", a: "der" },
  { q: "Die Frau, ___ ich helfe… (der/die)", a: "der" },
  { q: "___ Sie mir bitte helfen? (Könnten/Konnten)", a: "Könnten" },
  { q: "Wenn ich reich ___, … (wäre/war)", a: "wäre" },
  { q: "Das Haus ___ 1990 gebaut. (wurde/wird)", a: "wurde" },
  { q: "Ich versuche, mehr ___ sprechen. (zu/für)", a: "zu" },
  { q: "wegen ___ Wetters (des/dem)", a: "des" },
  { q: "Ich freue ___ auf morgen. (mich/mir)", a: "mich" },
  { q: "Ich weiß nicht, ___ er kommt. (ob/wenn)", a: "ob" },
  { q: "___ ich Kind war… (Als/Wenn)", a: "Als" },
  { q: "Formeller Brief: 'Sehr ___ Damen und Herren,' (geehrte/liebe)", a: "geehrte" },
  { q: "Ich wasche ___ die Hände. (mir/mich)", a: "mir" }
];

function berlinNow() {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hour12: false, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const g = t => parts.find(p => p.type === t).value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, hour: +g("hour") };
}

async function sendDaily(isTest) {
  const item = BANK[Math.floor(Date.now() / 864e5) % BANK.length];
  const payload = JSON.stringify({
    title: isTest ? "🔔 Test: Push funktioniert!" : "🇩🇪 Dein Tagescheck wartet!",
    body: item.q + "  →  " + item.a + "\nApp öffnen & grüne Karte holen 🔁",
    url: "/"
  });
  const list = readSubs();
  let sent = 0; const dead = [];
  for (const s of list) {
    try { await webpush.sendNotification(s, payload); sent++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint); }
  }
  if (dead.length) fs.writeFileSync(SFILE, JSON.stringify(list.filter(s => !dead.includes(s.endpoint))));
  if (!isTest) fs.writeFileSync(LFILE, JSON.stringify({ date: berlinNow().date }));
  return { sent, total: list.length };
}

app.get("/api/push/key", (req, res) => res.json({ key: vapid.publicKey }));
app.post("/api/push/subscribe", auth, (req, res) => {
  const s = readSubs(); const sub = req.body;
  if (sub && sub.endpoint && !s.some(x => x.endpoint === sub.endpoint)) { s.push(sub); fs.writeFileSync(SFILE, JSON.stringify(s)); }
  res.json({ ok: true, count: readSubs().length });
});
app.post("/api/push/test", auth, async (req, res) => res.json(await sendDaily(true)));

setInterval(async () => {
  try {
    const { date, hour } = berlinNow();
    let last = {}; try { last = JSON.parse(fs.readFileSync(LFILE, "utf8")); } catch (e) {}
    if (hour === 8 && last.date !== date) await sendDaily(false);
  } catch (e) { console.error("push tick", e); }
}, 10 * 60 * 1000);

app.use(express.static(__dirname));
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("Der Fahrplan läuft auf Port", port));
