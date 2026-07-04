// matchesManager.js
import { db } from "./firebase.js";
import { 
  collection, 
  onSnapshot, 
  doc, 
  query, 
  where, 
  runTransaction, 
  updateDoc,
  deleteDoc,
  serverTimestamp 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import { allUsersData } from "./users.js";
import { toggleScreenLoader } from "./utils.js";

// Module State Directory
let managerMatches = [];
let activeMatchId = null;
let activeMatchMode = 'Solo'; 
let joinedRequestsData = []; 
let joinedPlayersUnsubscribe = null;
let matchTournamentsUnsubscribe = null;

let activeMatchPerKillPrize = 0;
let activeMatchEntryFee = 0;
let activeMatchTitle = '';

// Pagination state variables
export let matchCurrentPage = 1;
export let matchItemsPerPage = 5;

// Subscribe to real-time tournaments collection
function initMatchTournaments() {
  matchTournamentsUnsubscribe = onSnapshot(collection(db, "tournaments"), (snap) => {
    managerMatches = [];
    snap.forEach(d => {
      const t = d.data();
      t.id = d.id;
      managerMatches.push(t);
    });
    
    renderMatchCards();
    
    // Sync deep-dive card values in real-time if selected
    if (activeMatchId) {
      const updatedMatch = managerMatches.find(m => m.id === activeMatchId);
      if (updatedMatch) {
        renderActiveMatchDetails(updatedMatch);
      }
    }
  });
}

// Render available tournaments in grid row
function renderMatchCards() {
  const grid = document.getElementById('match-cards-grid');
  if (!grid) return;
  
  // Filter active match types according to selected submenu tab
  const filtered = managerMatches.filter(t => (t.mode || 'Solo').toLowerCase() === activeMatchMode.toLowerCase());
  
  grid.innerHTML = '';
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full py-10 text-center glass-admin border border-white/5 rounded-2xl">
        <i class="fa-solid fa-folder-open text-2xl mb-2 opacity-30 text-gray-400"></i>
        <p class="text-xs font-bold uppercase tracking-widest text-gray-500">No ${activeMatchMode} Matches Available</p>
      </div>`;
    return;
  }
  
  filtered.forEach(t => {
    const slotsUsed = t.joinedCount || 0;
    const slotsTotal = t.totalSlots || 100;
    const slotsPct = Math.min(100, Math.round((slotsUsed / slotsTotal) * 100));
    
    const activeBorder = activeMatchId === t.id ? 'border-admin-neon shadow-[0_0_15px_rgba(176,38,255,0.2)]' : 'border-white/5 hover:border-admin-neon/30';
    
    const statusBadge = t.status === 'live' ? 'status-live' :
                        t.status === 'active' ? 'status-active' :
                        t.status === 'completed' ? 'status-completed' : 'status-hidden';
                        
    const statusLabel = t.status === 'live' ? 'Live' :
                        t.status === 'active' ? 'Upcoming' :
                        t.status === 'completed' ? 'Completed' : 'Hidden';
                        
    const card = document.createElement('div');
    card.className = `glass-admin p-4 rounded-2xl border transition-all cursor-pointer ${activeBorder}`;
    card.onclick = () => window.selectMatch(t.id);
    
    card.innerHTML = `
      <div class="flex justify-between items-start mb-2">
        <span class="text-[9px] text-gray-500 font-bold uppercase tracking-wider">${t.game || 'Game'}</span>
        <span class="card-status-badge ${statusBadge} text-[8px] px-2 py-0.5">${statusLabel}</span>
      </div>
      <h5 class="font-rajdhani font-bold text-white text-sm truncate uppercase tracking-wide" title="${t.title}">${t.title}</h5>
      <div class="grid grid-cols-2 gap-2 mt-3 text-[10px] text-gray-400">
        <div><i class="fa-solid fa-map-location-dot text-gray-600 mr-1"></i> ${t.map || 'Erangel'}</div>
        <div class="text-right text-admin-accent font-bold">₹${t.entryFee || 0} Entry</div>
        <div><i class="fa-solid fa-skull text-gray-600 mr-1"></i> ₹${t.perKill || 0}/Kill</div>
        <div class="text-right text-emerald-400 font-bold">₹${t.prizePool || 0} Pool</div>
      </div>
      <div class="mt-3">
        <div class="flex justify-between text-[9px] text-gray-500 mb-1">
          <span>Slots: ${slotsUsed}/${slotsTotal}</span>
          <span>${slotsPct}%</span>
        </div>
        <div class="h-1 bg-white/5 rounded-full overflow-hidden">
          <div class="h-full bg-admin-neon" style="width: ${slotsPct}%"></div>
        </div>
      </div>
      <div class="mt-2 text-[9px] text-gray-500 text-center border-t border-white/5 pt-2">
        <i class="fa-regular fa-clock mr-1"></i> ${t.date || 'TBD'} | ${t.time || '--:--'}
      </div>
    `;
    grid.appendChild(card);
  });
}

// Global hook to transition manager modes (Solo / Duo / Squad)
window.setMatchManagerMode = function(mode) {
  activeMatchMode = mode;
  matchCurrentPage = 1;
  
  const badge = document.getElementById('match-active-mode-badge');
  if (badge) badge.innerText = mode;
  
  // Close active match view upon subnavigation transitions
  activeMatchId = null;
  document.getElementById('selected-match-control-center').classList.add('hidden');
  
  if (joinedPlayersUnsubscribe) {
     joinedPlayersUnsubscribe();
     joinedPlayersUnsubscribe = null;
  }
  
  renderMatchCards();
};

// Global hook to select a match card and bootstrap operations
window.selectMatch = function(matchId) {
  activeMatchId = matchId;
  matchCurrentPage = 1;
  
  renderMatchCards();
  
  if (joinedPlayersUnsubscribe) {
    joinedPlayersUnsubscribe();
    joinedPlayersUnsubscribe = null;
  }
  
  const activeMatch = managerMatches.find(t => t.id === matchId);
  if (!activeMatch) return;
  
  activeMatchPerKillPrize = Number(activeMatch.perKill) || 0;
  activeMatchEntryFee = Number(activeMatch.entryFee) || 0;
  activeMatchTitle = activeMatch.title || 'Tournament';

  renderActiveMatchDetails(activeMatch);
  
  // Populate live credentials editing block values
  const liveRoomIdInput = document.getElementById('live-room-id');
  const liveRoomPassInput = document.getElementById('live-room-pass');
  const liveRoomStatusSelect = document.getElementById('live-room-status');
  if (liveRoomIdInput) liveRoomIdInput.value = activeMatch.roomId || '';
  if (liveRoomPassInput) liveRoomPassInput.value = activeMatch.roomPass || '';
  if (liveRoomStatusSelect) liveRoomStatusSelect.value = activeMatch.roomStatus || 'hidden';

  // Load prize distribution values
  const winner1stPrizeInput = document.getElementById('winner-1st-prize');
  const winner2ndPrizeInput = document.getElementById('winner-2nd-prize');
  const winner3rdPrizeInput = document.getElementById('winner-3rd-prize');
  if (winner1stPrizeInput) winner1stPrizeInput.value = activeMatch.prize1 || '';
  if (winner2ndPrizeInput) winner2ndPrizeInput.value = activeMatch.prize2 || '';
  if (winner3rdPrizeInput) winner3rdPrizeInput.value = activeMatch.prize3 || '';
  
  // Real-time matchParticipants query setup
  const q = query(
    collection(db, "matchParticipants"),
    where("tournamentId", "==", matchId)
  );
  
  joinedPlayersUnsubscribe = onSnapshot(q, (snap) => {
    joinedRequestsData = [];
    snap.forEach(docSnap => {
      const r = docSnap.data();
      r.id = docSnap.id;
      joinedRequestsData.push(r);
    });
    
    populateWinnerDropdowns(activeMatch);
    window.filterMatchPlayers();
  }, (err) => {
    console.error("Match matchParticipants listener connection failed:", err);
  });
  
  document.getElementById('selected-match-control-center').classList.remove('hidden');
};

// Render match variables to stats bar
function renderActiveMatchDetails(match) {
  const titleEl = document.getElementById('selected-match-title');
  const statusEl = document.getElementById('selected-match-status');
  const scheduleEl = document.getElementById('selected-match-schedule');
  const mapEl = document.getElementById('stat-match-map');
  const perKillEl = document.getElementById('stat-match-per-kill');
  const prizePoolEl = document.getElementById('stat-match-prize-pool');
  
  if (titleEl) titleEl.innerText = match.title;
  
  if (statusEl) {
    statusEl.innerText = match.status;
    statusEl.className = `card-status-badge status-${match.status}`;
  }
  
  if (scheduleEl) scheduleEl.innerText = `${match.date || 'TBD'} | ${match.time || '--:--'}`;
  if (mapEl) mapEl.innerText = match.map || '--';
  if (perKillEl) perKillEl.innerText = `₹${match.perKill || 0}`;
  if (prizePoolEl) prizePoolEl.innerText = `₹${(match.prizePool || 0).toLocaleString('en-IN')}`;
}

// Populate the Winner dropdown selector fields
function populateWinnerDropdowns(match) {
  const positions = ['1st', '2nd', '3rd'];
  positions.forEach(pos => {
    const dropdown = document.getElementById(`winner-${pos}-select`);
    if (!dropdown) return;
    
    // Clear options but preserve default placeholder
    dropdown.innerHTML = '<option value="">-- Choose Player --</option>';
    
    joinedRequestsData.forEach(req => {
      const userDoc = allUsersData.find(u => u.uid === req.userId);
      const playerName = userDoc?.username || req.userName || 'Player';
      const inGameName = req.gameName || req.inGameName || req.ign || req.bgmiName || 'N/A';
      
      const opt = document.createElement('option');
      opt.value = req.userId;
      opt.innerText = `${playerName} (${inGameName})`;
      dropdown.appendChild(opt);
    });

    // Re-apply values if previously selected or loaded from database properties
    if (pos === '1st' && match.winnerUid) {
      dropdown.value = match.winnerUid;
    } else if (pos === '2nd' && match.winner2ndUid) {
      dropdown.value = match.winner2ndUid;
    } else if (pos === '3rd' && match.winner3rdUid) {
      dropdown.value = match.winner3rdUid;
    }
  });
}

// Compute player list under filters & search logic
function getFilteredJoinedRequests() {
  const searchInput = document.getElementById('match-player-search');
  const filterSelect = document.getElementById('match-player-filter');
  const sortSelect = document.getElementById('match-player-sort');
  
  const q = searchInput ? searchInput.value.toLowerCase().trim() : '';
  const filter = filterSelect ? filterSelect.value : 'all';
  const sort = sortSelect ? sortSelect.value : 'newest';
  
  let filtered = [...joinedRequestsData];
  
  filtered = filtered.filter(req => {
    const userDoc = allUsersData.find(u => u.uid === req.userId);
    
    const playerNameVal = userDoc?.username || req.userName || '';
    const gameNameVal = req.gameName || req.inGameName || req.ign || req.bgmiName || '';
    const gameUidVal = req.bgmiUid || req.gameUid || req.inGameUid || '';
    
    const matchSearch = 
      (userDoc?.username || '').toLowerCase().includes(q) ||
      playerNameVal.toLowerCase().includes(q) ||
      gameNameVal.toLowerCase().includes(q) ||
      gameUidVal.toLowerCase().includes(q) ||
      (req.userId || '').toLowerCase().includes(q);
      
    if (!matchSearch) return false;
    
    if (filter === 'online') {
      return userDoc?.status === 'online' || userDoc?.online === true;
    } else if (filter === 'offline') {
      return userDoc?.status !== 'online' && userDoc?.online !== true;
    } else if (filter === 'premium') {
      return userDoc?.premium === true;
    } else if (filter === 'verified') {
      return userDoc?.verified === true;
    }
    
    return true;
  });
  
  if (sort === 'oldest') {
    filtered.sort((a, b) => {
      const tA = a.timestamp?.seconds || 0;
      const tB = b.timestamp?.seconds || 0;
      return tA - tB;
    });
  } else {
    filtered.sort((a, b) => {
      const tA = a.timestamp?.seconds || 0;
      const tB = b.timestamp?.seconds || 0;
      return tB - tA;
    });
  }
  
  return filtered;
}

// Filter dynamic DOM rendering for list with split columns and custom pagination
window.filterMatchPlayers = function() {
  const displayedAll = getFilteredJoinedRequests();
  
  const tbody = document.getElementById('match-players-table-body');
  if (!tbody) return;
  tbody.innerHTML = '';
  
  if (displayedAll.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="9" class="p-8 text-center text-gray-500 font-bold uppercase tracking-widest text-[10px]">
          No matching joined players found.
        </td>
      </tr>`;
    calculateMatchStats();
    return;
  }
  
  // Apply pagination offsets
  const totalPages = Math.ceil(displayedAll.length / matchItemsPerPage) || 1;
  if (matchCurrentPage > totalPages) {
    matchCurrentPage = totalPages;
  }
  
  renderMatchPaginationControls(displayedAll.length);
  
  const startIndex = (matchCurrentPage - 1) * matchItemsPerPage;
  const endIndex = startIndex + matchItemsPerPage;
  const displayedPage = displayedAll.slice(startIndex, endIndex);
  
  displayedPage.forEach((req, idx) => {
    const userDoc = allUsersData.find(u => u.uid === req.userId);
    
    // PLAYER NAME - First try users collection username, fallback to userName from matchParticipants
    const playerName = userDoc?.username || req.userName || 'Player';
    
    // IN-GAME NAME - Fallback order: gameName, inGameName, ign, bgmiName
    const inGameName = req.gameName || req.inGameName || req.ign || req.bgmiName || 'N/A';
    
    // BGMI UID - Read bgmiUid correctly
    const bgmiUid = req.bgmiUid || req.gameUid || req.inGameUid || 'N/A';
    
    // PROFILE IMAGE - Use profileImage from users, then profilePhoto from matchParticipants, then standard avatar
    const photo = userDoc?.profileImage || userDoc?.photoURL || req.profilePhoto || `https://api.dicebear.com/7.x/avataaars/svg?seed=${req.userId}`;
    
    const isOnline = userDoc?.status === 'online' || userDoc?.online === true;
    const isVerified = userDoc?.verified === true;
    const isPremium = userDoc?.premium === true;
    const walletBalance = Number(userDoc?.walletBalance || userDoc?.wallet || 0);
    
    const kills = req.kills !== undefined ? Number(req.kills) : 0;
    const totalReward = req.rewardAmount !== undefined ? Number(req.rewardAmount) : (kills * activeMatchPerKillPrize);
    
    const isCredited = req.rewardPaid === true;
    
    const tr = document.createElement('tr');
    tr.className = "border-b border-white/5 hover:bg-white/5 font-medium";
    
    tr.innerHTML = `
      <td class="p-3 text-center text-gray-500 font-mono text-[10px]">${startIndex + idx + 1}</td>
      <td class="p-3">
        <div class="flex items-center gap-2.5">
          <div class="relative flex-shrink-0">
            <img src="${photo}" class="w-8 h-8 rounded-full bg-black border border-white/10 object-cover">
            <span class="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border border-black ${isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-gray-500'}"></span>
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-1">
              <span class="text-xs font-bold text-white">${playerName}</span>
              ${isVerified ? '<i class="fa-solid fa-circle-check text-emerald-400 text-[10px]" title="Verified"></i>' : ''}
              ${isPremium ? '<i class="fa-solid fa-crown text-amber-400 text-[10px]" title="Premium"></i>' : ''}
            </div>
            <div class="text-[9px] text-gray-500 font-bold uppercase">Wallet: ₹${walletBalance}</div>
          </div>
        </div>
      </td>
      <td class="p-3 text-xs font-bold text-gray-300 truncate max-w-[120px]">${inGameName}</td>
      <td class="p-3 text-xs font-mono font-bold text-gray-300">${bgmiUid}</td>
      <td class="p-3 font-mono text-[10px] text-gray-500">
        <div class="flex items-center gap-1">
          <span class="truncate max-w-[80px]">${req.userId}</span>
          <button onclick="window.copyToClipboard('${req.userId}')" class="hover:text-admin-accent transition-colors">
            <i class="fa-regular fa-copy"></i>
          </button>
        </div>
      </td>
      <td class="p-3 text-center">
        <input type="number" min="0" value="${kills}" ${isCredited ? 'disabled' : ''} 
               oninput="window.updateKillsLocal('${req.id}', this.value)" 
               class="w-14 bg-black/60 border border-white/10 text-center py-1 rounded-lg text-xs font-bold focus:border-admin-neon focus:outline-none disabled:opacity-40 disabled:border-transparent">
      </td>
      <td class="p-3 text-center text-gray-400 font-mono text-[10px]">₹${activeMatchPerKillPrize}</td>
      <td class="p-3 text-center text-emerald-400 font-bold font-rajdhani text-sm" id="reward-val-${req.id}">₹${totalReward}</td>
      <td class="p-3 text-right">
        <div class="flex flex-col gap-1 items-end">
          ${isCredited 
            ? `<span class="text-[9px] text-gray-500 uppercase font-bold tracking-widest mb-1"><i class="fa-solid fa-check mr-1 text-emerald-500"></i> Paid</span>` 
            : `<button onclick="window.creditPlayerReward('${req.id}')" class="px-3 py-1 bg-purple-600/20 hover:bg-purple-600/40 border border-purple-500/40 text-purple-300 hover:text-white rounded-lg text-[9px] font-black uppercase tracking-wider transition-all"><i class="fa-solid fa-wallet"></i> Credit</button>`
          }
          <button onclick="window.evictAndRefundPlayer('${req.id}')" class="px-2 py-1 bg-rose-600/15 hover:bg-rose-600/30 border border-rose-500/30 text-rose-400 hover:text-white rounded text-[8px] font-bold uppercase tracking-wider transition-all">
            <i class="fa-solid fa-user-slash mr-0.5"></i> Kick & Refund
          </button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
  
  calculateMatchStats();
};

// Joined Match Players pagination controllers rendering
function renderMatchPaginationControls(totalItems) {
  const container = document.getElementById('match-page-numbers-container');
  const prevBtn = document.getElementById('btn-match-prev-page');
  const nextBtn = document.getElementById('btn-match-next-page');

  if (!container) return;
  container.innerHTML = '';

  const totalPages = Math.ceil(totalItems / matchItemsPerPage) || 1;

  if (prevBtn) prevBtn.disabled = matchCurrentPage === 1;
  if (nextBtn) nextBtn.disabled = matchCurrentPage === totalPages;

  let startPage = Math.max(1, matchCurrentPage - 2);
  let endPage = Math.min(totalPages, startPage + 4);
  
  if (endPage - startPage < 4) {
    startPage = Math.max(1, endPage - 4);
  }

  for (let i = startPage; i <= endPage; i++) {
    const pill = document.createElement('button');
    pill.className = `w-8 h-8 rounded-lg text-xs font-bold transition flex items-center justify-center ${
      i === matchCurrentPage 
        ? 'bg-admin-neon text-white shadow-[0_0_10px_rgba(176,38,255,0.4)]' 
        : 'bg-white/5 border border-white/10 hover:bg-white/10 text-gray-400 hover:text-white'
    }`;
    pill.innerText = i;
    pill.onclick = () => {
      matchCurrentPage = i;
      window.filterMatchPlayers();
    };
    container.appendChild(pill);
  }

  if (endPage < totalPages) {
    const dots = document.createElement('span');
    dots.className = "text-xs text-gray-500 px-1 font-bold select-none";
    dots.innerText = "...";
    container.appendChild(dots);

    const lastPill = document.createElement('button');
    lastPill.className = "w-8 h-8 rounded-lg text-xs font-bold transition flex items-center justify-center bg-white/5 border border-white/10 hover:bg-white/10 text-gray-400 hover:text-white";
    lastPill.innerText = totalPages;
    lastPill.onclick = () => {
      matchCurrentPage = totalPages;
      window.filterMatchPlayers();
    };
    container.appendChild(lastPill);
  }
}

window.prevMatchPage = function() {
  if (matchCurrentPage > 1) {
    matchCurrentPage--;
    window.filterMatchPlayers();
  }
};

window.nextMatchPage = function() {
  const displayedAll = getFilteredJoinedRequests();
  const totalPages = Math.ceil(displayedAll.length / matchItemsPerPage) || 1;
  if (matchCurrentPage < totalPages) {
    matchCurrentPage++;
    window.filterMatchPlayers();
  }
};

// Live visual calculation of kill inputs
window.updateKillsLocal = function(reqId, val) {
  const numKills = Math.max(0, parseInt(val) || 0);
  const req = joinedRequestsData.find(r => r.id === reqId);
  if (!req) return;
  
  req.kills = numKills;
  req.rewardAmount = numKills * activeMatchPerKillPrize;
  
  const rewardTextEl = document.getElementById(`reward-val-${reqId}`);
  if (rewardTextEl) {
    rewardTextEl.innerText = `₹${req.rewardAmount}`;
  }
  
  calculateMatchStats();
};

// Calculate statistical variables
function calculateMatchStats() {
  const totalJoinedCount = joinedRequestsData.length;
  const displayedPlayers = getFilteredJoinedRequests();
  
  const totalKills = joinedRequestsData.reduce((sum, r) => sum + (Number(r.kills) || 0), 0);
  const totalRewards = joinedRequestsData.reduce((sum, r) => sum + (Number(r.rewardAmount) || 0), 0);
  const entryCollection = totalJoinedCount * activeMatchEntryFee;
  
  const totalKillsEl = document.getElementById('stat-match-total-kills');
  const totalRewardsEl = document.getElementById('stat-match-total-rewards');
  const entryCollectionEl = document.getElementById('stat-match-entry-collection');
  const countPlayersEl = document.getElementById('count-match-players');
  const totalPlayersEl = document.getElementById('stat-match-players');
  
  if (totalKillsEl) totalKillsEl.innerText = totalKills;
  if (totalRewardsEl) totalRewardsEl.innerText = `₹${totalRewards.toLocaleString('en-IN')}`;
  if (entryCollectionEl) entryCollectionEl.innerText = `₹${entryCollection.toLocaleString('en-IN')}`;
  if (countPlayersEl) countPlayersEl.innerText = displayedPlayers.length;
  if (totalPlayersEl) totalPlayersEl.innerText = totalJoinedCount;
}

// Live Room Credentials Control Syncer
window.updateLiveRoomCredentials = async function() {
  if (!activeMatchId) {
    window.showToast("No active match loaded to update.", "warning");
    return;
  }
  
  const roomIdVal = document.getElementById('live-room-id')?.value.trim() || '';
  const roomPassVal = document.getElementById('live-room-pass')?.value.trim() || '';
  const roomStatusVal = document.getElementById('live-room-status')?.value || 'hidden';
  
  toggleScreenLoader(true);
  try {
    const tRef = doc(db, "tournaments", activeMatchId);
    await updateDoc(tRef, {
      roomId: roomIdVal,
      roomPass: roomPassVal,
      roomStatus: roomStatusVal,
      updatedAt: serverTimestamp()
    });
    
    window.showToast("Live Room credentials successfully synchronized!", "success");
  } catch (err) {
    console.error(err);
    window.showToast("Room credentials sync failed: " + err.message, "error");
  } finally {
    toggleScreenLoader(false);
  }
};

// Evict player from match and refund original entry fee automatically
window.evictAndRefundPlayer = async function(reqId) {
  const req = joinedRequestsData.find(r => r.id === reqId);
  if (!req) return;
  
  const userDoc = allUsersData.find(u => u.uid === req.userId);
  const playerName = userDoc?.username || req.userName || 'Player';
  
  if (!confirm(`Are you sure you want to remove ${playerName} from this match and refund ₹${activeMatchEntryFee} to their wallet?`)) return;
  
  toggleScreenLoader(true);
  try {
    await runTransaction(db, async (transaction) => {
      // 1. Validate registration
      const participantRef = doc(db, "matchParticipants", reqId);
      const participantSnap = await transaction.get(participantRef);
      if (!participantSnap.exists()) {
        throw new Error("Match registration record missing.");
      }
      
      // 2. Fetch and calculate balances
      const userRef = doc(db, "users", req.userId);
      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists()) {
        throw new Error("User record missing.");
      }
      
      const currentBalance = Number(userSnap.data().walletBalance || userSnap.data().wallet || 0);
      const nextBalance = currentBalance + activeMatchEntryFee;
      
      // 3. Perform Eviction deletion & decrease slots
      transaction.delete(participantRef);
      
      const tournamentRef = doc(db, "tournaments", activeMatchId);
      const tournSnap = await transaction.get(tournamentRef);
      if (tournSnap.exists()) {
        const currentCount = Number(tournSnap.data().joinedCount || 0);
        const nextCount = Math.max(0, currentCount - 1);
        transaction.update(tournamentRef, {
          joinedCount: nextCount,
          updatedAt: serverTimestamp()
        });
      }
      
      // 4. Update wallet balances
      transaction.update(userRef, {
        walletBalance: nextBalance,
        wallet: nextBalance,
        updatedAt: serverTimestamp()
      });
      
      // 5. Write refund transaction audit log
      const txnRef = doc(collection(db, "walletTransactions"));
      transaction.set(txnRef, {
        id: txnRef.id,
        userId: req.userId,
        type: 'CREDIT',
        amount: activeMatchEntryFee,
        title: "Match Entry Refund",
        reason: `Eviction refund for Match: ${activeMatchTitle}`,
        status: "success",
        timestamp: serverTimestamp()
      });
      
      // 6. Generate eviction target system notification alert
      const notifRef = doc(collection(db, "notifications"));
      transaction.set(notifRef, {
        type: "notice",
        targetUser: req.userId,
        title: "Match Registration Evicted ⚠️",
        message: `You were removed from ${activeMatchTitle}. Entry fee of ₹${activeMatchEntryFee} has been successfully refunded to your wallet.`,
        createdAt: serverTimestamp(),
        read: false
      });
    });
    
    window.showToast("Player kicked and entry fee refunded successfully!", "success");
  } catch (err) {
    console.error(err);
    window.showToast("Eviction failed: " + err.message, "error");
  } finally {
    toggleScreenLoader(false);
  }
};

// Distribute Placement Prizes to winners (1st, 2nd, and 3rd Place)
window.distributePlacementPrizes = async function() {
  if (!activeMatchId) {
    window.showToast("No active match loaded to execute payouts.", "warning");
    return;
  }
  
  const winner1stUid = document.getElementById('winner-1st-select')?.value;
  const winner2ndUid = document.getElementById('winner-2nd-select')?.value;
  const winner3rdUid = document.getElementById('winner-3rd-select')?.value;
  
  const prize1Val = Number(document.getElementById('winner-1st-prize')?.value) || 0;
  const prize2Val = Number(document.getElementById('winner-2nd-prize')?.value) || 0;
  const prize3Val = Number(document.getElementById('winner-3rd-prize')?.value) || 0;
  
  if (!winner1stUid && !winner2ndUid && !winner3rdUid) {
    window.showToast("Please select at least one winner to award placements.", "warning");
    return;
  }
  
  if (!confirm("Are you sure you want to distribute placement prizes? Payout transactions are final and irreversible.")) {
    return;
  }
  
  toggleScreenLoader(true);
  try {
    const winnersPayload = [
      { uid: winner1stUid, prize: prize1Val, pos: "1st" },
      { uid: winner2ndUid, prize: prize2Val, pos: "2nd" },
      { uid: winner3rdUid, prize: prize3Val, pos: "3rd" }
    ];
    
    for (const item of winnersPayload) {
      if (item.uid && item.prize > 0) {
        await runTransaction(db, async (transaction) => {
          const userRef = doc(db, "users", item.uid);
          const userSnap = await transaction.get(userRef);
          if (!userSnap.exists()) {
            throw new Error(`Winner ${item.pos} Place user UID ${item.uid} profile is missing.`);
          }
          
          const currentBalance = Number(userSnap.data().walletBalance || userSnap.data().wallet || 0);
          const nextBalance = currentBalance + item.prize;
          
          // Credit winner's wallet
          transaction.update(userRef, {
            walletBalance: nextBalance,
            wallet: nextBalance,
            updatedAt: serverTimestamp()
          });
          
          // Write wallet transaction log
          const txnRef = doc(collection(db, "walletTransactions"));
          transaction.set(txnRef, {
            id: txnRef.id,
            userId: item.uid,
            type: 'CREDIT',
            amount: item.prize,
            title: `Placement Win: ${item.pos} Place`,
            reason: `Placement Prize in Match: ${activeMatchTitle}`,
            status: "success",
            timestamp: serverTimestamp()
          });
          
          // Generate notification
          const notifRef = doc(collection(db, "notifications"));
          transaction.set(notifRef, {
            type: "notice",
            targetUser: item.uid,
            title: `Congratulations! Placement Prize Awarded 🏆`,
            message: `You won ${item.pos} Place in ${activeMatchTitle}! ₹${item.prize} has been added to your wallet balance.`,
            createdAt: serverTimestamp(),
            read: false
          });
        });
      }
    }
    
    // Save placement pointers inside tournament document
    const tRef = doc(db, "tournaments", activeMatchId);
    await updateDoc(tRef, {
      winnerUid: winner1stUid || "",
      winner2ndUid: winner2ndUid || "",
      winner3rdUid: winner3rdUid || "",
      prize1: prize1Val,
      prize2: prize2Val,
      prize3: prize3Val,
      status: "completed",
      updatedAt: serverTimestamp()
    });
    
    window.showToast("Winner placement prizes successfully distributed!", "success");
  } catch (err) {
    console.error(err);
    window.showToast("Winner distribution failed: " + err.message, "error");
  } finally {
    toggleScreenLoader(false);
  }
};

// Export match participants directory data to CSV
window.exportMatchPlayersCSV = function() {
  if (joinedRequestsData.length === 0) {
    window.showToast("No player records available to export.", "warning");
    return;
  }
  
  let csvContent = "data:text/csv;charset=utf-8,";
  csvContent += "Index,Player ID,Player Name,In-Game Name,In-Game UID,Kills,Per Kill Prize,Reward Amount,Reward Paid\n";
  
  joinedRequestsData.forEach((req, idx) => {
    const userDoc = allUsersData.find(u => u.uid === req.userId);
    const playerName = (userDoc?.username || req.userName || 'Player').replace(/,/g, " ");
    const inGameName = (req.gameName || req.inGameName || req.ign || req.bgmiName || 'N/A').replace(/,/g, " ");
    const bgmiUid = (req.bgmiUid || req.gameUid || req.inGameUid || 'N/A').replace(/,/g, " ");
    const kills = req.kills !== undefined ? Number(req.kills) : 0;
    const totalReward = req.rewardAmount !== undefined ? Number(req.rewardAmount) : (kills * activeMatchPerKillPrize);
    const isCredited = req.rewardPaid === true ? "YES" : "NO";
    
    csvContent += `${idx + 1},"${req.userId}","${playerName}","${inGameName}","${bgmiUid}",${kills},${activeMatchPerKillPrize},${totalReward},${isCredited}\n`;
  });
  
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `Match_Roster_${activeMatchTitle.replace(/[^a-z0-9]/gi, '_')}.csv`);
  document.body.appendChild(link);
  
  link.click();
  document.body.removeChild(link);
  window.showToast("Roster CSV successfully exported!", "success");
};

// Atomic payout processor for a single user record
window.creditPlayerReward = async function(reqId) {
  const req = joinedRequestsData.find(r => r.id === reqId);
  if (!req) return;
  
  if (req.rewardPaid === true) {
    window.showToast("This reward is already credited.", "warning");
    return;
  }
  
  const kills = Number(req.kills) || 0;
  const rewardAmount = req.rewardAmount !== undefined ? Number(req.rewardAmount) : (kills * activeMatchPerKillPrize);
  
  if (rewardAmount <= 0) {
    window.showToast("No reward amount to credit.", "warning");
    return;
  }
  
  const userDoc = allUsersData.find(u => u.uid === req.userId);
  const playerName = userDoc?.username || req.userName || 'Player';
  
  if (!confirm(`Confirm crediting ₹${rewardAmount} to ${playerName} for ${kills} kills?`)) return;
  
  toggleScreenLoader(true);
  try {
    await runTransaction(db, async (transaction) => {
      const userRef = doc(db, "users", req.userId);
      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists()) throw new Error("Player user record missing.");
      
      const currentBalance = Number(userSnap.data().walletBalance || userSnap.data().wallet || 0);
      const nextBalance = currentBalance + rewardAmount;
      
      transaction.update(userRef, {
        walletBalance: nextBalance,
        wallet: nextBalance,
        updatedAt: serverTimestamp()
      });
      
      const txnRef = doc(collection(db, "walletTransactions"));
      transaction.set(txnRef, {
        id: txnRef.id,
        userId: req.userId,
        type: 'CREDIT',
        amount: rewardAmount,
        title: "Match Reward Credited",
        reason: `Match: ${activeMatchTitle} | ${kills} Kills`,
        status: "success",
        timestamp: serverTimestamp()
      });
      
      const notifRef = doc(collection(db, "notifications"));
      transaction.set(notifRef, {
        type: "notice",
        targetUser: req.userId,
        title: "Match Reward Credited! 🎉",
        message: `You received ₹${rewardAmount} for ${kills} kills in ${activeMatchTitle}. Check your wallet balance!`,
        createdAt: serverTimestamp(),
        read: false
      });
      
      const participantRef = doc(db, "matchParticipants", reqId);
      transaction.update(participantRef, {
        kills: kills,
        rewardAmount: rewardAmount,
        rewardPaid: true,
        paidAt: serverTimestamp()
      });
    });
    
    window.showToast("Reward credited successfully!", "success");
  } catch (err) {
    console.error(err);
    window.showToast("Action failed: " + err.message, "error");
  } finally {
    toggleScreenLoader(false);
  }
};

// Sequential atomic processor for batch executions
window.bulkCreditRewards = async function() {
  const eligible = joinedRequestsData.filter(r => r.rewardPaid !== true && (Number(r.rewardAmount) || 0) > 0);
  
  if (eligible.length === 0) {
    window.showToast("No pending players with positive rewards found to credit.", "warning");
    return;
  }
  
  const totalBulkRewards = eligible.reduce((sum, r) => sum + r.rewardAmount, 0);
  if (!confirm(`Are you sure you want to bulk credit ₹${totalBulkRewards.toLocaleString('en-IN')} to ${eligible.length} players?`)) return;
  
  toggleScreenLoader(true);
  try {
    for (const req of eligible) {
      const kills = Number(req.kills) || 0;
      const rewardAmount = Number(req.rewardAmount);
      
      await runTransaction(db, async (transaction) => {
        const userRef = doc(db, "users", req.userId);
        const userSnap = await transaction.get(userRef);
        if (!userSnap.exists()) throw new Error(`User profile for UID ${req.userId} is missing.`);
        
        const currentBalance = Number(userSnap.data().walletBalance || userSnap.data().wallet || 0);
        const nextBalance = currentBalance + rewardAmount;
        
        transaction.update(userRef, {
          walletBalance: nextBalance,
          wallet: nextBalance,
          updatedAt: serverTimestamp()
        });
        
        const txnRef = doc(collection(db, "walletTransactions"));
        transaction.set(txnRef, {
          id: txnRef.id,
          userId: req.userId,
          type: 'CREDIT',
          amount: rewardAmount,
          title: "Match Reward Credited",
          reason: `Match: ${activeMatchTitle} | ${kills} Kills`,
          status: "success",
          timestamp: serverTimestamp()
        });
        
        const notifRef = doc(collection(db, "notifications"));
        transaction.set(notifRef, {
          type: "notice",
          targetUser: req.userId,
          title: "Match Reward Credited! 🎉",
          message: `You earned ₹${rewardAmount} for ${kills} kills in ${activeMatchTitle}. Check your wallet balance!`,
          createdAt: serverTimestamp(),
          read: false
        });
        
        const participantRef = doc(db, "matchParticipants", req.id);
        transaction.update(participantRef, {
          kills: kills,
          rewardAmount: rewardAmount,
          rewardPaid: true,
          paidAt: serverTimestamp()
        });
      });
    }
    
    window.showToast(`Bulk payout completed for ${eligible.length} players successfully!`, "success");
  } catch (err) {
    console.error(err);
    window.showToast("Bulk payout partial failure: " + err.message, "error");
  } finally {
    toggleScreenLoader(false);
  }
};

// Initialize listeners on module bootstrap
document.addEventListener('DOMContentLoaded', () => {
  initMatchTournaments();
});