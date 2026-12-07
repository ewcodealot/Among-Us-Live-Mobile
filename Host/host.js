const socket = io();

const hostForm = document.getElementById('hostForm');
const hostLobby = document.getElementById('hostLobby');
const displayCode = document.getElementById('displayCode');
const playerList = document.getElementById('playerList');
const emergencyMeetingButton = document.getElementById('hostEmergencyMeeting');
const completeSabotageButton = document.getElementById('hostCompleteSabotage');
const endGameButton = document.getElementById('hostEndGame');
let resultsContinueTimeout = null;
let gameResultCooldownTimer = null;
let gameAnalyticsBlob = null;
let gameAnalyticsFilename = '';
let timerState = null;
let timerServerOffsetMs = 0;
let timerDisplayInterval = null;
let currentMeetingPhase = 'none';
const { getPlayerTextColor, isValidPlayerColor } = window.PlayerColors;
const meetingAlarm = document.getElementById('meetingAlarm');

function playMeetingAlarm() {
    meetingAlarm.currentTime = 0;
    meetingAlarm.play().catch((error) => {
        console.warn('Could not play the meeting alarm.', error);
    });
}

function stopMeetingAlarm() {
    meetingAlarm.pause();
    meetingAlarm.currentTime = 0;
}

function applyPlayerColor(element, color) {
    if (!isValidPlayerColor(color)) return;

    element.classList.add('player-entry');
    element.style.backgroundColor = color;
    element.style.color = getPlayerTextColor(color);
}

function formatTimer(milliseconds) {
    const totalSeconds = Math.ceil(Math.max(0, milliseconds) / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function getTimerRemainingMs(timer) {
    if (!timer) return null;
    if (Number.isFinite(timer.endsAt)) {
        return Math.max(0, timer.endsAt - (Date.now() + timerServerOffsetMs));
    }
    return Number.isFinite(timer.remainingMs) ? Math.max(0, timer.remainingMs) : null;
}

function renderTimerState() {
    const timerList = document.getElementById('hostTimerList');
    const timerPanel = document.getElementById('hostTimerPanel');
    timerList.replaceChildren();
    const addTimer = (label, remainingMs, suffix = '') => {
        if (remainingMs === null) return;
        const item = document.createElement('li');
        item.textContent = `${label}: ${formatTimer(remainingMs)}${suffix}`;
        timerList.appendChild(item);
    };

    addTimer('Discussion', getTimerRemainingMs(timerState?.discussion));
    addTimer('Voting', getTimerRemainingMs(timerState?.voting));
    if (timerState?.game?.enabled) {
        addTimer(
            'Game timer',
            getTimerRemainingMs(timerState.game),
            timerState.game.paused ? ' (paused)' : ''
        );
    }
    if (timerState?.sabotage?.enabled && timerState.sabotage.title) {
        addTimer(
            `Impostors win (${timerState.sabotage.title})`,
            getTimerRemainingMs(timerState.sabotage)
        );
    }
    timerPanel.style.display = timerList.childElementCount > 0 ? 'block' : 'none';
}

socket.on('timers:state', (state) => {
    if (!state || typeof state !== 'object') return;
    timerState = state;
    timerServerOffsetMs = Number.isFinite(state.serverNow) ? state.serverNow - Date.now() : 0;
    if (!timerDisplayInterval) timerDisplayInterval = setInterval(renderTimerState, 1000);
    renderTimerState();
});

emergencyMeetingButton.addEventListener('click', () => {
    socket.emit('host:meeting_toggle', { roomCode: displayCode.textContent });
});

completeSabotageButton.addEventListener('click', () => {
    socket.emit('host:complete_sabotage', { roomCode: displayCode.textContent });
});

endGameButton.addEventListener('click', () => {
    socket.emit('host:end_game', { roomCode: displayCode.textContent });
});

hostForm.addEventListener('submit', (event) => {
    event.preventDefault();

    const roomCode = document.getElementById('gameCode').value.trim().toUpperCase();
    const fileInput = document.getElementById('gameFile').files[0];

    if (!roomCode) return;
    if (!fileInput) {
        socket.emit('host:create_game', { roomCode });
        return;
    }

    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const gameConfig = JSON.parse(e.target.result);

            socket.emit('host:create_game', { roomCode, config: gameConfig });
        } catch (err) {
            alert("Invalid JSON configuration file!");
        }
    };
    reader.onerror = () => alert('Could not read the configuration file.');
    reader.readAsText(fileInput);
});

socket.on('game_created_success', (data) => {
    hostForm.style.display = 'none';
    hostLobby.style.display = 'block';
    displayCode.textContent = data.roomCode;
});

socket.on('error_message', (message) => {
    alert(message);
});

