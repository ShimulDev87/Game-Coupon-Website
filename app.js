const firebaseConfig = {
    apiKey: "AIzaSyBzflkC5-A4UaQKEN37LQUbyORSff855kY",
    authDomain: "game-coupon-db.firebaseapp.com",
    projectId: "game-coupon-db",
    storageBucket: "game-coupon-db.firebasestorage.app",
    messagingSenderId: "1006356631359",
    appId: "1:1006356631359:web:880a62dca18da059858d8a",
    measurementId: "G-X50G4K1TCT"
};

firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();
const auth = firebase.auth();

const ALLOWED_ADMIN_EMAILS = [
    "awoladsabjan0735@gmail.com"
    // Add your own Gmail here when testing
];

const FEEDBACK_COLLECTION = "user_feedback";
const GAME_CONFIG_COLLECTION = "game_config";

let currentActiveCouponCode = "";
let verifiedTargetUserId = "";
let grantLogsUnsubscribe = null;
let notificationsUnsubscribe = null;
let activePlayersUnsubscribe = null;
let allNotifications = [];
let authCheckGeneration = 0;

function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[ch]));
}

async function loginAdmin() {
    const email = document.getElementById("adminEmail").value.trim();
    const password = document.getElementById("adminPassword").value;
    const errEl = document.getElementById("loginErrorText");
    errEl.innerText = "";

    if (!email || !password) {
        errEl.innerText = "Please enter email and password.";
        return;
    }

    try {
        await auth.signInWithEmailAndPassword(email, password);
    } catch (err) {
        errEl.innerText = err.message || "Sign-in failed.";
    }
}

async function loginWithGoogle() {
    const errEl = document.getElementById("loginErrorText");
    errEl.innerText = "";

    try {
        const provider = new firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: "select_account" });
        await auth.signInWithPopup(provider);
    } catch (err) {
        errEl.innerText = err.message || "Google sign-in failed.";
    }
}

async function logoutAdmin() {
    try {
        await auth.signOut();
    } catch (err) {
        console.error("Sign-out failed:", err);
    }
}

async function isAuthorizedAdmin(user) {
    if (!user || !user.email) return false;
    const email = user.email.toLowerCase();

    try {
        const doc = await db.collection("admins").doc(user.uid).get();
        if (doc.exists && doc.data().active === true) return true;
    } catch (e) {
        console.warn("Admin doc check failed, falling back to email check:", e);
    }

    return ALLOWED_ADMIN_EMAILS.map((e) => e.toLowerCase()).includes(email);
}

function stopRealtimeListeners() {
    if (grantLogsUnsubscribe) { grantLogsUnsubscribe(); grantLogsUnsubscribe = null; }
    if (notificationsUnsubscribe) { notificationsUnsubscribe(); notificationsUnsubscribe = null; }
    if (activePlayersUnsubscribe) { activePlayersUnsubscribe(); activePlayersUnsubscribe = null; }
}

auth.onAuthStateChanged(async (user) => {
    const currentGen = ++authCheckGeneration;
    const gate = document.getElementById("adminLoginGate");
    const shell = document.getElementById("adminAppShell");
    const badge = document.getElementById("adminSessionEmail");
    const errEl = document.getElementById("loginErrorText");

    if (!user) {
        stopRealtimeListeners();
        if (gate) gate.style.display = "flex";
        if (shell) shell.style.display = "none";
        return;
    }

    const allowed = await isAuthorizedAdmin(user);
    if (currentGen !== authCheckGeneration) return;

    if (!allowed) {
        stopRealtimeListeners();
        if (gate) gate.style.display = "flex";
        if (shell) shell.style.display = "none";
        if (errEl) errEl.innerText = `Access denied for ${user.email}. Admin only.`;
        await auth.signOut();
        return;
    }

    if (errEl) errEl.innerText = "";
    if (gate) gate.style.display = "none";
    if (shell) shell.style.display = "block";
    if (badge) badge.innerText = user.email || "Admin";

    loadCoupons();
    listenDirectGrants();
    listenNotifications();
    fetchActivePlayersCount();
    loadGameConfig();
});

