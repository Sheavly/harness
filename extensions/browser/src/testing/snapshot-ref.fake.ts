/** The reference a snapshot gives the element whose line names `label`, quoted or as plain text. */
export function refNamed(snapshot: string, label: string): string {
  const line = snapshot
    .split('\n')
    .find((each) => each.includes(`"${label}"`) || each.endsWith(`: ${label}`));
  const ref = line === undefined ? undefined : /\[ref=([A-Za-z0-9]+)\]/u.exec(line)?.[1];

  if (ref === undefined) {
    throw new Error(`no element named ${label} in:\n${snapshot}`);
  }

  return ref;
}
