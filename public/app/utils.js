function createAndAppendDivWithClass(parent, className) {
  const result = document.createElement('div');
  if (className) result.className = className;
  parent.appendChild(result);
  return result;
//  parent.insertAdjacentHTML(
//      'beforeend', `<div${className? ` class="${className}"` : ''}></div>`);
//  return parent.lastChild;
}

// Returns the full URL of a map. Without a secret the map is read-only.
function getMapUrl(mid, secret) {
  let query = `mid=${encodeURIComponent(mid)}`;
  if (secret) query += `&secret=${encodeURIComponent(secret)}`;
  return new URL(`index.html?${query}`, window.location.href).href;
}

function hashString(s) {
  // http://stackoverflow.com/a/15710692
  return s.split('').reduce((a, b) => {
    a = ((a << 5) - a) + b.charCodeAt(0);
    return a & a;
  }, 0);
}

function clamp(min, num, max) {
  return Math.min(max, Math.max(min, num));
}

function debug(s) {
  if (!state.isProd) console.log(s);
}

function sanitizeFilename(input) {
  const replacement = '_';
  return input
      .replace(/[/?<>\\:*|":]/g, replacement)
      .replace(/[\x00-\x1f\x80-\x9f]/g, replacement)
      .replace(/^\.+$/, replacement)
      .replace(/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i, replacement)
      .replace(/[. ]+$/, replacement);
}
