/* ========== STATE ========== */
let socket;
let session = null;
let myId = null;
let isHost = false;
let myCode = sessionStorage.getItem('pb_code');
let myName = sessionStorage.getItem('pb_name');
let toastTimer = null;

if (!myCode || !myName) {
  window.location.href = '/';
}

/* ========== CONNECT ========== */
socket = io();

socket.on('connect', () => {
  socket.emit('join-session', { code: myCode, playerName: myName });
});

socket.on('session-joined', ({ session: s, playerId, isHost: h }) => {
  myId = playerId;
  isHost = h;
  session = s;
  render();
});

socket.on('session-updated', ({ session: s }) => {
  session = s;
  render();
});

socket.on('game-started', ({ session: s }) => {
  session = s;
  render();
});

socket.on('game-updated', ({ session: s }) => {
  const hadWinner = session && session.phase !== 'round-end' && s.phase === 'round-end';
  session = s;
  if (hadWinner && s.lastWinner) showWinnerToast(s.lastWinner);
  render();
});

socket.on('game-ended', ({ settlement, players }) => {
  showSettlementModal(settlement, players);
});

socket.on('join-error', ({ message }) => {
  alert(message);
  window.location.href = '/';
});

socket.on('error', ({ message }) => {
  console.error('Server error:', message);
});

/* ========== RENDER ========== */
function render() {
  if (!session) return;

  document.getElementById('roomCode').textContent = session.code;
  document.getElementById('roundInfo').textContent =
    session.roundNumber > 0 ? `Round ${session.roundNumber}` : '';

  if (session.phase === 'waiting') {
    renderWaitingRoom();
  } else {
    renderGame();
  }
}

function renderWaitingRoom() {
  document.getElementById('waitingRoom').style.display = 'flex';
  document.getElementById('gameArea').style.display = 'none';

  document.getElementById('waitingCode').textContent = session.code;

  const list = document.getElementById('waitingPlayersList');
  list.innerHTML = session.players.map(p => `
    <div class="waiting-player-item">
      <div class="waiting-player-dot" style="${!p.connected ? 'background:var(--accent-red)' : ''}"></div>
      <span class="waiting-player-name">${escHtml(p.name)}</span>
      ${p.isHost ? '<span class="host-tag">HOST</span>' : ''}
    </div>
  `).join('');

  const startBtn = document.getElementById('btnStartGame');
  const waitMsg = document.getElementById('waitingForHost');

  if (isHost) {
    startBtn.style.display = 'flex';
    waitMsg.style.display = 'none';
    const count = session.players.filter(p => p.connected).length;
    if (count < 2) {
      startBtn.disabled = true;
      startBtn.textContent = `Waiting for players… (${count})`;
    } else {
      startBtn.disabled = false;
      startBtn.textContent = `Start Game — ${count} Players`;
    }
  } else {
    startBtn.style.display = 'none';
    waitMsg.style.display = 'block';
  }
}

function renderGame() {
  document.getElementById('waitingRoom').style.display = 'none';
  const gameArea = document.getElementById('gameArea');
  gameArea.style.display = 'flex';

  // Phase banner
  const phaseBanner = document.getElementById('phaseBanner');
  const phaseMap = {
    betting: '🎲 Betting in Progress',
    showdown: '🏆 Showdown — Host Declares Winner',
    'round-end': '✅ Round Complete',
    ended: '🎉 Game Over'
  };
  phaseBanner.textContent = phaseMap[session.phase] || session.phase;
  phaseBanner.className = `phase-banner ${session.phase}`;

  // Pot
  document.getElementById('potAmount').textContent = `$${fmt(session.pot)}`;
  document.getElementById('blindInfo').textContent =
    `Blinds: $${fmt(session.smallBlind)} / $${fmt(session.bigBlind)}`;

  renderPlayers();
  renderActionArea();
  renderHostControls();
}

