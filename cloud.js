// Connexion, bateaux, rôles et synchronisation (Firebase Auth + Firestore).
import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signOut
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, getDoc, setDoc, deleteDoc, collection, getDocs, query, orderBy
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// Limite Firestore : 1 Mo par document. On garde une marge pour les photos.
const MAX_ENTRY_BYTES = 900000;
const RANDOM_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
// Cache local Firestore : on consulte et on saisit même sans réseau, la synchro se fait ensuite
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

let state = { status: 'signedOut' };

function emit(next) {
  state = next;
  window.yachtState = next;
  document.dispatchEvent(new CustomEvent('cloud:state', { detail: next }));
}

function currentUid() {
  if (!auth.currentUser) throw new Error('Connexion requise.');
  return auth.currentUser.uid;
}

function currentBoatId() {
  if (state.status !== 'ready') throw new Error('Aucun bateau sélectionné.');
  return state.boatId;
}

function entriesCol() {
  return collection(db, 'boats', currentBoatId(), 'entries');
}

function randomCode(length = 8) {
  const values = new Uint32Array(length);
  crypto.getRandomValues(values);
  return Array.from(values, (v) => RANDOM_CHARS[v % RANDOM_CHARS.length]).join('');
}

// Hors ligne, Firestore garde l'écriture en file d'attente : on ne bloque pas l'interface
function queued(promise) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(resolve, 3000))]);
}

// Supprime les valeurs undefined (refusées par Firestore) et ajoute l'auteur
function cleanEntry(entry) {
  return JSON.parse(JSON.stringify({ ...entry, createdBy: currentUid() }));
}

// Recalcule l'état : connecté ? profil ? bateau ?
async function refreshState() {
  const user = auth.currentUser;
  if (!user) return emit({ status: 'signedOut' });

  const mine = await getDoc(doc(db, 'users', user.uid));
  if (!mine.exists()) return emit({ status: 'noBoat', email: user.email });

  const { boatId, role } = mine.data();
  const boat = await getDoc(doc(db, 'boats', boatId));
  emit({
    status: 'ready',
    email: user.email,
    boatId,
    role,
    boatName: boat.exists() ? boat.data().name : ''
  });
}

// Interface de l'application : même API que l'ancienne base locale
const JournalDB = {
  async getAll() {
    if (state.status !== 'ready') return [];
    const snap = await getDocs(query(entriesCol(), orderBy('timestamp', 'desc')));
    return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  },

  async add(entry) {
    const data = cleanEntry(entry);
    if (new Blob([JSON.stringify(data)]).size > MAX_ENTRY_BYTES) {
      throw new Error('Entrée trop lourde à cause des photos : réduisez leur nombre ou leur taille.');
    }
    await queued(setDoc(doc(entriesCol(), entry.id), data));
  },

  async delete(id) {
    await queued(deleteDoc(doc(entriesCol(), id)));
  },

  async clear() {
    const snap = await getDocs(entriesCol());
    await Promise.all(snap.docs.map((d) => queued(deleteDoc(d.ref))));
  },

  async importMany(entries) {
    await Promise.all(entries.map((e) => {
      const id = e.id || crypto.randomUUID();
      const data = cleanEntry({ ...e, id, timestamp: e.timestamp || new Date().toISOString() });
      return setDoc(doc(entriesCol(), id), data);
    }));
    return entries.length;
  }
};

window.JournalDB = JournalDB;

// Actions de compte, de bateau et d'invitation (appelées par l'interface)
window.YachtCloud = {
  register(email, password) {
    return createUserWithEmailAndPassword(auth, email, password);
  },

  signIn(email, password) {
    return signInWithEmailAndPassword(auth, email, password);
  },

  signOut() {
    return signOut(auth);
  },

  // Le créateur devient capitaine
  async createBoat(name) {
    const uid = currentUid();
    const ref = doc(collection(db, 'boats'));
    await setDoc(ref, { name, captainUid: uid, createdAt: new Date().toISOString() });
    await setDoc(doc(db, 'users', uid), {
      boatId: ref.id,
      role: 'capitaine',
      email: auth.currentUser.email
    });
    await refreshState();
  },

  // Rejoindre avec un code : le rôle est celui défini par l'invitation
  async joinBoat(code) {
    const uid = currentUid();
    const invite = await getDoc(doc(db, 'invites', code));
    if (!invite.exists()) throw new Error('Code d’invitation introuvable.');
    const { boatId, role } = invite.data();
    await setDoc(doc(db, 'users', uid), {
      boatId,
      role,
      inviteCode: code,
      email: auth.currentUser.email
    });
    await refreshState();
  },

  // Seul le capitaine peut créer un code (vérifié par les règles Firestore)
  async createInvite(role) {
    const code = randomCode();
    await setDoc(doc(db, 'invites', code), {
      boatId: currentBoatId(),
      role,
      createdBy: currentUid(),
      createdAt: new Date().toISOString()
    });
    return code;
  }
};

onAuthStateChanged(auth, () => {
  refreshState().catch((err) => emit({ status: 'error', message: err.message }));
});
