declare module 'bun:test' {
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
  export function test(name: string, fn: () => void | Promise<void>): void;
  export interface Matchers<T = unknown> {
    toBe(expected: T): void;
    toEqual(expected: T): void;
    toHaveLength(expected: number): void;
    toContain(expected: unknown): void;
    toMatch(expected: string | RegExp): void;
    toBeNull(): void;
    toThrow(expected?: string | RegExp): void;
  }
  export interface Expectation<T = unknown> extends Matchers<T> {
    not: Matchers<T>;
  }
  export function expect<T = unknown>(actual: T): Expectation<T>;
}