function renderPlayers() {
  const grid = document.getElementById('playersGrid');
  grid.innerHTML = session.players.map((p, i) => {
    const isDealer = i === session.dealerIndex;
    const isSB = i === session.smallBlindIndex;
    const isBB = i === session.bigBlindIndex;
    const isActive = i === session.currentPlayerIndex && session.phase === 'betting';
    const isMe = p.id === myId;

    const badges = [];
    if (session.roundNumber > 0) {
      if (isDealer) badges.push('<span class="badge badge-dealer">D</span>');
      if (isSB) badges.push('<span class="badge badge-sb">SB</span>');
      if (isBB) badges.push('<span class="badge badge-bb">BB</span>');
    }
    if (isMe) badges.push('<span class="badge badge-me">YOU</span>');
    if (p.isHost) badges.push('<span class="badge badge-host">HOST</span>');
    if (p.folded) badges.push('<span class="badge badge-folded">FOLDED</span>');

    const classes = ['player-card'];
    if (isActive) classes.push('is-active');
    if (isMe) classes.push('is-me');
    if (p.folded) classes.push('is-folded');
    if (!p.connected) classes.push('is-disconnected');

    return `
      <div class="${classes.join(' ')}">
        <div class="player-badges-row">${badges.join('')}</div>
        <div class="player-name-text">${escHtml(p.name)}</div>
        <div class="player-balance-text">$${fmt(p.balance)}</div>
        ${p.currentBet > 0 ? `<div class="player-bet-text">Bet: $${fmt(p.currentBet)}</div>` : ''}
      </div>
    `;
  }).join('');
}

function renderActionArea() {
  const actionArea = document.getElementById('actionArea');
  const waitingMsg = document.getElementById('waitingMessage');

  if (session.phase !== 'betting') {
    actionArea.style.display = 'none';
    waitingMsg.style.display = 'none';
    return;
  }

  const me = session.players.find(p => p.id === myId);
  if (!me) {
    actionArea.style.display = 'none';
    waitingMsg.style.display = 'none';
    return;
  }

  if (me.folded) {
    actionArea.style.display = 'none';
    waitingMsg.style.display = 'block';
    document.getElementById('waitingText').textContent = 'You folded this round.';
    return;
  }

  const isMyTurn = session.players[session.currentPlayerIndex]?.id === myId;

  if (isMyTurn) {
    actionArea.style.display = 'block';
    waitingMsg.style.display = 'none';

    const callAmount = session.currentBet - me.currentBet;
    const canCheck = callAmount <= 0;

    document.getElementById('currentBetDisplay').textContent = `$${fmt(session.currentBet)}`;
    document.getElementById('myBetDisplay').textContent = `$${fmt(me.currentBet)}`;

    const callBtn = document.getElementById('btnCall');
    if (canCheck) {
      callBtn.textContent = 'Check';
      callBtn.onclick = () => doAction('check');
    } else {
      const actualCall = Math.min(callAmount, me.balance);
      callBtn.textContent = `Call $${fmt(actualCall)}`;
      callBtn.onclick = () => doAction('call');
    }

    // Disable raise if no chips left to raise
    document.getElementById('btnRaise').disabled = me.balance <= 0;
  } else {
    actionArea.style.display = 'none';
    waitingMsg.style.display = 'block';
    const cur = session.players[session.currentPlayerIndex];
    document.getElementById('waitingText').textContent =
      cur ? `Waiting for ${cur.name}…` : 'Waiting…';
  }
}

function renderHostControls() {
  const hc = document.getElementById('hostControls');
  if (!isHost) { hc.style.display = 'none'; return; }

  hc.style.display = 'flex';
  const ph = session.phase;
  document.getElementById('btnDeclareWinner').style.display = ph === 'showdown' ? 'flex' : 'none';
  document.getElementById('btnNextRound').style.display = ph === 'round-end' ? 'flex' : 'none';
  document.getElementById('btnEndGame').style.display =
    (ph !== 'waiting' && ph !== 'ended') ? 'flex' : 'none';
}

/* ========== ACTIONS ========== */
function startGame() {
  socket.emit('start-game', { code: myCode });
}

function doAction(action, amount) {
  socket.emit('player-action', { code: myCode, action, amount });
}

