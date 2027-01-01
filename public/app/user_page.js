// The user page: lists the maps that the user starred, and manages the account.

// The parts of the app's state that are also used by the code shared with this
// page.
const state = {
  user: null,
  dialog: null,
};

class UserPage {
  constructor() {
    this.uid_ = null;
    // Both are by map ID.
    this.starred_ = {};
    this.secrets_ = {};
    // The maps whose details were already compared with the database.
    this.refreshedMids_ = new Set();
    // Map ID -> {minimapAt, dataUrl}
    this.minimaps_ = new Map();
    // Minimaps are only downloaded once they are about to be visible.
    this.minimapObserver_ = new IntersectionObserver(entries => {
      entries.filter(entry => entry.isIntersecting).forEach(({target}) => {
        this.minimapObserver_.unobserve(target);
        this.loadMinimap_(target.dataset.mid, target);
      });
    }, {rootMargin: '200px'});
  }

  start() {
    const onClick = (id, callback) => {
      document.getElementById(id).onclick = callback;
    };
    onClick('logInButton', () => new UserDialog().show());
    onClick('logOutButton', () => {
      logOut().catch(error => this.showError_(error));
    });
    onClick('changePasswordButton', () => new ChangePasswordDialog().show());
    onClick('deleteAccountButton', () => new DeleteAccountDialog().show());
    onClick('starAllButton', () => this.starAll_());
    document.onkeydown = event => {
      if (state.dialog && event.key == 'Escape') state.dialog.cancel();
    };
    initializeFirebaseApp(getAppMode());
    initAuth(user => this.userChanged_(user), false);
  }

  userChanged_(user) {
    state.user = user;
    const uid = isLoggedIn() ? user.uid : null;
    document.getElementById('loggedOut').hidden = !!uid;
    document.getElementById('account').hidden = !uid;
    if (uid) {
      document.getElementById('email').textContent = getUserEmail();
      document.getElementById('changePasswordButton').hidden = !hasPassword();
    }
    // This is also called when nothing important changed.
    if (uid && uid == this.uid_) return;
    if (uid != this.uid_ && state.dialog) state.dialog.cancel();
    if (this.uid_) {
      firebase.database().ref(`/users/${this.uid_}/starred`).off();
      firebase.database().ref(`/users/${this.uid_}/secrets`).off();
    }
    this.uid_ = uid;
    this.starred_ = {};
    this.secrets_ = {};
    this.refreshedMids_.clear();
    this.minimaps_.clear();
    // Don't leave anything behind in the page after logging out.
    this.updateList_();
    document.getElementById('maps').hidden = true;
    this.showMessage_(uid ? 'Loading...' : '');
    if (uid) this.listen_();
  }

  listen_() {
    const uid = this.uid_;
    const listen = (path, callback) => {
      firebase.database().ref(`/users/${uid}/${path}`).on('value', data => {
        callback(data.val() || {});
      }, error => {
        // Expected while logging out.
        if (uid == this.uid_) this.showError_(error);
      });
    };
    let loadedStarred = false;
    let loadedSecrets = false;
    const update = () => {
      if (!loadedStarred || !loadedSecrets) return;
      this.showMessage_('');
      document.getElementById('maps').hidden = false;
      this.updateList_();
      this.refreshDetails_();
    };
    listen('starred', starred => {
      this.starred_ = starred;
      loadedStarred = true;
      update();
    });
    listen('secrets', secrets => {
      this.secrets_ = secrets;
      loadedSecrets = true;
      update();
    });
  }

  // Maps might have been modified by others since their details were stored.
  // Maps in cold storage can't be read, but those weren't modified lately.
  refreshDetails_() {
    const uid = this.uid_;
    Object.keys(this.starred_).forEach(async mid => {
      if (this.refreshedMids_.has(mid)) return;
      this.refreshedMids_.add(mid);
      try {
        const details = await readMapDetails(mid);
        const star = this.starred_[mid];
        // Make sure it's still relevant.
        if (!details || !star || uid != this.uid_) return;
        const isNewer = !star.created ||
            (details.lastModified || 0) > (star.lastModified || 0);
        if (isNewer) {
          await getStarredRef(mid).transaction(
              star => star ? Object.assign({}, star, details) : undefined,
              undefined, false);
        }
      } catch (error) {
        // What's already shown is good enough.
        console.error(error);
      }
    });
  }

