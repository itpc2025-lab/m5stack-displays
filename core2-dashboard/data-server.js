#!/usr/bin/env node
/*
 * Optional JSON aggregator for a Core2-style dashboard.
 * Serves aggregated JSON on /dashboard.json.
 * Not used by the firmware in this repository (which talks to image-server.js).
 */

const http = require('http');
const { execSync } = require('child_process');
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
    // .env is optional
  }
}
loadEnv(path.join(__dirname, '.env'));

const PORT = parseInt(process.env.DATA_PORT || process.env.PORT || '18790', 10);
const WORKSPACE = process.env.WORKSPACE || path.join(process.env.HOME || '', 'workspace');
const STATUS_CMD = process.env.STATUS_CMD || '';
const FLIGHTS_FILE = process.env.FLIGHTS_FILE || path.join(WORKSPACE, 'flights.json');
const RSS_FILE = process.env.RSS_FILE || path.join(WORKSPACE, 'last-rss.json');
const WEATHER_QUERY = process.env.WEATHER_QUERY || 'Paris';

function run(cmd) {
  try { return execSync(cmd, { timeout: 10000, encoding: 'utf8' }).trim(); }
  catch { return ''; }
}

function getWeather() {
  try {
    const raw = run(`curl -s "wttr.in/${encodeURIComponent(WEATHER_QUERY)}?format=j1" 2>/dev/null`);
    const j = JSON.parse(raw);
    const cur = j.current_condition?.[0] || {};
    const today = j.weather?.[0] || {};
    return {
      temp: parseInt(cur.temp_C) || 0,
      min: parseInt(today.mintempC) || 0,
      max: parseInt(today.maxtempC) || 0,
      humidity: parseInt(cur.humidity) || 0,
      wind_kmh: parseInt(cur.windspeedKmph) || 0,
      wind_dir: cur.winddir16Point || '',
      desc: cur.lang_fr?.[0]?.value || cur.weatherDesc?.[0]?.value || 'N/A'
    };
  } catch { return { temp: 0, desc: 'Erreur', min: 0, max: 0, humidity: 0, wind_kmh: 0, wind_dir: '' }; }
}

function getStatus() {
  if (!STATUS_CMD) {
    return { signal: false, whatsapp: false, email: false, memory: false };
  }
  const raw = run(STATUS_CMD);
  return {
    signal: /Signal\s.*ON.*OK/i.test(raw),
    whatsapp: /WhatsApp\s.*ON.*OK/i.test(raw),
    email: /email|mail/i.test(raw),
    memory: /Memory.*available/i.test(raw) && !/unavailable/i.test(raw)
  };
}

function getFlights() {
  try {
    if (fs.existsSync(FLIGHTS_FILE)) {
      return JSON.parse(fs.readFileSync(FLIGHTS_FILE, 'utf8'));
    }
  } catch {}
  return { outbound: 0, inbound: 0, diff_outbound: 0, diff_inbound: 0 };
}

function getRSS() {
  try {
    if (fs.existsSync(RSS_FILE)) {
      const data = JSON.parse(fs.readFileSync(RSS_FILE, 'utf8'));
      return Array.isArray(data) ? data.slice(0, 3) : data;
    }
  } catch {}
  return [
    { source: 'Feed 1', title: 'Waiting...', snippet: '' },
    { source: 'Feed 2', title: 'Waiting...', snippet: '' },
    { source: 'Feed 3', title: 'Waiting...', snippet: '' }
  ];
}

function getSystem() {
  if (!STATUS_CMD) {
    return { version: '?', model: '', tokens_used: 0, tokens_max: 0, crons_active: 0, crons_total: 0, mem_search: false };
  }
  const raw = run(STATUS_CMD);
  const verMatch = raw.match(/app\s+([\d.]+)/);
  const tokMatch = raw.match(/(\d+)k\/(\d+)k/);
  return {
    version: verMatch?.[1] || '?',
    model: process.env.MODEL_NAME || '',
    tokens_used: tokMatch ? parseInt(tokMatch[1]) * 1000 : 0,
    tokens_max: tokMatch ? parseInt(tokMatch[2]) * 1000 : 0,
    crons_active: 0,
    crons_total: 0,
    mem_search: false
  };
}

function getCrons() {
  try {
    const p = process.env.CRONS_FILE || path.join(WORKSPACE, 'crons.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {}
  return [
    { time: '07:00', name: 'Morning briefing' },
    { time: '21:00', name: 'Daily summary' }
  ];
}

let cache = null;
let cacheTime = 0;

function buildDashboard() {
  const now = Date.now();
  if (cache && now - cacheTime < 60000) return cache;

  const d = new Date();
  const days = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
  const months = ['jan', 'fev', 'mar', 'avr', 'mai', 'jun', 'jul', 'aou', 'sep', 'oct', 'nov', 'dec'];

  cache = {
    status: getStatus(),
    weather: getWeather(),
    flights: getFlights(),
    rss: getRSS(),
    system: getSystem(),
    crons: getCrons(),
    meta: {
      time: d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }),
      date: `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]}`
    }
  };
  cacheTime = now;
  return cache;
}

const server = http.createServer((req, res) => {
  if (req.url === '/dashboard.json') {
    const data = buildDashboard();
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify(data));
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Dashboard data server — http://0.0.0.0:${PORT}/dashboard.json`);
});