function switchAdminTab(tab) {
    const tabs = {
        direct: document.getElementById("tab-direct"),
        config: document.getElementById("tab-config"),
        notifications: document.getElementById("tab-notifications"),
        legacy: document.getElementById("tab-legacy")
    };
    const btns = {
        direct: document.getElementById("tabDirectBtn"),
        config: document.getElementById("tabConfigBtn"),
        notifications: document.getElementById("tabNotificationsBtn"),
        legacy: document.getElementById("tabLegacyBtn")
    };

    Object.keys(tabs).forEach((key) => {
        if (tabs[key]) tabs[key].style.display = key === tab ? "block" : "none";
        if (btns[key]) btns[key].classList.toggle("active-tab", key === tab);
    });

    if (tab === "config") {
        loadGameConfig();
    }
}

function getSelectedGameKey() {
    const el = document.getElementById("cfgGameSelect");
    return el ? el.value : "ludo";
}

function toggleFixedPrizeFields() {
    const checkbox = document.getElementById("cfgUseFixedPrizes");
    const fixedWrap = document.getElementById("fixedPrizeFields");
    const multWrap = document.getElementById("multiplierFields");
    if (!checkbox || !fixedWrap || !multWrap) return;

    const useFixed = checkbox.checked;
    fixedWrap.style.display = useFixed ? "block" : "none";
    multWrap.style.display = useFixed ? "none" : "block";
}

async function loadGameConfig() {
    const gameKey = getSelectedGameKey();
    const statusEl = document.getElementById("configStatusText");
    if (statusEl) {
        statusEl.style.color = "#ffcc00";
        statusEl.innerText = `Loading ${gameKey} config...`;
    }

    try {
        const doc = await db.collection(GAME_CONFIG_COLLECTION).doc(gameKey).get();

        if (!doc.exists) {
            if (statusEl) {
                statusEl.style.color = "#ffcc00";
                statusEl.innerText = `No saved config yet for "${gameKey}". Defaults shown—click Save to create.`;
            }
            toggleFixedPrizeFields();
            return;
        }

        const d = doc.data();
        const feeEl = document.getElementById("cfgEntryFee");
        const fixedCheckEl = document.getElementById("cfgUseFixedPrizes");
        const m2El = document.getElementById("cfgMult2PFirst");
        const m4_1El = document.getElementById("cfgMult4PFirst");
        const m4_2El = document.getElementById("cfgMult4PSecond");
        const f2El = document.getElementById("cfgFixed2PFirst");
        const f4_1El = document.getElementById("cfgFixed4PFirst");
        const f4_2El = document.getElementById("cfgFixed4PSecond");

        if (feeEl) feeEl.value = d.entry_fee ?? 50;
        if (fixedCheckEl) fixedCheckEl.checked = Boolean(d.use_fixed_prizes);
        if (m2El) m2El.value = d.two_p_first_multiplier ?? 1.9;
        if (m4_1El) m4_1El.value = d.four_p_first_multiplier ?? 2.8;
        if (m4_2El) m4_2El.value = d.four_p_second_multiplier ?? 1.0;
        if (f2El) f2El.value = d.fixed_first_prize_2p ?? 95;
        if (f4_1El) f4_1El.value = d.fixed_first_prize_4p ?? 140;
        if (f4_2El) f4_2El.value = d.fixed_second_prize_4p ?? 50;

        toggleFixedPrizeFields();
        if (statusEl) {
            statusEl.style.color = "#00ff88";
            statusEl.innerText = `Loaded live config for "${gameKey}".`;
        }
    } catch (err) {
        console.error("Failed to load game config:", err);
        if (statusEl) {
            statusEl.style.color = "#ff4d4d";
            statusEl.innerText = "Error loading config: " + err.message;
        }
    }
}

