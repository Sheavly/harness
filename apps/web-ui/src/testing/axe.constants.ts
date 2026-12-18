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
 * The three below are one finding: the frame names the region of each view by its owner alone
 * (an aria-label on a section), so two views of one extension are two landmarks with one name.
 * The fix is in the frame, a layer 2 component: make it a role=group (a group is no landmark) or
 * name it by owner and title.
 */
export const AXE_ALLOWANCES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'order/transcript-by-placedAt': { 'landmark-unique': 'two views of one owner, one name' },
  'order/a-put-again-keeps-its-place': { 'landmark-unique': 'two views of one owner, one name' },
  'snapshot/orders-its-views-by-placedAt': {
    'landmark-unique': 'two views of one owner, one name',
  },
};
