import { defineReactCatalogue } from '@sheavly/ui-react/react-catalogue/react-catalogue.utils';
import { Button } from './button.component.js';
import { Choice } from './choice.component.js';
import { Code } from './code.component.js';
import { Confirm } from './confirm.component.js';
import { Divider } from './divider.component.js';
import { Form } from './form.component.js';
import { Image } from './image.component.js';
import { Kv } from './kv.component.js';
import { Link } from './link.component.js';
import { List } from './list.component.js';
import { Log } from './log.component.js';
import { Media } from './media.component.js';
import { Progress } from './progress.component.js';
import { Section } from './section.component.js';
import { Stack } from './stack.component.js';
import { Table } from './table.component.js';
import { Text } from './text.component.js';

/**
 * What the web page draws the 16 core components with, in HTML. `defineReactCatalogue` requires
 * all of them, so a component left out does not compile, and calls each as a React component, so
 * they use hooks. `media` is the one extended component the page draws, and so announces: the
 * runtime hands it a valid media component as it is. Every other extended component is degraded to
 * core ones before it reaches the page. An `image` needs an `ImageLoaderProvider` above it to
 * show a picture, and draws its description without one.
 */
export const webCatalogue = defineReactCatalogue({
  stack: Stack,
  section: Section,
  divider: Divider,
  text: Text,
  code: Code,
  list: List,
  table: Table,
  kv: Kv,
  progress: Progress,
  link: Link,
  image: Image,
  log: Log,
  button: Button,
  form: Form,
  choice: Choice,
  confirm: Confirm,
  media: Media,
});
