// Starred maps: the maps that users choose to keep in the list in their user
// page. Being starred is a trait of the user, not of the map.
//
// Each one is stored under /users/<uid>/starred/<mid>, along with a copy of the
// details shown in the list. The copy is required since old maps are moved to
// cold storage, where their details can't be read from without restoring them.
//
// A minimap of each is stored separately under /users/<uid>/minimaps/<mid>, so
// that it's only downloaded when it's shown. It's only accessible to the user
// that created it, and shows the map as that user sees it.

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
  return firebase.database().ref(`/users/${state.user.uid}`).update({
    [`starred/${mid}`]: null,
    [`minimaps/${mid}`]: null,
  });
}

async function saveMinimap(mid, dataUrl) {
  const uid = state.user.uid;
  const starredRef = firebase.database().ref(`/users/${uid}/starred/${mid}`);
  const minimapRef = firebase.database().ref(`/users/${uid}/minimaps/${mid}`);
  if (!(await starredRef.once('value')).exists()) return;
  await minimapRef.set(dataUrl);
  const {committed} = await starredRef.transaction(
      star => star ? Object.assign({}, star, {
        minimapAt: firebase.database.ServerValue.TIMESTAMP,
      }) : undefined,
      undefined, false);
  if (!committed) await minimapRef.remove();
}

