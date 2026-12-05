#!/usr/bin/env node
/*
 * Core2 Dashboard — Image Server
 * 2 screens: clock | crypto portfolio
 */

const http = require('http');
const https = require('https');
const sharp = require('sharp');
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
    // .env is optional when variables are provided by the environment
  }
}
loadEnv(path.join(__dirname, '.env'));

const PORT = parseInt(process.env.PORT || '18790', 10);
const W = 320, H = 240;
const NUM_SLIDES = 2;

function loadPortfolio() {
  if (process.env.PORTFOLIO_JSON) {
    return JSON.parse(process.env.PORTFOLIO_JSON);
  }
  for (const name of ['portfolio.json', 'portfolio.example.json']) {
    try {
      return JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
    } catch {
      // try next
    }
  }
  return { bitcoin: 0.05, ethereum: 1.5 };
}

const PORTFOLIO = loadPortfolio();
const CRYPTO_NAMES = {
  ethereum: 'ETH',
  bitcoin: 'BTC',
  chainlink: 'LINK',
  polkadot: 'DOT',
};

function httpGet(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { timeout: timeoutMs, headers: { 'User-Agent': 'Core2Dashboard/1.0' } }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => resolve(data));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}

let cryptoCache = { ts: 0, prices: {}, total: 0, lines: [] };

