// The dialogs that are only available in the user page.

class ChangePasswordDialog extends FormDialog {
  getTitle_() { return 'Change password'; }
  getAcceptButtonText_() { return 'Change'; }
  getActivatedAcceptButtonText_() { return 'Changing...'; }

  showFormContent_() {
    this.currentInput_ =
        this.addField_('Current password', 'password', 'current-password');
    this.newInput_ = this.addField_('New password', 'password', 'new-password');
  }

  async act_() {
    if (!this.currentInput_.value || !this.newInput_.value) {
      throw new Error('Fill in both passwords.');
    }
    await changePassword(this.currentInput_.value, this.newInput_.value);
  }
}

class DeleteAccountDialog extends FormDialog {
  constructor() {
    super();
    this.passwordInput_ = null;
  }

  getTitle_() { return 'Delete account'; }
  getAcceptButtonText_() { return 'Delete account'; }
  getActivatedAcceptButtonText_() { return 'Deleting...'; }

  showFormContent_() {
    this.addText_(
        'Your account and your list of starred maps will be permanently ' +
        'deleted.');
    this.addText_(
        'The maps themselves won\'t be deleted, and anyone who has their URLs ' +
        'can still open them. Save the URLs of maps you might want to find ' +
        'again.');
    if (hasPassword()) {
      this.passwordInput_ =
          this.addField_('Password', 'password', 'current-password');
    } else {
      this.addText_('You\'ll be asked to log in with Google once more.');
    }
  }

  async act_() {
    if (this.passwordInput_ && !this.passwordInput_.value) {
      throw new Error('Fill in your password.');
    }
    await deleteAccount(this.passwordInput_ && this.passwordInput_.value);
  }
}

class StarAllDialog extends FormDialog {
  constructor(mids) {
    super();
    this.mids_ = mids;
  }

  getTitle_() { return 'Star all maps'; }
  getAcceptButtonText_() { return 'Star all'; }
  getActivatedAcceptButtonText_() { return 'Starring...'; }

  showFormContent_() {
    const count = this.mids_.length;
    this.addText_(count == 1 ?
      '1 map will be added to your list.' :
      `${count} maps will be added to your list.`);
    this.addText_(
        'This might include maps that other people made and let you edit.');
  }

  async act_() {
    // A few at a time, since there might be hundreds.
    for (let i = 0; i < this.mids_.length; i += 20) {
      await Promise.all(this.mids_.slice(i, i + 20).map(
          async mid => starMap(mid, await readMapDetails(mid))));
    }
  }
}
