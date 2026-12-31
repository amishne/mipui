// Everything about users: logging in and out, and managing the account.
//
// Mipui requires no registration, but the database rules do require a user, so
// anyone who isn't logged in is signed in as an anonymous user. "Logged in"
// always means having an actual account.
//
// Everything stored about a user is under /users/<uid>/ in the database, and is
// only accessible to that user:
// * secrets/<mid>: the secrets of maps that the user can edit. The database
//   rules rely on it whenever a map is written.
// * starred/<mid> and minimaps/<mid>: see stars.js.

// Called whenever the user changes, or logs in while remaining the same user.
let onUserChanged = null;

function initializeFirebaseApp(mode) {
  const config = mode == 'prod' ? {
    apiKey: 'AIzaSyA7tcZVmhwYyV4ygmEEuB1RKwgBZZC7HsQ',
    authDomain: 'mipui-prod.firebaseapp.com',
    databaseURL: 'https://mipui-prod.firebaseio.com',
    projectId: 'mipui-prod',
  } : {
    apiKey: 'AIzaSyAP7CfYeh9_DWmKqTPI_-etKuhYFggaYy4',
    authDomain: 'mipui-dev.firebaseapp.com',
    databaseURL: 'https://mipui-dev.firebaseio.com',
    projectId: 'mipui-dev',
  };
  firebase.initializeApp(config);
  firebase.database.enableLogging(false);
}

function getAppMode() {
  return window.location.href.match(/^https?:\/\/(www\.)?mipui.net\/.*/) ?
    'prod' : 'dev';
}

// Starts following who the current user is. The callback is called with null if
// there isn't any, which never happens if createAnonymousUsers is true.
function initAuth(callback, createAnonymousUsers) {
  onUserChanged = callback;
  // This is first called only once Firebase knows whether there's an existing
  // user from a previous visit. Signing in anonymously any earlier than that
  // would log out whoever is logged in.
  // Tokens change when users do, but also when an anonymous user becomes an
  // account in another tab.
  firebase.auth().onIdTokenChanged(user => {
    if (user || !createAnonymousUsers) {
      onUserChanged(user);
      return;
    }
    firebase.auth().signInAnonymously()
        .catch(() => setStatus(Status.AUTH_ERROR));
  });
}

function isLoggedIn() {
  return !!state.user && !state.user.isAnonymous;
}

function getUserEmail() {
  // The email of an anonymous user that became a Google account is only set in
  // the provider data.
  return state.user.email ||
      state.user.providerData.map(provider => provider.email)
          .find(email => email) || '';
}

// The URL of the user's picture, or null. Only Google accounts have one.
function getUserPhoto() {
  return state.user.photoURL ||
      state.user.providerData.map(provider => provider.photoURL)
          .find(url => url) || null;
}

// Whether the current user logs in with a password (and not with Google).
function hasPassword() {
  return state.user.providerData.some(
      provider =>
        provider.providerId == firebase.auth.EmailAuthProvider.PROVIDER_ID);
}

// If this is a new account then the anonymous user becomes that account, rather
// than being replaced. This keeps the user ID, and thus everything stored under
// it. The same goes for createAccount.
async function logInWithGoogle() {
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({prompt: 'select_account'});
  const {currentUser} = firebase.auth();
  // Popups are blocked unless they open immediately, so don't wait for anything
  // before this.
  if (!currentUser || !currentUser.isAnonymous) {
    await firebase.auth().signInWithPopup(provider);
    return;
  }
  try {
    await currentUser.linkWithPopup(provider);
  } catch (error) {
    const accountExists = [
      'auth/credential-already-in-use', 'auth/email-already-in-use',
    ].includes(error.code);
    if (!accountExists || !error.credential) throw error;
    await logInToExistingAccount_(
        () => firebase.auth().signInWithCredential(error.credential));
    return;
  }
  onUserChanged(firebase.auth().currentUser);
}

function logInWithPassword(email, password) {
  return logInToExistingAccount_(
      () => firebase.auth().signInWithEmailAndPassword(email, password));
}