async function getCrypto() {
  if (Date.now() - cryptoCache.ts < 60000) return cryptoCache;
  try {
    const ids = Object.keys(PORTFOLIO).join(',');
    const raw = await httpGet(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=eur`);
    const prices = JSON.parse(raw);
    let total = 0;
    const lines = [];
    for (const [id, qty] of Object.entries(PORTFOLIO)) {
      const price = prices[id]?.eur || 0;
      const value = price * qty;
      total += value;
      lines.push({ symbol: CRYPTO_NAMES[id] || id.toUpperCase(), qty, price: Math.round(price), value: Math.round(value) });
    }
    lines.sort((a, b) => b.value - a.value);
    cryptoCache = { ts: Date.now(), prices, total: Math.round(total), lines };
  } catch (e) { console.error('Crypto error:', e.message); }
  return cryptoCache;
}

function esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

function hdrDark(c1, c2, title, right) {
  return `<defs>
    <filter id="shadow"><feDropShadow dx="0" dy="1" stdDeviation="2" flood-opacity="0.15"/></filter>
    <linearGradient id="hdr" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="#0a0a0a"/>
  <rect width="${W}" height="34" fill="url(#hdr)"/>
  <text x="12" y="24" font-size="16" font-weight="700" fill="white" font-family="sans-serif">${title}</text>
  <text x="${W-8}" y="24" font-size="16" font-weight="600" fill="white" opacity="0.9" text-anchor="end" font-family="sans-serif">${esc(right)}</text>`;
}

function dots(active, total) {
  const startX = 160 - (total * 14) / 2;
  return Array.from({length: total}, (_, i) =>
    `<circle cx="${startX + i*14}" cy="228" r="4" fill="${i === active ? '#333' : '#ccc'}"/>`
  ).join('');
}

// Slide 0 — Clock
function renderSlide0() {
  const days = ['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'];
  const months = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
  const now = new Date();
  const time = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  const dateLine = `${days[now.getDay()]} ${now.getDate()} ${months[now.getMonth()]}`;
  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <rect width="${W}" height="${H}" fill="#000"/>
  <text x="160" y="105" font-size="90" font-weight="700" fill="#fff" text-anchor="middle" font-family="sans-serif">${esc(time)}</text>
  <text x="160" y="160" font-size="26" font-weight="600" fill="#ccc" text-anchor="middle" font-family="sans-serif">${esc(dateLine)}</text>
  ${dots(0, NUM_SLIDES)}
</svg>`;
}

// Slide 1 — Crypto
function renderSlide1(crypto) {
  const now = new Date();
  const time = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  const totalK = Math.round((crypto.total || 0) / 1000);
  const lines = crypto.lines || [];
  const btc  = lines.find(c => c.symbol === 'BTC')  || { price: 0, value: 0 };
  const eth  = lines.find(c => c.symbol === 'ETH')  || { price: 0, value: 0 };
  const link = lines.find(c => c.symbol === 'LINK') || { price: 0, value: 0 };
  const dot  = lines.find(c => c.symbol === 'DOT')  || { price: 0, value: 0 };

  return `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  ${hdrDark('#1a4a2a','#0d2a15','CRYPTO',time)}

  <rect x="6" y="42" width="308" height="66" rx="8" fill="#1a1a1a"/>
  <text x="160" y="92" font-size="56" font-weight="700" fill="#f0f0f0" text-anchor="middle" font-family="sans-serif">${totalK}K €</text>

  <rect x="6" y="116" width="148" height="54" rx="8" fill="#1a1a1a"/>
  <circle cx="22" cy="133" r="8" fill="#f7931a"/>
  <text x="36" y="138" font-size="15" font-weight="700" fill="#f7931a" font-family="sans-serif">BTC</text>
  <text x="14" y="160" font-size="18" font-weight="700" fill="#e0e0e0" font-family="sans-serif">${btc.price.toLocaleString('fr-FR')} €</text>

  <rect x="162" y="116" width="148" height="54" rx="8" fill="#1a1a1a"/>
  <circle cx="178" cy="133" r="8" fill="#627eea"/>
  <text x="192" y="138" font-size="15" font-weight="700" fill="#627eea" font-family="sans-serif">ETH</text>
  <text x="170" y="160" font-size="18" font-weight="700" fill="#e0e0e0" font-family="sans-serif">${eth.price.toLocaleString('fr-FR')} €</text>

  <rect x="6" y="176" width="148" height="42" rx="8" fill="#1a1a1a"/>
  <text x="14" y="195" font-size="13" font-weight="600" fill="#888" font-family="sans-serif">LINK</text>
  <text x="14" y="210" font-size="15" font-weight="700" fill="#e0e0e0" font-family="sans-serif">${link.price.toLocaleString('fr-FR')} €  (${link.value.toLocaleString('fr-FR')}€)</text>

  <rect x="162" y="176" width="148" height="42" rx="8" fill="#1a1a1a"/>
  <text x="170" y="195" font-size="13" font-weight="600" fill="#888" font-family="sans-serif">DOT</text>
  <text x="170" y="210" font-size="15" font-weight="700" fill="#e0e0e0" font-family="sans-serif">${dot.price.toLocaleString('fr-FR')} €  (${dot.value.toLocaleString('fr-FR')}€)</text>

  ${dots(1, NUM_SLIDES)}
</svg>`;
}

async function renderImage(slide) {
  switch (slide % NUM_SLIDES) {
    case 0: return sharp(Buffer.from(renderSlide0())).jpeg({ quality: 85 }).toBuffer();
    case 1: { const c = await getCrypto(); return sharp(Buffer.from(renderSlide1(c))).jpeg({ quality: 85 }).toBuffer(); }
    default: return sharp(Buffer.from(renderSlide0())).jpeg({ quality: 85 }).toBuffer();
  }
}

let core2Status = { ts: 0 };
const AVATAR_PATH = path.resolve(__dirname, process.env.AVATAR_FILE || 'avatar.jpg');
let avatarBuf = null;
try { avatarBuf = fs.readFileSync(AVATAR_PATH); } catch {}

let audioQueue = [];
const COUGH_PATH = path.join(__dirname, 'cough.wav');
let coughPcm = null;
try { const w = fs.readFileSync(COUGH_PATH); coughPcm = w.subarray(44); } catch {}
const silenceBuf = Buffer.alloc(22050 * 2, 0);

function buildWavHeader(pcmLen) {
  const buf = Buffer.alloc(44);
  buf.write('RIFF',0); buf.writeUInt32LE(36+pcmLen,4); buf.write('WAVE',8);
  buf.write('fmt ',12); buf.writeUInt32LE(16,16); buf.writeUInt16LE(1,20);
  buf.writeUInt16LE(1,22); buf.writeUInt32LE(44100,24); buf.writeUInt32LE(88200,28);
  buf.writeUInt16LE(2,32); buf.writeUInt16LE(16,34); buf.write('data',36);
  buf.writeUInt32LE(pcmLen,40); return buf;
}

function ttsToWav(text) {
  return new Promise((resolve, reject) => {
    const apiKey = process.env.ELEVENLABS_API_KEY || '';
    const voiceId = process.env.ELEVENLABS_VOICE_ID || '';
    if (!apiKey || !voiceId) {
      reject(new Error('Missing ELEVENLABS_API_KEY or ELEVENLABS_VOICE_ID'));
      return;
    }
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`;
    const postData = JSON.stringify({ text, model_id: 'eleven_multilingual_v2', voice_settings: { stability: 0.5, similarity_boost: 0.75 } });
    const req = https.request(url, { method:'POST', headers:{'xi-api-key':apiKey,'Content-Type':'application/json','Accept':'audio/mpeg'} }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) { reject(new Error(`ElevenLabs ${res.statusCode}`)); return; }
        const mp3Buf = Buffer.concat(chunks);
        const tmpMp3 = '/tmp/core2-tts.mp3', tmpWav = '/tmp/core2-tts.wav';
        fs.writeFileSync(tmpMp3, mp3Buf);
        try { execSync(`ffmpeg -y -i ${tmpMp3} -ar 44100 -ac 1 -sample_fmt s16 ${tmpWav} 2>/dev/null`, {timeout:10000}); resolve(fs.readFileSync(tmpWav)); }
        catch(e) { reject(new Error('ffmpeg: '+e.message)); }
      });
    });
    req.on('error', reject); req.write(postData); req.end();
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/screens') {
      const imgs = await Promise.all(Array.from({length:NUM_SLIDES},(_,i) => renderImage(i)));
      const totalLen = imgs.reduce((s,img) => s+4+img.length, 0);
      const buf = Buffer.alloc(totalLen); let offset = 0;
      for (const img of imgs) { buf.writeUInt32BE(img.length,offset); offset+=4; img.copy(buf,offset); offset+=img.length; }
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':buf.length,'Cache-Control':'no-cache'});
      res.end(buf);
    } else if (url.pathname === '/screen') {
      const slide = parseInt(url.searchParams.get('slide')||'0');
      const jpg = await renderImage(slide);
      res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':jpg.length}); res.end(jpg);
    } else if (url.pathname === '/tts' && req.method === 'POST') {
      let body=''; req.on('data',c=>body+=c); req.on('end',async()=>{
        try {
          const {text}=JSON.parse(body); if(!text){res.writeHead(400);res.end('Missing text');return;}
          const msgWav=await ttsToWav(text); const msgPcm=msgWav.subarray(44);
          const parts=[]; if(coughPcm){parts.push(coughPcm);parts.push(silenceBuf);} parts.push(msgPcm);
          const fullPcm=Buffer.concat(parts); const wav=Buffer.concat([buildWavHeader(fullPcm.length),fullPcm]);
          audioQueue.push(wav); res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({ok:true,size:wav.length}));
        } catch(e){res.writeHead(500);res.end(JSON.stringify({error:e.message}));}
      });
    } else if (url.pathname === '/audio') {
      if (audioQueue.length===0){res.writeHead(204);res.end();}
      else { const wav=audioQueue.shift(); res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':wav.length,'Cache-Control':'no-cache'}); res.end(wav); }
    } else if (url.pathname === '/status' && req.method === 'POST') {
      let body=''; req.on('data',c=>body+=c); req.on('end',()=>{
        try { core2Status={...JSON.parse(body),ts:Date.now()};
          const hour=new Date().getHours(); const brightness=(hour>=8&&hour<22)?50:25;
          res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify({brightness}));
        } catch{res.writeHead(400);res.end('bad json');}
      });
    } else if (url.pathname === '/status' && req.method === 'GET') {
      res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify(core2Status));
    } else if (url.pathname === '/avatar') {
      if(avatarBuf){res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':avatarBuf.length});res.end(avatarBuf);}
      else{res.writeHead(404);res.end('No avatar');}
    } else { res.writeHead(404); res.end('Not found'); }
  } catch(e) { console.error('Server error:',e); res.writeHead(500); res.end('Error: '+e.message); }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Core2 Image Server — http://0.0.0.0:${PORT}/screens`);
  console.log(`${NUM_SLIDES} screens: Clock | Crypto`);
});
