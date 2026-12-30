// Starred maps: the maps that users choose to keep in the list in their user
// page. Being starred is a trait of the user, not of the map.
//
// Each one is stored under /users/<uid>/starred/<mid>, along with a copy of the
// details shown in the list. The copy is required since old maps are moved to
// cold storage, where their details can't be read from without restoring them.

function getStarredRef(mid) {
  return firebase.database().ref(
      `/users/${state.user.uid}/starred${mid ? `/${mid}` : ''}`);
}

// The details may be null, if they're unknown.
function starMap(mid, details) {
  return getStarredRef(mid).set(Object.assign({}, details, {
    starredAt: firebase.database.ServerValue.TIMESTAMP,
  }));
}

function unstarMap(mid) {
  return getStarredRef(mid).remove();
}

// Database values can't be undefined.
function createMapDetails(title, description, created, lastModified) {
  return {
    title: title || null,
    description: description || null,
    created: created || null,
    lastModified: lastModified || null,
  };
}

// Reads the details of a map, or null if it's not in the database. This only
// reads a few small values, never the content of the map.
async function readMapDetails(mid) {
  const read = async path =>
    (await firebase.database().ref(`/maps/${mid}/${path}`).once('value')).val();
  const [metadata, props, latestProps] = await Promise.all([
    read('metadata'),
    read('payload/fullMap/props'),
    // Changes that might not be a part of the full map yet.
    read('payload/latestOperation/p'),
  ]);
  if (!metadata && !props && !latestProps) return null;
  const getProperty = key => {
    const change = (latestProps || {})[key];
    // Operations have both the old and the new values, and omit missing ones.
    return change ? change.n : (props || {})[key];
  };
  return createMapDetails(
      getProperty(pk.title), getProperty(pk.longDescription),
      (metadata || {}).created, getProperty(pk.lastModified));
}

// Tracks whether the map that's open in the app is starred, and keeps the copy
// of its details up to date.
class CurrentMapStar {
  constructor() {
    this.ref_ = null;
    // What's stored about the current map, or null if it's not starred.
    this.star_ = null;
    // When the map was last modified from here, which isn't otherwise known.
    this.lastSaved_ = 0;
    this.updateTimerId_ = null;
  }

  isStarred() {
    return !!this.star_;
  }

  // Should be called whenever the user or the map changes.
  refresh() {
    const mid = state.getMid();
    const ref = isLoggedIn() && mid ? getStarredRef(mid) : null;
    if (this.ref_ && ref && this.ref_.isEqual(ref)) return;
    if (this.ref_) this.ref_.off();
    this.ref_ = ref;
    this.star_ = null;
    this.lastSaved_ = 0;
    if (ref) {
      // This also notices changes made by the same user elsewhere.
      ref.on('value', data => {
        this.star_ = data.val();
        this.starChanged_();
      }, error => console.error(error));
    }
    this.starChanged_();
  }

  starChanged_() {
    if (state.menu) state.menu.updateUserMenu();
    if (this.star_) this.scheduleUpdate();
  }

  star() {
    return starMap(state.getMid(), this.getDetails_());
  }

  // Should be called whenever the map is modified by this user.
  mapSaved() {
    this.lastSaved_ = Date.now();
    this.scheduleUpdate();
  }

  // Updates the stored details soon, unless they are the same. Waits a bit to
  // avoid writing them after every single change.
  scheduleUpdate() {
    if (!this.star_ || this.updateTimerId_) return;
    this.updateTimerId_ = setTimeout(() => {
      this.updateTimerId_ = null;
      // The map isn't loaded yet, and this is called again once it is.
      if (!this.star_ || !state.getLastOpNum() || !state.metadata) return;
      const details = this.getDetails_();
      const isSame = Object.keys(details)
          .every(key => details[key] == (this.star_[key] || null));
      if (!isSame) {
        this.ref_.update(details).catch(error => console.error(error));
      }
    }, 3000);
  }

  getDetails_() {
    return createMapDetails(
        state.getTitle(), state.getProperty(pk.longDescription),
        (state.metadata || {}).created,
        Math.max(state.getProperty(pk.lastModified) || 0, this.lastSaved_));
  }
}
