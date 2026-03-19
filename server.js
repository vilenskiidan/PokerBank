const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const sessions = {};

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (sessions[code]);
  return code;
}

function sanitizeSession(session) {
  return {
    code: session.code,
    hostId: session.hostId,
    phase: session.phase,
    roundNumber: session.roundNumber,
    pot: session.pot,
    currentBet: session.currentBet,
    smallBlind: session.smallBlind,
    bigBlind: session.bigBlind,
    dealerIndex: session.dealerIndex,
    smallBlindIndex: session.smallBlindIndex,
    bigBlindIndex: session.bigBlindIndex,
    currentPlayerIndex: session.currentPlayerIndex,
    bettingComplete: session.bettingComplete,
    lastWinner: session.lastWinner,
    players: session.players.map(p => ({
      id: p.id,
      name: p.name,
      balance: p.balance,
      startingBalance: p.startingBalance,
      currentBet: p.currentBet,
      folded: p.folded,
      connected: p.connected,
      isHost: p.isHost,
      hasActed: p.hasActed
    }))
  };
}

function startNewRound(session) {
  session.roundNumber++;

  // Rotate dealer (skip disconnected)
  if (session.roundNumber > 1) {
    let next = (session.dealerIndex + 1) % session.players.length;
    let tries = 0;
    while (!session.players[next].connected && tries < session.players.length) {
      next = (next + 1) % session.players.length;
      tries++;
    }
    session.dealerIndex = next;
  }

  const n = session.players.length;
  const sbIdx = (session.dealerIndex + 1) % n;
  const bbIdx = (session.dealerIndex + 2) % n;

  session.smallBlindIndex = sbIdx;
  session.bigBlindIndex = bbIdx;
  session.pot = 0;
  session.phase = 'betting';
  session.bettingComplete = false;
  session.lastWinner = null;
  session.currentBet = session.bigBlind;

  // Reset all players
  session.players.forEach(p => {
    p.folded = false;
    p.currentBet = 0;
    p.hasActed = false;
  });

  // Post small blind
  const sb = session.players[sbIdx];
  const sbAmt = Math.min(session.smallBlind, sb.balance);
  sb.balance -= sbAmt;
  sb.currentBet = sbAmt;
  session.pot += sbAmt;

  // Post big blind
  const bb = session.players[bbIdx];
  const bbAmt = Math.min(session.bigBlind, bb.balance);
  bb.balance -= bbAmt;
  bb.currentBet = bbAmt;
  session.pot += bbAmt;

  // First to act = UTG (after BB)
  let firstToAct = (bbIdx + 1) % n;
  let tries = 0;
  while (!session.players[firstToAct].connected && tries < n) {
    firstToAct = (firstToAct + 1) % n;
    tries++;
  }
  session.currentPlayerIndex = firstToAct;
}

function checkBettingComplete(session) {
  const active = session.players.filter(p => !p.folded && p.connected);
  if (active.length <= 1) return true;
  return active.every(p => p.hasActed && (p.currentBet === session.currentBet || p.balance === 0));
}

function getNextActivePlayer(session, fromIdx) {
  const n = session.players.length;
  let next = (fromIdx + 1) % n;
  let tries = 0;
  while (tries < n) {
    const p = session.players[next];
    if (!p.folded && p.connected) return next;
    next = (next + 1) % n;
    tries++;
  }
  return -1;
}

function calculateSettlement(players) {
  const debtors = [];
  const creditors = [];
  players.forEach(p => {
    const net = p.balance - p.startingBalance;
    if (net < 0) debtors.push({ name: p.name, amount: -net });
    else if (net > 0) creditors.push({ name: p.name, amount: net });
  });

  const txns = [];
  let di = 0, ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const amt = Math.min(debtors[di].amount, creditors[ci].amount);
    if (amt > 0) txns.push({ from: debtors[di].name, to: creditors[ci].name, amount: amt });
    debtors[di].amount -= amt;
    creditors[ci].amount -= amt;
    if (debtors[di].amount === 0) di++;
    if (creditors[ci].amount === 0) ci++;
  }
  return txns;
}

