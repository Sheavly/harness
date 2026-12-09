// The terminal shows a conversation's views through the UI runtime, which validates, degrades and
// frames what the client delivers; it never draws the client's own views state or frames. The one
// way in is `RemoteConversation.watchViews` over the views feed. This is a `harness/*` rule and
// not a `no-restricted-imports` block because the terminal's folders (the client, the chat, the
// TUI, replay) already set that rule for themselves, and a later block replaces an earlier one's
// options for the same rule.

/**
 * The client's views watch, by package subpath or relative path, with no extension or any of
 * `.js`, `.ts`, `.mjs`, `.mts`, `.cjs`, `.cts`.
 */
const WATCH_VIEWS_MODULE = '/(^|\\u002F)watch-views\\.helper(\\.[cm]?[jt]s)?$/';

const MESSAGE =
  "Do not read a conversation's views from the client's `watchViews`. A screen shows views through the UI runtime (`runtime.views()`), which validates what the client delivers, degrades what this UI cannot draw and names the owner of each view; the client's frames are for the runtime's feed alone. Follow the views through `RemoteConversation.watchViews` over the views feed (`apps/terminal/src/client/views-feed.helper.ts`), which takes the watch as a parameter. Only `RemoteConversation` (`apps/terminal/src/client/conversation.service.ts`) imports the watch: the list is in `packages/eslint-config/src/transcript-feed-confinement.js`. This sees a static import, a re-export (`export { … } from` and `export * from`), a namespace or default import, `import('…')` and `require('…')` of a string literal, and a template literal of either whose text ends in the module's name, under any name and with any extension; a path built from parts that do not say the module's name, and a barrel in another package, are left to review.";

export const VIEWS_FEED_SYNTAX_RULES = {
  'no-views-watch-import': [
    {
      selector: `:matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression)[source.value=${WATCH_VIEWS_MODULE}]`,
      message: MESSAGE,
    },
    {
      selector: `CallExpression[callee.name='require'][arguments.0.value=${WATCH_VIEWS_MODULE}]`,
      message: MESSAGE,
    },
    {
      selector: `:matches(ImportExpression, CallExpression[callee.name='require']) > TemplateLiteral > TemplateElement[value.raw=${WATCH_VIEWS_MODULE}]`,
      message: MESSAGE,
    },
  ],
};
