import { Text } from 'ink';

/**
 * A row the code highlighter made: escaped by it, its colour codes the only escapes in it, so it
 * must not pass `ViewText`, which would show those codes as text. Only `codeRows` feeds it.
 */
export function ViewPaintedRow(props: { row: string; wrap: boolean }) {
  return <Text wrap={props.wrap ? 'wrap' : 'truncate-end'}>{props.row}</Text>;
}
