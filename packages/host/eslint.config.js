import {
  baseConfig,
  conversationChannelConfinement,
  storedLogConfinement,
} from '@sheavly/eslint-config';

export default [
  ...baseConfig({ tsconfigRootDir: import.meta.dirname }),
  // The subscription code serves a conversation's own channels by name, through the family.
  conversationChannelConfinement,
  // A reopen restores from the channels; only the comparison of the two restores reads the stream.
  storedLogConfinement,
];
