interface CustomMatchers<R = unknown> {
  toHaveBeenWarned: () => R
  toHaveBeenWarnedLast: () => R
  toHaveBeenWarnedTimes: (n: number) => R
  toHaveBeenErrored: () => R
  toHaveBeenErroredLast: () => R
  toHaveBeenErroredTimes: (n: number) => R
}
declare module 'vitest' {
  interface Matchers<
    R extends void | Promise<void> = void | Promise<void>,
    T = unknown,
  > extends CustomMatchers<R> {}
}
/**
 * Mocks `console.warn`, silencing it during the enclosing `describe`. Assert
 * expected warnings with `expect(msg).toHaveBeenWarned()`; any unasserted
 * warning fails the test.
 */
export declare function mockConsoleWarn(): void
/**
 * Mocks `console.error`, silencing it during the enclosing `describe`. Assert
 * expected errors with `expect(msg).toHaveBeenErrored()`; any unasserted error
 * fails the test.
 */
export declare function mockConsoleError(): void
export {}
