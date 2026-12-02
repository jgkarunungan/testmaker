/* Firebase Authentication + Firestore sync for TestMaker.
 * Syncs workspace and exam history by Firebase UID. Gemini API keys stay local.
 */
(function () {
    'use strict';

    const firebaseConfig = {
        apiKey: "AIzaSyDfKn6ZTfB8a2Xmjj03fbYXVVBXEgKQH3w",
        authDomain: "testmakerai-790ae.firebaseapp.com",
        projectId: "testmakerai-790ae",
        storageBucket: "testmakerai-790ae.firebasestorage.app",
        messagingSenderId: "637582988671",
        appId: "1:637582988671:web:ab43633f0bb897da0e364a",
        measurementId: "G-V0CF9D70FW"
    };

    const sdkVersion = '13.4.0';
    let sdkPromise = null;
    let authApi = null;
    let dbApi = null;
    let currentUser = null;
    let syncTimer = null;
    let applyingRemote = false;
    let unsubscribeWorkspace = null;
    let unsubscribeHistory = null;
    let workspaceCloudFingerprint = '';
    let remoteHistory = new Map();
    let knownRemoteHistoryIds = new Set();
    let syncInFlight = Promise.resolve();

    function setStatus(message, kind = 'neutral') {
        const element = document.getElementById('firebase-sync-status');
        if (!element) return;
        element.textContent = message;
        element.className = 'text-xs ' + (
            kind === 'error' ? 'text-rose-300' :
            kind === 'success' ? 'text-emerald-300' : 'text-slate-400'
        );
    }

    function readableAuthError(error) {
        if (error?.code === 'auth/operation-not-allowed') {
            return 'Enable Google sign-in in Firebase Authentication.';
        }
        if (error?.code === 'auth/unauthorized-domain') {
            return 'Add jgkarunungan.github.io to Firebase Auth authorized domains.';
        }
        return error?.message || error?.code || 'Unknown error';
    }

    function updateAccountUI(user) {
        const signInButton = document.getElementById('firebase-sign-in');
        const signOutButton = document.getElementById('firebase-sign-out');
        if (signInButton) signInButton.classList.toggle('hidden', !!user);
        if (signOutButton) signOutButton.classList.toggle('hidden', !user);
        if (user) {
            setStatus('Signed in as ' + (user.email || user.displayName || 'Google account') + '. Syncing this workspace.');
        } else {
            setStatus('Sign in with Google to sync your subjects and exam history across devices.');
        }
    }

    function getState() {
        return (typeof window !== 'undefined' && window.state)
            ? window.state
            : (typeof state !== 'undefined' ? state : null);
    }

    function cloneJson(value, fallback) {
        try {
            return JSON.parse(JSON.stringify(value === undefined ? fallback : value));
        } catch (_) {
            return fallback;
        }
    }

    function normalizeWorkspace(data) {
        return {
            schemaVersion: 1,
            subjects: Array.isArray(data?.subjects) ? cloneJson(data.subjects, []) : [],
            schoolYears: Array.isArray(data?.schoolYears) ? cloneJson(data.schoolYears, []) : [],
            deletedSubjectIds: Array.isArray(data?.deletedSubjectIds) ? data.deletedSubjectIds.map(String) : [],
            currentSchoolYearId: String(data?.currentSchoolYearId || ''),
            currentSubjectId: String(data?.currentSubjectId || ''),
            currentTerm: String(data?.currentTerm || 'T1'),
            currentView: String(data?.currentView || 'dashboard'),
            selectedModel: String(data?.selectedModel || 'gemini-3.5-flash-lite'),
            selectedReviewerModel: String(data?.selectedReviewerModel || 'gemma-4-31b-it'),
            thinkingLevel: String(data?.thinkingLevel || 'high'),
            useFallback: data?.useFallback !== false,
            systemPrompt: String(data?.systemPrompt || '')
        };
    }

    function localWorkspace() {
        const current = getState();
        const deletedSubjectIds = JSON.parse(localStorage.getItem('testmaker_deleted_subject_ids') || '[]');
        return normalizeWorkspace({
            subjects: current?.subjects || [],
            schoolYears: current?.schoolYears || [],
            deletedSubjectIds,
            currentSchoolYearId: current?.currentSchoolYearId,
            currentSubjectId: current?.currentSubjectId,
            currentTerm: current?.currentTerm,
            currentView: current?.currentView,
            selectedModel: current?.selectedModel,
            selectedReviewerModel: current?.selectedReviewerModel,
            thinkingLevel: current?.thinkingLevel,
            useFallback: current?.useFallback,
            systemPrompt: current?.systemPrompt
        });
    }

    function fingerprint(value) {
        return JSON.stringify(value);
    }

    function subjectId(subject) {
        return subject && subject.id !== undefined && subject.id !== null ? String(subject.id) : '';
    }

    function mergeById(remoteItems, localItems, deletedIds = new Set()) {
        const merged = new Map();
        (Array.isArray(remoteItems) ? remoteItems : []).forEach(item => {
            const id = subjectId(item);
            if (id && !deletedIds.has(id)) merged.set(id, cloneJson(item, item));
        });
        (Array.isArray(localItems) ? localItems : []).forEach(item => {
            const id = subjectId(item);
            if (id && !deletedIds.has(id) && !merged.has(id)) merged.set(id, cloneJson(item, item));
        });
        return [...merged.values()];
    }

    function applyWorkspace(data) {
        const current = getState();
        if (!current) return;
        const remote = normalizeWorkspace(data);
        const localDeleted = JSON.parse(localStorage.getItem('testmaker_deleted_subject_ids') || '[]').map(String);
        const deletedIds = [...new Set([...remote.deletedSubjectIds, ...localDeleted])];
        localStorage.setItem('testmaker_deleted_subject_ids', JSON.stringify(deletedIds));

        applyingRemote = true;
        try {
            current.subjects = mergeById(remote.subjects, current.subjects, new Set(deletedIds));
            current.schoolYears = mergeById(remote.schoolYears, current.schoolYears);
            current.currentSchoolYearId = remote.currentSchoolYearId || current.currentSchoolYearId;
            current.currentSubjectId = remote.currentSubjectId || current.currentSubjectId;
            current.currentTerm = remote.currentTerm || current.currentTerm;
            current.currentView = remote.currentView || current.currentView;
            current.selectedModel = remote.selectedModel || current.selectedModel;
            current.selectedReviewerModel = remote.selectedReviewerModel || current.selectedReviewerModel;
            current.thinkingLevel = remote.thinkingLevel || current.thinkingLevel;
            current.useFallback = remote.useFallback;
            current.systemPrompt = remote.systemPrompt;
            if (typeof saveToLocalStorage === 'function') saveToLocalStorage();
            if (typeof updateUIFromState === 'function') updateUIFromState();
            if (typeof renderSchoolYears === 'function') renderSchoolYears();
            if (typeof renderSubjects === 'function') renderSubjects();
            if (typeof renderHistory === 'function') renderHistory();
        } finally {
            applyingRemote = false;
        }
    }

    function cleanHistoryItem(item) {
        const result = cloneJson(item, null);
        if (!result || typeof result !== 'object') return null;
        delete result.updatedAt;
        return AppLogic.normalizeHistoryRecord(result);
    }

    function historyDocId(item) {
        return encodeURIComponent(String(item?.id ?? '')).replace(/%/g, '_');
    }

    function localHistoryMap() {
        const current = getState();
        const items = Array.isArray(current?.history) ? current.history : [];
        const mapped = new Map();
        items.forEach(item => {
            const id = historyDocId(item);
            const clean = cleanHistoryItem(item);
            if (id && clean) mapped.set(id, clean);
        });
        return mapped;
    }

    function applyHistoryMap(nextRemoteMap, isInitial = false) {
        const current = getState();
        if (!current) return;
        const merged = new Map(nextRemoteMap);
        const local = localHistoryMap();

        local.forEach((item, id) => {
            // A record that used to exist remotely and has since been deleted there
            // stays deleted. Local-only records are retained and uploaded.
            if (!merged.has(id) && (isInitial || !knownRemoteHistoryIds.has(id))) {
                merged.set(id, item);
            }
        });

        const items = [...merged.values()];
        items.sort((a, b) => {
            const numeric = Number(b.id) - Number(a.id);
            return Number.isFinite(numeric) && numeric !== 0
                ? numeric
                : String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
        });

        applyingRemote = true;
        try {
            current.history = items;
            if (typeof saveToLocalStorage === 'function') saveToLocalStorage();
            if (typeof renderHistory === 'function') renderHistory();
        } finally {
            applyingRemote = false;
        }

        remoteHistory = new Map(nextRemoteMap);
        knownRemoteHistoryIds = new Set(nextRemoteMap.keys());
    }

    function refsForCurrentUser() {
        const root = dbApi.doc(dbApi.db, 'users', currentUser.uid);
        return {
            workspace: dbApi.doc(root, 'workspace', 'main'),
            history: dbApi.collection(root, 'history')
        };
    }

    function syncWorkspace() {
        const payload = localWorkspace();
        const nextFingerprint = fingerprint(payload);
        if (nextFingerprint === workspaceCloudFingerprint) return Promise.resolve();
        const refs = refsForCurrentUser();
        return dbApi.setDoc(refs.workspace, { ...payload, updatedAt: dbApi.serverTimestamp() })
            .then(() => { workspaceCloudFingerprint = nextFingerprint; });
    }

    async function syncHistory() {
        const refs = refsForCurrentUser();
        const local = localHistoryMap();

        for (const [id, item] of local.entries()) {
            const existing = remoteHistory.get(id);
            if (existing && fingerprint(existing) === fingerprint(item)) continue;
            const docRef = dbApi.doc(refs.history, id);
            await dbApi.setDoc(docRef, { ...item, id: String(item.id), updatedAt: dbApi.serverTimestamp() });
            remoteHistory.set(id, item);
            knownRemoteHistoryIds.add(id);
        }

        for (const id of [...remoteHistory.keys()]) {
            if (local.has(id)) continue;
            await dbApi.deleteDoc(dbApi.doc(refs.history, id));
            remoteHistory.delete(id);
            knownRemoteHistoryIds.delete(id);
        }
    }

    function syncNow() {
        if (!currentUser || applyingRemote || !dbApi) return Promise.resolve();
        syncInFlight = syncInFlight
            .catch(() => {})
            .then(async () => {
                if (!currentUser) return;
                setStatus('Syncing workspace and exam history…');
                await syncWorkspace();
                await syncHistory();
                setStatus('All changes synced.', 'success');
            })
            .catch(error => {
                console.error('Firebase sync failed:', error);
                setStatus('Cloud sync failed: ' + (error.message || error.code || 'Unknown error'), 'error');
            });
        return syncInFlight;
    }

    function scheduleSync() {
        if (!currentUser || applyingRemote) return;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => { syncNow(); }, 900);
    }

    async function loadUserData() {
        const refs = refsForCurrentUser();
        const [workspaceSnapshot, historySnapshot] = await Promise.all([
            dbApi.getDoc(refs.workspace),
            dbApi.getDocs(refs.history)
        ]);

        const nextHistory = new Map();
        historySnapshot.forEach(docSnapshot => {
            const data = cleanHistoryItem(docSnapshot.data());
            if (data) nextHistory.set(docSnapshot.id, data);
        });
        remoteHistory = new Map(nextHistory);
        knownRemoteHistoryIds = new Set(nextHistory.keys());

        if (workspaceSnapshot.exists()) {
            const data = workspaceSnapshot.data();
            workspaceCloudFingerprint = fingerprint(normalizeWorkspace(data));
            applyWorkspace(data);
        } else {
            workspaceCloudFingerprint = '';
        }

        applyHistoryMap(nextHistory, true);
        await syncNow();

        unsubscribeWorkspace?.();
        unsubscribeHistory?.();
        unsubscribeWorkspace = dbApi.onSnapshot(refs.workspace, snapshot => {
            if (!snapshot.exists()) return;
            const data = snapshot.data();
            const next = normalizeWorkspace(data);
            const nextFingerprint = fingerprint(next);
            if (nextFingerprint === workspaceCloudFingerprint) return;
            workspaceCloudFingerprint = nextFingerprint;
            applyWorkspace(data);
            scheduleSync();
        }, error => setStatus('Workspace listener failed: ' + error.message, 'error'));

        unsubscribeHistory = dbApi.onSnapshot(refs.history, snapshot => {
            const next = new Map();
            snapshot.forEach(docSnapshot => {
                const data = cleanHistoryItem(docSnapshot.data());
                if (data) next.set(docSnapshot.id, data);
            });
            const changed = fingerprint([...next.entries()]) !== fingerprint([...remoteHistory.entries()]);
            if (!changed) return;
            applyHistoryMap(next);
            scheduleSync();
        }, error => setStatus('History listener failed: ' + error.message, 'error'));
    }

    async function handleAuthState(user) {
        currentUser = user || null;
        updateAccountUI(currentUser);
        unsubscribeWorkspace?.();
        unsubscribeHistory?.();
        unsubscribeWorkspace = null;
        unsubscribeHistory = null;
        workspaceCloudFingerprint = '';
        remoteHistory = new Map();
        knownRemoteHistoryIds = new Set();

        if (!currentUser) return;
        setStatus('Signed in. Loading your cloud workspace…');
        try {
            await loadUserData();
        } catch (error) {
            console.error('Firebase workspace load failed:', error);
            setStatus('Cloud sync failed: ' + (error.message || error.code || 'Unknown error'), 'error');
        }
    }

    async function ensureReady() {
        if (!sdkPromise) {
            sdkPromise = Promise.all([
                import('https://www.gstatic.com/firebasejs/' + sdkVersion + '/firebase-app.js'),
                import('https://www.gstatic.com/firebasejs/' + sdkVersion + '/firebase-auth.js'),
                import('https://www.gstatic.com/firebasejs/' + sdkVersion + '/firebase-firestore.js')
            ]).then(([appModule, authModule, firestoreModule]) => {
                const firebaseApp = appModule.getApps().length
                    ? appModule.getApp()
                    : appModule.initializeApp(firebaseConfig);
                authApi = {
                    getAuth: authModule.getAuth,
                    GoogleAuthProvider: authModule.GoogleAuthProvider,
                    signInWithPopup: authModule.signInWithPopup,
                    signOut: authModule.signOut,
                    onAuthStateChanged: authModule.onAuthStateChanged
                };
                dbApi = {
                    db: firestoreModule.getFirestore(firebaseApp),
                    doc: firestoreModule.doc,
                    collection: firestoreModule.collection,
                    getDoc: firestoreModule.getDoc,
                    getDocs: firestoreModule.getDocs,
                    setDoc: firestoreModule.setDoc,
                    deleteDoc: firestoreModule.deleteDoc,
                    onSnapshot: firestoreModule.onSnapshot,
                    serverTimestamp: firestoreModule.serverTimestamp
                };
                authApi.auth = authApi.getAuth(firebaseApp);
                authApi.onAuthStateChanged(authApi.auth, user => { handleAuthState(user); });
                return true;
            });
        }
        return sdkPromise;
    }

    window.FirebaseSync = {
        init() {
            setStatus('Loading Firebase…');
            ensureReady().catch(error => {
                console.error('Firebase initialization failed:', error);
                setStatus('Firebase could not load. Check your connection and reload.', 'error');
            });
        },
        async signIn() {
            try {
                await ensureReady();
                const provider = new authApi.GoogleAuthProvider();
                provider.setCustomParameters({ prompt: 'select_account' });
                await authApi.signInWithPopup(authApi.auth, provider);
            } catch (error) {
                console.error('Firebase sign-in failed:', error);
                setStatus('Sign-in failed: ' + readableAuthError(error), 'error');
            }
        },
        async signOut() {
            try {
                await ensureReady();
                await authApi.signOut(authApi.auth);
            } catch (error) {
                console.error('Firebase sign-out failed:', error);
                setStatus('Sign-out failed: ' + (error.message || error.code || 'Unknown error'), 'error');
            }
        },
        scheduleSync,
        syncNow,
        getCurrentUser() { return currentUser; }
    };
})();