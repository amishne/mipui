// Lets the user log in, or create an account.
class UserDialog extends FormDialog {
  constructor() {
    super();
    this.isNewAccount_ = false;
  }

  getTitle_() {
    return 'Log in';
  }
  getAcceptButtonText_() {
    return this.isNewAccount_ ? 'Create account' : 'Log in';
  }
  getActivatedAcceptButtonText_() {
    return this.isNewAccount_ ? 'Creating...' : 'Logging in...';
  }

  showFormContent_() {
    const googleButton = document.createElement('button');
    googleButton.type = 'button';
    googleButton.className = 'modal-dialog-button google-button';
    googleButton.textContent = 'Continue with Google';
    googleButton.onclick = () => this.attempt_(() => logInWithGoogle(), true);
    this.form_.appendChild(googleButton);

    this.emailInput_ = this.addField_('Email', 'email', 'username');
    this.passwordInput_ =
        this.addField_('Password', 'password', 'current-password');

    const links = createAndAppendDivWithClass(this.form_, 'modal-dialog-links');
    this.modeLink_ = this.addLink_(links, 'Create an account', () => {
      this.isNewAccount_ = !this.isNewAccount_;
      this.updateMode_();
    });
    this.resetLink_ = this.addLink_(links, 'Forgot your password?', () => {
      this.attempt_(() => this.resetPassword_(), false);
    });

    createAndAppendDivWithClass(this.form_, 'modal-dialog-details').innerHTML =
        'By continuing you agree to the ' +
        '<a href="../docs/terms_of_service.html" target="_blank">' +
        'terms of service</a> and the ' +
        '<a href="../docs/privacy_policy.html" target="_blank">' +
        'privacy policy</a>.';
  }

  addLink_(parent, text, callback) {
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'link-button';
    link.textContent = text;
    link.onclick = callback;
    parent.appendChild(link);
    return link;
  }

  updateMode_() {
    this.dialogElement_.querySelector('.modal-dialog-title').textContent =
        this.isNewAccount_ ? 'Create an account' : 'Log in';
    this.passwordInput_.autocomplete =
        this.isNewAccount_ ? 'new-password' : 'current-password';
    this.modeLink_.textContent = this.isNewAccount_ ?
      'I already have an account' : 'Create an account';
    this.resetLink_.style.display = this.isNewAccount_ ? 'none' : '';
    this.acceptButton_.textContent = this.getAcceptButtonText_();
    this.showMessage_('');
    this.emailInput_.focus();
  }

  async resetPassword_() {
    const email = this.emailInput_.value.trim();
    if (!email) throw new Error('Fill in your email first.');
    await sendPasswordReset(email);
    this.showMessage_(
        'If there\'s an account with this email, a message with a link to ' +
        'change its password is on its way.');
  }

  async act_() {
    const email = this.emailInput_.value.trim();
    const password = this.passwordInput_.value;
    if (!email || !password) {
      throw new Error('Fill in your email and password.');
    }
    await (this.isNewAccount_ ?
      createAccount(email, password) : logInWithPassword(email, password));
  }
}
