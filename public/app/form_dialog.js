// A dialog with text fields, which stays open and shows a message on failure.
class FormDialog extends Dialog {
  constructor() {
    super();
    this.form_ = null;
    this.message_ = null;
  }

  show() {
    super.show();
    // Handle these keys here, since otherwise pressing Enter on any button
    // would also accept the dialog.
    this.overlay_.onkeydown = event => {
      if (event.key == 'Enter') {
        event.stopPropagation();
        if (event.target.tagName == 'INPUT') {
          event.preventDefault();
          this.accept();
        }
      }
    };
    const firstInput = this.dialogElement_.querySelector('input');
    if (firstInput) firstInput.focus();
  }

  showDialogContent_() {
    // Password managers look for a form.
    this.form_ = document.createElement('form');
    this.form_.onsubmit = event => event.preventDefault();
    this.dialogElement_.appendChild(this.form_);
    this.showFormContent_();
    this.message_ =
        createAndAppendDivWithClass(this.form_, 'modal-dialog-message');
    this.message_.setAttribute('role', 'status');
  }

  // The autocomplete value tells browsers what to fill in the field.
  addField_(name, type, autocomplete) {
    const label = document.createElement('label');
    label.className = 'modal-dialog-field';
    label.textContent = name;
    const input = document.createElement('input');
    input.type = type;
    input.autocomplete = autocomplete;
    label.appendChild(input);
    this.form_.appendChild(label);
    return input;
  }

  addText_(text) {
    const element =
        createAndAppendDivWithClass(this.form_, 'modal-dialog-text');
    element.textContent = text;
    return element;
  }

  async accept() {
    if (this.acceptButton_.disabled) return;
    await this.attempt_(() => this.act_(), true);
  }

  // Performs an action while the dialog can't be accepted.
  async attempt_(action, closeWhenDone) {
    if (this.acceptButton_.disabled) return;
    this.showMessage_('');
    this.acceptButton_.textContent = this.getActivatedAcceptButtonText_();
    this.acceptButton_.disabled = true;
    try {
      await action();
      // It might have been canceled meanwhile.
      if (closeWhenDone && state.dialog == this) this.close_();
    } catch (error) {
      this.showMessage_(getAuthErrorMessage(error) || '', true);
    }
    this.acceptButton_.textContent = this.getAcceptButtonText_();
    this.acceptButton_.disabled = false;
  }

  showMessage_(text, isError) {
    this.message_.textContent = text;
    this.message_.classList.toggle('modal-dialog-warning', !!isError);
  }

  showFormContent_() {
    throw new Error('Missing form content.');
  }
}