async function saveGameConfig() {
    const gameKey = getSelectedGameKey();
    const btn = document.getElementById("saveConfigBtn");
    const statusEl = document.getElementById("configStatusText");
    const adminEmail = auth.currentUser ? auth.currentUser.email : "admin";

    const payload = {
        game: gameKey,
        entry_fee: Number(document.getElementById("cfgEntryFee")?.value || 0),
        use_fixed_prizes: Boolean(document.getElementById("cfgUseFixedPrizes")?.checked),
        two_p_first_multiplier: Number(document.getElementById("cfgMult2PFirst")?.value || 0),
        four_p_first_multiplier: Number(document.getElementById("cfgMult4PFirst")?.value || 0),
        four_p_second_multiplier: Number(document.getElementById("cfgMult4PSecond")?.value || 0),
        fixed_first_prize_2p: Number(document.getElementById("cfgFixed2PFirst")?.value || 0),
        fixed_first_prize_4p: Number(document.getElementById("cfgFixed4PFirst")?.value || 0),
        fixed_second_prize_4p: Number(document.getElementById("cfgFixed4PSecond")?.value || 0),
        updated_by: adminEmail,
        updated_at: firebase.firestore.FieldValue.serverTimestamp()
    };

    if (btn) btn.disabled = true;
    try {
        await db.collection(GAME_CONFIG_COLLECTION)
            .doc(gameKey)
            .set(payload, { merge: true });

        if (statusEl) {
            statusEl.style.color = "#00ff88";
            statusEl.innerText = `Saved & pushed live config for "${gameKey}"!`;
        }
    } catch (err) {
        console.error("Failed to save game config:", err);
        if (statusEl) {
            statusEl.style.color = "#ff4d4d";
            statusEl.innerText = "Save failed: " + err.message;
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

function quickSearchFromTopBar() {
    const topVal = document.getElementById("topSearchUserId").value.trim();
    if (!topVal) return;
    document.getElementById("searchUserIdInput").value = topVal;
    switchAdminTab("direct");
    searchUserById(topVal);
}

async function searchUserById(userIdOverride = "") {
    const input = document.getElementById("searchUserIdInput");
    const statusEl = document.getElementById("directPushStatus");
    const previewBox = document.getElementById("userPreviewBox");

    const userId = (userIdOverride || (input ? input.value : "")).trim();
    if (!userId) {
        alert("Please enter a User ID.");
        return;
    }

    try {
        const doc = await db.collection("users").doc(userId).get();
        verifiedTargetUserId = userId;

        if (previewBox) previewBox.style.display = "block";
        document.getElementById("previewUserId").innerText = userId;

        if (doc.exists) {
            const data = doc.data();
            document.getElementById("previewUserName").innerText = data.name || "Unknown Player";
            document.getElementById("previewUserPhone").innerText = data.phone || "-";
            document.getElementById("previewUserEmail").innerText = data.email || "-";
            document.getElementById("previewUserCoins").innerText = Number(data.coins || 0).toLocaleString();
            document.getElementById("previewUserStatus").innerText = "Found in Firestore";
            if (statusEl) {
                statusEl.style.color = "#00ff88";
                statusEl.innerText = `User ${userId} ready for direct push.`;
            }
        } else {
            document.getElementById("previewUserName").innerText = "Not registered yet (will queue grant)";
            document.getElementById("previewUserPhone").innerText = "-";
            document.getElementById("previewUserEmail").innerText = "-";
            document.getElementById("previewUserCoins").innerText = "0";
            document.getElementById("previewUserStatus").innerText = "Pending Queue";
            if (statusEl) {
                statusEl.style.color = "#ffcc00";
                statusEl.innerText = "User doc not found yet; grant will be queued for this ID.";
            }
        }
    } catch (err) {
        console.error("User search error:", err);
        if (statusEl) {
            statusEl.style.color = "#ff4d4d";
            statusEl.innerText = "Error searching user: " + err.message;
        }
    }
}

async function pushDirectGrant() {
    const btn = document.getElementById("pushGrantBtn");
    const statusEl = document.getElementById("directPushStatus");
    const inputEl = document.getElementById("searchUserIdInput");
    const targetUserId = (inputEl ? inputEl.value.trim() : "") || verifiedTargetUserId;
    const amount = parseInt(document.getElementById("directAmountInput").value, 10);
    const label = (document.getElementById("directLabelInput").value || "Playtest Gift").trim();
    const adminEmail = auth.currentUser ? auth.currentUser.email : "admin";

    if (!targetUserId) {
        alert("Please enter or search a User ID first.");
        return;
    }
    if (!amount || amount <= 0) {
        alert("Please enter a valid coin/coupon amount.");
        return;
    }

    if (btn) btn.disabled = true;

    try {
        const grantPayload = {
            user_id: targetUserId,
            amount: amount,
            label: label,
            claimed: false,
            source: "admin_direct_push",
            granted_by: adminEmail,
            created_at: firebase.firestore.FieldValue.serverTimestamp(),
            claimed_at: null
        };

        const grantDocRef = await db
            .collection("users")
            .doc(targetUserId)
            .collection("direct_grants")
            .add(grantPayload);

        await db.collection("direct_grant_logs").add({
            grant_id: grantDocRef.id,
            user_id: targetUserId,
            amount: amount,
            label: label,
            claimed: false,
            granted_by: adminEmail,
            created_at: firebase.firestore.FieldValue.serverTimestamp()
        });

        if (statusEl) {
            statusEl.style.color = "#00ff88";
            statusEl.innerText = `Sent +${amount} coins to ${targetUserId} (Grant ID: ${grantDocRef.id})`;
        }
    } catch (err) {
        console.error("Direct push failed:", err);
        if (statusEl) {
            statusEl.style.color = "#ff4d4d";
            statusEl.innerText = "Failed to send: " + err.message;
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

function listenDirectGrants() {
    const tbody = document.getElementById("directGrantsTableBody");
    if (!tbody) return;
    if (grantLogsUnsubscribe) grantLogsUnsubscribe();

    grantLogsUnsubscribe = db.collection("direct_grant_logs")
        .orderBy("created_at", "desc")
        .limit(25)
        .onSnapshot((snap) => {
            tbody.innerHTML = "";
            snap.forEach((doc) => {
                const d = doc.data();
                const dateStr = d.created_at && d.created_at.toDate
                    ? d.created_at.toDate().toLocaleString()
                    : "Just now";
                tbody.innerHTML += `
                    <tr>
                        <td><b>${escapeHtml(d.user_id || "-")}</b></td>
                        <td>+${Number(d.amount || 0)}</td>
                        <td>${escapeHtml(d.label || "Playtest Gift")}</td>
                        <td><span class="${d.claimed ? 'used' : 'active'}">${d.claimed ? 'CLAIMED' : 'PENDING'}</span></td>
                        <td class="muted-cell">${escapeHtml(dateStr)}</td>
                    </tr>
                `;
            });
        }, (err) => console.error("Error listening grant logs:", err));
}

function listenNotifications() {
    if (notificationsUnsubscribe) notificationsUnsubscribe();

    notificationsUnsubscribe = db.collection(FEEDBACK_COLLECTION)
        .orderBy("created_at", "desc")
        .limit(50)
        .onSnapshot((snap) => {
            allNotifications = [];
            let unreadCount = 0;

            snap.forEach((doc) => {
                const d = doc.data();
                const isRead = Boolean(d.read);
                if (!isRead) unreadCount++;
                allNotifications.push({
                    id: doc.id,
                    userId: d.user_id || "Unknown",
                    category: d.category || "Others",
                    message: d.message || "",
                    read: isRead,
                    time: d.created_at && d.created_at.toDate ? d.created_at.toDate().toLocaleString() : "Just now"
                });
            });

            const unreadEl = document.getElementById("unreadNotifCount");
            const badgeEl = document.getElementById("tabNotifBadge");
            if (unreadEl) unreadEl.innerText = String(unreadCount);
            if (badgeEl) badgeEl.innerText = String(unreadCount);

            renderNotificationsList();
        }, (err) => console.error("Error listening notifications:", err));
}

function renderNotificationsList() {
    const wrap = document.getElementById("notificationsContainer");
    const filter = document.getElementById("notifFilterSelect")?.value || "all";
    if (!wrap) return;

    const filtered = allNotifications.filter((n) => {
        if (filter === "unread") return !n.read;
        if (filter === "read") return n.read;
        return true;
    });

    if (filtered.length === 0) {
        wrap.innerHTML = `<p class="muted">No notifications in this filter.</p>`;
        return;
    }

    wrap.innerHTML = filtered.map((n) => `
        <div class="notif-card ${n.read ? "" : "notif-unread"}">
            <div class="notif-meta">
                <span><strong>${escapeHtml(n.userId)}</strong> · <span class="pill">${escapeHtml(n.category)}</span></span>
                <span>${escapeHtml(n.time)}</span>
            </div>
            <p class="notif-msg">${escapeHtml(n.message)}</p>
            <div class="notif-actions">
                <button type="button" class="js-inspect-btn" data-user-id="${escapeHtml(n.userId)}" data-ticket-id="${escapeHtml(n.id)}">Inspect User</button>
                ${!n.read ? `<button type="button" class="secondary-btn js-read-btn" data-ticket-id="${escapeHtml(n.id)}">Mark Read</button>` : ""}
            </div>
        </div>
    `).join("");

    wrap.querySelectorAll(".js-inspect-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            inspectUserFromNotification(btn.dataset.userId, btn.dataset.ticketId);
        });
    });

    wrap.querySelectorAll(".js-read-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            markNotificationRead(btn.dataset.ticketId);
        });
    });
}

