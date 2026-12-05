# Core2 dashboard

A Node.js image server plus PlatformIO firmware for an [M5Stack Core2](https://docs.m5stack.com/en/core/core2). The device shows a clock and a crypto portfolio (prices from CoinGecko). Optional voice announcements use ElevenLabs; the firmware displays an avatar while audio plays.

The systemd unit in this folder starts `image-server.js`. `data-server.js` is an optional JSON aggregator (weather, status, feeds). It is not used by the firmware shipped here.

## Hardware

- M5Stack Core2
- A machine on the same LAN running Node.js 18+ (the image server, default port 18790)
- `ffmpeg` on that machine if you use ElevenLabs TTS (converts MP3 to WAV)
- Optional: a 320×240 JPEG named `avatar.jpg` next to the server (not committed)

## Server setup

```bash
cd core2-dashboard
npm install
cp .env.example .env
# edit .env — at least ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID if you want TTS
cp portfolio.example.json portfolio.json
# edit portfolio.json with your CoinGecko ids and quantities
node image-server.js
```

To run as a service, copy `core2-dashboard.service` to `/etc/systemd/system/`, replace `YOUR_USERNAME` and the paths, then enable the unit.

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `ELEVENLABS_API_KEY` | For `/tts` | ElevenLabs API key |
| `ELEVENLABS_VOICE_ID` | For `/tts` | Voice id from your ElevenLabs account |
| `PORT` | No (default `18790`) | HTTP port |
| `PORTFOLIO_JSON` | No | JSON object of CoinGecko ids to quantities; otherwise `portfolio.json` or `portfolio.example.json` is used |
| `AVATAR_FILE` | No (default `avatar.jpg`) | Path to the optional announcement image |

## Firmware setup

1. Copy `include/secrets.example.h` to `include/secrets.h`.
2. Set `WIFI_SSID`, `WIFI_PASSWORD`, `SERVER_HOST` (the LAN address of the Node server) and `SERVER_PORT`.
3. Build and upload with PlatformIO: `pio run -t upload`.

The firmware fetches `/screens`, `/avatar`, `/audio` and posts battery status to `/status`. Touch or the three buttons cycle slides; the clock is the home screen.

## HTTP API (`image-server.js`)

- `GET /screens` — concatenated JPEG slides (length-prefixed) for the device
- `GET /screen?slide=0` — a single JPEG (0 = clock, 1 = crypto)
- `POST /tts` — JSON `{ "text": "..." }`; queues a WAV announcement
- `GET /audio` — next queued WAV, or 204 if none
- `POST /status` — device battery JSON; response may include `{ "brightness": N }`
- `GET /avatar` — the optional avatar JPEG

## License

MIT, see the repository root.
