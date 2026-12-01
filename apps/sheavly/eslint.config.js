import { defineConfig } from 'eslint/config';
import {
  baseConfig,
  connectionConfinement,
  serverStartConfinement,
  systemdConfinement,
} from '@sheavly/eslint-config';

export default defineConfig([
  ...baseConfig({
    tsconfigRootDir: import.meta.dirname,
    // The command line's entry point: a file without a kind.
    entryFiles: ['src/cli.ts'],
  }),
  // The launcher manages the home and the install, so four places read stored data
  // (`harness/no-stored-data-access`): `doctor` reports on a home when no server runs (config,
  // profiles, errors, the home path); `service` writes the service's own `service.env` in the home
  // and puts the home variable into the unit; the finder's caller passes it the home path; and the
  // `serve` help text names the variable the server reads. The folders are exempt whole, so a file
  // added to them later is too: new code there must not read stored data it does not need.
  {
    files: [
      'src/doctor/**',
      'src/service/**',
      'src/chat/find-server.helper.ts',
      'src/serve/serve.constants.ts',
    ],
    rules: { 'harness/no-stored-data-access': 'off' },
  },
  // systemd's programs are run only behind `SystemTools`, which only cli.ts creates for real.
  ...systemdConfinement,
  // Only cli.ts imports the module that starts a server. It repeats the systemd restrictions it
  // sits over, since a rule set twice for one file keeps only the later options.
  ...serverStartConfinement,
  // Last: the connection command repeats the real-tools restriction for its folder, so its own
  // list (which already refuses the backend) wins there.
  connectionConfinement,
]);
