// An entry point that fails while it loads, after its first import, as a page with a broken
// dependency would: the launch code must already be out of the address. Tests only.
import '../shell/launch-capture.helper.js';

throw new TypeError('A module of the page failed while it loaded');
