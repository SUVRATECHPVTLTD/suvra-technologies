declare module 'bun:test' {
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>, options?: number | { timeout?: number }): void;
  export function test(name: string, fn: () => void | Promise<void>, options?: number | { timeout?: number }): void;
  export interface Expectation<T = unknown> {
    readonly not: Expectation<T>;
    toBe(expected: T): void;
    toEqual(expected: T): void;
    toHaveLength(expected: number): void;
    toBeGreaterThan(expected: number): void;
    toContain(expected: string): void;
    toMatch(expected: string | RegExp): void;
    toThrow(expected?: string | RegExp): void;
  }
  export function expect<T = unknown>(actual: T, customMessage?: string): Expectation<T>;
}
