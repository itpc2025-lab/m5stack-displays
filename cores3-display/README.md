# CoreS3 display

A Node.js image server plus PlatformIO firmware for an [M5Stack CoreS3](https://docs.m5stack.com/en/core/CoreS3). The device alternates every 10 seconds between a clock and SNCF train departures for a stop you choose.

Departures come from the official SNCF (Navitia) API. The example configuration uses Paris Gare du Nord; change the environment variables to point at any other stop.

## Hardware

- M5Stack CoreS3
- A machine on the same LAN running Node.js 18+ (the image server, default port 18793)

## Server setup

```bash
cd cores3-display
npm install
cp .env.example .env
# edit .env — set SNCF_API_KEY and, if you want, another STOP_AREA_ID
node server-core2-method.js
```

To run as a service, copy `cores3-display.service` to `/etc/systemd/system/`, replace `YOUR_USERNAME` and the paths, then enable the unit.

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `SNCF_API_KEY` | Yes | SNCF / Navitia API key |
| `STOP_AREA_ID` | Yes | Navitia stop area id (example: `stop_area:SNCF:87271007` for Paris Gare du Nord) |
| `ORIGIN_STOP_NAME` | No | Stop name used when classifying a train as Direct / Semi-dir / Omnibus |
| `DESTINATION_STOP_NAME` | No | Destination name for that classification; leave empty to skip it |
| `DIRECTION_FILTER` | No | Comma-separated substrings; only matching directions are listed. Empty = all departures |
| `PORT` | No (default `18793`) | HTTP port |

You can look up stop area ids in the SNCF API (`/coverage/sncf/places?q=...`).

## Firmware setup

1. Copy `include/secrets.example.h` to `include/secrets.h`.
2. Set `WIFI_SSID`, `WIFI_PASSWORD`, `SERVER_HOST` (the LAN address of the Node server) and `SERVER_PORT`.
3. Build and upload with PlatformIO: `pio run -t upload`.

The firmware fetches `/cores3/horloge` and `/cores3/trains` as JPEGs and switches between them every 10 seconds.

## License

MIT, see the repository root.
