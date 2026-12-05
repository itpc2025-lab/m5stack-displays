# M5Stack home displays

Two small projects that drive M5Stack devices from a Node.js server on your local network:

- **[core2-dashboard](core2-dashboard/)** — clock and crypto portfolio on an M5Stack Core2, with optional ElevenLabs voice announcements.
- **[cores3-display](cores3-display/)** — clock and SNCF train departures on an M5Stack CoreS3, alternating every 10 seconds.

Each project has its own README with hardware, setup, and environment variables.

## Quick start

1. Copy `include/secrets.example.h` to `include/secrets.h` in the project you want to flash, and set your Wi-Fi SSID, password, and the LAN address of the Node server.
2. Copy `.env.example` to `.env` in that same project and fill in the API keys (never commit `.env` or `secrets.h`).
3. Install Node dependencies with `npm install`, start the server, then build and upload the firmware with [PlatformIO](https://platformio.org/).

## License

MIT. See [LICENSE](LICENSE).