async function markNotificationRead(ticketId) {
    try {
        await db.collection(FEEDBACK_COLLECTION).doc(ticketId).update({ read: true });
    } catch (err) {
        console.error("Failed to mark notification read:", err);
    }
}

async function inspectUserFromNotification(userId, ticketId) {
    await markNotificationRead(ticketId);
    document.getElementById("searchUserIdInput").value = userId;
    switchAdminTab("direct");
    await searchUserById(userId);
}

function generateRandomCode(length = 8) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let result = "";
    for (let i = 0; i < length; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

async function generateCoupon() {
    const customerName = document.getElementById("customerName").value.trim();
    const customerPhone = document.getElementById("customerPhone").value.trim();
    const coinAmount = parseInt(document.getElementById("coinAmount").value, 10);

    if (!customerName) {
        alert("Please enter Player Name");
        return;
    }
    if (!coinAmount || coinAmount <= 0) {
        alert("Please enter Valid Coin Amount");
        return;
    }

    const randomCode = generateRandomCode(8);

    try {
        await db.collection("coupons").doc(randomCode).set({
            code: randomCode,
            customer_name: customerName,
            customer_phone: customerPhone,
            coin_amount: coinAmount,
            is_used: false,
            created_at: firebase.firestore.FieldValue.serverTimestamp(),
            used_by: ""
        });

        displayLatestCoupon(randomCode);
        document.getElementById("customerName").value = "";
        document.getElementById("customerPhone").value = "";
        loadCoupons();
    } catch (error) {
        console.error("Error generating coupon:", error);
    }
}

function displayLatestCoupon(couponCode) {
    currentActiveCouponCode = couponCode;
    const codeTextElem = document.getElementById("instantCodeText");
    const containerElem = document.getElementById("instantResultContainer");
    if (codeTextElem && containerElem) {
        codeTextElem.innerText = couponCode;
        containerElem.style.display = "flex";
    }
}

function copyInstantCode() {
    if (!currentActiveCouponCode) return;
    navigator.clipboard.writeText(currentActiveCouponCode).then(() => {
        const btn = document.getElementById("instantCopyBtn");
        const originalText = btn.innerText;
        btn.innerText = "Copied!";
        setTimeout(() => { btn.innerText = originalText; }, 1500);
    });
}

function loadCoupons() {
    const tableBody = document.getElementById("couponTableBody");
    if (!tableBody) return;
    tableBody.innerHTML = "";

    let totalDailyCoins = 0;

    db.collection("coupons").orderBy("created_at", "desc").get().then((querySnapshot) => {
        querySnapshot.forEach((doc) => {
            const data = doc.data();
            if (data.is_used) totalDailyCoins += Number(data.coin_amount || 0);

            const formattedDate = data.created_at && data.created_at.toDate
                ? data.created_at.toDate().toLocaleString()
                : "N/A";

            tableBody.innerHTML += `
                <tr>
                    <td><b>${escapeHtml(data.code)}</b></td>
                    <td>
                        <div>${escapeHtml(data.customer_name || "N/A")}</div>
                        <div class="muted-cell">${escapeHtml(data.customer_phone || "")}</div>
                    </td>
                    <td>${Number(data.coin_amount || 0)} Coins</td>
                    <td class="muted-cell">${escapeHtml(formattedDate)}</td>
                    <td><span class="${data.is_used ? 'used' : 'active'}">${data.is_used ? 'USED' : 'ACTIVE'}</span></td>
                    <td>
                        <button type="button" class="js-copy-coupon" data-code="${escapeHtml(data.code)}">Copy</button>
                        ${data.is_used ? `<button type="button" class="danger-btn js-delete-coupon" data-code="${escapeHtml(data.code)}">Delete</button>` : ""}
                    </td>
                </tr>
            `;
        });

        tableBody.querySelectorAll(".js-copy-coupon").forEach((btn) => {
            btn.addEventListener("click", () => copyCouponCode(btn, btn.dataset.code));
        });
        tableBody.querySelectorAll(".js-delete-coupon").forEach((btn) => {
            btn.addEventListener("click", () => deleteCoupon(btn.dataset.code));
        });

        updateAnalyticsUI(totalDailyCoins);
    }).catch((error) => console.error("Error loading coupons:", error));
}

async function deleteCoupon(couponCode) {
    if (!confirm(`Delete coupon ${couponCode}?`)) return;
    try {
        await db.collection("coupons").doc(couponCode).delete();
        loadCoupons();
    } catch (error) {
        console.error("Error deleting coupon:", error);
    }
}

function fetchActivePlayersCount() {
    if (activePlayersUnsubscribe) activePlayersUnsubscribe();
    activePlayersUnsubscribe = db.collection("analytics").doc("online_status").onSnapshot((doc) => {
        const activeElem = document.getElementById("activePlayersText");
        if (activeElem) activeElem.innerText = doc.exists ? (doc.data().count || 0) : "0";
    }, (error) => console.error("Error getting active players:", error));
}

function copyCouponCode(btnElement, code) {
    navigator.clipboard.writeText(code).then(() => {
        const originalText = btnElement.innerText;
        btnElement.innerText = "Copied!";
        btnElement.disabled = true;
        setTimeout(() => {
            btnElement.innerText = originalText;
            btnElement.disabled = false;
        }, 1500);
    });
}

function updateAnalyticsUI(totalCoins) {
    const dailyCoinsElem = document.getElementById("dailyCoinsText");
    if (dailyCoinsElem) dailyCoinsElem.innerText = totalCoins.toLocaleString() + " Coins";
}

function toggleMilestonePanel() {
    const contentBox = document.getElementById("milestone-content-box");
    const arrowIcon = document.getElementById("milestone-arrow");
    const collapsed = contentBox.classList.contains("milestone-collapsed");
    contentBox.classList.toggle("milestone-collapsed", !collapsed);
    contentBox.classList.toggle("milestone-expanded", collapsed);
    arrowIcon.innerHTML = collapsed ? "&#9650;" : "&#9660;";
}

const deadlineDate = new Date("December 30, 2026 23:59:59").getTime();
const timerInterval = setInterval(() => {
    const distance = deadlineDate - Date.now();
    const el = document.getElementById("countdown-timer");
    if (!el) return;
    if (distance < 0) {
        el.innerHTML = "30 Dec 2026 - DEADLINE REACHED";
        clearInterval(timerInterval);
        return;
    }
    const days = Math.floor(distance / (1000 * 60 * 60 * 24));
    const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((distance % (1000 * 60)) / 1000);
    el.innerHTML = `30 Dec 2026 | ${days}d ${hours}h ${minutes}m ${seconds}s`;
}, 1000);