function showRaiseModal() {
  const me = session.players.find(p => p.id === myId);
  if (!me) return;

  const minRaise = session.currentBet + session.bigBlind;
  const maxRaise = me.balance + me.currentBet;

  if (maxRaise <= session.currentBet) return; // can't raise, all-in edge case

  document.getElementById('raiseMin').textContent = `Min: $${fmt(minRaise)}`;
  document.getElementById('raiseMax').textContent = `Max: $${fmt(maxRaise)}`;

  const slider = document.getElementById('raiseSlider');
  const input = document.getElementById('raiseAmount');
  slider.min = minRaise;
  slider.max = maxRaise;
  slider.value = minRaise;
  input.value = minRaise;
  input.min = minRaise;
  input.max = maxRaise;

  slider.oninput = () => { input.value = slider.value; };
  input.oninput = () => {
    let v = parseInt(input.value);
    if (!isNaN(v)) slider.value = Math.min(Math.max(v, minRaise), maxRaise);
  };

  document.getElementById('raiseModal').style.display = 'flex';
}

function submitRaise() {
  const amount = parseInt(document.getElementById('raiseAmount').value);
  if (isNaN(amount)) return;
  socket.emit('player-action', { code: myCode, action: 'raise', amount });
  closeModal('raiseModal');
}

function showWinnerModal() {
  if (!isHost || session.phase !== 'showdown') return;
  const activePlayers = session.players.filter(p => !p.folded && p.connected);

  document.getElementById('winnerPickList').innerHTML = activePlayers.map(p => `
    <div class="player-option" onclick="declareWinner('${p.id}')">
      <span class="p-name">${escHtml(p.name)}</span>
      <span class="p-chips">$${fmt(p.balance)}</span>
    </div>
  `).join('');

  document.getElementById('winnerModal').style.display = 'flex';
}

function declareWinner(winnerId) {
  socket.emit('declare-winner', { code: myCode, winnerId });
  closeModal('winnerModal');
}

function nextRound() {
  socket.emit('next-round', { code: myCode });
}

function endGame() {
  if (confirm('End the game and show the final settlement?')) {
    socket.emit('end-game', { code: myCode });
  }
}

function closeModal(id) {
  document.getElementById(id).style.display = 'none';
}

function handleOverlayClick(e, id) {
  if (e.target === e.currentTarget) closeModal(id);
}

/* ========== TOASTS & SETTLEMENT ========== */
function showWinnerToast(winner) {
  const toast = document.getElementById('winnerToast');
  document.getElementById('toastName').textContent = winner.name;
  document.getElementById('toastAmount').textContent = `won $${fmt(winner.amount)}!`;
  toast.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.style.display = 'none'; }, 3500);
}

function showSettlementModal(settlement, players) {
  // Final results
  document.getElementById('finalBalancesList').innerHTML = players.map(p => {
    const net = p.net !== undefined ? p.net : (p.balance - p.startingBalance);
    const cls = net > 0 ? 'positive' : net < 0 ? 'negative' : 'zero';
    const sign = net > 0 ? '+' : net < 0 ? '-' : '';
    return `
      <div class="player-final-row">
        <span class="final-name">${escHtml(p.name)}</span>
        <span class="final-net ${cls}">${sign}$${fmt(Math.abs(net))}</span>
      </div>
    `;
  }).join('');

  // Transactions
  const txList = document.getElementById('settlementList');
  if (!settlement || settlement.length === 0) {
    txList.innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:16px 0">Everyone broke even — nothing to settle!</p>';
  } else {
    txList.innerHTML = settlement.map(tx => `
      <div class="settlement-card">
        <span class="settlement-from">${escHtml(tx.from)}</span>
        <span class="settlement-arrow">→</span>
        <span class="settlement-to">${escHtml(tx.to)}</span>
        <span class="settlement-amount">$${fmt(tx.amount)}</span>
      </div>
    `).join('');
  }

  document.getElementById('settlementModal').style.display = 'flex';
}

/* ========== UTILS ========== */
function fmt(n) {
  return (n || 0).toLocaleString();
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
