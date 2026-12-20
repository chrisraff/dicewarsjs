/** jsdom exposes dialog.open but lacks the native methods that toggle it.
 * Register at suite scope. Focus, modality and keyboard behavior need a browser. */
export function mockDialogs() {
  const proto = HTMLDialogElement.prototype;
  if (proto.showModal) return;

  beforeAll(() => {
    proto.showModal = function () {
      this.open = true;
    };
    proto.close = function () {
      this.open = false;
    };
  });
  afterAll(() => {
    delete proto.showModal;
    delete proto.close;
  });
}
