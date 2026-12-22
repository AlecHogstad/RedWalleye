// Defects found by measurement, written as the behaviour we want and marked
// `test.fail`: each is expected to fail today, and the suite goes red the day
// one starts passing, which is the cue to move it into a journey file.
// See docs/performance/baseline.md.
//
// None are open at the moment. The two Phase 0 found are fixed and now run as
// ordinary tests: offline score loss (offline.spec.ts) and the 1,000-row cap
// on scores (loading.spec.ts).
export {};
