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

function auth(req, res, next) {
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

app.use(express.static(__dirname));
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "index.html")));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log("Der Fahrplan läuft auf Port", port));
