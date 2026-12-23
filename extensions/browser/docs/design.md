# Design

How the browser extension works inside, and why. It grows with each part that lands.

## The threat model

The model drives a real browser on pages nobody vetted, on the user's machine and network. So
every page, redirect, header, script, tool input and URL is treated as hostile, and every check
fails closed: when a decision cannot be made, the answer is no.

## Settings

All settings are declared in `sheavly.json`. None can hold a credential (the manifest check
refuses such names), and each is a `user` setting: a repository's own settings file cannot widen
the allowed origins, choose the program to launch or turn the window on.

| Setting                        | Default | What it does                                                        |
| ------------------------------ | ------- | ------------------------------------------------------------------- |
| `browser.headless`             | `true`  | Run without a window.                                               |
| `browser.allowed-origins`      | empty   | Origins that need no approval; never overrides the built-in policy. |
| `browser.blocked-origins`      | empty   | Origins that are always refused; wins over the allowed ones.        |
| `browser.executable-path`      | empty   | The browser program; empty looks in the usual places.               |
| `browser.max-page-bytes`       | 50000   | The most bytes of page text returned to the model.                  |
| `browser.max-screenshot-bytes` | 1000000 | The most bytes of one screenshot returned.                          |
| `browser.max-pages`            | 1       | The most pages open at once.                                        |
| `browser.action-timeout-ms`    | 15000   | How long one action may take.                                       |

## One door to Playwright

`driver/playwright-driver.service.ts` is the only file that imports `playwright-core`. It is a
`service` file (it owns the browser) rather than a file with a name of its own, because every
module file has one of the repository's file kinds. Later parts of the extension add navigation,
interception and pages to it, so the URL policy has one door to guard. A browser that cannot
start is a `BrowserUnavailableError` with a fixed message: it names no path and repeats nothing
the library said.

## The dependency

`playwright-core` 1.66.1 (Apache-2.0) drives a browser that is already on the machine. It has no
install script and no dependencies of its own, and this extension never downloads a browser: a
missing one is an error that says how to install one.
