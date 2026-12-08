import { Box } from 'ink';
import { createContext, useContext, type ReactNode } from 'react';
import { NarrowedEnvironment } from './view-environment.component.js';
import { MAX_INDENT_LEVELS } from './views.constants.js';

const LevelContext = createContext(0);

/**
 * One level of a section or a list: `children` set in `cells` from the left, with `marker` (a list
 * item's) in those cells. The cells are taken from the width the children measure, so the indent
 * drawn and the columns left are one number. A level past `MAX_INDENT_LEVELS` takes none and draws
 * no marker: it is drawn where its parent ends, so depth never takes the width of a deep tree.
 */
export function NestedLevel(props: { cells: number; marker?: ReactNode; children?: ReactNode }) {
  const level = useContext(LevelContext);
  const taken = level < MAX_INDENT_LEVELS ? props.cells : 0;

  return (
    <LevelContext.Provider value={level + 1}>
      <NarrowedEnvironment by={taken}>
        <Box flexDirection="row">
          {taken > 0 && (
            <Box width={taken} flexShrink={0}>
              {props.marker}
            </Box>
          )}
          <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0}>
            {props.children}
          </Box>
        </Box>
      </NarrowedEnvironment>
    </LevelContext.Provider>
  );
}