  updateList_() {
    const list = document.querySelector('#mapList tbody');
    const getTime = mid =>
      this.starred_[mid].lastModified || this.starred_[mid].created || 0;
    const mids = Object.keys(this.starred_)
        .sort((mid1, mid2) => getTime(mid2) - getTime(mid1));
    this.minimapObserver_.disconnect();
    list.innerHTML = '';
    mids.forEach(mid => list.appendChild(this.createRow_(mid)));
    document.getElementById('mapList').hidden = mids.length == 0;
    document.getElementById('noMaps').hidden = mids.length > 0;
    document.getElementById('starAllButton').disabled =
        this.getUnstarredMids_().length == 0;
  }

  createRow_(mid) {
    const {title, description, created, lastModified} = this.starred_[mid];
    const secret = this.secrets_[mid];
    const name = title || 'Unnamed';
    const row = document.createElement('tr');

    const starButton = document.createElement('button');
    starButton.className = 'star-button';
    starButton.title = 'Unstar';
    starButton.setAttribute('aria-label', `Unstar ${name}`);
    starButton.onclick = () => new UnstarDialog(mid, secret, name).show();
    row.insertCell().appendChild(starButton);

    const url = getMapUrl(mid, secret);
    row.insertCell().appendChild(this.createMinimap_(mid, url));

    const nameCell = row.insertCell();
    const link = document.createElement('a');
    link.className = 'map-name';
    link.href = url;
    link.textContent = name;
    nameCell.appendChild(link);
    if (description) {
      createAndAppendDivWithClass(nameCell, 'map-description')
          .textContent = description;
    }
    const links = createAndAppendDivWithClass(nameCell, 'map-links');
    this.addLink_(links, 'Open read-only', name, getMapUrl(mid));
    if (secret) this.addLink_(links, 'Open editable', name, url);

    this.addDate_(row, created, 'Created');
    this.addDate_(row, lastModified, 'Last modified');
    return row;
  }

  addLink_(parent, text, mapName, url) {
    const link = document.createElement('a');
    link.href = url;
    link.textContent = text;
    link.setAttribute('aria-label', `${text}: ${mapName}`);
    parent.appendChild(link);
  }

  createMinimap_(mid, url) {
    const link = document.createElement('a');
    link.className = 'minimap';
    link.href = url;
    link.dataset.mid = mid;
    // The name next to it is the same link.
    link.tabIndex = -1;
    link.setAttribute('aria-hidden', 'true');
    const {minimapAt} = this.starred_[mid];
    const minimap = this.minimaps_.get(mid);
    if (minimap) this.showMinimap_(link, minimap.dataUrl);
    if (!minimapAt) {
      // Creating a minimap requires loading the entire map.
      link.textContent = 'Open the map to add a preview';
    } else if (!minimap || minimap.minimapAt != minimapAt) {
      this.minimapObserver_.observe(link);
    }
    return link;
  }

  async loadMinimap_(mid, link) {
    const uid = this.uid_;
    const {minimapAt} = this.starred_[mid] || {};
    try {
      const dataUrl = await readMinimap(mid);
      if (!dataUrl || uid != this.uid_) return;
      this.minimaps_.set(mid, {minimapAt, dataUrl});
      this.showMinimap_(link, dataUrl);
    } catch (error) {
      console.error(error);
    }
  }

  showMinimap_(link, dataUrl) {
    const image = document.createElement('img');
    image.src = dataUrl;
    image.alt = '';
    link.replaceChildren(image);
  }

  addDate_(row, time, label) {
    const cell = row.insertCell();
    // Phones show this instead of the table header.
    cell.dataset.label = label;
    if (!time) {
      cell.textContent = 'Unknown';
      return;
    }
    const date = new Date(time);
    cell.textContent = date.toLocaleDateString(
        undefined, {year: 'numeric', month: 'short', day: 'numeric'});
    cell.title = date.toLocaleString();
  }

  // Every map that was ever opened for editing has its secret stored.
  getUnstarredMids_() {
    return Object.keys(this.secrets_).filter(mid => !this.starred_[mid]);
  }

  starAll_() {
    new StarAllDialog(this.getUnstarredMids_()).show();
  }

  showMessage_(text) {
    document.getElementById('pageMessage').textContent = text;
  }

  showError_(error) {
    this.showMessage_(getAuthErrorMessage(error));
  }
}

window.onload = () => new UserPage().start();
