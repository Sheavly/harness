import { Text } from 'ink';
import type { ViewRun, ViewTone } from '@sheavly/protocol/view/view.types';
import { terminalBlock } from './safe-lines.utils.js';
import { toneStyle } from './tone.utils.js';
import { limitChars } from './view-bounds.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { ViewLink } from './view-link.component.js';
import { MAX_DRAWN_RUNS } from './views.constants.js';

/**
 * One run of inline text, escaped: its tone's mark before it (a run with no tone of its own
 * keeps the block's), strong as bold, em as italic, code in the code colour (between backticks
 * under `NO_COLOR`, where colour cannot say it). A run with a destination is a link.
 */
function InlineRun(props: { run: ViewRun }) {
  const { run } = props;
  const { palette, noColor } = useViewEnvironment();

  if (run.href !== undefined) {
    // The link's label is drawn trimmed, so the spaces the run had around it stay here.
    return (
      <Text>
        {/^\s/.test(run.text) ? ' ' : ''}
        <ViewLink target={run.href} label={run.text} />
        {/\s$/.test(run.text) ? ' ' : ''}
      </Text>
    );
  }

  const { mark, color } = toneStyle({ tone: run.tone ?? 'neutral', palette, noColor });
  const text = limitChars({ text: run.text });
  const body = run.code === true && noColor ? `\`${text}\`` : text;
  const shown = mark === '' ? terminalBlock(body) : `${mark} ${terminalBlock(body)}`;
  const codeColor = run.code === true && !noColor ? palette.colors.code.inline : undefined;
  const drawnColor = color ?? codeColor;

  return (
    <Text
      {...(drawnColor !== undefined && { color: drawnColor })}
      {...(run.strong === true && { bold: true })}
      {...(run.em === true && { italic: true })}
    >
      {shown}
    </Text>
  );
}

/**
 * Runs of inline text as one paragraph: the block's tone (its mark in front, its colour for
 * every run that has none), then the runs, at most `MAX_DRAWN_RUNS`.
 */
export function InlineRuns(props: {
  runs: readonly ViewRun[];
  tone?: ViewTone;
  bold?: boolean;
  dim?: boolean;
  wrap?: 'wrap' | 'truncate';
}) {
  const { runs, tone = 'neutral', bold, dim, wrap = 'wrap' } = props;
  const { palette, noColor } = useViewEnvironment();
  const { mark, color } = toneStyle({ tone, palette, noColor });

  return (
    <Text
      {...(color !== undefined && { color })}
      {...(bold !== undefined && { bold })}
      {...(dim !== undefined && { dimColor: dim })}
      wrap={wrap === 'truncate' ? 'truncate-end' : 'wrap'}
    >
      {mark === '' ? '' : `${mark} `}
      {runs.slice(0, MAX_DRAWN_RUNS).map((run, at) => (
        <InlineRun key={at} run={run} />
      ))}
    </Text>
  );
}