async function createAccount(email, password) {
  const {currentUser} = firebase.auth();
  if (currentUser && currentUser.isAnonymous) {
    await currentUser.linkWithCredential(
        firebase.auth.EmailAuthProvider.credential(email, password));
  } else {
    await firebase.auth().createUserWithEmailAndPassword(email, password);
  }
  const user = firebase.auth().currentUser;
  onUserChanged(user);
  // The account is usable either way, so don't wait for this nor fail.
  user.sendEmailVerification().catch(error => console.error(error));
}

// Logging in to an existing account replaces the anonymous user, so copy the
// secrets it knows into the account. Otherwise the user could lose the ability
// to edit maps they've just been editing.
async function logInToExistingAccount_(logIn) {
  const {currentUser} = firebase.auth();
  const anonymousUser =
      currentUser && currentUser.isAnonymous ? currentUser : null;
  const readSecrets = async uid =>
    (await firebase.database().ref(`/users/${uid}/secrets`).once('value'))
        .val() || {};
  // Must be read now, since it's inaccessible once logged in.
  const anonymousSecrets =
      anonymousUser ? await readSecrets(anonymousUser.uid) : {};
  const {user} = await logIn();
  if (!anonymousUser) return;
  if (Object.keys(anonymousSecrets).length > 0) {
    // What the account already knows takes precedence.
    const secrets =
        Object.assign({}, anonymousSecrets, await readSecrets(user.uid));
    await firebase.database().ref(`/users/${user.uid}/secrets`).update(secrets);
  }
  // Nobody can ever use it again. It's harmless if this fails.
  anonymousUser.delete().catch(error => console.error(error));
}

function logOut() {
  return firebase.auth().signOut();
}

function sendPasswordReset(email) {
  return firebase.auth().sendPasswordResetEmail(email).catch(error => {
    // Don't disclose who has an account.
    if (error.code != 'auth/user-not-found') throw error;
  });
}

// Firebase requires a recent log-in for sensitive changes. The password is
// ignored for users who don't have one.
function confirmIdentity_(password) {
  const {currentUser} = firebase.auth();
  if (!hasPassword()) {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({prompt: 'select_account'});
    return currentUser.reauthenticateWithPopup(provider);
  }
  return currentUser.reauthenticateWithCredential(
      firebase.auth.EmailAuthProvider.credential(getUserEmail(), password));
}

async function changePassword(currentPassword, newPassword) {
  await confirmIdentity_(currentPassword);
  await firebase.auth().currentUser.updatePassword(newPassword);
}

// Deletes the account and everything stored about the user. Maps aren't stored
// under the user, so they remain.
async function deleteAccount(password) {
  await confirmIdentity_(password);
  const {currentUser} = firebase.auth();
  await firebase.database().ref(`/users/${currentUser.uid}`).remove();
  await currentUser.delete();
}

// Returns an explanation of a failed log-in, or null if it's not really an
// error.
function getAuthErrorMessage(error) {
  // Depending on the project's settings, this might be all that Firebase says
  // about a wrong email or password.
  if (/INVALID_LOGIN_CREDENTIALS/.test(error.message)) {
    return 'Wrong email or password.';
  }
  switch (error.code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return null;
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-credential':
      return 'Wrong email or password.';
    case 'auth/email-already-in-use':
      return 'There\'s already an account with this email.';
    case 'auth/invalid-email':
      return 'This isn\'t a valid email.';
    case 'auth/weak-password':
      return 'The password must have at least 6 characters.';
    case 'auth/user-mismatch':
      return 'This isn\'t the account you\'re logged in to.';
    case 'auth/too-many-requests':
      return 'Too many attempts, try again later.';
    case 'auth/popup-blocked':
      return 'The browser blocked the log-in window. Allow it and try again.';
    case 'auth/network-request-failed':
      return 'Can\'t connect, check your internet connection.';
    default:
      return error.message || 'Something went wrong, try again.';
  }
}
