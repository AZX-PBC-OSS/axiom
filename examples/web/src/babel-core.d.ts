// `@babel/core` ships no declarations and the example declares no `@types/babel__core`, so
// declare only the entry point the React Compiler pin calls.
declare module '@babel/core' {
  export function transformSync(code: string, options: Readonly<Record<string, unknown>>): unknown;
}
