// Warns that the user might not be able to find the map again.
class UnstarDialog extends FormDialog {
  constructor(mid, secret, title) {
    super();
    this.mid_ = mid;
    this.secret_ = secret;
    this.mapTitle_ = title;
  }

  getTitle_() { return 'Unstar map'; }
  getAcceptButtonText_() { return 'Unstar'; }
  getActivatedAcceptButtonText_() { return 'Unstarring...'; }

  showFormContent_() {
    this.addText_(
        `"${this.mapTitle_}" will be removed from your list of maps. The map ` +
        'itself won\'t be deleted, but its URL is the only way to find it.');
    this.addText_(
        'Save this URL somewhere if you might ever want to open it again:');
    const input = this.addField_(
        this.secret_ ? 'URL for editing' : 'URL for viewing', 'text', 'off');
    input.readOnly = true;
    input.value = getMapUrl(this.mid_, this.secret_);
    input.onfocus = () => input.select();
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'link-button';
    copyButton.textContent = 'Copy URL';
    copyButton.onclick = async () => {
      try {
        await navigator.clipboard.writeText(input.value);
        this.showMessage_('Copied.');
      } catch (error) {
        // Not allowed, so let the user copy it.
        input.focus();
      }
    };
    this.form_.appendChild(copyButton);
  }

  act_() {
    return unstarMap(this.mid_);
  }
}
