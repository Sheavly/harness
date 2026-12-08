import { defineReactCatalogue } from '@sheavly/ui-react/react-catalogue/react-catalogue.utils';
import { ButtonView } from './button.component.js';
import { ChoiceView } from './choice.component.js';
import { CodeView } from './code.component.js';
import { ConfirmView } from './confirm.component.js';
import { DividerView } from './divider.component.js';
import { FormView } from './form.component.js';
import { ImageView } from './image.component.js';
import { KvView } from './kv.component.js';
import { LinkView } from './link.component.js';
import { ListView } from './list.component.js';
import { LogView } from './log.component.js';
import { ProgressView } from './progress.component.js';
import { SectionView } from './section.component.js';
import { StackView } from './stack.component.js';
import { TableView } from './table.component.js';
import { TextView } from './text.component.js';

/**
 * What the terminal draws the 16 core components with, in Ink. `defineReactCatalogue` requires
 * all of them, so a component left out does not compile. The extended components are not drawn:
 * the runtime degrades them to core ones before they reach it.
 */
export const terminalCatalogue = defineReactCatalogue({
  stack: StackView,
  section: SectionView,
  divider: DividerView,
  text: TextView,
  code: CodeView,
  list: ListView,
  table: TableView,
  kv: KvView,
  progress: ProgressView,
  link: LinkView,
  image: ImageView,
  log: LogView,
  button: ButtonView,
  form: FormView,
  choice: ChoiceView,
  confirm: ConfirmView,
});
