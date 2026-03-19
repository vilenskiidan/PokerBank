# PokerBank 🃏

Real-time poker chip tracking and banking app. Host a game, track chips, rotate blinds automatically, and settle up at the end with a single tap.

## Features

- **Session codes** — host creates a game, players join with a 4-character code
- **Auto blind rotation** — dealer, small blind, and big blind move each round
- **Real-time betting** — fold, check, call, raise with a live sync across all players
- **Winner declaration** — host picks the winner; pot transfers instantly
- **Settlement calculator** — at game end, shows exactly who pays who and how much

## Stack

- Node.js + Express
- Socket.io (real-time)
- Vanilla HTML/CSS/JS frontend

## Run Locally

```bash
npm install
npm start
```

App runs on `http://localhost:3000`

## Deploy

Hosted on Render. Push to `master` to auto-deploy.
