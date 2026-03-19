const socket = io();

// Create game
document.getElementById('createForm').addEventListener('submit', e => {
  e.preventDefault();
  const hostName = document.getElementById('hostName').value.trim();
  const startingBalance = parseInt(document.getElementById('startingBalance').value);
  const smallBlind = parseInt(document.getElementById('smallBlind').value);
  const bigBlind = parseInt(document.getElementById('bigBlind').value);

  if (!hostName) return showError('Please enter your name.');
  if (bigBlind <= smallBlind) return showError('Big blind must be greater than small blind.');
  if (startingBalance < 100) return showError('Starting balance must be at least $100.');

  socket.emit('create-session', { hostName, startingBalance, smallBlind, bigBlind });
});

// Join game
document.getElementById('joinForm').addEventListener('submit', e => {
  e.preventDefault();
  const playerName = document.getElementById('playerName').value.trim();
  const sessionCode = document.getElementById('sessionCode').value.trim().toUpperCase();

  if (!playerName) return showError('Please enter your name.');
  if (sessionCode.length !== 4) return showError('Session code must be 4 characters.');

  socket.emit('join-session', { code: sessionCode, playerName });
});

// Auto-uppercase session code input
document.getElementById('sessionCode').addEventListener('input', e => {
  e.target.value = e.target.value.toUpperCase();
});

socket.on('session-created', ({ code, session }) => {
  sessionStorage.setItem('pb_code', code);
  sessionStorage.setItem('pb_name', session.players[0].name);
  sessionStorage.setItem('pb_host', 'true');
  window.location.href = '/game.html';
});

socket.on('session-joined', ({ session }) => {
  sessionStorage.setItem('pb_code', session.code);
  sessionStorage.setItem('pb_name', document.getElementById('playerName').value.trim());
  sessionStorage.setItem('pb_host', 'false');
  window.location.href = '/game.html';
});

socket.on('join-error', ({ message }) => showError(message));
socket.on('error', ({ message }) => showError(message));

function showError(msg) {
  const el = document.getElementById('homeError');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(window._errTimer);
  window._errTimer = setTimeout(() => { el.style.display = 'none'; }, 4500);
}