async function readMinimap(mid) {
  return (await firebase.database()
      .ref(`/users/${state.user.uid}/minimaps/${mid}`).once('value')).val();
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
async function readMapDetails(mid, retry = true) {
  const read = async path =>
    (await firebase.database().ref(`/maps/${mid}/${path}`).once('value')).val();
  const [metadata, fullMapProps, fullMapLastOpNum, latestOpNum, latestProps] =
      await Promise.all([
        read('metadata'),
        read('payload/fullMap/props'),
        read('payload/fullMap/lastOpNum'),
        // Changes that might not be a part of the full map yet.
        read('payload/latestOperation/i/n'),
        read('payload/latestOperation/p'),
      ]);
  if (!metadata && !fullMapProps && !latestProps) return null;
  const props = Object.assign({}, fullMapProps);
  const apply = opProps => {
    if (!opProps) return;
    Object.keys(opProps).forEach(key => {
      if (opProps[key]) props[key] = opProps[key].n;
    });
  };
  const lastOpNum = fullMapLastOpNum || 0;
  if (latestOpNum > lastOpNum) {
    const count = Math.min(latestOpNum - lastOpNum - 1, 100);
    const firstNum = latestOpNum - count;
    const opsProps = await Promise.all(Array.from({length: count},
        (_, index) => read(`payload/operations/${firstNum + index}/p`)));
    // A full-map rewrite might have replaced the operations while reading them.
    if (retry && (!latestProps || opsProps.some(opProps => !opProps)) &&
        (await read('payload/fullMap/lastOpNum')) > lastOpNum) {
      return readMapDetails(mid, false);
    }
    opsProps.forEach(apply);
    apply(latestProps);
  } else if (retry && !latestOpNum && !latestProps &&
      (await read('payload/fullMap/lastOpNum')) > lastOpNum) {
    // A full-map rewrite might have cleared latestOperation while reading.
    return readMapDetails(mid, false);
  } else if (!latestOpNum && latestProps) {
    apply(latestProps);
  }
  return createMapDetails(
      props[pk.title], props[pk.longDescription],
      (metadata || {}).created, props[pk.lastModified]);
}

// Tracks whether the map that's open in the app is starred, and keeps the copy
// of its details and its minimap up to date.
class CurrentMapStar {
  constructor() {
    this.ref_ = null;
    // What's stored about the current map, or null if it's not starred.
    this.star_ = null;
    // When the map was last modified from here, which isn't otherwise known.
    this.lastSaved_ = 0;
    this.updateTimerId_ = null;

    this.minimapIsOld_ = false;
    this.minimapTimerId_ = null;
    this.isRenderingMinimap_ = false;
    // Leaving to another tab, perhaps the list of maps, or closing this one.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.updateMinimap_();
    });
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
    this.minimapIsOld_ = false;
    if (this.minimapTimerId_) {
      clearTimeout(this.minimapTimerId_);
      this.minimapTimerId_ = null;
    }
    if (ref) {
      // This also notices changes made by the same user elsewhere.
      ref.on('value', data => {
        const wasStarred = this.isStarred();
        this.star_ = data.val();
        if (state.menu) state.menu.updateUserMenu();
        if (this.star_ && this.star_.minimapAt && !this.lastSaved_ &&
            !(state.getProperty(pk.lastModified) > this.star_.minimapAt)) {
          this.minimapIsOld_ = false;
          if (this.minimapTimerId_) {
            clearTimeout(this.minimapTimerId_);
            this.minimapTimerId_ = null;
          }
        }
        // Never update the details just because they changed. If the same map
        // is open in several tabs, they would forever override each other.
        if (!wasStarred) this.mapLoaded();
      }, error => console.error(error));
    }
    if (state.menu) state.menu.updateUserMenu();
  }

  star() {
    return starMap(state.getMid(), this.getDetails_());
  }

  // Should be called whenever the map, or anything about it, is loaded.
  mapLoaded() {
    if (!this.star_) return;
    this.scheduleUpdate_();
    const {minimapAt} = this.star_;
    if (!minimapAt || state.getProperty(pk.lastModified) > minimapAt) {
      this.scheduleMinimap_();
    }
  }

  // Should be called whenever the map is modified by this user.
  mapSaved() {
    this.lastSaved_ = Date.now();
    if (!this.star_) return;
    this.scheduleUpdate_();
    this.scheduleMinimap_(true);
  }

  isMapLoaded_() {
    return !!this.star_ && !!state.getLastOpNum() && !!state.metadata;
  }

  // Updates the stored details soon, unless they are the same. Waits a bit to
  // avoid writing them after every single change.
  scheduleUpdate_() {
    if (this.updateTimerId_) return;
    this.updateTimerId_ = setTimeout(() => {
      this.updateTimerId_ = null;
      // If it's not loaded yet, this is called again once it is.
      if (!this.isMapLoaded_()) return;
      const details = this.getDetails_();
      const isSame = Object.keys(details)
          .every(key => details[key] == (this.star_[key] || null));
      if (!isSame) {
        this.ref_.transaction(
            star => star ? Object.assign({}, star, details) : undefined,
            undefined, false).catch(error => console.error(error));
      }
    }, 3000);
  }

  getDetails_() {
    return createMapDetails(
        state.getTitle(), state.getProperty(pk.longDescription),
        (state.metadata || {}).created,
        // Not always known here, so never go back to an earlier time.
        Math.max(state.getProperty(pk.lastModified) || 0, this.lastSaved_,
            (this.star_ || {}).lastModified || 0));
  }

  // Minimaps are larger and slower to create than the rest of the details, so
  // they are updated after edits pause.
  scheduleMinimap_(resetTimer = false) {
    this.minimapIsOld_ = true;
    if (this.minimapTimerId_) {
      if (!resetTimer) return;
      clearTimeout(this.minimapTimerId_);
    }
    this.minimapTimerId_ = setTimeout(() => {
      this.minimapTimerId_ = null;
      this.updateMinimap_();
    }, 3000);
  }

  // Whether this is a read-only view of a map that the user can also edit. The
  // list links to where it's edited, so its minimap should come from there.
  // Otherwise, having both open would keep replacing one with the other.
  async isAlsoEditableElsewhere_() {
    if (!state.isReadOnly()) return false;
    const path = `/users/${state.user.uid}/secrets/${state.getMid()}`;
    return (await firebase.database().ref(path).once('value')).exists();
  }

  async updateMinimap_() {
    if (!this.minimapIsOld_ || this.isRenderingMinimap_ ||
        !this.isMapLoaded_()) {
      return;
    }
    const ref = this.ref_;
    this.isRenderingMinimap_ = true;
    this.minimapIsOld_ = false;
    try {
      if (await this.isAlsoEditableElsewhere_()) return;
      const minimap = await renderMinimap();
      // It might have been unstarred, or replaced by another map, meanwhile.
      if (!this.star_ || this.ref_ != ref) return;
      if (minimap) {
        await saveMinimap(state.getMid(), minimap);
      } else {
        this.scheduleMinimap_();
      }
    } catch (error) {
      // It's not important enough to bother the user or to try again.
      console.error(error);
    } finally {
      this.isRenderingMinimap_ = false;
      if (this.minimapIsOld_ && !this.minimapTimerId_) {
        this.scheduleMinimap_();
      }
    }
  }
}
