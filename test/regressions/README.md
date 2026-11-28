# Regression cases

A fuzz finding is not fixed until the shrunk input is a case the normal `pnpm test` runs.

`test/support/systematic.ts` writes a file under `test/regressions/<area>/` when a systematic
property fails. The file carries, in a comment, the property name, the seed and the minimal
input fast-check shrank to, and its body executes the same assertion on that input. A finding is
therefore a failing case until the code is repaired, and a permanent guard afterwards.

The seed is replayed with:

```sh
FC_SEED=<seed> AXIOM_SYSTEMATIC_RUNS=1 pnpm test:unit test/regressions
```

Set `AXIOM_WRITE_REGRESSIONS=0` for a read-only checkout where a failing run must not write.
