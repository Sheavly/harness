/** What a hostile writer puts where text goes: an image that runs code on error, and a script. */
export const HOSTILE_MARKUP = '<img src=x onerror=alert(1)><script>alert(1)</script>';

/** A hostile string short enough for a label the schema caps (a confirm's), and the plain words that stand in for it in the twin. */
export const HOSTILE_SHORT_MARKUP = '<b onclick=a()>';
export const BENIGN_SHORT_MARKER = 'benign-short';

/** The plain words the twin of the hostile view holds in their place: the same view, with nothing in it to parse. */
export const BENIGN_MARKER = 'benign-twin-text';

/** How many of the 16 core components the hostile view holds a marker in: every one that takes a string (a stack and a divider take none). */
export const HOSTILE_COMPONENTS = 14;

/** The name of the hostile view that holds the marker in every component. */
export const HOSTILE_MARKUP_NAME = 'hostile/markup-in-every-component';

/** The name of the hostile view whose actions are answered with hostile messages. */
export const HOSTILE_ANSWER_NAME = 'hostile/answers-in-every-action';

/** The name of the hostile view whose links go to addresses that run code or carry a document. */
export const HOSTILE_LINKS_NAME = 'hostile/links-that-run-code';
