import { IPV4_NON_PUBLIC } from './url-policy.constants.js';

/** The address as one number, or null unless it is four plain decimal parts of 0 to 255. */
function parseIpv4(address: string): number | null {
  const parts = address.split('.');

  if (parts.length !== 4) {
    return null;
  }

  let value = 0;

  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) {
      return null;
    }

    value = value * 256 + Number(part);
  }

  return value;
}

function isPublicIpv4Number(value: number): boolean {
  return !IPV4_NON_PUBLIC.some(([first, prefix]) => {
    const size = 2 ** (32 - prefix);

    return Math.floor(value / size) === Math.floor(first / size);
  });
}

/** Whether `address` is a public dotted IPv4 address; anything that does not parse is not. */
export function isPublicIpv4(address: string): boolean {
  const value = parseIpv4(address);

  return value !== null && isPublicIpv4Number(value);
}

/** The 16-bit groups of one side of an address, or null. A dotted IPv4 may only end the last side. */
function groupsOf(params: { parts: readonly string[]; dottedAllowed: boolean }): number[] | null {
  const { parts, dottedAllowed } = params;
  const groups: number[] = [];

  for (const [index, part] of parts.entries()) {
    if (part.includes('.')) {
      const value = index === parts.length - 1 && dottedAllowed ? parseIpv4(part) : null;

      if (value === null) {
        return null;
      }

      groups.push(Math.floor(value / 65536), value % 65536);
    } else if (/^[0-9a-f]{1,4}$/i.test(part)) {
      groups.push(Number.parseInt(part, 16));
    } else {
      return null;
    }
  }

  return groups;
}

/** The eight 16-bit groups of an IPv6 address without brackets, or null when it is not one. */
function parseIpv6(address: string): number[] | null {
  const halves = address.split('::');

  if (halves.length > 2) {
    return null;
  }

  const compressed = halves.length === 2;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = compressed && halves[1] ? halves[1].split(':') : [];
  const headGroups = groupsOf({ parts: head, dottedAllowed: !compressed });
  const tailGroups = groupsOf({ parts: tail, dottedAllowed: true });

  if (!headGroups || !tailGroups) {
    return null;
  }

  const missing = 8 - headGroups.length - tailGroups.length;

  if (compressed ? missing < 1 : missing !== 0) {
    return null;
  }

  return [...headGroups, ...new Array<number>(missing).fill(0), ...tailGroups];
}

function embeddedIpv4(params: { high: number; low: number }): boolean {
  return isPublicIpv4Number(params.high * 65536 + params.low);
}

/** Whether the groups are an address that embeds an IPv4 one, and then whether that one is public. */
function embeddedAddressVerdict(groups: readonly number[]): boolean | null {
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;
  const zeroHead = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;

  if (zeroHead && g5 === 0xffff) {
    return embeddedIpv4({ high: g6, low: g7 });
  }

  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return embeddedIpv4({ high: g6, low: g7 });
  }

  if (g0 === 0x2002) {
    return embeddedIpv4({ high: g1, low: g2 });
  }

  return null;
}

/**
 * Whether an IPv6 address (no brackets) is on the public internet. Only global unicast
 * (2000::/3) is, minus the documentation, protocol-assignment (which holds Teredo) and discard
 * ranges, and an address that embeds an IPv4 one (mapped, NAT64, 6to4) is public only when the
 * embedded address is. An address that does not parse is not.
 */
export function isPublicIpv6(address: string): boolean {
  const groups = parseIpv6(address);

  if (!groups) {
    return false;
  }

  const embedded = embeddedAddressVerdict(groups);

  if (embedded !== null) {
    return embedded;
  }

  const [g0 = 0, g1 = 0] = groups;

  if (g0 < 0x2000 || g0 > 0x3fff) {
    return false;
  }

  const protocolAssignment = g0 === 0x2001 && g1 < 0x200;
  const documentation = (g0 === 0x2001 && g1 === 0x0db8) || (g0 === 0x3fff && g1 < 0x1000);

  return !protocolAssignment && !documentation;
}
