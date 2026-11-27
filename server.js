const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

const UPLOAD_DIR = path.join(__dirname, 'uploads');
const MAX_FILE_SIZE = 500 * 1024 * 1024;      // 500MB per file
const MAX_FILES = 20;
const EXPIRY_MS = 24 * 60 * 60 * 1000;         // 24 hours

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const id = crypto.randomBytes(10).toString('hex');
    cb(null, `${id}${path.extname(file.originalname)}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE, files: MAX_FILES }
});

// pin -> { files: [{id, name, path, size, mime}], createdAt }
const sessions = new Map();

function generatePin() {
  let pin;
  do {
    pin = Math.floor(100000 + Math.random() * 900000).toString();
  } while (sessions.has(pin));
  return pin;
}

function cleanup() {
  const now = Date.now();
  for (const [pin, s] of sessions) {
    if (now - s.createdAt > EXPIRY_MS) {
      s.files.forEach(f => fs.unlink(f.path, () => {}));
      sessions.delete(pin);
    }
  }
}
setInterval(cleanup, 5 * 60 * 1000);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- UPLOAD ----------
app.post('/api/upload', upload.array('files', MAX_FILES), (req, res) => {
  if (!req.files || req.files.length === 0) {
    return res.status(400).json({ error: 'No files uploaded' });
  }
  const pin = generatePin();
  const files = req.files.map(f => ({
    id: path.basename(f.filename, path.extname(f.filename)),
    name: f.originalname,
    path: f.path,
    size: f.size,
    mime: f.mimetype
  }));
  sessions.set(pin, { files, createdAt: Date.now() });
  res.json({ pin, count: files.length });
});

// ---------- RETRIEVE ----------
app.post('/api/retrieve', (req, res) => {
  const { pin } = req.body || {};
  if (!pin || !/^\d{6}$/.test(pin))
    return res.status(400).json({ error: 'Invalid PIN format' });

  const s = sessions.get(pin);
  if (!s) return res.status(404).json({ error: 'PIN not found or expired' });

  res.json({
    files: s.files.map(f => ({
      id: f.id, name: f.name, size: f.size, mime: f.mime
    })),
    expiresIn: Math.max(0, EXPIRY_MS - (Date.now() - s.createdAt))
  });
});

// ---------- DOWNLOAD ----------
app.get('/api/download/:pin/:id', (req, res) => {
  const s = sessions.get(req.params.pin);
  if (!s) return res.status(404).send('PIN expired');
  const file = s.files.find(f => f.id === req.params.id);
  if (!file) return res.status(404).send('File not found');
  res.download(file.path, file.name);
});

app.listen(PORT, () => {
  console.log(`✅ DropPin running at http://localhost:${PORT}`);
});
