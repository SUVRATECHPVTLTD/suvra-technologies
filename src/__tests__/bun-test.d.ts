declare module 'bun:test' {
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
  export interface Expectation<T = unknown> {
    toBe(expected: T): void;
    toEqual(expected: T): void;
    toHaveLength(expected: number): void;
    toThrow(expected?: string | RegExp): void;
  }
  export function expect<T = unknown>(actual: T): Expectation<T>;
}
