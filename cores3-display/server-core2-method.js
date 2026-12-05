const http  = require('http');
const https = require('https');
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

function loadEnv(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (process.env[key] !== undefined) continue;
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch {
    // .env is optional when variables are provided by the environment
  }
}
loadEnv(path.join(__dirname, '.env'));

const PORT = parseInt(process.env.PORT || '18793', 10);
const W = 320, H = 240;

const SNCF_API_KEY = process.env.SNCF_API_KEY || '';
const SNCF_STOP    = process.env.STOP_AREA_ID || '';
const ORIGIN_STOP_NAME = process.env.ORIGIN_STOP_NAME || '';
const DESTINATION_STOP_NAME = process.env.DESTINATION_STOP_NAME || '';
const DIRECTION_FILTER = (process.env.DIRECTION_FILTER || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

if (!SNCF_API_KEY) {
  console.error('Missing SNCF_API_KEY. Copy .env.example to .env and set your key.');
  process.exit(1);
}
if (!SNCF_STOP) {
  console.error('Missing STOP_AREA_ID. Copy .env.example to .env and set a stop area id.');
  process.exit(1);
}

const TTL_RENDER  = 60 * 1000;          // 1 min — rendered JPEG cache
const TTL_VJ      = 24 * 60 * 60 * 1000; // 24h  — train type cache per vjId

let clockCache  = { ts: 0, jpeg: null };
let trainsCache = { ts: 0, jpeg: null };
let vjCache     = {};  // { vjId: { type: 'Direct'|'Semi-dir'|'Omnibus', ts: <ms> } }

// ── Helpers ──────────────────────────────────────────────

function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

function sncfGet(apiPath) {
  const auth = Buffer.from(SNCF_API_KEY + ':').toString('base64');
  return new Promise((resolve, reject) => {
    const req = https.get('https://api.sncf.com/v1/coverage/sncf/' + apiPath, {
      timeout: 8000,
      headers: { 'Authorization': 'Basic ' + auth }
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve(data));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

function matchesName(name, needle) {
  if (!needle) return false;
  return (name || '').toLowerCase().includes(needle.toLowerCase());
}

// Query vehicle_journeys only when vjId is unknown or the cache is older than 24h
async function getTrainType(vjId) {
  if (!ORIGIN_STOP_NAME || !DESTINATION_STOP_NAME) return null;
  const cached = vjCache[vjId];
  if (cached && (Date.now() - cached.ts) < TTL_VJ) {
    return cached.type;
  }
  try {
    const raw = await sncfGet('vehicle_journeys/' + encodeURIComponent(vjId));
    const vj = JSON.parse(raw).vehicle_journeys?.[0];
    if (!vj) return null;
    const stops = vj.stop_times || [];
    const iA = stops.findIndex(s => matchesName(s.stop_point?.name, ORIGIN_STOP_NAME));
    const iL = stops.findIndex(s => matchesName(s.stop_point?.name, DESTINATION_STOP_NAME));
    if (iA === -1 || iL === -1) return null;
    const from = Math.min(iA, iL);
    const to = Math.max(iA, iL);
    const inter = stops.slice(from + 1, to).filter(s => !s.skipped_stop && (s.pickup_allowed !== false || s.drop_off_allowed !== false)).length;
    const type = inter === 0 ? 'Direct' : inter <= 2 ? 'Semi-dir' : 'Omnibus';
    vjCache[vjId] = { type, ts: Date.now() };
    console.log(`[VJ] ${vjId} → ${type} (cached)`);
    return type;
  } catch (e) {
    console.error(`[VJ] Error ${vjId}:`, e.message);
    return null;
  }
}

async function fetchTrains() {
  try {
    console.log(`[SNCF] ${new Date().toISOString()} — API call (cache expired)`);
    const raw = await sncfGet(`stop_areas/${SNCF_STOP}/departures?count=15`);
    const deps = JSON.parse(raw).departures || [];
    const candidates = [];

    for (const dep of deps) {
      const di = dep.display_informations || {};
      const dt = dep.stop_date_time || {};
      const dir = di.direction || '';
      if (DIRECTION_FILTER.length && !DIRECTION_FILTER.some(f => dir.toLowerCase().includes(f.toLowerCase()))) {
        continue;
      }

      const real = dt.departure_date_time || '';
      const base = dt.base_departure_date_time || '';
      const hh = real.substring(9, 11);
      const mm = real.substring(11, 13);
      let delay = 0;
      if (base && real && base !== real) {
        delay = parseInt(hh)*60+parseInt(mm) - (parseInt(base.substring(9,11))*60+parseInt(base.substring(11,13)));
      }
      const vjLink = (dep.links || []).find(l => l.type === 'vehicle_journey');
      candidates.push({
        time: `${hh}:${mm}`,
        code: di.headsign || '',
        line: di.label || di.code || '',
        delay: delay > 0 ? delay : 0,
        vjId: vjLink?.id || null
      });
      if (candidates.length >= 6) break;
    }

    const types = await Promise.all(candidates.map(c => c.vjId ? getTrainType(c.vjId) : Promise.resolve(null)));

    return candidates.slice(0, 4).map((c, i) => ({ ...c, type: types[i] || (DESTINATION_STOP_NAME ? 'Omnibus' : '') }));
  } catch (e) {
    console.error('Train fetch error:', e.message);
    return [{ time:'--:--', code:'---', line:'-', delay:0, type:'-' }];
  }
}

// ── SVG render ────────────────────────────────────────────────

async function renderClock() {
  if (Date.now() - clockCache.ts < TTL_RENDER && clockCache.jpeg) return clockCache.jpeg;

  const now  = new Date();
  const time = now.toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit', timeZone:'Europe/Paris' });
  const date = now.toLocaleDateString('fr-FR', { weekday:'long', day:'numeric', month:'long', timeZone:'Europe/Paris' });

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#000"/>
    <text x="160" y="120" font-family="Arial" font-size="90" fill="#fff" text-anchor="middle" font-weight="bold">${esc(time)}</text>
    <text x="160" y="168" font-family="Arial" font-size="24" fill="#aaa" text-anchor="middle">${esc(date)}</text>
  </svg>`;

  const jpeg = await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
  clockCache = { ts: Date.now(), jpeg };
  return jpeg;
}

async function renderTrains() {
  if (Date.now() - trainsCache.ts < TTL_RENDER && trainsCache.jpeg) return trainsCache.jpeg;

  const trains = await fetchTrains();
  const rowH = 60;

  const rows = trains.slice(0, 4).map((t, i) => {
    const y    = i * rowH;
    const midY = y + rowH / 2;
    let typeColor = '#5599dd';
    if (t.type === 'Direct')   typeColor = '#44dd77';
    if (t.type === 'Semi-dir') typeColor = '#ffaa33';
    const sep = i > 0 ? `<line x1="8" y1="${y}" x2="${W-8}" y2="${y}" stroke="#333" stroke-width="1"/>` : '';
    return `${sep}
      <text x="14"      y="${midY+14}" font-size="42" font-weight="700" fill="#fff"          font-family="Arial">${esc(t.time)}</text>
      <text x="160"     y="${midY-4}"  font-size="24" font-weight="700" fill="#aaccff"        font-family="Arial" text-anchor="middle">${esc(t.line)}</text>
      <text x="160"     y="${midY+20}" font-size="18"                   fill="#7799bb"        font-family="Arial" text-anchor="middle">${esc(t.code)}</text>
      <text x="${W-14}" y="${midY+10}" font-size="20" font-weight="700" fill="${typeColor}"   font-family="Arial" text-anchor="end">${esc(t.type)}</text>`;
  }).join('');

  const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${W}" height="${H}" fill="#000"/>
    ${rows}
  </svg>`;

  const jpeg = await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
  trainsCache = { ts: Date.now(), jpeg };
  return jpeg;
}

// ── HTTP server ─────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/cores3/horloge') {
      const jpeg = await renderClock();
      res.writeHead(200, { 'Content-Type':'image/jpeg', 'Content-Length':jpeg.length });
      res.end(jpeg);
    } else if (req.url === '/cores3/trains') {
      const jpeg = await renderTrains();
      res.writeHead(200, { 'Content-Type':'image/jpeg', 'Content-Length':jpeg.length });
      res.end(jpeg);
    } else {
      res.writeHead(404); res.end('not found');
    }
  } catch (err) {
    console.error('Server error:', err);
    res.writeHead(500); res.end('error');
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`[EADDRINUSE] Port ${PORT} busy — retrying in 5s...`);
    setTimeout(() => {
      server.close();
      server.listen(PORT, '0.0.0.0');
    }, 5000);
  } else {
    console.error('[SERVER] Fatal error:', e);
    process.exit(1);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`CoreS3 server — :${PORT} (clock + SNCF trains, vjCache 24h)`);
});