function triggerStartGame() {
    socket.emit('host:start_game', { roomCode: displayCode.textContent });
    document.getElementById('hbutton').style.display = "none";
}

socket.on('update_player_list', (players) => {
    const activeGamePlayers = document.getElementById('activeGamePlayers');
    playerList.replaceChildren();
    activeGamePlayers.replaceChildren();

    players.forEach(p => {
        const li = document.createElement('li');
        li.textContent = p.name;
        li.style.fontSize = '1.2rem';
        applyPlayerColor(li, p.color);
        playerList.appendChild(li);
        activeGamePlayers.appendChild(li.cloneNode(true));
    });
});

socket.on('game:update', (update) => {
    if (!update || typeof update.message !== 'string') return;

    const listItem = document.createElement('li');
    const timestamp = document.createElement('time');
    const now = new Date();
    timestamp.dateTime = now.toISOString();
    timestamp.textContent = now.toLocaleTimeString();
    listItem.append(timestamp, document.createTextNode(` ${update.message}`));

    const updateList = document.getElementById('updateList');
    updateList.appendChild(listItem);
    const gameUpdates = document.getElementById('gameUpdates');
    gameUpdates.scrollTop = gameUpdates.scrollHeight;
});

socket.on('host:started_game', (data) => {
    hostLobby.style.display = 'none';
    hostForm.style.display = 'none';
    document.getElementById('activeGameView').style.display = 'block';
    document.getElementById('activeGameRoomCode').textContent = `Room Code: ${data.roomCode}`;
});

socket.on('meeting:state', ({ phase, active }) => {
    clearTimeout(resultsContinueTimeout);
    resultsContinueTimeout = null;
    const currentPhase = phase || (active ? 'called' : 'none');
    if (active && currentPhase === 'called' && currentMeetingPhase !== 'called') {
        playMeetingAlarm();
    } else if (!active || currentPhase !== 'called') {
        stopMeetingAlarm();
    }
    currentMeetingPhase = currentPhase;
    const buttonLabels = {
        called: 'Start Discussion',
        discussion: 'End Discussion (Start Voting)',
        voting: 'End Voting',
        results: 'Continue Past Results'
    };
    emergencyMeetingButton.textContent = buttonLabels[currentPhase] || 'Emergency Meeting';
    emergencyMeetingButton.disabled = currentPhase === 'results';
});

socket.on('voting:results', (results) => {
    if (!Array.isArray(results?.players)) return;
    const revealCount = results.players.length + 1;
    const interval = Number.isFinite(results.revealIntervalMs) ? results.revealIntervalMs : 2000;
    const elapsed = Number.isFinite(results.revealElapsedMs) ? results.revealElapsedMs : 0;
    const delay = Math.max(0, (revealCount - 1) * interval - elapsed);
    resultsContinueTimeout = setTimeout(() => {
        emergencyMeetingButton.disabled = false;
        resultsContinueTimeout = null;
    }, delay);
});

socket.on('sabotage:state', ({ active }) => {
    completeSabotageButton.disabled = !active;
});

socket.on('game:ended', ({ title, message } = {}) => {
    clearTimeout(resultsContinueTimeout);
    clearInterval(gameResultCooldownTimer);
    clearInterval(timerDisplayInterval);
    resultsContinueTimeout = null;
    timerDisplayInterval = null;
    timerState = null;
    renderTimerState();
    emergencyMeetingButton.disabled = true;
    completeSabotageButton.disabled = true;

    document.getElementById('gameResultTitle').textContent = title || 'Game Over';
    document.getElementById('gameResultMessage').textContent = message || 'The game has ended.';
    const continueButton = document.getElementById('confirmGameResult');
    let secondsRemaining = 10;
    continueButton.disabled = true;
    continueButton.textContent = `Continue (${secondsRemaining})`;
    gameResultCooldownTimer = setInterval(() => {
        secondsRemaining--;
        if (secondsRemaining <= 0) {
            clearInterval(gameResultCooldownTimer);
            gameResultCooldownTimer = null;
            continueButton.disabled = false;
            continueButton.textContent = 'Continue';
            return;
        }
        continueButton.textContent = `Continue (${secondsRemaining})`;
    }, 1000);
    const popup = document.getElementById('gameResultPopup');
    popup.style.display = 'flex';
    popup.setAttribute('aria-hidden', 'false');
});

