/** The position in a row of `count` that starts over at either end: -1 is the last one */
export const wrapIndex = (index: number, count: number) => (index + count) % count;