io.on('connection', (socket) => {

  socket.on('create-session', ({ hostName, startingBalance, smallBlind, bigBlind }) => {
    const code = generateCode();
    const host = {
      id: socket.id,
      name: hostName.trim(),
      balance: parseInt(startingBalance),
      startingBalance: parseInt(startingBalance),
      currentBet: 0,
      folded: false,
      hasActed: false,
      connected: true,
      isHost: true
    };
    sessions[code] = {
      code, hostId: socket.id, players: [host],
      pot: 0, dealerIndex: 0,
      smallBlindIndex: -1, bigBlindIndex: -1, currentPlayerIndex: -1,
      phase: 'waiting', roundNumber: 0,
      smallBlind: parseInt(smallBlind), bigBlind: parseInt(bigBlind),
      currentBet: 0, bettingComplete: false, lastWinner: null
    };
    socket.join(code);
    socket.sessionCode = code;
    socket.emit('session-created', { code, session: sanitizeSession(sessions[code]) });
  });

  socket.on('join-session', ({ code, playerName }) => {
    code = (code || '').toUpperCase().trim();
    const session = sessions[code];
    if (!session) return socket.emit('join-error', { message: 'Session not found. Check your code.' });

    // Rejoin existing player by name
    const existing = session.players.find(p => p.name.toLowerCase() === playerName.trim().toLowerCase());
    if (existing) {
      existing.id = socket.id;
      existing.connected = true;
      if (existing.isHost) session.hostId = socket.id;
      socket.join(code);
      socket.sessionCode = code;
      socket.emit('session-joined', { session: sanitizeSession(session), playerId: socket.id, isHost: existing.isHost });
      socket.to(code).emit('session-updated', { session: sanitizeSession(session) });
      return;
    }

    if (session.phase !== 'waiting') return socket.emit('join-error', { message: 'Game already in progress.' });

    const player = {
      id: socket.id,
      name: playerName.trim(),
      balance: session.players[0].startingBalance,
      startingBalance: session.players[0].startingBalance,
      currentBet: 0, folded: false, hasActed: false, connected: true, isHost: false
    };
    session.players.push(player);
    socket.join(code);
    socket.sessionCode = code;
    socket.emit('session-joined', { session: sanitizeSession(session), playerId: socket.id, isHost: false });
    socket.to(code).emit('session-updated', { session: sanitizeSession(session) });
  });

  socket.on('start-game', ({ code }) => {
    const session = sessions[code];
    if (!session || session.hostId !== socket.id) return;
    if (session.players.length < 2) return socket.emit('error', { message: 'Need at least 2 players.' });
    startNewRound(session);
    io.to(code).emit('game-started', { session: sanitizeSession(session) });
  });

  socket.on('player-action', ({ code, action, amount }) => {
    const session = sessions[code];
    if (!session || session.phase !== 'betting') return;
    const playerIdx = session.players.findIndex(p => p.id === socket.id);
    if (playerIdx !== session.currentPlayerIndex) return;
    const player = session.players[playerIdx];

    switch (action) {
      case 'fold':
        player.folded = true;
        player.hasActed = true;
        break;

      case 'check':
        if (player.currentBet < session.currentBet) return;
        player.hasActed = true;
        break;

      case 'call': {
        const toCall = Math.min(session.currentBet - player.currentBet, player.balance);
        player.balance -= toCall;
        player.currentBet += toCall;
        session.pot += toCall;
        player.hasActed = true;
        break;
      }

      case 'raise': {
        const raiseTotal = parseInt(amount);
        if (isNaN(raiseTotal) || raiseTotal <= session.currentBet) return;
        const toAdd = Math.min(raiseTotal - player.currentBet, player.balance);
        player.balance -= toAdd;
        player.currentBet += toAdd;
        session.pot += toAdd;
        session.currentBet = player.currentBet;
        player.hasActed = true;
        // Others need to act again
        session.players.forEach((p, i) => {
          if (i !== playerIdx && !p.folded && p.connected) p.hasActed = false;
        });
        break;
      }

      default:
        return;
    }

    const activePlayers = session.players.filter(p => !p.folded && p.connected);
    if (activePlayers.length === 1) {
      session.phase = 'showdown';
      session.bettingComplete = true;
    } else if (checkBettingComplete(session)) {
      session.phase = 'showdown';
      session.bettingComplete = true;
    } else {
      session.currentPlayerIndex = getNextActivePlayer(session, playerIdx);
    }

    io.to(code).emit('game-updated', { session: sanitizeSession(session) });
  });

  socket.on('declare-winner', ({ code, winnerId }) => {
    const session = sessions[code];
    if (!session || session.hostId !== socket.id || session.phase !== 'showdown') return;
    const winner = session.players.find(p => p.id === winnerId);
    if (!winner) return;
    winner.balance += session.pot;
    session.lastWinner = { id: winner.id, name: winner.name, amount: session.pot };
    session.pot = 0;
    session.phase = 'round-end';
    io.to(code).emit('game-updated', { session: sanitizeSession(session) });
  });

  socket.on('next-round', ({ code }) => {
    const session = sessions[code];
    if (!session || session.hostId !== socket.id || session.phase !== 'round-end') return;
    startNewRound(session);
    io.to(code).emit('game-updated', { session: sanitizeSession(session) });
  });

  socket.on('end-game', ({ code }) => {
    const session = sessions[code];
    if (!session || session.hostId !== socket.id) return;
    session.phase = 'ended';
    const settlement = calculateSettlement(session.players);
    io.to(code).emit('game-ended', {
      settlement,
      players: session.players.map(p => ({
        name: p.name, balance: p.balance,
        startingBalance: p.startingBalance,
        net: p.balance - p.startingBalance
      }))
    });
  });

  socket.on('disconnect', () => {
    if (socket.sessionCode) {
      const session = sessions[socket.sessionCode];
      if (session) {
        const p = session.players.find(p => p.id === socket.id);
        if (p) p.connected = false;
        io.to(socket.sessionCode).emit('session-updated', { session: sanitizeSession(session) });
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`PokerBank running on port ${PORT}`));
