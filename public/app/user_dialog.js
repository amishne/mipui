class UserDialog extends Dialog {
  getTitle_() {
    return 'Log in';
  }
  getAcceptButtonText_() {
    return null;
  }
  showDialogContent_() {
    createAndAppendDivWithClass(
        this.dialogElement_, 'firebaseui-auth-container');
  }
}
