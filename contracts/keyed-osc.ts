export const keyedOscAddresses = {
  next: "/clikka/next/key",
  previous: "/clikka/previous/key",
} as const;

// The existing direct Bitfocus configuration selects identified, keyed cues.
export const bitfocusOscAddresses = {
  next: "/clikka/next",
  previous: "/clikka/previous",
} as const;

export function isKeyedOscAddress(address: string) {
  return address === keyedOscAddresses.next || address === keyedOscAddresses.previous;
}

export function isBitfocusOscAddress(address: string) {
  return address === bitfocusOscAddresses.next || address === bitfocusOscAddresses.previous;
}
