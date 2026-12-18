/**
 * The rules axe is told not to run over the fixtures. `color-contrast` needs layout and real
 * colours, which jsdom has neither of (it reports "incomplete" for every node and complains of the
 * missing canvas): the real-browser run covers contrast, and the stylesheet test holds each tone to
 * 4.5:1. `region` asks that all content stand in a landmark, which is the business of the page that
 * mounts the views (a fixture is a fragment, and a `tree` fixture has no frame at all): the page test
 * runs it over `ConversationViews` inside a `<main>`.
 */
export const AXE_DISABLED_RULES = ['color-contrast', 'region'] as const;

/**
 * Rules a fixture may break and be let through, by fixture name, each with why. The gate wants no
 * violation at all: an entry is for a real one that cannot be fixed from the page's own code and
 * says so. A fixture or a rule that no longer needs its entry fails the gate until it is removed.
 * There is no allowance today: a named, justified entry would go here. The one finding there was
 * (two views of one extension were two landmarks of one name) is fixed in the frame, which is a
 * group, so the test that fails on a stale entry guards future entries only.
 */
export const AXE_ALLOWANCES: Readonly<Record<string, Readonly<Record<string, string>>>> = {};