document.getElementById('confirmGameResult').addEventListener('click', () => {
    const continueButton = document.getElementById('confirmGameResult');
    if (continueButton.disabled) return;

    continueButton.disabled = true;
    socket.timeout(5000).emit(
        'host:close_game',
        { roomCode: displayCode.textContent },
        (error, result = {}) => {
            if (error || result.success !== true) {
                continueButton.disabled = false;
                alert(error ? 'Could not reach the server to close the game.' : result.message);
                return;
            }

            const popup = document.getElementById('gameResultPopup');
            popup.style.display = 'none';
            popup.setAttribute('aria-hidden', 'true');
            window.location.reload();
        }
    );
});

function downloadGameAnalytics() {
    if (!gameAnalyticsBlob) return;

    const downloadLink = document.createElement('a');
    downloadLink.href = URL.createObjectURL(gameAnalyticsBlob);
    downloadLink.download = gameAnalyticsFilename;
    document.body.appendChild(downloadLink);
    downloadLink.click();
    downloadLink.remove();
    setTimeout(() => URL.revokeObjectURL(downloadLink.href), 1000);
}

document.getElementById('downloadGameAnalytics').addEventListener('click', downloadGameAnalytics);

socket.on('host:game_analytics', (analytics) => {
    if (!analytics || typeof analytics !== 'object') return;

    const clean = (value) => String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim();
    const durationSeconds = Number(analytics.durationMs) / 1000;
    const lines = [
        'Among Us Live - Game Analytics',
        `Room: ${clean(analytics.roomCode)}`,
        `Started: ${clean(analytics.startedAt)}`,
        `Ended: ${clean(analytics.endedAt)}`,
        `Duration: ${durationSeconds.toFixed(1)} seconds`,
        `Winner: ${clean(analytics.winner)} (${clean(analytics.endReason)})`,
        `Players in game: ${clean(analytics.playerCount)}`,
        `Total votes cast: ${clean(analytics.totalVotes)}`,
        '',
        `Players (${Array.isArray(analytics.players) ? analytics.players.length : 0}):`
    ];

    (Array.isArray(analytics.players) ? analytics.players : []).forEach((player, index) => {
        lines.push(
            `${index + 1}. ${clean(player.name)} | Role: ${clean(player.role)} | ` +
            `Connected: ${player.connected ? 'Yes' : 'No'} | Dead: ${player.dead ? 'Yes' : 'No'} | ` +
            `Voted out: ${player.votedOut ? 'Yes' : 'No'} | Tasks: ${clean(player.tasksCompleted)}/${clean(player.taskCount)}`
        );
    });

    const voteHistory = Array.isArray(analytics.voteHistory) ? analytics.voteHistory : [];
    lines.push('', `Voting history (${voteHistory.length} meetings):`);
    voteHistory.forEach((meeting) => {
        lines.push(`Meeting ${clean(meeting.meeting)} - ${clean(meeting.recordedAt)}`);
        const votes = Array.isArray(meeting.votes) ? meeting.votes : [];
        votes.forEach((vote) => lines.push(`  ${clean(vote.voter)} voted for ${clean(vote.target)}`));
        const tally = Array.isArray(meeting.tally) ? meeting.tally : [];
        tally.forEach((entry) => lines.push(`  ${clean(entry.name)}: ${clean(entry.votes)} vote(s)`));
        lines.push(`  Skip votes: ${clean(meeting.skipVotes)}`);
        lines.push(`  Tied: ${meeting.tied ? 'Yes' : 'No'}`);
        lines.push(`  Eliminated: ${clean(meeting.eliminated || 'Nobody')}`);
    });

    const killHistory = Array.isArray(analytics.killHistory) ? analytics.killHistory : [];
    lines.push('', `Kills (${killHistory.length}):`);
    killHistory.forEach((kill) =>
        lines.push(`  ${clean(kill.timestamp)} - ${clean(kill.impostor)} killed ${clean(kill.target)}`)
    );

    const activityLog = Array.isArray(analytics.activityLog) ? analytics.activityLog : [];
    lines.push('', 'Activity log:');
    activityLog.forEach((entry) =>
        lines.push(`  ${clean(entry.timestamp)} - ${clean(entry.message)}`)
    );

    gameAnalyticsBlob = new Blob([lines.join('\r\n')], { type: 'text/plain;charset=utf-8' });
    const fileRoomCode = clean(analytics.roomCode).replace(/[^a-z0-9_-]/gi, '_');
    gameAnalyticsFilename = `among-us-live-${fileRoomCode}-analytics.txt`;
    document.getElementById('downloadGameAnalytics').disabled = false;
});

//Collapsibles
var col = document.getElementsByClassName("collapsibleButton");

for (var i = 0; i < col.length; i++) {
  col[i].addEventListener("click", function() {
    this.classList.toggle("active");
    var content = this.nextElementSibling;
    if (content.style.maxHeight){
      content.style.maxHeight = null;
    } else {
      content.style.maxHeight = content.scrollHeight + "px";
    }
  });
}