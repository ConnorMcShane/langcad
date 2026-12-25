/** A name that can stand between quotes in a program. */
export const plainName = (name: string): string => name.replace(/["\\\s]+/g, ' ').trim();
